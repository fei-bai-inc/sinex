use crate::{diagnostics::Fault, scene::Frame, storage};
use rquickjs::{ArrayBuffer, CatchResultExt, Context, Function, Runtime};
use std::path::PathBuf;
use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant},
};

#[derive(Debug)]
pub enum Input {
    Resize(f32, f32, f32),
    Press(u32),
    Edit(u32, String, u32),
    Submit(u32),
    Scroll(f32),
    Back,
    Link(String),
    Pause,
    Resume,
    Reply(u32, bool, Option<String>),
    Close,
}

pub fn start(
    script: Vec<u8>,
    data: Option<PathBuf>,
    send: impl Fn(Result<Frame, Fault>) + Send + 'static,
) -> Sender<Input> {
    let (tx, rx) = mpsc::channel();
    let events = tx.clone();
    thread::Builder::new()
        .name("sinex-react".into())
        .stack_size(8 << 20)
        .spawn(move || {
            let start = Instant::now();
            let send = std::rc::Rc::new(send);
            let Ok(runtime) = Runtime::new() else {
                return send(Err(Fault::Script(None)));
            };
            runtime.set_max_stack_size(4 << 20);
            runtime.set_memory_limit(192 << 20);
            let Ok(context) = Context::full(&runtime) else {
                return send(Err(Fault::Script(None)));
            };
            context.with(|ctx| {
                let result = (|| -> rquickjs::Result<()> {
                    let globals = ctx.globals();
                    globals.set("__sxPlatform", std::env::consts::OS)?;
                    #[cfg(any(target_os = "ios", target_os = "android"))]
                    globals.set(
                        "__sxCanBack",
                        Function::new(ctx.clone(), crate::navigation::set_can_back)?,
                    )?;
                    globals.set(
                        "__sxNow",
                        Function::new(ctx.clone(), move || start.elapsed().as_secs_f64() * 1000.)?,
                    )?;
                    globals.set(
                        "__sxLog",
                        Function::new(ctx.clone(), |s: String| {
                            if crate::diagnostics::RELEASE.is_none() {
                                eprintln!("Sinex JS: {s}")
                            }
                        })?,
                    )?;
                    let send = send.clone();
                    globals.set(
                        "__sxSend",
                        Function::new(
                            ctx.clone(),
                            move |buffer: ArrayBuffer<'_>, len: rquickjs::function::Opt<usize>| {
                                // SAFETY: no calls into JS or reentry while the borrowed slice is decoded.
                                let frame = unsafe { buffer.as_bytes() }
                                    .ok_or("detached buffer")
                                    .and_then(|bytes| {
                                        bytes
                                            .get(..len.0.unwrap_or(bytes.len()))
                                            .ok_or("invalid packet length")
                                    })
                                    .and_then(Frame::decode);
                                send(frame.map_err(|_| Fault::Frame));
                            },
                        )?,
                    )?;
                    #[cfg(feature = "http")]
                    crate::http::install(&ctx, events.clone())?;
                    if let Some(root) = data {
                        let store = std::cell::OnceCell::new();
                        globals.set(
                            "__sxStorage",
                            Function::new(
                                ctx.clone(),
                                move |id: u32, method: String, key: String, value: String| {
                                    let tx = store.get_or_init(|| {
                                        storage::start(root.clone(), events.clone())
                                    });
                                    if tx
                                        .try_send(storage::Request {
                                            id,
                                            method,
                                            key,
                                            value,
                                        })
                                        .is_err()
                                    {
                                        let _ = events.send(Input::Reply(
                                            id,
                                            false,
                                            Some("storage queue busy".to_owned()),
                                        ));
                                    }
                                },
                            )?,
                        )?;
                    }
                    ctx.eval::<(), _>(include_str!("bootstrap.js"))?;
                    ctx.eval::<(), _>(script)?;
                    let event: Function = globals.get("__sxEvent")?;
                    let tick: Function = globals.get("__sxTick")?;
                    let wait: Function = globals.get("__sxWait")?;
                    pump(&rx, &ctx, event, tick, wait)
                })()
                .catch(&ctx);
                if let Err(error) = result {
                    let stack = match error {
                        rquickjs::CaughtError::Exception(e) => e.stack(),
                        _ => None,
                    };
                    send(Err(Fault::script(stack.as_deref().unwrap_or_default())))
                }
            })
        })
        .expect("React worker");
    tx
}

#[cfg(target_os = "ios")]
struct Interaction(*mut std::ffi::c_void);

#[cfg(target_os = "ios")]
impl Interaction {
    fn begin() -> Self {
        extern "C" {
            fn sinex_begin_interaction() -> *mut std::ffi::c_void;
        }
        // SAFETY: this token belongs only to the current React thread.
        Self(unsafe { sinex_begin_interaction() })
    }
}

#[cfg(target_os = "ios")]
impl Drop for Interaction {
    fn drop(&mut self) {
        extern "C" {
            fn sinex_end_interaction(token: *mut std::ffi::c_void);
        }
        // SAFETY: every token, including a failed null token, ends once.
        unsafe { sinex_end_interaction(self.0) };
    }
}

fn pump<'js>(
    rx: &Receiver<Input>,
    ctx: &rquickjs::Ctx<'js>,
    event: Function<'js>,
    tick: Function<'js>,
    wait: Function<'js>,
) -> rquickjs::Result<()> {
    let mut backlog = std::collections::VecDeque::new();
    let mut paused = false;
    loop {
        if paused {
            match rx.recv() {
                Ok(Input::Resume) => paused = false,
                Ok(Input::Close) | Err(_) => {
                    event.call::<_, ()>(("close",))?;
                    break;
                }
                // Hardware input captured while suspended has no current target.
                Ok(
                    Input::Pause
                    | Input::Press(_)
                    | Input::Edit(..)
                    | Input::Submit(_)
                    | Input::Back,
                ) => (),
                Ok(next @ (Input::Resize(..) | Input::Scroll(_) | Input::Link(_))) => {
                    backlog
                        .retain(|old| std::mem::discriminant(old) != std::mem::discriminant(&next));
                    backlog.push_back(next);
                }
                Ok(other) => backlog.push_back(other),
            }
            continue;
        }
        tick.call::<_, ()>(())?;
        if ctx.drain_jobs().is_err() {
            Fault::Microtask.report("continue");
        }
        let delay: f64 = wait.call(())?;
        let mut input = if let Some(next) = backlog.pop_front() {
            next
        } else if delay < 0.0 {
            match rx.recv() {
                Ok(input) => input,
                Err(_) => break,
            }
        } else {
            match rx.recv_timeout(Duration::from_millis(delay as u64)) {
                Ok(input) => input,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            }
        };
        // Coalesce contiguous high-rate events. Never move input across a press or reply.
        while matches!(input, Input::Scroll(_) | Input::Resize(..)) {
            let Some(next) = backlog.pop_front().or_else(|| rx.try_recv().ok()) else {
                break;
            };
            if std::mem::discriminant(&input) != std::mem::discriminant(&next) {
                backlog.push_front(next);
                break;
            }
            input = next;
        }
        #[cfg(target_os = "ios")]
        let _interaction = matches!(
            input,
            Input::Scroll(_) | Input::Press(_) | Input::Edit(..) | Input::Submit(_)
        )
        .then(Interaction::begin);
        match input {
            Input::Pause => paused = true,
            Input::Resume => (),
            Input::Reply(id, ok, data) => {
                let reply: Function = ctx.globals().get("__sxReply")?;
                // Option::None converts to undefined, but a missing preference is JS null.
                match data {
                    Some(value) => reply.call::<_, ()>((id, ok, value))?,
                    None => reply.call::<_, ()>((id, ok, rquickjs::Null))?,
                }
            }
            Input::Resize(w, h, dpr) => event.call::<_, ()>(("size", w, h, dpr))?,
            Input::Back => event.call::<_, ()>(("back",))?,
            Input::Link(url) => {
                let link: Function = ctx.globals().get("__sxLink")?;
                link.call::<_, ()>((url,))?;
            }
            Input::Press(id) => event.call::<_, ()>(("press", id))?,
            Input::Edit(id, text, sequence) => {
                let edit: Function = ctx.globals().get("__sxInput")?;
                edit.call::<_, ()>((id, text, sequence))?;
            }
            Input::Submit(id) => event.call::<_, ()>(("submit", id))?,
            Input::Scroll(y) => event.call::<_, ()>(("scroll", y))?,
            Input::Close => {
                event.call::<_, ()>(("close",))?;
                break;
            }
        }
    }
    Ok(())
}
