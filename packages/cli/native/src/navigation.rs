//! Single-window mobile entry points. UIKit and Android may deliver a URL
//! before winit has created the surface. The newest launch URL wins.
use crate::worker::Input;
use std::sync::{mpsc::Sender, Mutex};

struct Bridge {
    tx: Option<Sender<Input>>,
    launch: Option<String>,
    can_back: bool,
}
static HOST: Mutex<Bridge> = Mutex::new(Bridge {
    tx: None,
    launch: None,
    can_back: false,
});

pub fn attach(tx: Sender<Input>) {
    let mut host = HOST.lock().unwrap();
    if let Some(url) = host.launch.take() {
        let _ = tx.send(Input::Link(url));
    }
    host.tx = Some(tx);
}

pub fn detach() {
    let mut host = HOST.lock().unwrap();
    host.tx = None;
    host.can_back = false;
}

pub fn set_can_back(value: bool) {
    HOST.lock().unwrap().can_back = value;
}

pub fn link(url: String) {
    let mut host = HOST.lock().unwrap();
    if let Some(tx) = &host.tx {
        let _ = tx.send(Input::Link(url));
    } else {
        host.launch = Some(url);
    }
}

#[no_mangle]
pub extern "C" fn sinex_back() -> bool {
    let host = HOST.lock().unwrap();
    host.can_back
        && host
            .tx
            .as_ref()
            .is_some_and(|tx| tx.send(Input::Back).is_ok())
}

#[cfg(target_os = "ios")]
#[no_mangle]
extern "C" fn sinex_can_back() -> bool {
    HOST.lock().unwrap().can_back
}

#[cfg(target_os = "ios")]
#[no_mangle]
unsafe extern "C" fn sinex_link(url: *const std::ffi::c_char) {
    if !url.is_null() {
        // SAFETY: UIKit lends NSURL.absoluteString.UTF8String for this call.
        if let Ok(value) = unsafe { std::ffi::CStr::from_ptr(url) }.to_str() {
            link(value.to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launch_before_attach_warm_reentry_and_root_back() {
        let (tx, rx) = std::sync::mpsc::channel();
        link("demo://app/b".into());
        attach(tx);
        assert!(!sinex_back());
        set_can_back(true);
        link("demo://app/c".into());
        assert!(sinex_back());
        detach();
        assert!(!sinex_back());
        assert!(matches!(rx.recv(), Ok(Input::Link(s)) if s == "demo://app/b"));
        assert!(matches!(rx.recv(), Ok(Input::Link(s)) if s == "demo://app/c"));
        assert!(matches!(rx.recv(), Ok(Input::Back)));
        assert!(rx.recv().is_err());
    }
}
