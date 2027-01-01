//! Reorder disjoint triangles only. At a scrolling list boundary this lets
//! backgrounds share a draw and glyphs share another, without changing the
//! paint order of a single overlapping pixel.
use epaint::Rect;
use epaint::{ClippedPrimitive, Primitive};

pub(super) fn batch(jobs: Vec<ClippedPrimitive>) -> Vec<ClippedPrimitive> {
    if jobs.len() < 4 {
        return jobs;
    }
    let mut out: Vec<ClippedPrimitive> = Vec::with_capacity(jobs.len());
    let mut bounds = Vec::<Rect>::with_capacity(jobs.len());
    'next: for job in jobs {
        let Primitive::Mesh(incoming) = &job.primitive else {
            out.push(job);
            bounds.push(Rect::EVERYTHING);
            continue;
        };
        let rect = incoming.calc_bounds();
        // A bounded search also keeps scenes with many textures linear.
        for index in (out.len().saturating_sub(8)..out.len()).rev() {
            let item = &mut out[index];
            if let Primitive::Mesh(previous) = &mut item.primitive {
                if previous.texture_id == incoming.texture_id && item.clip_rect == job.clip_rect {
                    previous.append_ref(incoming);
                    bounds[index] = bounds[index].union(rect);
                    continue 'next;
                }
            }
            // Conservative screen-space bounds include antialiasing fringes.
            if bounds[index].intersects(rect) {
                break;
            }
        }
        out.push(job);
        bounds.push(rect);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use epaint::{pos2, vec2, Color32, Mesh, TextureId};
    fn box_at(y: f32, texture: u64) -> ClippedPrimitive {
        let mut mesh = Mesh::with_texture(TextureId::User(texture));
        mesh.add_rect_with_uv(
            Rect::from_min_size(pos2(0., y), vec2(20., 8.)),
            Rect::ZERO,
            Color32::WHITE,
        );
        ClippedPrimitive {
            clip_rect: Rect::EVERYTHING,
            primitive: Primitive::Mesh(mesh),
        }
    }

    #[test]
    fn merges_disjoint_rows_but_respects_overlays_and_clips() {
        let rows = batch(vec![
            box_at(0., 0),
            box_at(0., 1),
            box_at(12., 0),
            box_at(12., 1),
        ]);
        assert_eq!(rows.len(), 2);
        for row in rows {
            let Primitive::Mesh(m) = row.primitive else {
                panic!()
            };
            assert_eq!(m.indices.len(), 12);
            assert!(m.is_valid());
        }
        let overlay = batch(vec![
            box_at(0., 0),
            box_at(0., 1),
            box_at(5., 0),
            box_at(5., 1),
        ]);
        assert_eq!(overlay.len(), 4);
        let mut clipped = box_at(12., 0);
        clipped.clip_rect = Rect::from_min_max(pos2(0., 0.), pos2(15., 15.));
        // The clip prevents merging the two backgrounds. The last label
        // overlaps the clipped background, so it cannot move ahead of it.
        assert_eq!(
            batch(vec![box_at(0., 0), box_at(0., 1), clipped, box_at(12., 1)]).len(),
            4
        );
    }
    #[test]
    fn preserves_the_order_of_all_overlapping_geometry() {
        let mut input = Vec::new();
        let mut rects = Vec::new();
        for i in 0..200 {
            let mut item = box_at(((i * 43) % 140) as f32, (i % 3) as u64);
            let Primitive::Mesh(mesh) = &mut item.primitive else {
                unreachable!()
            };
            for vertex in &mut mesh.vertices {
                vertex.pos.x += ((i * 13) % 57) as f32;
                vertex.color = Color32::from_rgb(i as u8, 0, 0)
            }
            rects.push(mesh.calc_bounds());
            input.push(item);
        }
        let out = batch(input);
        assert!(out.len() < rects.len());
        let mut order = Vec::new();
        for item in out {
            let Primitive::Mesh(mesh) = item.primitive else {
                unreachable!()
            };
            for quad in mesh.vertices.as_chunks::<4>().0 {
                order.push(quad[0].color.r() as usize)
            }
        }
        assert_eq!(order.len(), rects.len());
        for (i, &a) in order.iter().enumerate() {
            for &b in &order[i + 1..] {
                if rects[a].intersects(rects[b]) {
                    assert!(a < b, "{a} reordered before {b}")
                }
            }
        }
    }
}
