//! Shaping depends on text and the selected face. Pixel coverage depends on scale
//! and subpixel phase. Scrolling a line vertically invalidates neither cache.
mod atlas;
mod shape;
use crate::editor::Draft;
use crate::gpu::Painter;
use crate::scene::Node;
use atlas::Atlas;
pub(crate) use atlas::{AtlasDelta, SIDE};
use epaint::{pos2, Mesh, Rect, RectShape};
use shape::{Fonts, Line};
use std::collections::HashMap;

struct Cached {
    text: String,
    bold: bool,
    line: Line,
    frame: u64,
    left: f32,
}

pub struct Text {
    fonts: Fonts,
    lines: HashMap<u32, Cached>,
    atlas: Atlas,
    frame: u64,
}
impl Text {
    pub fn new(custom: Option<ab_glyph::FontArc>) -> Self {
        Self {
            fonts: Fonts::new(custom),
            lines: HashMap::new(),
            atlas: Atlas::default(),
            frame: 0,
        }
    }
    pub fn begin(&mut self) {
        self.lines.retain(|_, line| line.frame == self.frame);
        self.frame += 1;
        self.atlas.begin();
    }
    pub fn updates(&mut self) -> impl Iterator<Item = AtlasDelta> + '_ {
        self.atlas.updates.drain(..)
    }
    pub fn caret(&self, node: &Node, x: f32) -> Option<usize> {
        let layout = self.lines.get(&node.id)?;
        Some(
            layout
                .line
                .nearest((x - layout.left) / node.font, node.text.len())
                .min(node.text.len()),
        )
    }
    pub fn paint(
        &mut self,
        painter: &mut Painter,
        node: &Node,
        rect: Rect,
        scale: f32,
        edit: Option<&Draft>,
    ) {
        let em = node.font * scale;
        if em <= 0. || !em.is_finite() || node.ink == epaint::Color32::TRANSPARENT {
            return;
        }
        let bold = node.flags & 1 != 0;
        let mut text = edit.map_or(node.text.as_str(), |e| e.text.as_str());
        let empty = text.is_empty();
        let origin = rect.min.x;
        let mut ink = node.ink;
        let mut rect = rect;
        if let Some(field) = node.field.as_deref() {
            rect.min.x += field.inset;
            rect.max.x -= field.inset;
            if text.is_empty() {
                text = &field.placeholder;
                ink = ink.gamma_multiply(0.55);
            }
        }
        let mut create = || Cached {
            text: text.to_owned(),
            bold,
            line: self.fonts.shape(text, bold),
            frame: self.frame,
            left: 0.,
        };
        let item = self.lines.entry(node.id).or_insert_with(&mut create);
        if item.bold != bold || item.text != text {
            *item = create();
        }
        item.frame = self.frame;
        let line = &item.line;
        let width = line.width * node.font;
        let mut left = match node.flags & 6 {
            2 => rect.center().x - width * 0.5,
            4 => rect.right() - width,
            _ => rect.left(),
        };
        let baseline = (rect.center().y * scale + line.baseline * em).round();
        let clip = rect.intersect(painter.clip);
        if let Some(draft) = edit {
            use epaint::{vec2, Color32};
            let x = |pos| {
                if empty {
                    0.
                } else {
                    line.caret(pos) * node.font
                }
            };
            let caret = x(draft.cursor);
            if width >= rect.width() && !empty {
                left = rect.left() - (caret - rect.width() + 2.).max(0.);
            }
            let top = rect.center().y - node.font * 0.59;
            let height = node.font * 1.18;
            let selection = draft.selection();

            if !selection.is_empty() {
                let a = x(selection.start);
                let b = x(selection.end);
                painter.clipped_rect(
                    clip,
                    RectShape::filled(
                        Rect::from_min_size(
                            pos2(left + a.min(b), top),
                            vec2((b - a).abs(), height),
                        ),
                        0.,
                        Color32::from_rgba_unmultiplied(48, 88, 244, 56),
                    ),
                );
            }
            if let Some(mark) = &draft.marked {
                let a = x(mark.start);
                let b = x(mark.end);
                painter.clipped_rect(
                    clip,
                    RectShape::filled(
                        Rect::from_min_size(
                            pos2(left + a.min(b), top + height),
                            vec2((b - a).abs(), 1.),
                        ),
                        0.,
                        node.ink,
                    ),
                );
            }
            let stem = (left + caret).clamp(rect.left(), (rect.right() - 1.5).max(rect.left()));
            painter.clipped_rect(
                clip,
                RectShape::filled(
                    Rect::from_min_size(pos2(stem, top), vec2(1.5, height)),
                    0.,
                    node.ink,
                ),
            );
        }
        item.left = left - origin;
        let mut mesh = Mesh::default();
        let mut overflow = false;
        for glyph in &line.glyphs {
            let x = left * scale + glyph.x * em;
            if x > clip.right() * scale + 2. * em || x < clip.left() * scale - 2. * em {
                continue;
            }
            let Some((bitmap, base)) =
                self.atlas
                    .get(&self.fonts.faces, glyph.face, glyph.id, em, x)
            else {
                continue;
            };
            let origin = pos2(base, (baseline + glyph.y * em).round()) + bitmap.offset;
            let dest = Rect::from_min_size(origin / scale, bitmap.size / scale);
            if !clip.intersects(dest) {
                continue;
            }
            overflow |= !rect.contains_rect(dest);
            if mesh.texture_id != bitmap.texture {
                if !mesh.is_empty() {
                    painter.glyphs(clip, mesh);
                }
                mesh = Mesh::with_texture(bitmap.texture);
                mesh.vertices.reserve(4 * line.glyphs.len().min(512));
                mesh.indices.reserve(6 * line.glyphs.len().min(512));
            }
            mesh.add_rect_with_uv(dest, bitmap.uv, ink);
        }
        if !mesh.is_empty() {
            if overflow {
                painter.glyphs(clip, mesh);
            } else {
                painter.glyphs(painter.clip, mesh);
            }
        }
    }
}
