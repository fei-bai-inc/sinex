//! Desktop probe for the same QuickJS worker and SX decoder as the mobile hosts.
//! Each input line names an action and an optional fence in the retained scene.
use crate::{
    scene::Scene,
    worker::{self, Input},
};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, BufRead, Write},
    path::Path,
    sync::mpsc::channel,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Action {
    Size {
        width: f32,
        height: f32,
        scale: f32,
    },
    Link {
        url: String,
    },
    Back,
    Pause,
    Resume,
    Press {
        label: String,
    },
    Edit {
        label: String,
        text: String,
        sequence: u32,
    },
    Scroll {
        y: f32,
    },
}

#[derive(Deserialize)]
struct Step {
    #[serde(flatten)]
    action: Action,
    until: Option<String>,
}

#[derive(Serialize)]
struct Row<'a> {
    id: u32,
    role: &'static str,
    text: &'a str,
    label: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    placeholder: Option<&'a str>,
    checked: bool,
    disabled: bool,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

fn snapshot(scene: &Scene, elapsed: Duration) -> io::Result<()> {
    let mut output = io::BufWriter::new(io::stdout().lock());
    write!(
        output,
        "{{\"us\":{},\"contentHeight\":{},\"nodes\":[",
        elapsed.as_micros(),
        scene.content
    )?;
    for (i, id) in scene.order.iter().enumerate() {
        let n = &scene.nodes[id];
        let role = if n.field.is_some() {
            "input"
        } else if n.flags & 16 != 0 {
            "button"
        } else if n.flags & 32 != 0 {
            "checkbox"
        } else if n.flags & 128 != 0 {
            "image"
        } else if n.text.is_empty() && n.flags & (1 << 30) == 0 {
            "view"
        } else {
            "text"
        };
        let text = if role == "image" { "" } else { &n.text };
        let label = if n.label.is_empty() && n.flags & (1 << 26) == 0 {
            text
        } else {
            &n.label
        };
        if i != 0 {
            output.write_all(b",")?;
        }
        serde_json::to_writer(
            &mut output,
            &Row {
                id: n.id,
                role,
                label,
                text,
                placeholder: n.field.as_ref().map(|f| f.placeholder.as_str()),
                checked: n.flags & 64 != 0,
                disabled: n.flags & 8 != 0,
                x: n.rect.min.x,
                y: n.rect.min.y,
                w: n.rect.width(),
                h: n.rect.height(),
            },
        )?;
    }
    writeln!(output, "]}}")?;
    output.flush()
}

pub fn probe_trace(path: &Path) {
    let (send, frames) = channel();
    let mut start = Instant::now();
    let tx = worker::start(
        std::fs::read(path).expect("script"),
        Some(path.with_extension("preferences")),
        move |result| {
            let _ = send.send(result);
        },
    );
    let mut scene = Scene::default();
    for line in io::stdin().lock().lines() {
        let step: Step = serde_json::from_str(&line.expect("read step")).expect("valid step");
        let target = |label: &str| {
            let mut matches = scene.nodes.values().filter(|node| {
                node.interactive()
                    && (node.label == label
                        || (node.label.is_empty()
                            && node.flags & (1 << 26) == 0
                            && node.text == label))
            });
            let id = matches.next().expect("active control").id;
            assert!(matches.next().is_none(), "ambiguous label {label}");
            id
        };
        let input = match step.action {
            Action::Size {
                width,
                height,
                scale,
            } => Input::Resize(width, height, scale),
            Action::Link { url } => Input::Link(url),
            Action::Back => Input::Back,
            Action::Pause => Input::Pause,
            Action::Resume => Input::Resume,
            Action::Press { label } => Input::Press(target(&label)),
            Action::Edit {
                label,
                text,
                sequence,
            } => Input::Edit(target(&label), text, sequence),
            Action::Scroll { y } => Input::Scroll(y),
        };
        if scene.revision > 0 {
            start = Instant::now();
        }
        tx.send(input).expect("worker running");
        let Some(until) = step.until else { continue };
        loop {
            let timeout = Duration::from_secs(12).saturating_sub(start.elapsed());
            let frame = frames
                .recv_timeout(timeout)
                .unwrap_or_else(|error| panic!("waiting for {until:?}: {error}"))
                .expect("worker frame");
            scene.apply(frame).expect("atomic SX transaction");
            if scene
                .nodes
                .values()
                .any(|node| node.text == until || node.label == until)
            {
                snapshot(&scene, start.elapsed()).expect("write snapshot");
                break;
            }
        }
    }
    let _ = tx.send(Input::Close);
}
