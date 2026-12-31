//! Opt-in scroll workload for a real window. Timings stop at present(), not scanout.
use crate::scene::Scene;
use std::fmt::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const WARMUP: usize = 30;
const FRAMES: usize = 300;
const STEP: f32 = 32.0;

pub enum Step {
    Wait,
    Press(u32),
    Scroll(f32),
    Done,
}

pub struct Profile {
    target: Option<String>,
    last: Option<Instant>,
    warmup: usize,
    revision: u32,
    intervals: Vec<u64>,
    commands: Vec<u64>,
    draws: Vec<u64>,
    uncovered: u32,
    peak_nodes: usize,
    notifications: usize,
    draws_before: usize,
    draws_after: usize,
    clears: usize,
    reused: usize,
    mesh_bytes: usize,
    reused_commands: u64,
    rebuilt_commands: u64,
    jumps: Option<usize>,
    waiting: Option<Instant>,
    jump_times: Vec<[u64; 2]>,
    deferred: usize,
    rows: Option<Coverage>,
    output: Option<PathBuf>,
    log: String,
}

// Check both columns of every fully visible Studio text row. An empty scene
// check alone misses holes at a window boundary. This samples the retained
// scene after present(), without reading the GPU back on the critical path.
#[derive(Default)]
struct Coverage {
    origin: Option<(f32, f32)>,
    checked: usize,
    missing: usize,
    marks: Vec<u8>,
}
impl Coverage {
    const PITCH: f32 = 52.;
    fn check(&mut self, scene: &Scene, offset: f32, height: f32) {
        let (top, h) = *self.origin.get_or_insert_with(|| {
            let text = scene
                .nodes
                .values()
                .find(|n| n.text == "Record 1")
                .expect("expected Studio list");
            (text.rect.top(), text.rect.height())
        });
        let first = ((offset - top) / Self::PITCH).ceil().max(0.) as usize;
        let end = (((offset + height - h - top) / Self::PITCH).floor() + 1.).max(0.) as usize;
        self.marks.clear();
        self.marks.resize(end.saturating_sub(first), 0);
        for id in scene.candidates(offset, offset + height) {
            let node = &scene.nodes[id];
            let (digits, flag) = if let Some(v) = node.text.strip_prefix("Record ") {
                (v, 1)
            } else if let Some(v) = node.text.strip_prefix("ID ") {
                (v, 2)
            } else {
                continue;
            };
            let Some(index) = digits.parse::<usize>().ok().and_then(|v| v.checked_sub(1)) else {
                continue;
            };
            if (first..end).contains(&index)
                && (node.rect.top() - (top + index as f32 * Self::PITCH)).abs() < 0.02
            {
                self.marks[index - first] |= flag;
            }
        }
        self.checked += self.marks.len() * 2;
        self.missing += self
            .marks
            .iter()
            .map(|v| 2 - v.count_ones() as usize)
            .sum::<usize>();
    }
}

fn percentile(values: &[u64], pct: usize) -> u64 {
    values[(values.len() * pct).div_ceil(100) - 1]
}
impl Profile {
    pub fn covered(&mut self, ready: Instant) {
        if let Some(requested) = self.waiting.take() {
            self.jump_times.push([
                ready.saturating_duration_since(requested).as_micros() as u64,
                ready.elapsed().as_micros() as u64,
            ]);
        }
    }
    pub fn deferred(&mut self) {
        self.deferred += 1;
    }
    fn advance(&mut self, offset: f32) -> Step {
        // Exercise bidirectional jumps well outside the prefetched list rows.
        // Keep the other 11 steps in each cycle identical to ordinary scrolling.
        if let Some(count) = &mut self.jumps {
            if self.warmup == 0 && self.intervals.len().is_multiple_of(12) {
                let destinations = [5_196_000., 8., 2_600_000., 52_000., 4_900_000.];
                let y = destinations[*count % destinations.len()];
                *count += 1;
                self.waiting = Some(Instant::now());
                return Step::Scroll(y - offset);
            }
        }
        Step::Scroll(STEP)
    }
    pub fn reuse(&self) -> bool {
        if self.output.is_some() {
            option_env!("SINEX_MOBILE_PROFILE_REPAINT").is_none()
        } else {
            std::env::var_os("SINEX_BENCH_REPAINT").is_none()
        }
    }
    pub fn requested(data: Option<&Path>) -> Option<Self> {
        let mobile = cfg!(any(target_os = "android", target_os = "ios"));
        let (target, output) = if mobile {
            // Only the benchmark build opts in at compile time. Regular apps
            // never inspect an intent or environment variable at launch.
            let button = option_env!("SINEX_MOBILE_PROFILE_BUTTON")?;
            (button.to_owned(), Some(data?.join("scroll.txt")))
        } else {
            (std::env::var("SINEX_BENCH_SCROLL").ok()?, None)
        };
        Some(Self {
            // An empty benchmark target starts directly on the list. This keeps
            // dedicated comparison apps from loading an unrelated home screen.
            target: (!target.is_empty()).then_some(target),
            output,
            log: String::new(),
            last: None,
            warmup: WARMUP,
            revision: 0,
            uncovered: 0,
            peak_nodes: 0,
            notifications: 0,
            draws_before: 0,
            draws_after: 0,
            clears: 0,
            reused: 0,
            mesh_bytes: 0,
            reused_commands: 0,
            rebuilt_commands: 0,
            jumps: (if mobile {
                option_env!("SINEX_MOBILE_PROFILE_JUMPS").is_some()
            } else {
                std::env::var_os("SINEX_BENCH_JUMPS").is_some()
            })
            .then_some(0),
            waiting: None,
            jump_times: Vec::new(),
            deferred: 0,
            rows: (mobile || std::env::var_os("SINEX_BENCH_ROWS").is_some())
                .then(Coverage::default),
            intervals: Vec::with_capacity(FRAMES),
            commands: Vec::with_capacity(FRAMES),
            draws: Vec::with_capacity(FRAMES),
        })
    }
    pub fn first(&mut self, gpu: &str, time: Duration, safe: epaint::Rect, scale: f32) {
        writeln!(&mut self.log, "renderer={gpu}").unwrap();
        writeln!(
            &mut self.log,
            "first_submit_us={} logical_width={} logical_height={} dpr_milli={}",
            time.as_micros(),
            safe.width().round() as u32,
            safe.height().round() as u32,
            (scale * 1000.).round() as u32
        )
        .unwrap();
    }
    pub fn notified(&mut self) {
        self.notifications += 1;
    }
    pub fn presented(
        &mut self,
        scene: &Scene,
        offset: f32,
        height: f32,
        draw: Duration,
        commands: Duration,
        stats: crate::gpu::PaintStats,
    ) -> Step {
        let now = Instant::now();
        if let Some(target) = self.target.take() {
            let id = scene
                .nodes
                .values()
                .find(|n| n.interactive() && (n.label == target || n.text == target))
                .expect("SINEX_BENCH_SCROLL must identify a button that opens a long list")
                .id;
            return Step::Press(id);
        }
        if self.last.is_none()
            && (scene.content < height + STEP
                || (self.rows.is_some() && !scene.nodes.values().any(|n| n.text == "Record 1")))
        {
            return Step::Wait;
        }
        assert!(
            scene.content >= offset + height + STEP,
            "scroll workload exceeds content height"
        );
        let previous = self.last.replace(now);
        if let Some(rows) = &mut self.rows {
            rows.check(scene, offset, height);
        }
        if self.warmup > 0 {
            self.revision = scene.revision;
            self.notifications = 0;
            self.warmup -= 1;
            return self.advance(offset);
        }
        self.intervals
            .push((now - previous.unwrap()).as_micros() as u64);
        self.draws.push(draw.as_micros() as u64);
        self.draws_before += stats.primitives;
        self.draws_after += stats.draws;
        self.clears += usize::from(stats.clear);
        self.reused += usize::from(stats.reused);
        self.mesh_bytes += stats.mesh_bytes;
        if stats.reused {
            self.reused_commands += commands.as_micros() as u64;
        } else {
            self.rebuilt_commands += commands.as_micros() as u64;
        }
        self.commands.push(commands.as_micros() as u64);
        self.peak_nodes = self.peak_nodes.max(scene.order.len());
        // The Studio workload has text on each row. Count frames without any visible text.
        if !scene.nodes.values().any(|n| {
            n.flags & 128 == 0
                && !n.text.is_empty()
                && n.rect.min.y < offset + height
                && n.rect.max.y > offset
        }) {
            self.uncovered += 1
        }
        if self.intervals.len() < FRAMES {
            return self.advance(offset);
        }
        let total = self.intervals.iter().sum::<u64>();
        writeln!(
            &mut self.log,
            "reused_frames={} mesh_bytes={} reused_commands_us={} rebuilt_commands_us={}",
            self.reused, self.mesh_bytes, self.reused_commands, self.rebuilt_commands
        )
        .unwrap();
        writeln!(&mut self.log, "scroll_notifications={}", self.notifications).unwrap();
        if self.jumps.is_some() {
            writeln!(&mut self.log, "jump_times_us={:?}", self.jump_times).unwrap();
        }
        writeln!(
            &mut self.log,
            "jumps={} deferred_redraws={}",
            self.jumps.unwrap_or(0),
            self.deferred
        )
        .unwrap();
        writeln!(
            &mut self.log,
            "primitives={} draw_calls={} opaque_clears={}",
            self.draws_before, self.draws_after, self.clears
        )
        .unwrap();
        if let Some(rows) = &self.rows {
            writeln!(
                &mut self.log,
                "checked_cells={} missing_cells={}",
                rows.checked, rows.missing
            )
            .unwrap();
        }
        writeln!(&mut self.log, "intervals_us={:?}", self.intervals).unwrap();
        writeln!(
            &mut self.log,
            "gaps_over_12_5ms={} gaps_over_16_67ms={}",
            self.intervals.iter().filter(|&&x| x > 12500).count(),
            self.intervals.iter().filter(|&&x| x > 16667).count()
        )
        .unwrap();
        let over25 = self.intervals.iter().filter(|&&x| x > 25000).count();
        writeln!(
            &mut self.log,
            "frames={FRAMES} step_px={STEP} elapsed_us={total} commits={} peak_nodes={} no_visible_text={} gaps_over_25ms={over25}",
            scene.revision - self.revision, self.peak_nodes, self.uncovered
        ).unwrap();
        for (name, items) in [
            ("interval", &mut self.intervals),
            ("draw", &mut self.draws),
            ("commands", &mut self.commands),
        ] {
            items.sort_unstable();
            writeln!(
                &mut self.log,
                "{}_p50_us={} {}_p95_us={} {}_p99_us={} {}_max_us={}",
                name,
                percentile(items, 50),
                name,
                percentile(items, 95),
                name,
                percentile(items, 99),
                name,
                items.last().unwrap()
            )
            .unwrap()
        }
        if let Some(path) = &self.output {
            let temp = path.with_extension("tmp");
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&temp, &self.log).unwrap();
            std::fs::rename(temp, path).unwrap();
        } else {
            print!("{}", self.log)
        }
        Step::Done
    }
}
