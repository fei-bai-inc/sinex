#import <UIKit/UIKit.h>
#include <pthread.h>
#include <pthread/qos.h>

extern void sinex_main(void);
extern char *sinex_access_snapshot(uint32_t previous);
extern void sinex_access_free(char *pointer);
extern bool sinex_access_activate(int32_t identifier);
extern void sinex_attach_fields(UIView *view);
extern void sinex_link(const char *url);
extern bool sinex_can_back(void);
extern bool sinex_back(void);

// winit creates the window after UIApplication becomes active. UIKit can
// connect (or later reconnect) the scene before or after that callback.
@interface SinexSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property(nonatomic,strong) UIWindow *window;
@end

static __weak UIWindowScene *connectedScene;
static __weak UIWindow *renderWindow;
static __weak UIView *renderView;
static BOOL pendingFrame;

// A display pass can depend on a short synchronous React transaction. Bound
// the priority override to that transaction, leaving timers and I/O unchanged.
void *sinex_begin_interaction(void) {
    return pthread_override_qos_class_start_np(pthread_self(), QOS_CLASS_USER_INTERACTIVE, 0);
}
void sinex_end_interaction(void *token) {
    if (token) pthread_override_qos_class_end_np(token);
}

// Winit dispatches RedrawRequested inside drawRect:. An immediate request in
// that callback can be consumed by the frame being drawn. Schedule one main
// queue invalidation for the next display pass instead. No permanent timer.
void sinex_request_frame(void) {
    if (pendingFrame) return;
    pendingFrame = YES;
    dispatch_async(dispatch_get_main_queue(), ^{
        pendingFrame = NO;
        [renderView setNeedsDisplay];
    });
}

static void bindWindow(void) {
    UIWindowScene *scene = connectedScene;
    UIWindow *window = renderWindow;
    if (!scene || !window) return;
    if (window.windowScene != scene) window.windowScene = scene;
    window.frame = scene.coordinateSpace.bounds;
    [(SinexSceneDelegate *)scene.delegate setWindow:window];
    [window makeKeyAndVisible];
}

@implementation SinexSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session
      options:(UISceneConnectionOptions *)options {
    connectedScene = (UIWindowScene *)scene;
    bindWindow();
    [self scene:scene openURLContexts:options.URLContexts];
}
- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)contexts {
    if (scene != connectedScene) return;
    for (UIOpenURLContext *context in contexts) sinex_link(context.URL.absoluteString.UTF8String);
}
- (void)sceneDidDisconnect:(UIScene *)scene {
    if (scene != connectedScene) return;
    connectedScene = nil;
    self.window = nil;
}
@end

@interface SinexElement : UIAccessibilityElement
@property(nonatomic) int32_t node;
@end

@implementation SinexElement
- (BOOL)accessibilityActivate { return sinex_access_activate(self.node); }
@end

// The transparent container is a sibling of painted content. UIKit never draws a control tree.
@interface SinexAccessibility : UIView <UIGestureRecognizerDelegate>
@property(nonatomic) uint32_t revision;
@property(nonatomic,copy) NSArray<SinexElement *> *visible;
@end

@implementation SinexAccessibility
- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)gesture {
    return sinex_can_back();
}
- (void)swipeBack:(UIScreenEdgePanGestureRecognizer *)gesture {
    if (gesture.state != UIGestureRecognizerStateEnded) return;
    CGFloat dx = [gesture translationInView:gesture.view].x;
    if (dx > gesture.view.bounds.size.width / 3 || [gesture velocityInView:gesture.view].x > 600)
        sinex_back();
}
- (BOOL)accessibilityPerformEscape { return sinex_back(); }
- (BOOL)isAccessibilityElement { return NO; }
- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event { return nil; }
- (NSArray *)accessibilityElements {
    char *raw = sinex_access_snapshot(self.revision);
    if (!raw) return self.visible;
    NSData *data = [NSData dataWithBytes:raw length:strlen(raw)];
    sinex_access_free(raw);
    NSDictionary *doc = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (!doc) return self.visible;
    NSMutableDictionary *old = [NSMutableDictionary dictionary];
    for (SinexElement *el in self.visible) old[@(el.node)] = el;
    NSMutableArray *next = [NSMutableArray array];
    for (NSArray *row in doc[@"nodes"]) {
        SinexElement *element = old[row[0]] ?: [[SinexElement alloc] initWithAccessibilityContainer:self];
        element.node = [row[0] intValue];
        uint32_t flags = [row[1] unsignedIntValue];
        element.accessibilityLabel = row[2];
        element.accessibilityIdentifier = [NSString stringWithFormat:@"sinex-%d",element.node];
        CGFloat x = [row[3] doubleValue], y = [row[4] doubleValue];
        element.accessibilityFrameInContainerSpace = CGRectMake(x, y,
            [row[5] doubleValue]-x, [row[6] doubleValue]-y);
        UIAccessibilityTraits traits = (flags & 48) ? UIAccessibilityTraitButton
            : (flags & 128) ? UIAccessibilityTraitImage : UIAccessibilityTraitStaticText;
        if (flags & 8) traits |= UIAccessibilityTraitNotEnabled;
        if (flags & 64) traits |= UIAccessibilityTraitSelected;
        element.accessibilityTraits = traits;
        element.accessibilityValue = (flags & 32) ? ((flags & 64) ? @"1" : @"0") : nil;
        [next addObject:element];
    }
    self.visible = next;
    self.revision = [doc[@"revision"] unsignedIntValue];
    return self.visible;
}
- (NSInteger)accessibilityElementCount { return self.accessibilityElements.count; }
- (id)accessibilityElementAtIndex:(NSInteger)index {
    NSArray *nodes = self.accessibilityElements;
    return index >= 0 && index < (NSInteger)nodes.count ? nodes[index] : nil;
}
- (NSInteger)indexOfAccessibilityElement:(id)element {
    return [self.accessibilityElements indexOfObjectIdenticalTo:element];
}
- (BOOL)accessibilityScroll:(UIAccessibilityScrollDirection)direction {
    switch(direction){
        case UIAccessibilityScrollDirectionDown:
        case UIAccessibilityScrollDirectionNext: return sinex_access_activate(-2);
        case UIAccessibilityScrollDirectionUp:
        case UIAccessibilityScrollDirectionPrevious: return sinex_access_activate(-1);
        default:return NO;
    }
}
@end

void sinex_attach_accessibility(void *pointer) {
    UIView *view = (__bridge UIView *)pointer;
    renderView = view;
    renderWindow = view.window;
    bindWindow();
    SinexAccessibility *container = [[SinexAccessibility alloc] initWithFrame:view.bounds];
    container.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    container.backgroundColor = UIColor.clearColor;
    container.opaque = NO;
    view.isAccessibilityElement = NO;
    [view addSubview:container];
    UIScreenEdgePanGestureRecognizer *back = [[UIScreenEdgePanGestureRecognizer alloc]
        initWithTarget:container action:@selector(swipeBack:)];
    back.edges = UIRectEdgeLeft;
    back.delegate = container;
    [view addGestureRecognizer:back];
    sinex_attach_fields(view);
}

int main(void) {
    @autoreleasepool { sinex_main(); }
    return 0;
}
