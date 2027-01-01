//! Decode packaged images on demand off the UI thread. The draw loop only uploads completed images.
use crate::gpu::Painter;
use epaint::{Color32, ColorImage, Rect, TextureId, Vec2};
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{
        mpsc::{sync_channel, Receiver, SyncSender},
        Arc, Weak,
    },
    thread,
};
use winit::window::Window;

pub type Source = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;
const BUDGET: usize = 32 * 1024 * 1024;

fn decode(bytes: Vec<u8>) -> Option<ColorImage> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let (w, h) = reader.info().size();
    if w == 0 || w > 2048 || h == 0 || h > 2048 {
        return None;
    }
    let mut data = vec![0; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut data).ok()?;
    let pixels = &data[..frame.buffer_size()];
    let size = [frame.width as usize, frame.height as usize];
    match frame.color_type {
        png::ColorType::Rgba => Some(ColorImage::from_rgba_unmultiplied(size, pixels)),
        png::ColorType::Rgb => Some(ColorImage::from_rgb(size, pixels)),
        png::ColorType::Grayscale => Some(ColorImage::from_gray(size, pixels)),
        png::ColorType::GrayscaleAlpha => {
            let gray = pixels
                .as_chunks::<2>()
                .0
                .iter()
                .map(|p| Color32::from_rgba_unmultiplied(p[0], p[0], p[0], p[1]))
                .collect();
            Some(ColorImage { size, pixels: gray })
        }
        _ => None,
    }
}

struct Worker {
    requests: SyncSender<String>,
    responses: Receiver<(String, Option<ColorImage>)>,
}
impl Worker {
    fn start(load: Source, window: Weak<Window>) -> Self {
        let (requests, rx) = sync_channel::<String>(16);
        let (ready, responses) = sync_channel(2);
        thread::Builder::new()
            .name("sinex-png".into())
            .spawn(move || {
                for id in rx {
                    let image = load(&id).and_then(decode);
                    if ready.send((id, image)).is_err() {
                        break;
                    }
                    if let Some(w) = window.upgrade() {
                        w.request_redraw()
                    } else {
                        break;
                    }
                }
            })
            .expect("Sinex image worker");
        Self {
            requests,
            responses,
        }
    }
}

struct Entry {
    texture: Option<(TextureId, [usize; 2])>,
    loaded: bool,
    used: u64,
}
pub struct Images {
    source: Source,
    window: Weak<Window>,
    worker: Option<Worker>,
    entries: HashMap<String, Entry>,
    frame: u64,
    bytes: usize,
    next_id: u64,
}

fn mapping(rect: Rect, size: Vec2, fit: u32) -> (Rect, Rect) {
    let uv = Rect::from_min_max(epaint::Pos2::ZERO, epaint::pos2(1., 1.));
    let ratio = rect.size() / size;
    match fit {
        1 => (
            rect,
            Rect::from_center_size(uv.center(), ratio / ratio.max_elem()),
        ),
        2 => (rect, uv),
        _ => (
            Rect::from_center_size(rect.center(), size * ratio.min_elem()),
            uv,
        ),
    }
}
impl Images {
    pub fn new(source: Source, window: Weak<Window>) -> Self {
        Self {
            source,
            window,
            worker: None,
            entries: HashMap::new(),
            frame: 0,
            bytes: 0,
            next_id: 1,
        }
    }
    pub fn prepare(&mut self, mut upload: impl FnMut(TextureId, &ColorImage)) -> bool {
        self.frame += 1;
        let Some(worker) = &self.worker else {
            return false;
        };
        let mut changed = false;
        // Bound uploads in one repaint. More completed work wakes the event loop again.
        for (id, image) in worker.responses.try_iter().take(2) {
            changed = true;
            let Some(entry) = self.entries.get_mut(&id) else {
                continue;
            };
            entry.loaded = true;
            if let Some(image) = image {
                self.bytes += image.pixels.len() * 4;
                let key = TextureId::Managed(self.next_id);
                self.next_id += 1;
                upload(key, &image);
                entry.texture = Some((key, image.size));
            } else {
                eprintln!("Sinex missing or invalid PNG: {id}")
            }
        }
        changed
    }
    pub fn draw(&mut self, painter: &mut Painter, rect: Rect, radius: u8, id: &str, fit: u32) {
        if !rect.is_positive() {
            return;
        }
        if let Some(entry) = self.entries.get_mut(id) {
            entry.used = self.frame;
            if let Some((texture, [w, h])) = entry.texture {
                let (dst, uv) = mapping(rect, epaint::vec2(w as f32, h as f32), fit);
                painter.rect(
                    epaint::RectShape::filled(dst, radius, Color32::WHITE)
                        .with_texture(texture, uv),
                );
            }
            return;
        }
        if id.is_empty()
            || id.len() > 64
            || !id.as_bytes()[0].is_ascii_lowercase()
            || !id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
        {
            return;
        }
        let worker = self
            .worker
            .get_or_insert_with(|| Worker::start(self.source.clone(), self.window.clone()));
        if worker.requests.try_send(id.to_owned()).is_ok() {
            self.entries.insert(
                id.into(),
                Entry {
                    texture: None,
                    loaded: false,
                    used: self.frame,
                },
            );
        }
    }
    pub fn prune(&mut self, mut evict: impl FnMut(TextureId)) {
        if self.bytes > BUDGET || self.entries.len() > 256 {
            self.entries.retain(|_, entry| {
                if !entry.loaded || entry.used == self.frame {
                    return true;
                }
                if let Some((id, [w, h])) = entry.texture {
                    evict(id);
                    self.bytes -= w * h * 4;
                }
                false
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use epaint::{pos2, vec2};
    #[test]
    fn texture_lifetime_tracks_visible_images_and_the_cache_budget() {
        let (requests, _rx) = sync_channel::<String>(4);
        let (tx, responses) = sync_channel(4);
        let mut images = Images::new(Arc::new(|_| None), Weak::new());
        images.worker = Some(Worker {
            requests,
            responses,
        });
        let rect = Rect::from_min_size(pos2(0., 0.), vec2(100., 100.));
        let mut painter = Painter::new(rect, 1.);
        for id in ["one", "two", "waiting"] {
            images.draw(&mut painter, rect, 0, id, 0);
        }
        for id in ["one", "two"] {
            tx.send((id.into(), Some(ColorImage::new([4, 4], Color32::RED))))
                .unwrap();
        }
        let mut uploaded = vec![];
        assert!(images.prepare(|id, image| uploaded.push((id, image.size))));
        assert_eq!(
            uploaded,
            [
                (TextureId::Managed(1), [4, 4]),
                (TextureId::Managed(2), [4, 4])
            ]
        );
        assert_eq!(images.bytes, 128);
        images.draw(&mut painter, rect, 1, "two", 2);
        let jobs = painter.finish();
        assert_eq!(jobs.len(), 1);
        let epaint::Primitive::Mesh(draw) = &jobs[0].primitive else {
            panic!("expected textured geometry")
        };
        assert_eq!(draw.texture_id, TextureId::Managed(2));
        assert!(draw.is_valid() && !draw.is_empty());
        // Simulate pressure without allocating a full page of large images.
        images.bytes = BUDGET + 1;
        let mut freed = vec![];
        images.prune(|id| freed.push(id));
        assert_eq!(freed, [TextureId::Managed(1)]);
        assert_eq!(images.bytes, BUDGET + 1 - 64);
        assert!(images.entries.contains_key("two") && images.entries.contains_key("waiting"));
        assert!(!images.entries.contains_key("one"));
    }
    #[test]
    fn decoding_and_aspect_modes() {
        let image = decode(
            include_bytes!("../../templates/Assets.xcassets/AppIcon.appiconset/Sinex.png").to_vec(),
        )
        .unwrap();
        assert_eq!(image.size, [1024, 1024]);
        assert!(decode(vec![0, 1, 2]).is_none());
        let rect = Rect::from_min_size(pos2(0., 0.), vec2(120., 80.));
        let (fit, uv) = mapping(rect, vec2(50., 100.), 0);
        assert_eq!(fit, Rect::from_min_max(pos2(40., 0.), pos2(80., 80.)));
        assert_eq!(uv.size(), Vec2::splat(1.));
        let (fit, uv) = mapping(rect, vec2(50., 100.), 1);
        assert_eq!(fit, rect);
        assert!((uv.height() - 1. / 3.).abs() < 0.00001);
        assert_eq!(mapping(rect, vec2(50., 100.), 2).0, rect);
    }
}
