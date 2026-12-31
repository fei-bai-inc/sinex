//! Transparent IME peers need geometry and editing state, never the whole display
//! list. Skip unrelated commits and use two reusable buffers for exact comparison.
use crate::scene::Scene;
use epaint::{vec2, Rect};
use serde::{Serialize, Serializer};

#[derive(Serialize)]
struct Peer<'a> {
    id: u32,
    value: &'a str,
    placeholder: &'a str,
    label: &'a str,
    sequence: u32,
    disabled: bool,
    autocorrect: bool,
    bold: bool,
    size: f32,
    align: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    inset: f32,
}

#[derive(Default)]
pub struct Fields {
    previous: Vec<u8>,
    scratch: Vec<u8>,
    viewport: Option<(u32, Rect, f32, f32)>,
}

impl Fields {
    pub fn sync(&mut self, scene: &Scene, safe: Rect, scale: f32, offset: f32) -> Option<&str> {
        if scene.fields.is_empty() && self.previous.is_empty() {
            return None;
        }
        let state = Some((scene.field_revision, safe, scale, offset));
        let moving = scene.fields_animating();
        if self.viewport == state && !moving {
            return None;
        }
        self.viewport = if moving { None } else { state };
        let unit = if cfg!(target_os = "android") {
            scale
        } else {
            1.
        };
        let shift = safe.min.to_vec2() - vec2(0., offset);
        let peers = scene.fields.iter().filter_map(|id| {
            let n = &scene.nodes[id];
            let field = n.field.as_deref()?;
            let rect = n.rect.translate(shift);
            if !safe.intersect(rect).is_positive() {
                return None;
            }
            Some(Peer {
                id: *id,
                value: &n.text,
                label: if n.label.is_empty() {
                    &n.text
                } else {
                    &n.label
                },
                placeholder: &field.placeholder,
                sequence: field.sequence,
                disabled: n.flags & 8 != 0,
                autocorrect: n.flags & (1 << 29) == 0,
                bold: n.flags & 1 != 0,
                size: n.font * unit,
                align: (n.flags >> 1) & 3,
                x: rect.min.x * unit,
                y: rect.min.y * unit,
                w: rect.width() * unit,
                h: rect.height() * unit,
                inset: (n.line + field.inset) * unit,
            })
        });
        self.scratch.clear();
        serde_json::Serializer::new(&mut self.scratch)
            .collect_seq(peers)
            .unwrap();
        if self.scratch == b"[]" {
            if self.previous.is_empty() {
                return None;
            }
            self.previous.clear();
            return Some("[]");
        }
        if self.scratch == self.previous {
            return None;
        }
        std::mem::swap(&mut self.previous, &mut self.scratch);
        Some(std::str::from_utf8(&self.previous).unwrap())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::Frame;

    #[test]
    fn syncs_visible_fields_only_and_skips_unrelated_commits() {
        let mut scene = Scene::default();
        let mut frames = include_str!("field.hex").lines().map(|hex| {
            let raw: Vec<_> = (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
                .collect();
            Frame::decode(&raw).unwrap()
        });
        let mut fields = Fields::default();
        let safe = Rect::from_min_size(epaint::pos2(4., 32.), vec2(390., 844.));
        assert_eq!(fields.sync(&scene, safe, 2., 0.), None);
        scene.apply(frames.next().unwrap()).unwrap();
        let data: serde_json::Value =
            serde_json::from_str(fields.sync(&scene, safe, 2., 0.).unwrap()).unwrap();
        assert_eq!(data[0]["placeholder"], "名字");
        assert_eq!(data[0]["id"], 2);
        assert!(fields.scratch.is_empty());
        scene
            .apply(Frame {
                revision: 2,
                scroll_range: None,
                scroll_coverage: None,
                width: 390.,
                height: 844.,
                content: 844.,
                order: None,
                removed: vec![],
                changed: vec![],
            })
            .unwrap();
        assert_eq!(fields.sync(&scene, safe, 2., 0.), None);
        assert!(fields.scratch.is_empty(), "unrelated update was serialized");
        let mut edited = frames.next().unwrap();
        edited.revision = 3;
        scene.apply(edited).unwrap();
        let json = fields.sync(&scene, safe, 2., 0.).unwrap();
        assert!(json.contains("测试 🌊"));
        assert_eq!(fields.sync(&scene, safe, 2., 100.), Some("[]"));
        assert_eq!(fields.sync(&scene, safe, 2., 150.), None);
        assert!(fields.sync(&scene, safe, 2., 0.).is_some());
        scene
            .apply(Frame {
                revision: 4,
                scroll_range: None,
                scroll_coverage: None,
                width: 390.,
                height: 844.,
                content: 844.,
                order: Some(vec![]),
                removed: vec![2],
                changed: vec![],
            })
            .unwrap();
        assert_eq!(fields.sync(&scene, safe, 2., 0.), Some("[]"));
    }
}
