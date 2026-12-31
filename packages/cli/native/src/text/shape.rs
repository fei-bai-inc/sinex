//! Resolve fallback at grapheme boundaries, then shape contiguous runs. Advances stay
//! in ems: rounding a pen position for each glyph makes line length depend on device DPR.
use ab_glyph::{Font, FontArc};
use rustybuzz::{Direction, Face, GlyphBuffer, Script, ShapePlan, UnicodeBuffer};
use std::cell::OnceCell;
use unicode_bidi::{Level, ParagraphBidiInfo};
use unicode_segmentation::UnicodeSegmentation;

const REGULAR: &[u8] = include_bytes!(concat!(
    env!("SINEX_FONTS"),
    "/400Regular/Manrope_400Regular.ttf"
));
const BOLD: &[u8] = include_bytes!(concat!(env!("SINEX_FONTS"), "/700Bold/Manrope_700Bold.ttf"));

pub(super) struct Fonts {
    pub faces: Vec<FontArc>,
    // Keep parsed primary faces by their static byte slices. A custom font
    // may be owned by FontArc, so only borrow its data for the current run.
    primary: [OnceCell<Box<Face<'static>>>; 2],
    runs: RunCache,
    #[cfg(test)]
    reference: bool,
}

#[derive(Default)]
struct RunCache {
    plans: Vec<((u8, Direction, Script), ShapePlan)>,
    buffer: Option<UnicodeBuffer>,
}

impl RunCache {
    fn shape(
        &mut self,
        face: &Face<'_>,
        index: u8,
        text: &str,
        direction: Direction,
    ) -> GlyphBuffer {
        let mut buffer = self.buffer.take().unwrap_or_default();
        buffer.push_str(text);
        buffer.set_direction(direction);
        buffer.guess_segment_properties();
        // Sinex uses a fixed feature set with no language override. Never
        // share plans between faces, writing directions or scripts.
        let script = buffer.script();
        let key = (index, direction, script);
        let entry = if let Some(i) = self.plans.iter().position(|p| p.0 == key) {
            i
        } else {
            let plan = ShapePlan::new(
                face,
                direction,
                (script != rustybuzz::script::UNKNOWN).then_some(script),
                None,
                &[],
            );
            if self.plans.len() >= 16 {
                self.plans.remove(0);
            }
            self.plans.push((key, plan));
            self.plans.len() - 1
        };
        rustybuzz::shape_with_plan(face, &self.plans[entry].1, buffer)
    }
}

#[derive(Default, Debug, PartialEq)]
pub(super) struct Line {
    pub width: f32,
    pub baseline: f32,
    pub glyphs: Vec<Position>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Position {
    pub face: u8,
    pub id: u16,
    pub x: f32,
    pub y: f32,
    pub cluster: usize,
    pub leading: f32,
    pub trailing: f32,
}

impl Line {
    pub fn caret(&self, at: usize) -> f32 {
        if let Some(g) = self.glyphs.iter().find(|g| g.cluster == at) {
            return g.leading;
        }
        self.glyphs
            .iter()
            .filter(|g| g.cluster < at)
            .max_by_key(|g| g.cluster)
            .map_or(0., |g| g.trailing)
    }
    pub fn nearest(&self, x: f32, end: usize) -> usize {
        let mut best = (end, (self.caret(end) - x).abs());
        for g in &self.glyphs {
            let d = (g.leading - x).abs();
            if d < best.1 {
                best = (g.cluster, d)
            }
        }
        best.0
    }
}

impl Fonts {
    pub fn new(custom: Option<FontArc>) -> Self {
        let mut faces = vec![
            FontArc::try_from_slice(REGULAR).unwrap(),
            FontArc::try_from_slice(BOLD).unwrap(),
        ];
        // Mobile presets live in the image's read-only section. The OS can
        // fault in individual pages instead of copying a whole TTF at launch.
        #[cfg(feature = "zh-hans")]
        let custom = custom.or_else(|| {
            Some(
                FontArc::try_from_slice(include_bytes!("../../../templates/fonts/SinexSC.ttf"))
                    .unwrap(),
            )
        });
        if let Some(face) = custom {
            faces.push(face)
        }
        faces.push(FontArc::try_from_slice(epaint_default_fonts::NOTO_EMOJI_REGULAR).unwrap());
        Self {
            faces,
            primary: Default::default(),
            runs: Default::default(),
            #[cfg(test)]
            reference: false,
        }
    }

    fn select(&self, text: &str, primary: u8) -> u8 {
        let supports = |i: usize| {
            text.chars().all(|ch| {
                matches!(ch, '\u{fe0f}' | '\u{fe0e}' | '\u{200d}' | '\u{200c}')
                    || self.faces[i].glyph_id(ch).0 != 0
            })
        };
        if supports(primary as usize) {
            return primary;
        }
        (2..self.faces.len())
            .find(|&i| supports(i))
            .map_or(primary, |i| i as u8)
    }

    pub fn shape(&mut self, text: &str, bold: bool) -> Line {
        let primary = bold as u8;
        let first = &self.faces[primary as usize];
        let baseline = 0.5 * (first.ascent_unscaled() + first.descent_unscaled())
            / first.units_per_em().unwrap();
        let mut line = Line {
            baseline,
            ..Line::default()
        };
        if text.is_empty() {
            return line;
        }
        if text.is_ascii() {
            self.append(&mut line, text, primary, false, 0);
            return line;
        }

        let bidi = ParagraphBidiInfo::new(text, Some(Level::ltr()));
        let (levels, visual) = bidi.visual_runs(0..text.len());
        for range in visual {
            let rtl = levels[range.start].is_rtl();
            let base = range.start;
            let slice = &text[range];
            let mut runs: Vec<(usize, usize, u8)> = Vec::new();
            for (start, g) in slice.grapheme_indices(true) {
                let f = self.select(g, primary);
                let end = start + g.len();
                if let Some(last) = runs.last_mut().filter(|r| r.2 == f) {
                    last.1 = end;
                } else {
                    runs.push((start, end, f));
                }
            }
            if rtl {
                runs.reverse()
            }
            for (start, end, index) in runs {
                self.append(&mut line, &slice[start..end], index, rtl, base + start);
            }
        }
        line
    }
    fn run(&mut self, text: &str, index: u8, direction: Direction) -> Option<(f32, GlyphBuffer)> {
        let key = index as usize;
        #[cfg(test)]
        if self.reference {
            let face = Face::from_slice(self.faces[key].font_data(), 0)?;
            let mut buffer = UnicodeBuffer::new();
            buffer.push_str(text);
            buffer.set_direction(direction);
            buffer.guess_segment_properties();
            return Some((
                1.0 / face.units_per_em() as f32,
                rustybuzz::shape(&face, &[], buffer),
            ));
        }
        let borrowed;
        let face = if let Some(cell) = self.primary.get(key) {
            cell.get_or_init(|| Box::new(Face::from_slice([REGULAR, BOLD][key], 0).unwrap()))
                .as_ref()
        } else {
            borrowed = Face::from_slice(self.faces[key].font_data(), 0)?;
            &borrowed
        };
        Some((
            1.0 / face.units_per_em() as f32,
            self.runs.shape(face, index, text, direction),
        ))
    }
    fn append(&mut self, line: &mut Line, text: &str, index: u8, rtl: bool, base: usize) {
        let dir = if rtl {
            Direction::RightToLeft
        } else {
            Direction::LeftToRight
        };
        let Some((scale, shaped)) = self.run(text, index, dir) else {
            return;
        };
        line.glyphs.reserve(shaped.len());
        for (info, p) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
            let next = line.width + p.x_advance as f32 * scale;
            line.glyphs.push(Position {
                face: index,
                id: info.glyph_id as u16,
                x: line.width + p.x_offset as f32 * scale,
                y: -(p.y_offset as f32) * scale,
                cluster: base + info.cluster as usize,
                leading: if rtl { next } else { line.width },
                trailing: if rtl { line.width } else { next },
            });
            line.width = next;
        }
        // Do not permanently pin an exceptionally large input allocation.
        #[cfg(test)]
        if self.reference {
            return;
        }
        if text.len() <= 4096 {
            self.runs.buffer = Some(shaped.clear());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reused_buffers_and_plans_match_fresh_shaping() {
        let custom =
            FontArc::try_from_slice(include_bytes!("../../../templates/fonts/SinexSC.ttf"))
                .unwrap();
        let mut fresh = Fonts::new(Some(custom.clone()));
        fresh.reference = true;
        let mut cached = Fonts::new(Some(custom));
        let samples = [
            "",
            "AV To",
            "ID 99999",
            "12:34 · 10%",
            "...",
            "🇸🇬 🌎",
            "a\u{301}b",
            "👩🏽‍💻 123",
            "Sinex 色谱 你好！",
            "一二三 3",
            "שָׁלוֹם 1.23",
            "مرحبا بالعالم",
            "Γειά σου",
            "Москва",
            "東京。試験",
            "🧑‍🧑‍🧒‍🧒",
            "हिन्दी",
            "ภาษาไทย",
            "ქართული",
            "ዓለም",
            "ಕನ್ನಡ",
            "한국어",
            "தமிழ்",
            "ကမ္ဘာ",
            "𐐀",
            "A",
        ];
        for _ in 0..3 {
            for text in samples {
                for bold in [true, false] {
                    assert_eq!(cached.shape(text, bold), fresh.shape(text, bold), "{text}");
                    assert!(cached.runs.plans.len() <= 16);
                }
            }
        }
        let large = "X".repeat(4097);
        assert_eq!(cached.shape(&large, false), fresh.shape(&large, false));
        assert!(cached.runs.buffer.is_none());
    }
    #[test]
    #[ignore = "CPU microbenchmark, run in release mode"]
    fn bench_shape_runs() {
        use std::hint::black_box;
        use std::time::Instant;
        let mut result = vec![];
        for (workload, prefix) in [("ascii", "Record"), ("mixed", "记录 No.")] {
            let inputs = (1..=5000)
                .map(|i| format!("{prefix} {i}"))
                .collect::<Vec<_>>();
            let mut series: [Vec<u128>; 2] = Default::default();
            for round in 0..6 {
                for order in 0..2 {
                    let key = (round + order) % 2;
                    let mut fonts = Fonts::new(None);
                    fonts.reference = key == 0;
                    for s in inputs.iter().take(100) {
                        black_box(fonts.shape(s, true));
                    }
                    let start = Instant::now();
                    for s in &inputs {
                        black_box(fonts.shape(black_box(s), true));
                    }
                    series[key].push(start.elapsed().as_nanos());
                }
            }
            result.push(serde_json::json!({"workload":workload,"labels":inputs.len(),"warmup":100,"freshNs":series[0],"reuseNs":series[1]}));
        }
        println!("shape_results={}", serde_json::to_string(&result).unwrap());
    }
    #[test]
    fn simplified_chinese_preset_shapes_user_input_beyond_the_studio_labels() {
        let font = FontArc::try_from_slice(include_bytes!("../../../templates/fonts/SinexSC.ttf"))
            .unwrap();
        let mut fonts = Fonts::new(Some(font));
        let text = "明天下午三点开会，记得带笔记本。";
        let line = fonts.shape(text, true);
        assert_eq!(line.glyphs.len(), text.chars().count());
        assert!(line.glyphs.iter().all(|p| p.face == 2 && p.id != 0));
        assert!((line.width - text.chars().count() as f32).abs() < 0.01);
    }
    #[test]
    fn real_opentype_kerning_and_space_advances() {
        let mut fonts = Fonts::new(None);
        let mut w = |s| fonts.shape(s, true).width;
        assert!(w("To") < w("T") + w("o"));
        assert!((w("A   B") - w("A B") - 2.0 * w(" ")).abs() < 0.001);
        assert!(fonts
            .shape("A😀B", false)
            .glyphs
            .iter()
            .any(|p| p.face >= 2));
        assert_eq!(fonts.shape("", true).width, 0.0);
        assert!(fonts
            .shape("Sinex", true)
            .glyphs
            .iter()
            .all(|p| p.face == 1 && p.id != 0));
    }
}
