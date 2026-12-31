//! Optional text API transport. A small, lazily started pool shares one HTTP
//! agent. Queueing, parsing, TLS and response bodies stay off the render thread.
use crate::worker::Input;
use rquickjs::{Ctx, Function};
use serde::Deserialize;
use std::{
    cell::OnceCell,
    collections::{BTreeMap, HashSet},
    rc::Rc,
    sync::{
        mpsc::{self, Sender, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use ureq::{http::Request, Agent, RequestExt};

const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestData {
    url: String,
    method: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    body: Option<String>,
}

struct Job {
    id: u32,
    json: String,
    timeout_ms: u32,
}

fn request(agent: &Agent, job: &Job) -> Result<String, &'static str> {
    let data: RequestData = serde_json::from_str(&job.json).map_err(|_| "invalid HTTP request")?;
    let method = data.method.as_deref().unwrap_or("GET");
    if !(data.url.starts_with("https://") || data.url.starts_with("http://"))
        || data.url.len() > 8192
        || data.headers.len() > 64
        || !matches!(method, "GET" | "POST" | "PUT" | "PATCH" | "DELETE")
        || data
            .body
            .as_ref()
            .is_some_and(|s| method == "GET" || s.len() > MAX_BODY)
    {
        return Err("invalid HTTP parameters");
    }
    let mut builder = Request::builder().method(method).uri(&data.url);
    for (header, value) in data.headers {
        if header.len() > 128
            || value.len() > 8192
            || matches!(
                header.to_ascii_lowercase().as_str(),
                "content-length" | "transfer-encoding" | "upgrade" | "connection" | "host"
            )
        {
            return Err("invalid HTTP header");
        }
        builder = builder.header(header, value);
    }
    let timeout = Duration::from_millis(u64::from(job.timeout_ms.clamp(1, 120000)));
    let mut response = if let Some(body) = data.body {
        builder
            .body(body)
            .map_err(|_| "invalid HTTP request")?
            .with_agent(agent)
            .configure()
            .timeout_global(Some(timeout))
            .run()
    } else {
        builder
            .body(())
            .map_err(|_| "invalid HTTP request")?
            .with_agent(agent)
            .configure()
            .timeout_global(Some(timeout))
            .run()
    }
    .map_err(|error| match error {
        ureq::Error::Timeout(_) => "HTTP_TIMEOUT",
        _ => "HTTP transport failed",
    })?;
    let mut headers = BTreeMap::new();
    for (name, value) in response.headers() {
        if !matches!(name.as_str(), "set-cookie" | "set-cookie2") {
            if let Ok(text) = value.to_str() {
                headers.insert(name.to_string(), text.to_owned());
            }
        }
    }
    let bytes = response
        .body_mut()
        .with_config()
        .limit(MAX_BODY as u64)
        .read_to_vec()
        .map_err(|_| "HTTP body unavailable or exceeds 2 MiB")?;
    let body = std::str::from_utf8(&bytes).map_err(|_| "expected UTF-8 HTTP response")?;
    Ok(
        serde_json::json!({"status":response.status().as_u16(),"headers":headers,"body":body})
            .to_string(),
    )
}

struct Pool {
    jobs: SyncSender<Job>,
    active: Arc<Mutex<HashSet<u32>>>,
}
impl Pool {
    fn start(events: Sender<Input>) -> Self {
        let agent = Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(true)
            .build()
            .new_agent();
        let (jobs, rx) = mpsc::sync_channel::<Job>(16);
        let queue = Arc::new(Mutex::new(rx));
        let active = Arc::new(Mutex::new(HashSet::new()));
        for i in 0..4 {
            let rx = queue.clone();
            let events = events.clone();
            let agent = agent.clone();
            let active = active.clone();
            thread::Builder::new()
                .name(format!("sinex-http-{i}"))
                .spawn(move || loop {
                    let job = rx.lock().unwrap().recv();
                    let Ok(job) = job else { break };
                    if !active.lock().unwrap().contains(&job.id) {
                        continue;
                    }
                    let reply = request(&agent, &job);
                    // A queued request can be skipped entirely. If a socket was
                    // already busy, let the bounded read finish and drop its reply.
                    if active.lock().unwrap().remove(&job.id) {
                        let ok = reply.is_ok();
                        let text = reply.unwrap_or_else(str::to_owned);
                        if events.send(Input::Reply(job.id, ok, Some(text))).is_err() {
                            break;
                        }
                    }
                })
                .expect("HTTP worker thread");
        }
        Self { jobs, active }
    }
    fn cancel(&self, id: u32) {
        self.active.lock().unwrap().remove(&id);
    }
}

pub fn install(ctx: &Ctx<'_>, events: Sender<Input>) -> rquickjs::Result<()> {
    let pool = Rc::new(OnceCell::<Pool>::new());
    let cancel = pool.clone();
    ctx.globals().set(
        "__sxCancelHttp",
        Function::new(ctx.clone(), move |id: u32| {
            if let Some(pool) = cancel.get() {
                pool.cancel(id)
            }
        })?,
    )?;
    ctx.globals().set(
        "__sxHttp",
        Function::new(
            ctx.clone(),
            move |id: u32, json: String, timeout_ms: u32| {
                let client = pool.get_or_init(|| Pool::start(events.clone()));
                client.active.lock().unwrap().insert(id);
                if client
                    .jobs
                    .try_send(Job {
                        id,
                        json,
                        timeout_ms,
                    })
                    .is_err()
                {
                    client.cancel(id);
                    let _ =
                        events.send(Input::Reply(id, false, Some("HTTP queue busy".to_owned())));
                }
            },
        )?,
    )
}
