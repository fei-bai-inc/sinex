use crate::scene::Scene;
mod batch;
mod painter;
use epaint::RectShape;
use epaint::{pos2, vec2, Color32, Rect, Stroke};
pub(crate) use painter::Painter;
#[cfg(test)]
mod pixels;
mod stream;
use std::sync::Arc;
use std::time::{Duration, Instant};
use stream::{Stream, View};
use winit::{dpi::PhysicalSize, window::Window};

pub struct Interaction<'a> {
    pub pressed: Option<u32>,
    pub focus: Option<u32>,
    pub editor: Option<&'a crate::editor::Draft>,
}

pub struct Gpu {
    pub name: String,
    window: Arc<Window>,
    #[cfg(any(target_os = "ios", target_os = "android"))]
    bar_color: Option<Color32>,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    pub core: Graphics,
}

const PROJECTION_BYTES: u32 = 16;

fn device_options(adapter: &wgpu::Adapter) -> wgpu::DeviceDescriptor<'static> {
    let limits = adapter.limits();
    let control = option_env!("SINEX_MOBILE_PROFILE_BUTTON").is_some()
        && option_env!("SINEX_MOBILE_PROFILE_UNIFORM").is_some();
    let push = !control
        && adapter.features().contains(wgpu::Features::PUSH_CONSTANTS)
        && limits.max_push_constant_size >= PROJECTION_BYTES;
    let mut descriptor = wgpu::DeviceDescriptor {
        label: Some("Sinex"),
        #[cfg(target_os = "android")]
        memory_hints: wgpu::MemoryHints::MemoryUsage,
        required_limits: wgpu::Limits::downlevel_defaults().using_resolution(limits),
        ..Default::default()
    };
    if push {
        descriptor.required_features = wgpu::Features::PUSH_CONSTANTS;
        descriptor.required_limits.max_push_constant_size = PROJECTION_BYTES;
    }
    descriptor
}

pub struct Graphics {
    pub stats: PaintStats,
    images: crate::images::Images,
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    stream: Stream,
    pub text: crate::text::Text,
    cached: Option<Span>,
    pub reuse: bool,
}

#[derive(Clone, Copy)]
struct Span {
    revision: u32,
    viewport: View,
    background: Option<u32>,
    top: f32,
    bottom: f32,
}

impl Span {
    // Cover the next block boundary and leave a small margin for a commit
    // that arrives one or two frames later. Bound the working set even if
    // the application's last interval is open-ended.
    fn bounds(scene: &Scene, view: View, offset: f32) -> (f32, f32) {
        let height = view.safe.height().min(4096. / view.scale);
        let (left, right) = if let Some(range) = scene.scroll_window() {
            let pad = height * 0.25;
            let limit = height * 1.4;
            (
                (range.start as f32 - pad).clamp(offset - limit, offset),
                (range.end as f32 + pad).clamp(offset, offset + limit),
            )
        } else {
            (offset - height * 0.5, offset + height * 0.5)
        };
        (
            left.max(0.).min(offset),
            right.min(scene.content - view.safe.height()).max(offset),
        )
    }
    fn contains(self, view: View, revision: u32, background: Option<u32>, offset: f32) -> bool {
        self.revision == revision
            && self.viewport.size == view.size
            && self.viewport.safe == view.safe
            && self.viewport.scale == view.scale
            && self.background == background
            && offset >= self.top
            && offset <= self.bottom
    }
}

#[derive(Default, Clone, Copy)]
pub struct PaintStats {
    pub primitives: usize,
    pub draws: usize,
    pub clear: bool,
    pub reused: bool,
    pub mesh_bytes: usize,
}

// Only extend a full, opaque root behind the system bars. Every foreground
// mesh is still scissored to the safe viewport, even on a cached scroll.
fn background(scene: &Scene, safe: Rect, offset: f32, scale: f32) -> Option<(u32, Color32)> {
    let id = *scene.order.first()?;
    let root = &scene.nodes[&id];
    if root.fill.a() != 255
        || root.radius != 0.
        || root.line != 0.
        || [safe.left(), safe.top(), safe.right(), safe.bottom()]
            .iter()
            .any(|v| (v * scale - (v * scale).round()).abs() > 0.01)
    {
        return None;
    }
    let viewport = Rect::from_min_size(pos2(0., offset), safe.size());
    // SX coordinates are rounded to the nearest 1/64 logical px. At a 2.625
    // scale, 1080 physical px becomes 411.421875 in the display list. Allow
    // that quantization error only while both edges snap to the same pixel.
    let epsilon = (1.0_f32 / 128.).min(0.05 / scale);
    if !root.rect.expand(epsilon).contains_rect(viewport) {
        return None;
    }
    Some((id, root.fill))
}

fn clear_color(c: Color32, srgb: bool) -> wgpu::Color {
    let channel = |v| {
        if srgb {
            f64::from(epaint::ecolor::linear_f32_from_gamma_u8(v))
        } else {
            f64::from(v) / 255.
        }
    };
    wgpu::Color {
        r: channel(c.r()),
        g: channel(c.g()),
        b: channel(c.b()),
        a: 1.,
    }
}

// The black and white contrast ratios cross at sqrt(0.05 * 1.05) - 0.05.
#[cfg(any(target_os = "ios", target_os = "android", test))]
fn dark_icons(c: Color32) -> bool {
    use epaint::ecolor::linear_f32_from_gamma_u8 as linear;
    let l = 0.2126 * linear(c.r()) + 0.7152 * linear(c.g()) + 0.0722 * linear(c.b());
    l > 0.17912878
}

impl Gpu {
    pub async fn new(
        window: Arc<Window>,
        size: PhysicalSize<u32>,
        custom_font: Option<ab_glyph::FontArc>,
        source: crate::images::Source,
        fallback: bool,
    ) -> Result<Self, String> {
        let instance = wgpu::Instance::default();
        let surface = instance
            .create_surface(window.clone())
            .map_err(|e| e.to_string())?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                compatible_surface: Some(&surface),
                power_preference: wgpu::PowerPreference::LowPower,
                force_fallback_adapter: fallback,
            })
            .await
            .ok_or("no compatible GPU adapter")?;
        let info = adapter.get_info();
        let descriptor = device_options(&adapter);
        let push = descriptor
            .required_features
            .contains(wgpu::Features::PUSH_CONSTANTS);
        let mode = if push { "push16" } else { "uniform16" };
        let name = format!("{:?} · {} · {mode}", info.backend, info.name);
        eprintln!("Sinex GPU {name}");
        let (device, queue) = adapter
            .request_device(&descriptor, None)
            .await
            .map_err(|e| e.to_string())?;
        let mut config = surface
            .get_default_config(&adapter, size.width.max(1), size.height.max(1))
            .ok_or("surface format")?;
        if let Some(format) = surface
            .get_capabilities(&adapter)
            .formats
            .into_iter()
            .find(|f| !f.is_srgb())
        {
            config.format = format;
        }
        config.present_mode = wgpu::PresentMode::AutoVsync;
        config.desired_maximum_frame_latency = 2;
        surface.configure(&device, &config);
        let core = Graphics::new(
            device,
            queue,
            config.format,
            custom_font,
            source,
            Arc::downgrade(&window),
            push,
        );
        Ok(Self {
            name,
            window,
            #[cfg(any(target_os = "ios", target_os = "android"))]
            bar_color: None,
            surface,
            config,
            core,
        })
    }

    pub fn resize(&mut self, size: PhysicalSize<u32>) {
        self.core.cached = None;
        if size.width == 0 || size.height == 0 {
            return;
        }
        self.config.width = size.width;
        self.config.height = size.height;
        self.surface.configure(&self.core.device, &self.config);
    }

    pub fn paint(
        &mut self,
        scene: &Scene,
        safe: Rect,
        scale: f32,
        offset: f32,
        state: Interaction<'_>,
    ) -> Result<Duration, wgpu::SurfaceError> {
        let output = self.surface.get_current_texture()?;
        let begin = Instant::now();
        let view = output.texture.create_view(&Default::default());
        let viewport = View {
            size: [self.config.width, self.config.height],
            safe,
            scale,
        };
        let _color = self.core.paint(&view, scene, viewport, offset, state);
        #[cfg(any(target_os = "ios", target_os = "android"))]
        self.sync_bars(_color);
        let commands = begin.elapsed();
        self.window.pre_present_notify();
        output.present();
        Ok(commands)
    }

    #[cfg(any(target_os = "ios", target_os = "android"))]
    fn sync_bars(&mut self, color: Color32) {
        if self.bar_color == Some(color) {
            return;
        }
        let previous = self.bar_color.replace(color);
        let dark = dark_icons(color);
        let changed = previous.map(dark_icons) != Some(dark);
        #[cfg(target_os = "ios")]
        if changed {
            use winit::platform::ios::{StatusBarStyle, WindowExtIOS};
            self.window.set_preferred_status_bar_style(if dark {
                StatusBarStyle::DarkContent
            } else {
                StatusBarStyle::LightContent
            });
        }
        #[cfg(target_os = "android")]
        if changed || winit::platform::android::activity::AndroidApp::sdk_version() < 30 {
            crate::android::system_bars(color, dark);
        }
    }
}

impl Graphics {
    fn new(
        device: wgpu::Device,
        queue: wgpu::Queue,
        format: wgpu::TextureFormat,
        custom_font: Option<ab_glyph::FontArc>,
        source: crate::images::Source,
        window: std::sync::Weak<Window>,
        push: bool,
    ) -> Self {
        let mut stream = Stream::new(&device, format, push);
        stream.upload_image(
            &device,
            &queue,
            epaint::TextureId::default(),
            [1, 1],
            &[Color32::WHITE],
        );
        Self {
            stats: PaintStats::default(),
            images: crate::images::Images::new(source, window),
            device,
            queue,
            format,
            stream,
            text: crate::text::Text::new(custom_font),
            cached: None,
            reuse: true,
        }
    }

    fn paint(
        &mut self,
        view: &wgpu::TextureView,
        scene: &Scene,
        viewport: View,
        offset: f32,
        state: Interaction<'_>,
    ) -> Color32 {
        let View { safe, scale, .. } = viewport;
        let new_image = self.images.prepare(|id, image| {
            self.stream
                .upload_image(&self.device, &self.queue, id, image.size, &image.pixels)
        });
        // At the tail of a 100k-row list f32 cannot represent a logical unit
        // divided by the scale. Round both document coordinates in f64 and
        // project only the *local* pixel difference into the f32 pipeline.
        let physical = |y: f32| (f64::from(y) * f64::from(scale)).round();
        let shift = |first: f32| (physical(offset) - physical(first)) as f32 / scale;
        let base = background(scene, safe, offset, scale);
        let color = base.map_or(Color32::WHITE, |(_, color)| color);
        let clear = clear_color(color, self.format.is_srgb());
        let background = base.map(|(id, _)| id);
        let cacheable = self.reuse
            && scene.content > safe.height()
            && !scene.animating()
            && state.pressed.is_none()
            && state.focus.is_none()
            && state.editor.is_none();
        if cacheable && !new_image {
            if let Some(span) = self
                .cached
                .filter(|s| s.contains(viewport, scene.revision, background, offset))
            {
                self.stats = PaintStats {
                    draws: self.stream.submit(
                        &self.device,
                        &self.queue,
                        view,
                        viewport,
                        shift(span.top),
                        clear,
                    ),
                    reused: true,
                    clear: base.is_some(),
                    ..Default::default()
                };
                return color;
            }
        }
        let (first, last) = if cacheable {
            Span::bounds(scene, viewport, offset)
        } else {
            (offset, offset)
        };
        let extent = (physical(last) - physical(first)) as f32 / scale;
        let span = Rect::from_min_size(safe.min, safe.size() + vec2(0., extent));
        self.cached = cacheable.then_some(Span {
            revision: scene.revision,
            background,
            viewport,
            top: first,
            bottom: last,
        });
        let mut painter = Painter::new(span, scale);
        self.text.begin();
        // Resolve pixel ties in document space before applying the
        // translation. Otherwise f32 addition puts the same half-pixel
        // edge on different scanlines when it is revealed by scrolling.
        let origin = physical(safe.min.y) - physical(first);
        let raster_y = |y: f32| (physical(y) + origin) as f32 / scale;
        let fringe = 1. / scale;
        for id in scene.candidates(first - fringe, last + safe.height() + fringe) {
            let node = &scene.nodes[id];
            let rect = Rect::from_min_max(
                pos2(node.rect.left() + safe.min.x, raster_y(node.rect.top())),
                pos2(node.rect.right() + safe.min.x, raster_y(node.rect.bottom())),
            );
            if !span.intersects(rect) || !rect.is_positive() {
                continue;
            }
            let radius = node.radius.round() as u8;
            if (node.fill != Color32::TRANSPARENT || node.line > 0.0)
                && base.is_none_or(|(root, _)| root != *id)
            {
                painter.rect(RectShape::new(
                    rect,
                    radius,
                    node.fill,
                    Stroke::new(node.line, node.border),
                    epaint::StrokeKind::Inside,
                ));
            }
            if node.flags & 128 != 0 {
                self.images.draw(
                    &mut painter,
                    rect.shrink(node.line),
                    radius,
                    &node.text,
                    (node.flags >> 24) & 3,
                )
            } else if node.field.is_some() || !node.text.is_empty() {
                self.text.paint(
                    &mut painter,
                    node,
                    rect.shrink(node.line),
                    scale,
                    state.editor.filter(|e| e.id == *id),
                );
            }
            if state.pressed == Some(*id) {
                painter.rect(RectShape::filled(
                    rect,
                    radius,
                    Color32::from_black_alpha(32),
                ));
            }
            if state.focus == Some(*id) {
                painter.rect(RectShape::stroke(
                    rect.expand(2.),
                    radius,
                    Stroke::new(2.0_f32, Color32::from_rgb(52, 95, 240)),
                    epaint::StrokeKind::Outside,
                ));
            }
        }
        for delta in self.text.updates() {
            self.stream.update_glyphs(&self.device, &self.queue, delta);
        }
        let jobs = painter.finish();
        let primitives = jobs.len();
        let jobs = batch::batch(jobs);
        let mesh_bytes = self.stream.upload(&self.device, &self.queue, &jobs);
        let draws = self.stream.submit(
            &self.device,
            &self.queue,
            view,
            viewport,
            shift(first),
            clear,
        );
        self.stats = PaintStats {
            primitives,
            draws,
            mesh_bytes,
            clear: base.is_some(),
            reused: false,
        };
        self.images
            .prune(|texture| self.stream.free_texture(&texture));
        color
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::{Frame, Node};

    #[test]
    fn clears_only_opaque_roots_that_cover_the_physical_viewport() {
        let scale = 2.625;
        let area = Rect::from_min_size(pos2(0., 96. / scale), vec2(1080. / scale, 2220. / scale));
        let width = (area.width() * 64.).round() / 64.;
        let mut scene = Scene::default();
        scene
            .apply(Frame {
                revision: 1,
                width: area.width(),
                height: area.height(),
                content: 2000.,
                scroll_range: None,
                scroll_coverage: None,
                order: Some(vec![1]),
                removed: vec![],
                changed: vec![Node {
                    id: 1,
                    rect: Rect::from_min_size(pos2(0., 0.), vec2(width, 2000.)),
                    fill: Color32::from_rgb(245, 247, 251),
                    border: Color32::TRANSPARENT,
                    ink: Color32::BLACK,
                    radius: 0.,
                    line: 0.,
                    font: 15.,
                    flags: 0,
                    text: String::new(),
                    label: String::new(),
                    field: None,
                }],
            })
            .unwrap();
        let chosen = background(&scene, area, 320., scale).unwrap();
        assert_eq!(chosen.0, 1);
        assert!((clear_color(chosen.1, false).r * 255. - 245.).abs() < 0.001);
        assert!(background(&scene, area.translate(vec2(0., 0.1)), 320., scale).is_none());
        assert!(background(&scene, area, 1990., scale).is_none());
        scene.nodes.get_mut(&1).unwrap().radius = 2.;
        assert!(background(&scene, area, 320., scale).is_none());
        scene.nodes.get_mut(&1).unwrap().radius = 0.;
        scene.nodes.get_mut(&1).unwrap().fill = Color32::TRANSPARENT;
        assert!(background(&scene, area, 320., scale).is_none());
        scene.nodes.get_mut(&1).unwrap().fill = Color32::BLUE;
        scene.nodes.get_mut(&1).unwrap().rect.max.x -= 0.1;
        assert!(background(&scene, area, 320., scale).is_none());
    }

    #[test]
    fn system_icons_use_the_more_legible_of_black_and_white() {
        assert!(dark_icons(Color32::from_rgb(245, 247, 251)));
        assert!(!dark_icons(Color32::from_rgb(18, 22, 35)));
        assert!(dark_icons(Color32::GREEN));
        assert!(!dark_icons(Color32::BLUE));
        assert!(dark_icons(Color32::from_gray(118)));
        assert!(!dark_icons(Color32::from_gray(117)));
        for value in 0..=255 {
            let clear = clear_color(Color32::from_gray(value), true);
            assert_eq!(
                epaint::ecolor::gamma_u8_from_linear_f32(clear.r as f32),
                value
            );
        }
    }
}
