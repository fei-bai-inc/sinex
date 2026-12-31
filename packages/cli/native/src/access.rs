//! A sparse mirror of labelled controls. OS accessibility clients pull a snapshot only on demand.
use crate::{scene::Frame, worker::Input};
use epaint::{vec2, Rect};
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicI32, Ordering},
        mpsc::Sender,
        Arc, Mutex, OnceLock, Weak,
    },
};
use winit::window::Window;

struct Entry {
    label: String,
    flags: u32,
    rect: Rect,
}
struct Tree {
    generation: u32,
    order: Vec<u32>,
    nodes: HashMap<u32, Entry>,
    safe: Rect,
    scale: f32,
    offset: f32,
    content: f32,
    tx: Sender<Input>,
    window: Weak<Window>,
}
impl Tree {
    fn bump(&mut self) {
        self.generation = self.generation.wrapping_add(1).max(1)
    }
    fn commit(&mut self, frame: &Frame) {
        if let Some(order) = &frame.order {
            self.order.clone_from(order)
        }
        for id in &frame.removed {
            self.nodes.remove(id);
        }
        for n in &frame.changed {
            let label = if n.label.is_empty() && n.flags & 128 == 0 {
                &n.text
            } else {
                &n.label
            };
            if label.is_empty() || n.flags & (1 << 26) != 0 || n.field.is_some() {
                self.nodes.remove(&n.id);
            } else {
                self.nodes.insert(
                    n.id,
                    Entry {
                        label: label.clone(),
                        flags: n.flags & 255,
                        rect: n.rect,
                    },
                );
            }
        }
        self.content = frame.content;
        self.bump()
    }
    fn snapshot(&self, previous: u32) -> Option<String> {
        if self.generation == previous || !self.safe.is_positive() {
            return None;
        }
        let shift = self.safe.min.to_vec2() - vec2(0., self.offset);
        let nodes: Vec<_> = self
            .order
            .iter()
            .filter_map(|id| {
                let n = self.nodes.get(id)?;
                let r = n.rect.translate(shift).intersect(self.safe);
                if !r.is_positive() {
                    return None;
                }
                Some(json!([
                    id,
                    n.flags,
                    n.label,
                    r.min.x * self.scale,
                    r.min.y * self.scale,
                    r.max.x * self.scale,
                    r.max.y * self.scale
                ]))
            })
            .collect();
        Some(
            json!({"revision":self.generation,"nodes":nodes,
           "up":self.offset>0.,"down":self.offset+self.safe.height()<self.content})
            .to_string(),
        )
    }
}
static TREE: OnceLock<Mutex<Option<Tree>>> = OnceLock::new();
static PAGE: AtomicI32 = AtomicI32::new(0);
fn with_tree<T>(f: impl FnOnce(&mut Tree) -> T) -> Option<T> {
    TREE.get()?.lock().ok()?.as_mut().map(f)
}

pub fn attach(tx: Sender<Input>, window: &Arc<Window>) {
    let mut state = TREE.get_or_init(|| Mutex::new(None)).lock().unwrap();
    *state = Some(Tree {
        generation: 1,
        order: vec![],
        nodes: HashMap::new(),
        safe: Rect::NOTHING,
        scale: 1.,
        offset: 0.,
        content: 0.,
        tx,
        window: Arc::downgrade(window),
    });
    drop(state);
    #[cfg(target_os = "ios")]
    {
        use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
        extern "C" {
            fn sinex_attach_accessibility(view: *mut std::ffi::c_void);
        }
        if let RawWindowHandle::UiKit(handle) = window.window_handle().unwrap().as_raw() {
            // SAFETY: the native UIView lives as long as the window, and this runs on the main thread.
            unsafe { sinex_attach_accessibility(handle.ui_view.as_ptr()) }
        }
    }
}
pub fn detach() {
    if let Some(tree) = TREE.get() {
        *tree.lock().unwrap() = None
    }
    PAGE.store(0, Ordering::Relaxed);
    crate::mobile_fields::focus(0);
}
pub fn input(event: Input) {
    with_tree(|s| {
        let _ = s.tx.send(event);
    });
}
pub fn redraw() {
    if let Some(window) = with_tree(|s| s.window.upgrade()).flatten() {
        window.request_redraw()
    }
}
pub fn commit(frame: &Frame) {
    with_tree(|s| s.commit(frame));
}
pub fn viewport(safe: Rect, scale: f32, offset: f32) {
    let scale = if cfg!(target_os = "android") {
        scale
    } else {
        1.
    };
    with_tree(|s| {
        if s.safe != safe || s.scale != scale || s.offset != offset {
            s.safe = safe;
            s.scale = scale;
            s.offset = offset;
            s.bump()
        }
    });
}
pub fn page() -> i32 {
    PAGE.swap(0, Ordering::Relaxed)
}
pub fn snapshot(previous: u32) -> Option<String> {
    with_tree(|s| s.snapshot(previous)).flatten()
}
pub fn activate(id: i32) -> bool {
    with_tree(|s| {
        if id > 0 {
            return s
                .nodes
                .get(&(id as u32))
                .is_some_and(|n| n.flags & 48 != 0 && n.flags & 8 == 0)
                && s.tx.send(Input::Press(id as u32)).is_ok();
        }
        if let Some(window) = s.window.upgrade() {
            let direction = match id {
                -1 if s.offset > 0. => -1,
                -2 if s.offset + s.safe.height() < s.content => 1,
                _ => return false,
            };
            PAGE.store(direction, Ordering::Relaxed);
            window.request_redraw();
            return true;
        }
        false
    })
    .unwrap_or(false)
}

#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_access_snapshot(previous: u32) -> *mut std::ffi::c_char {
    snapshot(previous)
        .and_then(|s| std::ffi::CString::new(s).ok())
        .map_or(std::ptr::null_mut(), std::ffi::CString::into_raw)
}
#[cfg(target_os = "ios")]
#[no_mangle]
unsafe extern "C" fn sinex_access_free(ptr: *mut std::ffi::c_char) {
    // SAFETY: only the pointer returned by sinex_access_snapshot is passed back, exactly once.
    if !ptr.is_null() {
        drop(unsafe { std::ffi::CString::from_raw(ptr) })
    }
}
#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_access_activate(id: i32) -> bool {
    activate(id)
}
