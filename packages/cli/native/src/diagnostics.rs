use std::sync::OnceLock;

pub(crate) const RELEASE: Option<&str> = option_env!("SINEX_RELEASE_ID");
static HOOK: OnceLock<fn(&str)> = OnceLock::new();

/// Register a process-wide sink for redacted JSON events. The sink must not panic.
pub fn set_error_hook(hook: fn(&str)) -> bool {
    HOOK.set(hook).is_ok()
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum Fault {
    Script(Option<(u32, u32)>),
    Frame,
    Gpu,
    Memory,
    Microtask,
    Panic,
}

impl Fault {
    pub(crate) fn script(stack: &str) -> Self {
        // Only numeric source coordinates may leave the engine. Never forward
        // exception messages, function names, source URLs or arbitrary stack text.
        Self::Script(stack.lines().find_map(|frame| {
            let mut fields = frame.trim_end_matches(')').rsplit(':');
            let column = fields.next()?.parse().ok()?;
            let line = fields.next()?.parse().ok()?;
            Some((line, column))
        }))
    }

    pub(crate) fn report(self, action: &'static str) {
        let kind = match self {
            Self::Script(_) => "script",
            Self::Frame => "frame",
            Self::Gpu => "gpu",
            Self::Memory => "memory",
            Self::Microtask => "microtask",
            Self::Panic => "panic",
        };
        let mut event = serde_json::json!({
            "release": RELEASE, "platform": std::env::consts::OS,
            "kind": kind, "action": action,
        });
        if let Self::Script(Some((line, column))) = self {
            event["line"] = line.into();
            event["column"] = column.into();
        }
        let message = event.to_string();
        if let Some(hook) = HOOK.get() {
            hook(&message);
        } else {
            eprintln!("Sinex fault {message}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::worker;
    use std::{sync::mpsc::channel, time::Duration};

    #[test]
    fn uncaught_exception_exposes_only_coordinates() {
        let (tx, rx) = channel();
        let _worker = worker::start(b"\nthrow Error('private text')".to_vec(), None, move |f| {
            tx.send(f).unwrap();
        });
        let failure = rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap()
            .err()
            .unwrap();
        assert!(
            matches!(failure, Fault::Script(Some((2, _)))),
            "{failure:?}"
        );
        assert!(matches!(Fault::script("private"), Fault::Script(None)));
    }
}
