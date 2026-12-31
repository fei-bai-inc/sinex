//! A page is a single-channel coverage texture. Merge newly rasterized glyphs
//! on the same shelf into one partial upload. No CPU copy of the whole page.
use ab_glyph::{point, Font, FontArc, GlyphId};
use epaint::{pos2, vec2, Rect, TextureId, Vec2};
use std::collections::HashMap;

pub(crate) const SIDE: usize = 1024;
const PHASES: i32 = 4;

pub(crate) enum AtlasDelta {
    Free(TextureId),
    Shelf {
        texture: TextureId,
        origin: [usize; 2],
        size: [usize; 2],
        pixels: Vec<u8>,
    },
}

#[derive(Clone, Copy, Hash, PartialEq, Eq)]
struct Key {
    font: u8,
    id: u16,
    size: u32,
    phase: u8,
}

#[derive(Clone, Copy)]
pub(super) struct Bitmap {
    pub texture: TextureId,
    pub uv: Rect,
    pub offset: Vec2,
    pub size: Vec2,
}

#[derive(Default)]
struct Shelf {
    x: usize,
    y: usize,
    height: usize,
}

impl Shelf {
    // A one-pixel gutter prevents bilinear taps crossing into neighbouring glyphs.
    fn insert(&mut self, width: usize, height: usize) -> Option<[usize; 2]> {
        if width + 2 > SIDE || height + 2 > SIDE {
            return None;
        }
        let next_line = self.x + width + 2 > SIDE;
        let y = if next_line {
            self.y + self.height
        } else {
            self.y
        };
        if y + height + 2 > SIDE {
            return None;
        }
        if next_line {
            self.y = y;
            self.x = 0;
            self.height = 0;
        }
        let pos = [self.x + 1, self.y + 1];
        self.x += width + 2;
        self.height = self.height.max(height + 2);
        Some(pos)
    }
}

struct Page {
    texture: TextureId,
    entries: HashMap<Key, Option<Bitmap>>,
    shelf: Shelf,
    used: u64,
}

impl Page {
    fn new(id: u64, frame: u64) -> Self {
        Self {
            texture: TextureId::User(id),
            shelf: Shelf::default(),
            entries: HashMap::new(),
            used: frame,
        }
    }
}

#[derive(Default)]
pub(super) struct Atlas {
    pages: Vec<Page>,
    pub updates: Vec<AtlasDelta>,
    frame: u64,
    next: u64,
}

impl Atlas {
    pub fn begin(&mut self) {
        self.frame += 1;
        if self.pages.len() > 2 {
            self.pages
                .sort_unstable_by_key(|p| std::cmp::Reverse(p.used));
            // Leave room for the previous frame's working set.
            let visible = self
                .pages
                .iter()
                .take_while(|p| p.used + 1 == self.frame)
                .count();
            for p in self.pages.drain(visible.max(2)..) {
                self.updates.push(AtlasDelta::Free(p.texture));
            }
        }
    }

    pub fn get(
        &mut self,
        fonts: &[FontArc],
        font: u8,
        id: u16,
        em: f32,
        x: f32,
    ) -> Option<(Bitmap, f32)> {
        let quarter = (x * PHASES as f32).round();
        let base = (quarter / PHASES as f32).floor();
        let key = Key {
            font,
            id,
            size: (em * 64.).round() as u32,
            phase: quarter.rem_euclid(PHASES as f32) as u8,
        };
        for page in self.pages.iter_mut().rev() {
            if let Some(bitmap) = page.entries.get(&key) {
                page.used = self.frame;
                return bitmap.map(|g| (g, base));
            }
        }
        let face = &fonts[font as usize];
        let scale = key.size as f32 / 64. * face.height_unscaled() / face.units_per_em()?;
        let glyph =
            GlyphId(id).with_scale_and_position(scale, point(key.phase as f32 / PHASES as f32, 0.));
        let Some(shape) = face.outline_glyph(glyph) else {
            if let Some(p) = self.pages.last_mut() {
                if p.entries.len() < 65536 {
                    p.entries.insert(key, None);
                }
            }
            return None;
        };
        let bounds = shape.px_bounds();
        let (w, h) = (bounds.width() as usize, bounds.height() as usize);
        if w == 0 || h == 0 || w > SIDE - 2 || h > SIDE - 2 {
            return None;
        }
        let pos = if let Some(pos) = self.pages.last_mut().and_then(|p| p.shelf.insert(w, h)) {
            pos
        } else {
            self.next += 1;
            let mut page = Page::new(self.next, self.frame);
            let pos = page.shelf.insert(w, h)?;
            self.pages.push(page);
            pos
        };
        let page = self.pages.last_mut().unwrap();
        page.used = self.frame;
        // Shelves are append-only. A patch starts at the first newly
        // allocated column, never overwriting earlier cached glyphs.
        if !matches!(self.updates.last(), Some(AtlasDelta::Shelf { texture, origin, .. })
            if *texture == page.texture && origin[1] == pos[1])
        {
            self.updates.push(AtlasDelta::Shelf {
                texture: page.texture,
                origin: pos,
                size: [0, 0],
                pixels: Vec::new(),
            });
        }
        let Some(AtlasDelta::Shelf {
            origin,
            size,
            pixels,
            ..
        }) = self.updates.last_mut()
        else {
            unreachable!()
        };
        let offset = pos[0] - origin[0];
        size[0] = offset + w;
        size[1] = size[1].max(h);
        pixels.resize(SIDE * size[1], 0);
        shape.draw(|x, y, v| {
            pixels[y as usize * SIDE + offset + x as usize] =
                (v.clamp(0., 1.).sqrt() * 255.).round() as u8;
        });
        let unit = 1. / SIDE as f32;
        let size = vec2(w as f32, h as f32);
        let bitmap = Bitmap {
            texture: page.texture,
            uv: Rect::from_min_size(
                // Reserve [-1, 0) for coverage masks in the shared shader.
                // The 1px gutter keeps the rightmost U strictly negative.
                pos2(pos[0] as f32 * unit - 1., pos[1] as f32 * unit),
                size * unit,
            ),
            offset: vec2(bounds.min.x, bounds.min.y),
            size,
        };
        page.entries.insert(key, Some(bitmap));
        Some((bitmap, base))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_updates_share_a_shelf_and_never_overwrite_an_old_column() {
        let fonts = [FontArc::try_from_slice(include_bytes!(concat!(
            env!("SINEX_FONTS"),
            "/400Regular/Manrope_400Regular.ttf"
        )))
        .unwrap()];
        let glyph = |c| fonts[0].glyph_id(c).0;
        let mut atlas = Atlas::default();
        atlas.begin();
        let (a, _) = atlas.get(&fonts, 0, glyph('A'), 24., 0.).unwrap();
        let (b, _) = atlas.get(&fonts, 0, glyph('B'), 42., 0.).unwrap();
        assert_eq!(a.texture, b.texture);
        assert!(a.uv.max.x < b.uv.min.x && b.uv.max.x < 0.);
        let [AtlasDelta::Shelf {
            origin,
            size,
            pixels,
            ..
        }] = atlas.updates.as_slice()
        else {
            panic!("expected one coalesced atlas update");
        };
        assert_eq!(*origin, [1, 1]);
        let w = a.size.x as usize;
        assert_eq!(size[0], w + 2 + b.size.x as usize);
        assert_eq!(size[1], b.size.y as usize);
        let right = origin[0] + size[0];
        assert_eq!(pixels.len(), SIDE * size[1]);
        assert!(pixels.chunks_exact(SIDE).all(|row| row[w..w + 2] == [0, 0]));
        assert!(pixels
            .chunks_exact(SIDE)
            .any(|row| row[..w].iter().any(|b| *b > 0)));
        assert!(pixels
            .chunks_exact(SIDE)
            .any(|row| row[w + 2..].iter().any(|b| *b > 0)));
        atlas.updates.clear();
        atlas.begin();
        let (cached, base) = atlas.get(&fonts, 0, glyph('A'), 24., 20.).unwrap();
        assert_eq!(cached.uv, a.uv);
        assert_eq!(base, 20.);
        assert!(atlas.updates.is_empty());
        atlas.get(&fonts, 0, glyph('A'), 24., 20.25).unwrap();
        let [AtlasDelta::Shelf { origin, .. }] = atlas.updates.as_slice() else {
            panic!("expected new subpixel phase");
        };
        assert_eq!(*origin, [right + 2, 1]);
    }

    #[test]
    fn unused_pages_are_freed_once_without_evicting_a_live_working_set() {
        let mut atlas = Atlas::default();
        atlas.begin();
        atlas.pages.extend((1..=4).map(|id| Page::new(id, 1)));
        atlas.begin();
        assert_eq!(atlas.pages.len(), 4);
        assert!(atlas.updates.is_empty());
        for page in &mut atlas.pages {
            if let TextureId::User(2 | 4) = page.texture {
                page.used = 2;
            }
        }
        atlas.begin();
        atlas.begin();
        assert_eq!(atlas.pages.len(), 2);
        let mut freed: Vec<_> = atlas
            .updates
            .iter()
            .map(|update| match update {
                AtlasDelta::Free(TextureId::User(id)) => *id,
                _ => panic!("unexpected allocation"),
            })
            .collect();
        freed.sort_unstable();
        assert_eq!(freed, [1, 3]);
    }
    #[test]
    fn atlas_shelves_leave_transparent_gutters_and_refuse_overflow() {
        let mut shelf = Shelf::default();
        assert_eq!(shelf.insert(20, 40), Some([1, 1]));
        assert_eq!(shelf.insert(100, 80), Some([23, 1]));
        assert_eq!(shelf.insert(1000, 100), Some([1, 83]));
        assert_eq!(shelf.insert(1023, 10), None);
        assert_eq!(shelf.insert(1010, 990), None);
        assert_eq!(shelf.insert(12, 16), Some([1003, 83]));
    }
}
