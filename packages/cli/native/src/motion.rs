//! Interpolate retained visual state using the host clock. No callback into React per frame.
use crate::scene::Node;
use epaint::{Color32, Rect};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, PartialEq)]
pub struct Visual {
    pub rect: Rect,
    fill: Color32,
    ink: Color32,
    border: Color32,
    radius: f32,
}
impl Visual {
    pub fn read(node: &Node) -> Self {
        Self {
            rect: node.rect,
            fill: node.fill,
            ink: node.ink,
            border: node.border,
            radius: node.radius,
        }
    }
    pub fn apply(self, node: &mut Node) {
        node.rect = self.rect;
        node.fill = self.fill;
        node.ink = self.ink;
        node.border = self.border;
        node.radius = self.radius;
    }
    fn mix(self, to: Self, t: f32) -> Self {
        let color = |a: Color32, b: Color32| {
            let mix = |m: u8, n: u8| (m as f32 + (n as f32 - m as f32) * t).round() as u8;
            Color32::from_rgba_premultiplied(
                mix(a.r(), b.r()),
                mix(a.g(), b.g()),
                mix(a.b(), b.b()),
                mix(a.a(), b.a()),
            )
        };
        Self {
            rect: Rect::from_min_max(
                self.rect.min.lerp(to.rect.min, t),
                self.rect.max.lerp(to.rect.max, t),
            ),
            radius: self.radius + (to.radius - self.radius) * t,
            fill: color(self.fill, to.fill),
            ink: color(self.ink, to.ink),
            border: color(self.border, to.border),
        }
    }
}

pub struct Tween {
    pub from: Visual,
    pub to: Visual,
    pub start: Instant,
    pub duration: Duration,
}
impl Tween {
    pub fn sample(&self, now: Instant, node: &mut Node) -> bool {
        let elapsed = now.saturating_duration_since(self.start);
        if elapsed >= self.duration {
            self.to.apply(node);
            return false;
        }
        self.from
            .mix(self.to, elapsed.as_secs_f32() / self.duration.as_secs_f32())
            .apply(node);
        true
    }
}
