//! Decoder and retained display list. All allocations happen before a failed decode can mutate state.
use crate::motion::{Tween, Visual};
use epaint::{pos2, vec2, Color32, Rect};
use std::time::{Duration, Instant};
use std::{
    collections::{HashMap, HashSet},
    str,
};

#[derive(Debug)]
pub struct Field {
    pub placeholder: String,
    pub inset: f32,
    pub sequence: u32,
}

#[derive(Debug)]
pub struct Node {
    pub id: u32,
    pub rect: Rect,
    pub fill: Color32,
    pub border: Color32,
    pub ink: Color32,
    pub radius: f32,
    pub line: f32,
    pub font: f32,
    pub flags: u32,
    pub text: String,
    pub label: String,
    pub field: Option<Box<Field>>,
}
impl Node {
    pub fn interactive(&self) -> bool {
        (self.flags & 48 != 0 || self.field.is_some()) && self.flags & 8 == 0
    }
}
#[derive(Debug)]
pub struct Frame {
    pub revision: u32,
    pub width: f32,
    pub height: f32,
    pub content: f32,
    pub(crate) scroll_range: Option<std::ops::Range<f64>>,
    pub(crate) scroll_coverage: Option<std::ops::Range<f64>>,
    pub(crate) order: Option<Vec<u32>>,
    pub(crate) removed: Vec<u32>,
    pub(crate) changed: Vec<Node>,
}

type Result<T> = std::result::Result<T, &'static str>;
struct Reader<'a>(&'a [u8]);
impl Reader<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8]> {
        let (head, tail) = self.0.split_at_checked(n).ok_or("short transaction")?;
        self.0 = tail;
        Ok(head)
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn float(&mut self) -> Result<f32> {
        let n = f32::from_bits(self.u32()?);
        if !n.is_finite() || n < 0.0 {
            return Err("invalid geometry");
        }
        Ok(n)
    }
    fn color(&mut self) -> Result<Color32> {
        let [r, g, b, a] = self.u32()?.to_be_bytes();
        Ok(Color32::from_rgba_unmultiplied(r, g, b, a))
    }
    fn string(&mut self) -> Result<String> {
        let n = self.u32()? as usize;
        Ok(str::from_utf8(self.take(n)?)
            .map_err(|_| "invalid UTF-8")?
            .into())
    }
    fn ids(&mut self, count: u32) -> Result<Vec<u32>> {
        if count as usize > self.0.len() / 4 {
            return Err("invalid id count");
        }
        (0..count).map(|_| self.u32()).collect()
    }
    fn range(&mut self) -> Result<std::ops::Range<f64>> {
        let start = f64::from_le_bytes(self.take(8)?.try_into().unwrap());
        let end = f64::from_le_bytes(self.take(8)?.try_into().unwrap());
        if !start.is_finite() || start < 0. || end.is_nan() || end < start {
            return Err("invalid scroll range");
        }
        Ok(start..end)
    }
}
impl Frame {
    pub fn decode(bytes: &[u8]) -> Result<Self> {
        let mut r = Reader(bytes);
        let version = match r.take(4)? {
            b"SX01" => 1,
            b"SX02" => 2,
            b"SX03" => 3,
            _ => return Err("invalid scene version"),
        };
        let revision = r.u32()?;
        let (width, height, content) = (r.float()?, r.float()?, r.float()?);
        let (order_len, remove_len, n) = (r.u32()?, r.u32()?, r.u32()? as usize);
        let scroll_range = (version >= 2).then(|| r.range()).transpose()?;
        let scroll_coverage = (version >= 3).then(|| r.range()).transpose()?;
        if let (Some(range), Some(coverage)) = (&scroll_range, &scroll_coverage) {
            if !range.is_empty() && (range.start < coverage.start || range.end > coverage.end) {
                return Err("scroll range exceeds mounted coverage");
            }
        }
        let order = if order_len == u32::MAX {
            None
        } else {
            Some(r.ids(order_len)?)
        };
        let removed = r.ids(remove_len)?;
        if n > r.0.len() / 56 {
            return Err("invalid item count");
        }
        let mut changed = Vec::with_capacity(n);
        for _ in 0..n {
            let mut node = Node {
                id: r.u32()?,
                rect: Rect::from_min_size(
                    pos2(r.float()?, r.float()?),
                    vec2(r.float()?, r.float()?),
                ),
                fill: r.color()?,
                border: r.color()?,
                ink: r.color()?,
                radius: r.float()?,
                line: r.float()?,
                font: r.float()?,
                flags: r.u32()?,
                text: r.string()?,
                label: r.string()?,
                field: None,
            };
            if node.flags & (1 << 28) != 0 {
                if node.flags & (16 | 32 | 128) != 0 {
                    return Err("conflicting input role");
                }
                node.field = Some(Box::new(Field {
                    sequence: r.u32()?,
                    inset: r.float()?,
                    placeholder: r.string()?,
                }));
            }
            changed.push(node);
        }
        if !r.0.is_empty() {
            return Err("trailing scene bytes");
        }
        Ok(Frame {
            revision,
            scroll_range,
            scroll_coverage,
            width,
            height,
            content,
            order,
            removed,
            changed,
        })
    }
    pub fn updates(&self) -> usize {
        self.changed.len()
    }
}

// Preserve draw order while skipping whole offscreen groups during paint and hit testing.
const BLOCK: usize = 32;

#[derive(Default)]
pub struct Scene {
    scroll_range: Option<std::ops::Range<f64>>,
    scroll_coverage: Option<std::ops::Range<f64>>,
    #[cfg(any(target_os = "android", target_os = "ios", test))]
    pub fields: Vec<u32>,
    #[cfg(any(target_os = "android", target_os = "ios", test))]
    pub field_revision: u32,
    spans: Vec<(f32, f32)>,
    pub revision: u32,
    pub order: Vec<u32>,
    pub nodes: HashMap<u32, Node>,
    animations: HashMap<u32, Tween>,
    pub content: f32,
}
impl Scene {
    pub fn animating(&self) -> bool {
        !self.animations.is_empty()
    }
    pub fn scroll_window(&self) -> Option<&std::ops::Range<f64>> {
        self.scroll_range.as_ref()
    }
    pub fn needs_scroll(&self, offset: f32) -> bool {
        self.scroll_range
            .as_ref()
            .is_some_and(|range| !range.contains(&f64::from(offset)))
    }
    pub fn covers(&self, offset: f32) -> bool {
        self.scroll_coverage
            .as_ref()
            .is_none_or(|range| range.contains(&f64::from(offset)))
    }
    #[cfg(any(target_os = "android", target_os = "ios", test))]
    pub fn fields_animating(&self) -> bool {
        !self.animations.is_empty()
            && self
                .fields
                .iter()
                .any(|id| self.animations.contains_key(id))
    }
    pub fn apply(&mut self, frame: Frame) -> Result<()> {
        if self.revision.checked_add(1) != Some(frame.revision) {
            return Err("out-of-order commit");
        }
        if frame.width <= 0. || frame.height <= 0. || frame.content < frame.height {
            return Err("invalid viewport");
        }
        if let Some(ref order) = frame.order {
            let mut next: HashSet<_> = self.nodes.keys().copied().collect();
            for id in &frame.removed {
                if !next.remove(id) {
                    return Err("unknown removed node");
                }
            }
            for node in &frame.changed {
                next.insert(node.id);
            }
            if next.len() != order.len() || !order.iter().all(|id| next.remove(id)) {
                return Err("invalid order");
            }
        } else if !frame.removed.is_empty()
            || frame
                .changed
                .iter()
                .any(|n| !self.nodes.contains_key(&n.id))
        {
            return Err("missing order");
        }
        #[cfg(any(target_os = "ios", target_os = "android"))]
        crate::access::commit(&frame);
        let mut reindex = frame.order.is_some();
        #[cfg(any(target_os = "android", target_os = "ios", test))]
        let mut update_fields = reindex;
        self.revision = frame.revision;
        self.scroll_range = frame.scroll_range;
        self.scroll_coverage = frame.scroll_coverage;
        self.content = frame.content;
        if let Some(order) = frame.order {
            self.order = order
        }
        for id in frame.removed {
            self.nodes.remove(&id);
            self.animations.remove(&id);
        }
        let mut clock = None;
        for mut node in frame.changed {
            let duration = (node.flags >> 8) & 0xffff;
            let id = node.id;
            #[cfg(any(target_os = "android", target_os = "ios", test))]
            if !update_fields {
                if node.field.is_some() {
                    self.field_revision = self.revision;
                }
                update_fields = node.field.is_some() != self.nodes[&id].field.is_some();
            }
            if !reindex && self.order.len() >= BLOCK * 4 {
                let prev = &self.nodes[&id];
                reindex = prev.rect.min.y != node.rect.min.y || prev.rect.max.y != node.rect.max.y;
            }
            if duration > 0 {
                if let Some(prev) = self.nodes.get(&id) {
                    let mut from = Visual::read(prev);
                    let to = Visual::read(&node);
                    // Flat descendants have their own coordinates. Keep the default responsive
                    // layout atomic and opt into moving a particular painted layer explicitly.
                    if node.flags & (1 << 27) == 0 {
                        from.rect = to.rect;
                    }
                    if from != to {
                        if !self.animations.get(&id).is_some_and(|a| a.to == to) {
                            let start = *clock.get_or_insert_with(Instant::now);
                            self.animations.insert(
                                id,
                                Tween {
                                    from,
                                    to,
                                    start,
                                    duration: Duration::from_millis(duration as u64),
                                },
                            );
                        }
                        from.apply(&mut node);
                    } else {
                        self.animations.remove(&id);
                    }
                }
            } else {
                self.animations.remove(&id);
            }
            self.nodes.insert(id, node);
        }
        #[cfg(any(target_os = "android", target_os = "ios", test))]
        if update_fields {
            self.field_revision = self.revision;
            self.fields.clear();
            self.fields.extend(
                self.order
                    .iter()
                    .copied()
                    .filter(|id| self.nodes[id].field.is_some()),
            );
        }
        if reindex {
            self.update_spans()
        }
        Ok(())
    }

    fn update_spans(&mut self) {
        self.spans.clear();
        if self.order.len() < BLOCK * 4 {
            return;
        }
        for group in self.order.chunks(BLOCK) {
            let mut min = f32::INFINITY;
            let mut max = f32::NEG_INFINITY;
            for id in group {
                let mut rect = self.nodes[id].rect;
                if let Some(tween) = self.animations.get(id) {
                    rect = rect.union(tween.to.rect);
                }
                min = min.min(rect.min.y);
                max = max.max(rect.max.y);
            }
            self.spans.push((min, max))
        }
    }

    pub fn candidates(&self, top: f32, bottom: f32) -> impl DoubleEndedIterator<Item = &u32> {
        self.order
            .chunks(BLOCK)
            .enumerate()
            .filter_map(move |(i, chunk)| {
                if let Some(&(min, max)) = self.spans.get(i) {
                    if min > bottom || max < top {
                        return None;
                    }
                }
                Some(chunk)
            })
            .flatten()
    }

    pub fn tick(&mut self, now: Instant) -> bool {
        self.animations
            .retain(|id, tween| tween.sample(now, self.nodes.get_mut(id).expect("active node")));
        !self.animations.is_empty()
    }
    pub fn hit(&self, x: f32, y: f32) -> Option<u32> {
        self.candidates(y, y).rev().copied().find(|id| {
            let n = &self.nodes[id];
            n.interactive() && n.rect.contains(pos2(x, y))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Also re-encoded and matched byte for byte in tests/renderer.test.mjs.
    fn bytes(index: usize) -> Vec<u8> {
        let raw = include_str!("sx01.hex").lines().nth(index).unwrap();
        (0..raw.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).unwrap())
            .collect()
    }
    fn frame(index: usize) -> Frame {
        Frame::decode(&bytes(index)).unwrap()
    }

    #[test]
    fn javascript_packets_and_native_tween() {
        let mut s = Scene::default();
        s.apply(frame(0)).unwrap();
        let n = &s.nodes[&2];
        assert_eq!(n.label, "accept");
        assert_eq!(n.text, "提交 🌊");
        assert_eq!(n.fill, Color32::from_rgb(0x30, 0x58, 0xf4));
        assert_eq!(s.hit(20., 20.), Some(2));
        s.apply(frame(1)).unwrap();
        let start = s.animations[&2].start;
        assert!(s.tick(start + Duration::from_millis(100)));
        assert_eq!(s.nodes[&2].rect.min, pos2(35., 35.));
        assert_eq!(s.hit(20., 20.), None);
        assert_eq!(s.hit(100., 40.), Some(2));
        // Retarget from the displayed position, without a jump or new React commits.
        s.apply(frame(2)).unwrap();
        let start = s.animations[&2].start;
        assert_eq!(s.nodes[&2].rect.min, pos2(35., 35.));
        assert!(!s.tick(start + Duration::from_millis(200)));
        assert_eq!(s.nodes[&2].rect.min, pos2(30., 30.));
        s.apply(frame(3)).unwrap();
        assert!(s.nodes.is_empty());
        assert!(s.order.is_empty());
        assert_eq!(s.hit(40., 40.), None);
    }

    #[test]
    fn scroll_ranges_preserve_fractional_thresholds_and_reset_on_unmount() {
        let packet = |start: f64, end: f64| {
            let raw = bytes(0);
            let mut out = b"SX02".to_vec();
            out.extend_from_slice(&raw[4..32]);
            out.extend_from_slice(&start.to_le_bytes());
            out.extend_from_slice(&end.to_le_bytes());
            out.extend_from_slice(&raw[32..]);
            out
        };
        let mut scene = Scene::default();
        scene
            .apply(Frame::decode(&packet(61.875, 92.25)).unwrap())
            .unwrap();
        assert!(!scene.needs_scroll(61.875));
        assert!(scene.needs_scroll(61.87));
        assert!(!scene.needs_scroll(92.24));
        assert!(scene.needs_scroll(92.25));
        scene.apply(frame(1)).unwrap();
        assert!(!scene.needs_scroll(10000.));
        for (a, b) in [(-1., 100.), (3., 1.), (f64::NAN, 4.), (0., f64::NAN)] {
            assert!(Frame::decode(&packet(a, b)).is_err());
        }
        assert!(Frame::decode(&packet(0., f64::INFINITY)).is_ok());
    }
    #[test]
    fn mounted_row_coverage_distinguishes_a_prefetch_from_a_large_jump() {
        let packet = |a: f64, b: f64| {
            let raw = bytes(0);
            let mut out = b"SX03".to_vec();
            out.extend_from_slice(&raw[4..32]);
            for n in [61.875, 92.25, a, b] {
                out.extend_from_slice(&n.to_le_bytes());
            }
            out.extend_from_slice(&raw[32..]);
            out
        };
        let mut scene = Scene::default();
        let raw = packet(31.5, 122.625);
        for cut in 0..raw.len() {
            assert!(Frame::decode(&raw[..cut]).is_err());
        }
        scene.apply(Frame::decode(&raw).unwrap()).unwrap();
        assert!(scene.covers(31.5) && scene.needs_scroll(31.5));
        assert!(scene.covers(70.) && !scene.needs_scroll(70.));
        assert!(scene.covers(92.25) && scene.needs_scroll(92.25));
        assert!(!scene.covers(122.625));
        assert!(!scene.covers(0.));
        assert!(!scene.covers(5_196_000.));
        for (a, b) in [(62., 100.), (0., 92.), (0., f64::NAN), (-1., 0.)] {
            assert!(Frame::decode(&packet(a, b)).is_err());
        }
        scene.apply(frame(1)).unwrap();
        assert!(scene.covers(5_196_000.));
    }
    #[test]
    fn controlled_editor_packets_and_sequence() {
        let mut s = Scene::default();
        for (index, hex) in include_str!("field.hex").lines().enumerate() {
            let raw: Vec<_> = (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
                .collect();
            for end in 0..raw.len() {
                assert!(Frame::decode(&raw[..end]).is_err())
            }
            s.apply(Frame::decode(&raw).unwrap()).unwrap();
            let n = &s.nodes[&2];
            assert!(n.interactive());
            let field = n.field.as_ref().unwrap();
            assert_eq!(field.inset, 12.);
            assert_eq!(field.placeholder, "名字");
            assert_eq!(field.sequence, if index == 0 { 0 } else { 2 });
        }
        assert_eq!(s.nodes[&2].text, "测试 🌊");
        assert_eq!(s.hit(40., 10.), Some(2));
    }
    #[test]
    fn invalid_packets_never_enter_a_live_scene() {
        let mut stream = bytes(0);
        for cut in 0..stream.len() {
            assert!(Frame::decode(&stream[..cut]).is_err());
        }
        stream.push(0);
        assert!(Frame::decode(&stream).is_err());
        for (offset, bad) in [
            (0, 0),
            (8, f32::NAN.to_bits()),
            (20, 0xffffffff - 1),
            (24, 0xffffffff),
            (28, 0xffffffff),
            (84, 0xffffffff),
        ] {
            let mut stream = bytes(0);
            stream[offset..offset + 4].copy_from_slice(&u32::to_le_bytes(bad));
            assert!(Frame::decode(&stream).is_err());
        }
        let mut stream = bytes(0);
        stream[88] = 0xff;
        assert!(Frame::decode(&stream).is_err());
        let mut s = Scene::default();
        s.apply(frame(0)).unwrap();
        assert!(s.apply(frame(0)).is_err());
        assert!(s.apply(frame(2)).is_err());
        let mut bad = frame(1);
        bad.order = Some(vec![100]);
        assert!(s.apply(bad).is_err());
        assert_eq!(s.revision, 1);
        assert_eq!(s.hit(11., 11.), Some(2));
        assert_eq!(s.content, 640.);
    }
    #[test]
    fn large_scenes_keep_z_order_and_skip_distant_rows() {
        let mut scene = Scene::default();
        let mut data = frame(0);
        data.order = Some((1..=10000).collect());
        data.changed = (1..=10000)
            .map(|id| {
                let mut item = frame(0).changed.pop().unwrap();
                item.id = id;
                item.rect = Rect::from_min_size(pos2(0., (id - 1) as f32 * 50.), vec2(320., 52.));
                item
            })
            .collect();
        data.content = 500002.;
        scene.apply(data).unwrap();
        assert!(scene.candidates(140000., 140800.).count() <= BLOCK * 2);
        assert_eq!(scene.hit(10., 140001.), Some(2801));
        let mut change = frame(1);
        change.changed[0].id = 10000;
        change.changed[0].rect = Rect::from_min_size(pos2(0., 140000.), vec2(320., 52.));
        scene.apply(change).unwrap();
        let start = scene.animations[&10000].start;
        scene.tick(start + Duration::from_millis(200));
        assert_eq!(scene.hit(10., 140001.), Some(10000));
        assert_eq!(scene.hit(10., 500001.), None);
    }
}
