#[cfg(any(target_os = "ios", target_os = "android"))]
mod access;
#[cfg(target_os = "android")]
mod android;
mod diagnostics;
pub use diagnostics::set_error_hook;
use diagnostics::Fault;
mod editor;
#[cfg(any(target_os = "android", target_os = "ios", test))]
mod field_peers;
mod gpu;
#[cfg(feature = "http")]
mod http;
mod images;
#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile_fields;
mod motion;
#[cfg(any(target_os = "android", target_os = "ios", test))]
mod navigation;
mod profile;
#[cfg(any(target_os = "android", test))]
mod release_frame;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod replay;
use profile::{Profile, Step};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use replay::probe_trace;
mod scene;
mod storage;
mod text;
mod worker;
use epaint::{pos2, vec2, Pos2, Rect};
use gpu::Gpu;
use scene::{Frame, Scene};
use std::{
    path::{Path, PathBuf},
    sync::{
        mpsc::{channel, Sender},
        Arc,
    },
    time::{Duration, Instant},
};
use winit::{
    application::ApplicationHandler,
    dpi::{LogicalSize, PhysicalSize},
    event::{ElementState, MouseButton, MouseScrollDelta, TouchPhase, WindowEvent},
    event_loop::{ActiveEventLoop, EventLoop},
    keyboard::{Key, NamedKey},
    window::{Window, WindowId},
};
use worker::Input;
// Profiled runs mark when JS has finished encoding and Rust has decoded a
// transaction. Production runs do not read a clock on the worker.
type Commit = (Result<Frame, Fault>, Option<Instant>);
type Restart = Box<dyn FnOnce() -> Option<Sender<Input>>>;

fn physical(window: &Window) -> PhysicalSize<u32> {
    if cfg!(target_os = "ios") {
        window.outer_size()
    } else {
        window.inner_size()
    }
}
fn safe_area(window: &Window, scale: f32) -> Rect {
    let size = window.inner_size();
    let safe = Rect::from_min_size(
        Pos2::ZERO,
        vec2(size.width as f32, size.height as f32) / scale,
    );
    #[cfg(target_os = "ios")]
    if let Ok(p) = window.inner_position() {
        let mut clipped = safe.translate(vec2(p.x as f32, p.y as f32) / scale);
        clipped.max.y = clipped
            .max
            .y
            .min(window.outer_size().height as f32 / scale - mobile_fields::keyboard());
        return clipped;
    }
    #[cfg(target_os = "android")]
    {
        use winit::platform::android::WindowExtAndroid;
        let [l, t, r, b] = android::insets();
        if l + t + r + b > 0 {
            return Rect::from_min_max(
                pos2(l as f32 / scale, t as f32 / scale),
                safe.max - vec2(r as f32, b as f32) / scale,
            );
        }
        let r = window.content_rect();
        if r.right > r.left && r.bottom > r.top {
            return safe.intersect(Rect::from_min_max(
                pos2(r.left as f32 / scale, r.top as f32 / scale),
                pos2(r.right as f32 / scale, r.bottom as f32 / scale),
            ));
        }
    }
    safe
}

struct Host {
    editor: editor::Editor,
    modifiers: winit::keyboard::ModifiersState,
    #[cfg(any(target_os = "android", target_os = "ios"))]
    fields: mobile_fields::Fields,
    images: images::Source,
    profile: Option<Profile>,
    start: Instant,
    window: Option<Arc<Window>>,
    gpu: Option<Gpu>,
    font: Option<ab_glyph::FontArc>,
    tx: Sender<Input>,
    restart: Option<Restart>,
    scene: Scene,
    scale: f32,
    safe: Rect,
    first: bool,
    offset: f32,
    last_notified: Option<f32>,
    velocity: f32,
    last_sample: Instant,
    pointer: Pos2,
    origin: Option<Pos2>,
    dragging: bool,
    pressed: Option<u32>,
    #[cfg(target_os = "android")]
    release_frame: release_frame::ReleaseFrame,
    focus: Option<u32>,
}
impl Host {
    fn resize(&mut self) {
        let Some(window) = self.window.clone() else {
            return;
        };
        let scale = window.scale_factor() as f32;
        let rect = safe_area(&window, scale);
        if !rect.is_positive() {
            return;
        }
        if self.safe != rect || self.scale != scale {
            self.safe = rect;
            self.scale = scale;
            #[cfg(any(target_os = "android", target_os = "ios"))]
            if let Some(field) = self.scene.nodes.get(&mobile_fields::focused()) {
                let gap = field.rect.bottom() + 12. - self.offset - rect.height();
                if gap > 0. {
                    self.scroll(gap)
                }
            }
            let _ = self
                .tx
                .send(Input::Resize(rect.width(), rect.height(), scale));
        }
        if let Some(gpu) = &mut self.gpu {
            gpu.resize(physical(&window))
        }
        window.request_redraw();
    }
    fn redraw(&self) {
        #[cfg(target_os = "ios")]
        {
            extern "C" {
                fn sinex_request_frame();
            }
            // SAFETY: Host is driven exclusively by UIKit's main event loop.
            unsafe { sinex_request_frame() };
        }
        #[cfg(not(target_os = "ios"))]
        if let Some(w) = &self.window {
            w.request_redraw()
        }
    }
    fn hit(&self) -> Option<u32> {
        if !self.scene.covers(self.offset) {
            return None;
        }
        let p = self.pointer - self.safe.min;
        self.scene.hit(p.x, p.y + self.offset)
    }
    fn desktop_focus(&mut self, id: Option<u32>, pointer: bool) {
        if cfg!(any(target_os = "ios", target_os = "android")) {
            return;
        }
        let before = self.editor.active();
        self.focus = id;
        if let Some(n) = id
            .and_then(|id| self.scene.nodes.get(&id))
            .filter(|n| n.field.is_some())
        {
            let x = self.pointer.x - self.safe.left() - n.rect.left() - n.line;
            let caret = if pointer {
                self.gpu.as_ref().and_then(|g| g.core.text.caret(n, x))
            } else {
                None
            };
            self.editor.open(n, caret);
        } else {
            self.editor = editor::Editor::default();
        }
        if let Some(w) = &self.window {
            if before != self.editor.active() {
                w.set_ime_allowed(self.editor.active());
            }
        }
    }
    fn down(&mut self) {
        self.velocity = 0.;
        self.origin = Some(self.pointer);
        self.last_sample = Instant::now();
        self.dragging = false;
        self.pressed = self.hit();
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if self.pressed != Some(mobile_fields::focused()) {
            mobile_fields::dismiss();
        }
        if self.pressed != self.focus {
            self.desktop_focus(None, false)
        }
        self.redraw()
    }
    fn up(&mut self, cancel: bool) {
        let mut sent_press = false;
        if !cancel && !self.dragging {
            if let Some(id) = self.pressed {
                if self.hit() == Some(id) {
                    if self.scene.nodes[&id].field.is_some() {
                        #[cfg(target_os = "android")]
                        {
                            let n = &self.scene.nodes[&id];
                            let x = self.pointer.x - self.safe.left() - n.rect.left() - n.line;
                            let pos = self
                                .gpu
                                .as_ref()
                                .and_then(|g| g.core.text.caret(n, x))
                                .unwrap_or(n.text.len());
                            let utf16 = n.text.get(..pos).unwrap_or(&n.text).encode_utf16().count();
                            android::publish_fields(&format!("focus:{id}:{utf16}"));
                        }
                        self.desktop_focus(Some(id), true);
                    } else {
                        sent_press = self.tx.send(Input::Press(id)).is_ok();
                    }
                }
            }
        }
        if cancel || self.last_sample.elapsed() > Duration::from_millis(90) {
            self.velocity = 0.;
        }
        self.last_sample = Instant::now();
        self.origin = None;
        self.pressed = None;
        if !sent_press
            || !cfg!(target_os = "android")
            || option_env!("SINEX_BENCH_IMMEDIATE_RELEASE").is_some()
        {
            self.redraw();
        } else {
            #[cfg(target_os = "android")]
            self.release_frame.arm(Instant::now());
        }
    }
    fn move_to(&mut self, p: Pos2) {
        let delta = self.pointer.y - p.y;
        self.pointer = p;
        if let Some(origin) = self.origin {
            if self.dragging || origin.distance(p) > 6. {
                self.dragging = true;
                self.pressed = None;
                let dt = self.last_sample.elapsed().as_secs_f32().max(0.003);
                self.velocity = (self.velocity * 0.65 + 0.35 * delta / dt).clamp(-7500., 7500.);
                self.last_sample = Instant::now();
                self.scroll(delta);
                self.redraw();
            }
        }
    }
    fn scroll(&mut self, delta: f32) {
        let max = (self.scene.content - self.safe.height()).max(0.);
        let next = (self.offset + delta).clamp(0., max);
        if self.offset == next {
            self.velocity = 0.;
            return;
        }
        self.offset = next;
        self.notify_scroll(false);
        self.redraw()
    }
    fn notify_scroll(&mut self, committed: bool) {
        // The worker owns list geometry. Sending only on range exits avoids a
        // JS wakeup per frame while still supporting arbitrarily short rows.
        if !self.scene.needs_scroll(self.offset) {
            self.last_notified = None;
        } else {
            // Another frame can be presented while a window update is in
            // flight. Re-evaluate on commit and allow large jumps through.
            if let Some(sent) = self.last_notified {
                if sent == self.offset
                    || (!committed && (sent - self.offset).abs() < self.safe.height() * 0.5)
                {
                    return;
                }
            }
            self.last_notified = Some(self.offset);
            let _ = self.tx.send(Input::Scroll(self.offset));
            if let Some(profile) = self.profile.as_mut() {
                profile.notified()
            }
        }
    }
    fn focus_next(&mut self) {
        let mut targets = self
            .scene
            .order
            .iter()
            .filter(|id| self.scene.nodes[id].interactive())
            .copied()
            .cycle();
        if let Some(id) = self.focus {
            if self.scene.nodes.get(&id).is_some_and(|n| n.interactive()) {
                targets.find(|i| *i == id);
            }
        }
        let next = targets.next();
        self.desktop_focus(next, false);
        if let Some(id) = self.focus {
            let n = &self.scene.nodes[&id];
            let y = n.rect.min.y;
            let b = n.rect.max.y;
            if y < self.offset {
                self.scroll(y - self.offset)
            } else if b > self.offset + self.safe.height() {
                self.scroll(b - self.offset - self.safe.height())
            }
        }
        self.redraw();
    }
    fn draw(&mut self, el: &ActiveEventLoop) {
        #[cfg(target_os = "android")]
        self.release_frame.clear();
        #[cfg(any(target_os = "ios", target_os = "android"))]
        if let Some(window) = &self.window {
            if safe_area(window, self.scale) != self.safe {
                self.resize();
            }
        }
        if self.scene.revision == 0 {
            return;
        }
        #[cfg(any(target_os = "ios", target_os = "android"))]
        {
            let page = access::page();
            if page != 0 {
                self.velocity = 0.;
                self.scroll(page as f32 * self.safe.height() * 0.85);
            }
        }
        if self.scene.tick(Instant::now()) {
            self.redraw()
        }
        if self.origin.is_none() && self.velocity.abs() > 8. {
            let dt = self.last_sample.elapsed().as_secs_f32().clamp(0.001, 0.05);
            self.last_sample = Instant::now();
            let decay = (-5.5 * dt).exp();
            self.scroll(self.velocity * (1. - decay) / 5.5);
            self.velocity *= decay;
        }
        // A jump may cross the entire overscan window in one event. Leave
        // the last complete drawable on screen while React catches up.
        // Do not wait on the worker, acquire a texture or spin here.
        if !self.scene.covers(self.offset) {
            if let Some(profile) = self.profile.as_mut() {
                profile.deferred();
            }
            return;
        }
        if let Some(gpu) = &mut self.gpu {
            let begin = Instant::now();
            #[cfg(any(target_os = "ios", target_os = "android"))]
            let draft = mobile_fields::draft();
            #[cfg(any(target_os = "ios", target_os = "android"))]
            let editor = draft.as_deref();
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            let editor = self.editor.active().then_some(&self.editor.draft);
            if let Some(w) = self.window.as_ref().filter(|_| self.editor.active()) {
                if let Some(node) = self.scene.nodes.get(&self.editor.draft.id) {
                    w.set_ime_cursor_area(
                        winit::dpi::LogicalPosition::new(
                            self.safe.left() + node.rect.left(),
                            self.safe.top() + node.rect.top() - self.offset,
                        ),
                        LogicalSize::new(node.rect.width(), node.rect.height()),
                    );
                }
            }
            match gpu.paint(
                &self.scene,
                self.safe,
                self.scale,
                self.offset,
                gpu::Interaction {
                    pressed: self.pressed,
                    focus: self.focus,
                    editor,
                },
            ) {
                Ok(commands) => {
                    #[cfg(any(target_os = "ios", target_os = "android"))]
                    {
                        access::viewport(self.safe, self.scale, self.offset);
                        if let Some(peers) =
                            self.fields
                                .sync(&self.scene, self.safe, self.scale, self.offset)
                        {
                            mobile_fields::dispatch(peers)
                        }
                    }
                    if !self.first {
                        self.first = true;
                        if let Some(profile) = self.profile.as_mut() {
                            profile.first(&gpu.name, self.start.elapsed(), self.safe, self.scale);
                            println!(
                                "first_draw_us={} first_commands_us={}",
                                begin.elapsed().as_micros(),
                                commands.as_micros()
                            )
                        }
                        eprintln!(
                            "Sinex first submit {:.2}ms, {} nodes, {:.0}x{:.0} @{:.2}",
                            self.start.elapsed().as_secs_f64() * 1e3,
                            self.scene.order.len(),
                            self.safe.width(),
                            self.safe.height(),
                            self.scale
                        );
                    }
                    if let Some(profile) = &mut self.profile {
                        match profile.presented(
                            &self.scene,
                            self.offset,
                            self.safe.height(),
                            begin.elapsed(),
                            commands,
                            gpu.core.stats,
                        ) {
                            Step::Wait => (),
                            Step::Press(id) => {
                                let _ = self.tx.send(Input::Press(id));
                            }
                            Step::Scroll(dy) => self.scroll(dy),
                            Step::Done => {
                                self.profile = None;
                                // UIApplication owns process lifetime. The test driver
                                // terminates mobile apps after reading the atomic report.
                                if !cfg!(any(target_os = "ios", target_os = "android")) {
                                    el.exit()
                                }
                            }
                        }
                    }
                }
                Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => self.resize(),
                Err(wgpu::SurfaceError::OutOfMemory) => {
                    Fault::Memory.report("exit");
                    el.exit()
                }
                Err(_) => self.redraw(),
            }
        }
    }
}
impl ApplicationHandler<Commit> for Host {
    #[cfg(target_os = "android")]
    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        let (flow, expired) = self.release_frame.poll(Instant::now());
        if el.control_flow() != flow {
            el.set_control_flow(flow);
        }
        if expired {
            self.redraw();
        }
    }

    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.gpu.is_some() {
            return;
        }
        let _ = self.tx.send(Input::Resume);
        if self.profile.is_some() {
            println!("resume_us={}", self.start.elapsed().as_micros())
        }
        let attributes = Window::default_attributes().with_title("Sinex");
        let attributes = if cfg!(any(target_os = "ios", target_os = "android")) {
            attributes
        } else {
            attributes.with_inner_size(LogicalSize::new(960, 760))
        };
        if self.window.is_none() {
            let Ok(window) = el.create_window(attributes) else {
                Fault::Gpu.report("exit");
                return el.exit();
            };
            self.window = Some(Arc::new(window));
        }
        let window = self.window.as_ref().unwrap().clone();
        #[cfg(target_os = "android")]
        android::attach(&window);
        #[cfg(any(target_os = "ios", target_os = "android"))]
        if self.scene.revision == 0 {
            access::attach(self.tx.clone(), &window);
        }
        #[cfg(any(target_os = "ios", target_os = "android"))]
        navigation::attach(self.tx.clone());
        self.resize();
        if self.profile.is_some() {
            println!("window_us={}", self.start.elapsed().as_micros())
        }
        let open = |fallback| {
            pollster::block_on(Gpu::new(
                window.clone(),
                physical(&window),
                self.font.clone(),
                self.images.clone(),
                fallback,
            ))
        };
        self.gpu = match open(false).or_else(|_| {
            Fault::Gpu.report("fallback-adapter");
            open(true)
        }) {
            Ok(gpu) => Some(gpu),
            Err(_) => {
                Fault::Gpu.report("exit");
                return el.exit();
            }
        };
        if let Some(profile) = &self.profile {
            self.gpu.as_mut().unwrap().core.reuse = profile.reuse();
            println!("device_us={}", self.start.elapsed().as_micros())
        }
        window.request_redraw()
    }
    fn suspended(&mut self, _: &ActiveEventLoop) {
        #[cfg(target_os = "android")]
        self.release_frame.clear();
        let _ = self.tx.send(Input::Pause);
        self.gpu = None;
        self.origin = None;
        self.velocity = 0.;
    }
    fn user_event(&mut self, el: &ActiveEventLoop, (event, ready): Commit) {
        if self.profile.is_some() && self.scene.revision == 0 {
            println!("received_us={}", self.start.elapsed().as_micros())
        }
        match event.and_then(|f| self.scene.apply(f).map_err(|_| Fault::Frame)) {
            Ok(()) => {
                if let (Some(profile), Some(ready)) = (&mut self.profile, ready) {
                    if self.scene.covers(self.offset) {
                        profile.covered(ready);
                    }
                }
                if self.editor.active() {
                    self.editor.reconcile(&self.scene);
                    if !self.editor.active() {
                        self.focus = None;
                        if let Some(w) = &self.window {
                            w.set_ime_allowed(false)
                        }
                    }
                }
                if self.offset > self.scene.content - self.safe.height() {
                    self.scroll(0.);
                }
                // The user may have reversed direction while the commit was
                // in flight, or a layout change may have moved the list.
                self.notify_scroll(true);
                self.redraw()
            }
            Err(fault) => {
                // Only a terminal worker error guarantees no further commits from
                // that generation. Never replay input or restart a failed boot.
                if matches!(fault, Fault::Script(_))
                    && self.scene.revision > 0
                    && self.gpu.is_some()
                {
                    if let Some(tx) = self.restart.take().and_then(|restart| restart()) {
                        fault.report("restart");
                        self.tx = tx;
                        self.scene = Scene::default();
                        self.desktop_focus(None, false);
                        self.pressed = None;
                        self.origin = None;
                        self.velocity = 0.;
                        self.offset = 0.;
                        self.last_notified = None;
                        self.safe = Rect::NOTHING;
                        #[cfg(any(target_os = "ios", target_os = "android"))]
                        {
                            mobile_fields::dismiss();
                            self.fields = mobile_fields::Fields::default();
                            access::detach();
                            access::attach(self.tx.clone(), self.window.as_ref().unwrap());
                            navigation::detach();
                            navigation::attach(self.tx.clone());
                        }
                        self.resize();
                        return;
                    }
                }
                fault.report("exit");
                el.exit()
            }
        }
    }
    fn window_event(&mut self, el: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::RedrawRequested => self.draw(el),
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => self.resize(),
            WindowEvent::CursorMoved { position: p, .. } => {
                self.move_to(pos2(p.x as f32 / self.scale, p.y as f32 / self.scale))
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state,
                ..
            } => {
                if state == ElementState::Pressed {
                    self.down()
                } else {
                    self.up(false)
                }
            }
            WindowEvent::MouseWheel { delta, .. } => {
                self.velocity = 0.;
                self.scroll(match delta {
                    MouseScrollDelta::LineDelta(_, y) => -y * 42.,
                    MouseScrollDelta::PixelDelta(p) => -p.y as f32 / self.scale,
                });
            }
            WindowEvent::Touch(t) => {
                let pos = pos2(
                    t.location.x as f32 / self.scale,
                    t.location.y as f32 / self.scale,
                );
                match t.phase {
                    TouchPhase::Started => {
                        self.pointer = pos;
                        self.down()
                    }
                    TouchPhase::Moved => self.move_to(pos),
                    TouchPhase::Ended => {
                        self.pointer = pos;
                        self.up(false)
                    }
                    TouchPhase::Cancelled => self.up(true),
                }
            }
            WindowEvent::ModifiersChanged(modifiers) => self.modifiers = modifiers.state(),
            WindowEvent::Ime(ime) if self.editor.active() => {
                use winit::event::Ime;
                match ime {
                    Ime::Preedit(text, cursor) => self.editor.preedit(text, cursor),
                    Ime::Commit(value) => self.editor.insert(&value, &self.tx),
                    Ime::Disabled => self.editor.preedit(String::new(), None),
                    _ => {}
                }
                self.redraw()
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                #[cfg(target_os = "android")]
                if mobile_fields::focused() != 0 {
                    use winit::keyboard::{KeyCode, PhysicalKey};
                    // KeyCharacterMap can report Enter as a Unicode newline.
                    if event.logical_key == Key::Named(NamedKey::Enter)
                        || matches!(
                            event.physical_key,
                            PhysicalKey::Code(KeyCode::Enter | KeyCode::NumpadEnter)
                        )
                        || matches!(event.text.as_deref(), Some("\n" | "\r"))
                    {
                        android::publish_fields("submit");
                    }
                    return;
                }
                if self.editor.active() && event.logical_key != Key::Named(NamedKey::Tab) {
                    if event.logical_key == Key::Named(NamedKey::Escape) {
                        self.desktop_focus(None, false)
                    } else {
                        self.editor.key(
                            &event.logical_key,
                            event.text.as_deref(),
                            self.modifiers,
                            &self.tx,
                        )
                    }
                    self.redraw();
                    return;
                }
                if let Key::Named(key) = event.logical_key {
                    match key {
                        // Android also forwards the NDK key to the Activity's back dispatcher.
                        // Only the latter knows whether the IME consumed this press.
                        #[cfg(not(target_os = "android"))]
                        NamedKey::Escape | NamedKey::BrowserBack if !event.repeat => {
                            let _ = self.tx.send(Input::Back);
                        }
                        NamedKey::Tab => self.focus_next(),
                        NamedKey::Enter | NamedKey::Space => {
                            if let Some(id) = self.focus {
                                let _ = self.tx.send(Input::Press(id));
                            }
                        }
                        NamedKey::ArrowDown => self.scroll(48.),
                        NamedKey::ArrowUp => self.scroll(-48.),
                        NamedKey::PageDown => self.scroll(self.safe.height()),
                        NamedKey::PageUp => self.scroll(-self.safe.height()),
                        NamedKey::Home => self.scroll(-self.offset),
                        NamedKey::End => self.scroll(self.scene.content),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    fn exiting(&mut self, _: &ActiveEventLoop) {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        access::detach();
        #[cfg(any(target_os = "ios", target_os = "android"))]
        navigation::detach();
        let _ = self.tx.send(Input::Close);
    }
}

fn run(
    event_loop: EventLoop<Commit>,
    load: impl Fn() -> Option<Vec<u8>> + 'static,
    font: Option<Vec<u8>>,
    data: Option<PathBuf>,
    images: images::Source,
) {
    if diagnostics::RELEASE.is_some() {
        std::panic::set_hook(Box::new(|_| Fault::Panic.report("abort")));
    }
    let start = Instant::now();
    let proxy = event_loop.create_proxy();
    let profile = Profile::requested(data.as_deref());
    let timed = profile.is_some();
    let data = if profile.is_some() { None } else { data };
    let spawn = move || {
        let proxy = proxy.clone();
        Some(worker::start(load()?, data.clone(), move |frame| {
            let _ = proxy.send_event((frame, timed.then(Instant::now)));
        }))
    };
    let Some(tx) = spawn() else {
        Fault::Script(None).report("exit");
        return;
    };
    let mut app = Host {
        editor: editor::Editor::default(),
        modifiers: winit::keyboard::ModifiersState::empty(),
        #[cfg(any(target_os = "android", target_os = "ios"))]
        fields: mobile_fields::Fields::default(),
        images,
        profile,
        start,
        window: None,
        gpu: None,
        font: font.and_then(|bytes| match ab_glyph::FontArc::try_from_vec(bytes) {
            Ok(face) => Some(face),
            Err(_) => {
                eprintln!("Sinex: invalid fallback font");
                None
            }
        }),
        tx,
        restart: (!timed).then(|| Box::new(spawn) as Restart),
        scene: Scene::default(),
        scale: 1.,
        safe: Rect::NOTHING,
        first: false,
        offset: 0.,
        last_notified: None,
        velocity: 0.,
        last_sample: start,
        pointer: Pos2::ZERO,
        origin: None,
        dragging: false,
        pressed: None,
        #[cfg(target_os = "android")]
        release_frame: release_frame::ReleaseFrame::default(),
        focus: None,
    };
    event_loop.run_app(&mut app).expect("Sinex event loop");
}

#[cfg(not(target_os = "android"))]
pub fn launch(path: &Path) {
    let font = std::fs::read(path.with_file_name("fallback.ttf")).ok();
    let event_loop = EventLoop::<Commit>::with_user_event()
        .build()
        .expect("event loop");
    let dir = path.with_file_name("sinex-assets");
    let images: images::Source =
        Arc::new(move |key| std::fs::read(dir.join(format!("{key}.png"))).ok());
    let data = storage::directory(path);
    let path = path.to_owned();
    run(
        event_loop,
        move || std::fs::read(&path).ok(),
        font,
        data,
        images,
    )
}

#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn sinex_main() {
    launch(&std::env::current_exe().unwrap().with_file_name("app.js"))
}

#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(app: winit::platform::android::activity::AndroidApp) {
    use std::io::Read;
    use winit::platform::android::EventLoopBuilderExtAndroid;
    let manager = app.asset_manager();
    let read = move |name: &std::ffi::CStr| {
        let mut asset = manager.open(name)?;
        let mut bytes = vec![0; asset.length()];
        asset.read_exact(&mut bytes).ok()?;
        Some(bytes)
    };
    let font = read(c"fallback.ttf");
    let data = app.internal_data_path().map(|p| p.join("sinex-v1"));
    android::editors(Some(app.clone()));
    let manager = app.asset_manager();
    let event_loop = EventLoop::<Commit>::with_user_event()
        .with_android_app(app)
        .build()
        .expect("event loop");
    let images: images::Source = Arc::new(move |key| {
        let name = std::ffi::CString::new(format!("sinex-assets/{key}.png")).ok()?;
        let mut asset = manager.open(&name)?;
        let mut bytes = vec![0; asset.length()];
        asset.read_exact(&mut bytes).ok()?;
        Some(bytes)
    });
    run(event_loop, move || read(c"app.js"), font, data, images);
    android::editors(None);
}

/// Exercise effects, deferred work and async capabilities in a real JS engine.
/// No window, app preferences, or display server are required.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn probe_until(path: &Path, label: &str, count: usize) {
    let (send, frames) = channel();
    let tx = worker::start(std::fs::read(path).expect("script"), None, move |frame| {
        let _ = send.send(frame);
    });
    let mut scene = Scene::default();
    let deadline = Instant::now() + Duration::from_secs(12);
    tx.send(Input::Resize(390., 844., 3.)).unwrap();
    loop {
        let wait = deadline.saturating_duration_since(Instant::now());
        assert!(!wait.is_zero(), "probe timed out");
        let frame = frames
            .recv_timeout(wait)
            .expect("expected label did not appear")
            .expect("valid asynchronous frame");
        scene.apply(frame).unwrap();
        let matches = scene
            .nodes
            .values()
            .filter(|n| n.text == label || n.label == label)
            .count();
        if matches >= count {
            println!("matched={matches} commits={}", scene.revision);
            break;
        }
    }
    let _ = tx.send(Input::Close);
}

/// Headless release-build measurement of the actual embedded engine and transaction boundary.
pub fn probe(path: &Path, press: Option<&str>, rounds: usize, window: bool) {
    let script = std::fs::read(path).expect("script");
    let (send, frames) = channel();
    let start = Instant::now();
    let tx = worker::start(script, None, move |result| {
        let _ = send.send(result);
    });
    let mut scene = Scene::default();
    tx.send(Input::Resize(390., 844., 3.)).unwrap();
    let next = || {
        frames
            .recv_timeout(Duration::from_secs(5))
            .expect("React commit timed out")
            .expect("valid frame")
    };
    scene.apply(next()).unwrap();
    println!(
        "initial_us={} nodes={}",
        start.elapsed().as_micros(),
        scene.order.len()
    );
    for id in &scene.order {
        let n = &scene.nodes[id];
        if n.interactive() {
            println!(
                "{}: {} {:?}",
                n.id,
                if n.label.is_empty() {
                    &n.text
                } else {
                    &n.label
                },
                n.rect
            )
        }
    }
    if let Some(label) = press {
        let id = scene
            .nodes
            .values()
            .find(|node| (node.label == label || node.text == label) && node.interactive())
            .expect("press target")
            .id;
        let mut samples = Vec::new();
        let mut changes = 0;
        let mut peak = 0;
        if window {
            tx.send(Input::Press(id)).unwrap();
            scene.apply(next()).unwrap();
        }
        for i in 0..rounds {
            // Studio list: 52 logical units per row with a 12-row prefetch block.
            let input = if window {
                Input::Scroll(160.0 + 624.0 * (i + 1) as f32)
            } else {
                Input::Press(id)
            };
            let now = Instant::now();
            tx.send(input).unwrap();
            let frame = next();
            changes += frame.updates();
            scene.apply(frame).unwrap();
            samples.push(now.elapsed().as_micros());
            peak = peak.max(scene.order.len());
        }
        samples.sort_unstable();
        println!(
            "{}={} p50_us={} p95_us={} p99_us={} peak_nodes={} changed={}",
            if window { "blocks" } else { "presses" },
            rounds,
            samples[rounds / 2],
            samples[rounds * 95 / 100],
            samples[rounds * 99 / 100],
            peak,
            changes
        )
    }
    let _ = tx.send(Input::Close);
}
