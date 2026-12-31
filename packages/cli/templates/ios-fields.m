#import <UIKit/UIKit.h>

extern void sinex_edit_focus(uint32_t node);
extern void sinex_edit_change(uint32_t node, uint32_t sequence, const uint8_t *bytes, size_t length);
extern void sinex_edit_preview(uint32_t node, const uint8_t *bytes, size_t length, int32_t a, int32_t b, int32_t start, int32_t end);
extern void sinex_edit_submit(uint32_t node);
extern void sinex_keyboard(float height);

@interface SinexField : UITextField <UITextFieldDelegate>
@property(nonatomic) uint32_t node;
@property(nonatomic) uint32_t sequence;
@property(nonatomic) CGFloat inset;
@property(nonatomic,copy) NSString *previous;
- (void)preview;
@end

@implementation SinexField
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.borderStyle = UITextBorderStyleNone;
        self.backgroundColor = UIColor.clearColor;
        self.textColor = UIColor.clearColor;
        self.tintColor = UIColor.clearColor;
        self.returnKeyType = UIReturnKeyDone;
        self.contentVerticalAlignment = UIControlContentVerticalAlignmentCenter;
        self.delegate = self;
        [self addTarget:self action:@selector(changed) forControlEvents:UIControlEventEditingChanged];
    }
    return self;
}
- (CGRect)textRectForBounds:(CGRect)bounds { return CGRectInset(bounds,self.inset,0); }
- (CGRect)editingRectForBounds:(CGRect)bounds { return [self textRectForBounds:bounds]; }
- (CGRect)placeholderRectForBounds:(CGRect)bounds { return [self textRectForBounds:bounds]; }

- (void)apply:(NSDictionary *)spec {
    self.node = [spec[@"id"] unsignedIntValue];
    self.frame = CGRectMake([spec[@"x"] doubleValue],[spec[@"y"] doubleValue],
                            [spec[@"w"] doubleValue],[spec[@"h"] doubleValue]);
    self.accessibilityLabel = spec[@"label"];
    self.accessibilityIdentifier = [NSString stringWithFormat:@"sinex-field-%u",self.node];
    self.inset = [spec[@"inset"] doubleValue];
    self.enabled = ![spec[@"disabled"] boolValue];
    BOOL correct = [spec[@"autocorrect"] boolValue];
    self.autocorrectionType = correct ? UITextAutocorrectionTypeDefault : UITextAutocorrectionTypeNo;
    self.spellCheckingType = correct ? UITextSpellCheckingTypeDefault : UITextSpellCheckingTypeNo;
    self.attributedPlaceholder = [[NSAttributedString alloc] initWithString:spec[@"placeholder"]
        attributes:@{NSForegroundColorAttributeName:UIColor.clearColor}];
    CGFloat size = [spec[@"size"] doubleValue];
    self.font = [spec[@"bold"] boolValue] ? [UIFont boldSystemFontOfSize:size] : [UIFont systemFontOfSize:size];
    NSInteger align = [spec[@"align"] integerValue];
    self.textAlignment = align == 1 ? NSTextAlignmentCenter : align == 2 ? NSTextAlignmentRight : NSTextAlignmentLeft;

    uint32_t ack = [spec[@"sequence"] unsignedIntValue];
    if (ack < self.sequence || self.markedTextRange) return;
    self.sequence = ack;
    self.previous = spec[@"value"];
    if (![self.text isEqualToString:self.previous]) {
        UITextRange *selection = self.selectedTextRange;
        NSInteger caret = selection ? [self offsetFromPosition:self.beginningOfDocument toPosition:selection.start] : -1;
        self.text = self.previous;
        if (self.isFirstResponder && caret >= 0) {
            UITextPosition *pos = [self positionFromPosition:self.beginningOfDocument offset:MIN(caret,(NSInteger)self.text.length)];
            if (pos) self.selectedTextRange = [self textRangeFromPosition:pos toPosition:pos];
        }
        [self preview];
    }
}
- (int32_t)offset:(UITextPosition *)pos {
    return pos ? (int32_t)[self offsetFromPosition:self.beginningOfDocument toPosition:pos] : -1;
}
- (void)preview {
    if (!self.isFirstResponder) return;
    UITextRange *range = self.selectedTextRange, *marked = self.markedTextRange;
    NSData *data = [self.text dataUsingEncoding:NSUTF8StringEncoding];
    sinex_edit_preview(self.node,data.bytes,data.length,[self offset:range.start],[self offset:range.end],
                       [self offset:marked.start],[self offset:marked.end]);
}
- (void)textFieldDidChangeSelection:(UITextField *)textField { [self preview]; }
- (void)changed {
    [self preview];
    if (self.markedTextRange || [self.previous isEqualToString:self.text]) return;
    self.previous = self.text ?: @"";
    self.sequence += 1;
    NSData *bytes = [self.previous dataUsingEncoding:NSUTF8StringEncoding];
    sinex_edit_change(self.node,self.sequence,bytes.bytes,bytes.length);
}
- (void)unmarkText {
    [super unmarkText];
    [self changed];
}
- (void)textFieldDidBeginEditing:(UITextField *)field {
    sinex_edit_focus(self.node);
    [self preview];
}
- (void)textFieldDidEndEditing:(UITextField *)field {
    [self changed];
    sinex_edit_focus(0);
}
- (BOOL)textFieldShouldReturn:(UITextField *)field {
    if (self.markedTextRange) return NO;
    [self changed];
    UIWindow *window = self.window;
    sinex_edit_submit(self.node);
    [window endEditing:YES];
    // UIKit can promote the backing UIKeyInput view after the field resigns.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!self.isFirstResponder && self.superview.superview.isFirstResponder)
            [self.superview.superview resignFirstResponder];
    });
    return YES;
}
@end

// Transparent sibling of the accessibility and Metal layers. Other events
// pass through to the native surface, including scrolling and button presses.
@interface SinexFields : UIView
@property(nonatomic,strong) NSMutableDictionary<NSNumber *,SinexField *> *nodes;
@end
@implementation SinexFields
- (UIView *)hitTest:(CGPoint)p withEvent:(UIEvent *)event {
    UIView *hit = [super hitTest:p withEvent:event];
    return hit == self ? nil : hit;
}
- (void)keyboard:(NSNotification *)notification {
    CGRect frame = [notification.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    UIWindow *window = self.window;
    if (!window) return;
    CGRect local = [window convertRect:frame fromCoordinateSpace:window.screen.coordinateSpace];
    CGFloat height = CGRectGetMaxY(local) >= CGRectGetMaxY(window.bounds) ?
        MAX(0,CGRectGetMaxY(window.bounds)-CGRectGetMinY(local)) : 0;
    if ([notification.name isEqualToString:UIKeyboardWillHideNotification]) height = 0;
    sinex_keyboard((float)height);
}
- (void)dealloc { [NSNotificationCenter.defaultCenter removeObserver:self]; }
@end

static __weak SinexFields *layer;
void sinex_attach_fields(UIView *view) {
    SinexFields *fields = [[SinexFields alloc] initWithFrame:view.bounds];
    fields.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    fields.nodes = [NSMutableDictionary dictionary];
    fields.backgroundColor = UIColor.clearColor;
    fields.opaque = NO;
    fields.isAccessibilityElement = NO;
    [view addSubview:fields];
    layer = fields;
    for (NSString *name in @[UIKeyboardWillChangeFrameNotification, UIKeyboardWillHideNotification]) {
        [NSNotificationCenter.defaultCenter addObserver:fields selector:@selector(keyboard:) name:name object:nil];
    }
}
void sinex_set_fields(const uint8_t *bytes, size_t length) {
    SinexFields *fields = layer;
    if (!fields) return;
    NSData *data = [NSData dataWithBytes:bytes length:length];
    NSArray *list = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (!list) return;
    NSMutableSet *removed = [NSMutableSet setWithArray:fields.nodes.allKeys];
    for (NSDictionary *spec in list) {
        NSNumber *key = spec[@"id"];
        SinexField *field = fields.nodes[key];
        if (!field) {
            field = [[SinexField alloc] initWithFrame:CGRectZero];
            fields.nodes[key] = field;
            [fields addSubview:field];
        }
        [removed removeObject:key];
        [field apply:spec];
    }
    for (NSNumber *key in removed) {
        SinexField *field = fields.nodes[key];
        [field resignFirstResponder];
        [field removeFromSuperview];
        [fields.nodes removeObjectForKey:key];
    }
}
void sinex_end_editing(void) { [layer.window endEditing:YES]; }
