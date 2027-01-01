use std::sync::{Mutex, Weak};
use winit::window::Window;

static SYSTEM: Mutex<([i32; 4], Weak<Window>)> = Mutex::new(([0; 4], Weak::new()));

#[no_mangle]
pub extern "system" fn Java_dev_sinex_MainActivity_setInsets(
    _env: *mut std::ffi::c_void,
    _class: *mut std::ffi::c_void,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
) {
    let mut system = SYSTEM.lock().unwrap();
    system.0 = [left, top, right, bottom];
    if let Some(window) = system.1.upgrade() {
        window.request_redraw()
    }
}

pub fn attach(window: &std::sync::Arc<Window>) {
    SYSTEM.lock().unwrap().1 = std::sync::Arc::downgrade(window)
}

pub fn insets() -> [i32; 4] {
    SYSTEM.lock().unwrap().0
}

// Only the OS accessibility client requests this string. Render transactions stay binary.
#[no_mangle]
unsafe extern "system" fn Java_dev_sinex_MainActivity_accessSnapshot(
    env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    previous: jni_sys::jint,
) -> jni_sys::jstring {
    let Some(json) = crate::access::snapshot(previous as u32) else {
        return std::ptr::null_mut();
    };
    let units: Vec<u16> = json.encode_utf16().collect();
    // SAFETY: Android passes the calling thread's JNIEnv. NewString copies the UTF-16 slice.
    unsafe { ((**env).NewString.unwrap())(env, units.as_ptr(), units.len() as i32) }
}
#[no_mangle]
extern "system" fn Java_dev_sinex_MainActivity_accessActivate(
    _env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    id: jni_sys::jint,
) -> jni_sys::jboolean {
    crate::access::activate(id) as jni_sys::jboolean
}

// The rendering thread also owns the AndroidApp. Never retain the Activity or
// a thread-local JNI environment beyond the lifetime of android_main.
use winit::platform::android::activity::AndroidApp;
thread_local! {
    static APP:std::cell::RefCell<Option<AndroidApp>>=const{std::cell::RefCell::new(None)};
}
pub fn editors(app: Option<AndroidApp>) {
    APP.with(|v| v.replace(app));
}

enum Update<'a> {
    Fields(&'a str),
    SystemBars(i32, bool),
}

pub fn system_bars(color: epaint::Color32, dark_icons: bool) {
    let argb = i32::from_be_bytes([255, color.r(), color.g(), color.b()]);
    notify(Update::SystemBars(argb, dark_icons));
}

pub fn publish_fields(json: &str) {
    notify(Update::Fields(json));
}

fn notify(update: Update<'_>) {
    use jni::{jni_sig, jni_str, objects::JObject, refs::Global, JValue, JavaVM};
    APP.with(|cell| {
        let app = cell.borrow();
        let Some(app) = app.as_ref() else { return };
        // SAFETY: activity and VM are owned by the live AndroidApp for this scope.
        let vm = unsafe { JavaVM::from_raw(app.vm_as_ptr().cast()) };
        let result = vm.attach_current_thread(|env| -> jni::errors::Result<()> {
            let raw = app.activity_as_ptr() as jni::sys::jobject;
            // SAFETY: only borrow this global reference. AndroidApp retains ownership.
            let activity = unsafe { env.as_cast_raw::<Global<JObject>>(&raw)? };
            match update {
                Update::Fields(json) => {
                    let text = env.new_string(json)?;
                    env.call_method(
                        activity,
                        jni_str!("sinexFields"),
                        jni_sig!("(Ljava/lang/String;)V"),
                        &[JValue::Object(&text)],
                    )?;
                }
                Update::SystemBars(color, dark) => {
                    env.call_method(
                        activity,
                        jni_str!("sinexSystemBars"),
                        jni_sig!("(IZ)V"),
                        &[JValue::Int(color), JValue::Bool(dark)],
                    )?;
                }
            }
            Ok(())
        });
        if let Err(e) = result {
            eprintln!("Sinex: could not update the Android activity: {e}")
        }
    })
}

#[no_mangle]
extern "system" fn Java_dev_sinex_MainActivity_editFocus(
    _env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    id: jni_sys::jint,
) {
    crate::mobile_fields::focus(id as u32)
}
#[no_mangle]
extern "system" fn Java_dev_sinex_MainActivity_editSubmit(
    _env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    id: jni_sys::jint,
) {
    crate::mobile_fields::submit(id as u32)
}
#[no_mangle]
unsafe extern "system" fn Java_dev_sinex_MainActivity_editChanged(
    env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    id: jni_sys::jint,
    sequence: jni_sys::jint,
    value: jni_sys::jstring,
) {
    if value.is_null() {
        return;
    }
    let text = unsafe { java_string(env, value) };
    crate::mobile_fields::change(id as u32, text, sequence as u32)
}

#[no_mangle]
unsafe extern "system" fn Java_dev_sinex_MainActivity_editPreview(
    env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    id: jni_sys::jint,
    value: jni_sys::jstring,
    a: i32,
    b: i32,
    start: i32,
    end: i32,
) {
    if value.is_null() {
        return;
    }
    let text = unsafe { java_string(env, value) };
    crate::mobile_fields::preview(crate::editor::Draft::from_utf16(
        id as u32, text, a, b, start, end,
    ))
}
unsafe fn java_string(env: *mut jni_sys::JNIEnv, value: jni_sys::jstring) -> String {
    // SAFETY: the native method receives a live Java String and this thread's valid JNIEnv.
    // UTF-16 preserves embedded NULs and supplementary characters across JNI.
    let length = unsafe { ((**env).GetStringLength.unwrap())(env, value) };
    let mut units = vec![0u16; length as usize];
    if length > 0 {
        unsafe { ((**env).GetStringRegion.unwrap())(env, value, 0, length, units.as_mut_ptr()) }
    }
    String::from_utf16_lossy(&units)
}

#[no_mangle]
extern "system" fn Java_dev_sinex_MainActivity_systemBack(
    _env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
) -> jni_sys::jboolean {
    crate::navigation::sinex_back() as jni_sys::jboolean
}

#[no_mangle]
unsafe extern "system" fn Java_dev_sinex_MainActivity_openLink(
    env: *mut jni_sys::JNIEnv,
    _class: jni_sys::jclass,
    url: jni_sys::jstring,
) {
    if !url.is_null() {
        // SAFETY: the current JNI frame owns the String until this call returns.
        crate::navigation::link(unsafe { java_string(env, url) });
    }
}
