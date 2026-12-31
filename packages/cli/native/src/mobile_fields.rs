//! Only visible text fields have a transparent system peer. The text service owns
//! selection, composing ranges and IME input. The GPU displays the draft without
//! waiting for a JS acknowledgement.
use crate::editor::Draft;
pub use crate::field_peers::Fields;
use crate::{access, worker::Input};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

static FOCUS: AtomicU32 = AtomicU32::new(0);
static DRAFT: Mutex<Option<Arc<Draft>>> = Mutex::new(None);
pub fn draft() -> Option<Arc<Draft>> {
    if focused() == 0 {
        return None;
    }
    DRAFT.lock().unwrap().clone()
}
pub fn preview(next: Draft) {
    if next.id == 0 || focused() != next.id {
        return;
    }
    let mut saved = DRAFT.lock().unwrap();
    if saved.as_deref() == Some(&next) {
        return;
    }
    *saved = Some(Arc::new(next));
    drop(saved);
    access::redraw()
}
pub fn focus(id: u32) {
    if FOCUS.swap(id, Ordering::AcqRel) != id {
        *DRAFT.lock().unwrap() = None;
        access::redraw()
    }
}
pub fn focused() -> u32 {
    FOCUS.load(Ordering::Acquire)
}
pub fn change(id: u32, text: String, sequence: u32) {
    if id != 0 && sequence > 0 {
        access::input(Input::Edit(id, text, sequence))
    }
}
pub fn submit(id: u32) {
    if id != 0 {
        access::input(Input::Submit(id))
    }
}

#[cfg(target_os = "android")]
pub fn dispatch(json: &str) {
    crate::android::publish_fields(json)
}
#[cfg(target_os = "ios")]
pub fn dispatch(json: &str) {
    extern "C" {
        fn sinex_set_fields(bytes: *const u8, length: usize);
    }
    // SAFETY: synchronously consumed by UIKit on winit's main thread.
    unsafe { sinex_set_fields(json.as_ptr(), json.len()) }
}

pub fn dismiss() {
    if focused() == 0 {
        return;
    }
    #[cfg(target_os = "android")]
    crate::android::publish_fields("");
    #[cfg(target_os = "ios")]
    {
        extern "C" {
            fn sinex_end_editing();
        }
        // SAFETY: invoked from a winit pointer event on the UIKit thread.
        unsafe { sinex_end_editing() }
    }
}

#[cfg(target_os = "ios")]
static KEYBOARD: AtomicU32 = AtomicU32::new(0);
#[cfg(target_os = "ios")]
pub fn keyboard() -> f32 {
    f32::from_bits(KEYBOARD.load(Ordering::Relaxed))
}
#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_keyboard(height: f32) {
    KEYBOARD.store(height.to_bits(), Ordering::Relaxed);
    access::redraw()
}
#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_edit_focus(id: u32) {
    focus(id)
}
#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_edit_submit(id: u32) {
    submit(id)
}
#[cfg(target_os = "ios")]
#[no_mangle]
unsafe extern "C" fn sinex_edit_change(id: u32, seq: u32, bytes: *const u8, length: usize) {
    change(id, unsafe { ios_string(bytes, length) }, seq)
}
#[cfg(target_os = "ios")]
#[no_mangle]
unsafe extern "C" fn sinex_edit_preview(
    id: u32,
    bytes: *const u8,
    length: usize,
    a: i32,
    b: i32,
    start: i32,
    end: i32,
) {
    let text = unsafe { ios_string(bytes, length) };
    preview(Draft::from_utf16(id, text, a, b, start, end))
}
#[cfg(target_os = "ios")]
unsafe fn ios_string(bytes: *const u8, length: usize) -> String {
    let text = if length == 0 {
        String::new()
    } else {
        if bytes.is_null() {
            return String::new();
        }
        // SAFETY: the Objective-C caller holds the NSData for the entire synchronous call.
        let data = unsafe { std::slice::from_raw_parts(bytes, length) };
        String::from_utf8_lossy(data).into_owned()
    };
    text
}
