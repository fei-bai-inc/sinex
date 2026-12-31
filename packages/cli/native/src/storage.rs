//! App-scoped string preferences. File I/O never runs on the window or React thread.
use crate::worker::Input;
use std::{
    fs,
    io::{self, ErrorKind, Write},
    path::{Path, PathBuf},
    sync::mpsc::{self, Sender, SyncSender},
    thread,
};

#[cfg(not(target_os = "android"))]
pub fn directory(bundle: &Path) -> Option<PathBuf> {
    use std::env::var_os;
    let id = fs::read_to_string(bundle.with_file_name("sinex.id")).ok()?;
    if id.is_empty()
        || id.len() > 155
        || !id.split('.').all(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
    {
        return None;
    }
    #[cfg(target_os = "windows")]
    let data = PathBuf::from(var_os("LOCALAPPDATA")?);
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    let data = PathBuf::from(var_os("HOME")?).join("Library/Application Support");
    #[cfg(not(any(target_os = "windows", target_os = "ios", target_os = "macos")))]
    let data = var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(data.join(id).join("sinex-v1"))
}

pub struct Request {
    pub id: u32,
    pub method: String,
    pub key: String,
    pub value: String,
}

impl Request {
    fn execute(&self, root: &Path) -> io::Result<Option<String>> {
        if self.key.is_empty()
            || self.key.len() > 128
            || !self
                .key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        {
            return Err(ErrorKind::InvalidInput.into());
        }
        // Encode the key to keep case significant and OS-reserved names out of file paths.
        let mut hex = String::with_capacity(self.key.len() * 2);
        for b in self.key.bytes() {
            use std::fmt::Write as _;
            write!(hex, "{b:02x}").unwrap();
        }
        let (prefix, suffix) = hex.split_at(hex.len().min(8));
        let dir = root.join(prefix);
        let path = dir.join(format!("k{suffix}"));
        match self.method.as_str() {
            "storage.get" => match fs::read_to_string(path) {
                Ok(s) => Ok(Some(s)),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                Err(e) => Err(e),
            },
            "storage.set" if self.value.encode_utf16().take(65537).count() <= 65536 => {
                fs::create_dir_all(&dir)?;
                let temp = dir.join(format!(".{}-{}.part", std::process::id(), self.id));
                let mut file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&temp)?;
                let result = file.write_all(self.value.as_bytes());
                drop(file);
                if let Err(e) = result.and_then(|()| fs::rename(&temp, path)) {
                    let _ = fs::remove_file(temp);
                    return Err(e);
                }
                Ok(None)
            }
            "storage.remove" => match fs::remove_file(path) {
                Ok(()) => Ok(None),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                Err(e) => Err(e),
            },
            _ => Err(ErrorKind::InvalidInput.into()),
        }
    }
}

pub fn start(root: PathBuf, events: Sender<Input>) -> SyncSender<Request> {
    let (tx, rx) = mpsc::sync_channel::<Request>(128);
    thread::Builder::new()
        .name("sinex-preferences".into())
        .spawn(move || {
            for request in rx {
                let message = match request.execute(&root) {
                    Ok(data) => Input::Reply(request.id, true, data),
                    Err(err) => Input::Reply(request.id, false, Some(err.kind().to_string())),
                };
                let _ = events.send(message);
            }
        })
        .expect("preferences worker");
    tx
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_and_scope() {
        let root = std::env::temp_dir().join(format!("sinex-store-test-{}", std::process::id()));
        let call = |method: &str, key: &str, value: &str| {
            Request {
                id: 1,
                method: method.into(),
                key: key.into(),
                value: value.into(),
            }
            .execute(&root)
        };
        assert_eq!(call("storage.get", "key", "").unwrap(), None);
        for value in ["", "你好", "💬"] {
            call("storage.set", "key", value).unwrap();
            assert_eq!(
                call("storage.get", "key", "").unwrap().as_deref(),
                Some(value)
            );
            assert_eq!(call("storage.get", "KEY", "").unwrap(), None);
        }
        for bad in ["", "../a", "a/b", "a:b", "x\n", &"y".repeat(129)] {
            assert!(call("storage.set", bad, "data").is_err());
        }
        assert!(call("storage.set", "key", &"a".repeat(65537)).is_err());
        call("storage.remove", "key", "").unwrap();
        call("storage.remove", "key", "").unwrap();
        assert_eq!(call("storage.get", "key", "").unwrap(), None);
        fs::remove_dir_all(root).unwrap()
    }
}
