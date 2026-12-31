//! Sinex already owns input, layout, text, and texture lifetimes. Use epaint's
//! rectangle tessellator directly, without a second UI context or font atlas.
use epaint::{ClippedPrimitive, Mesh, Primitive, Rect, RectShape, Tessellator};

pub(crate) struct Painter {
    pub clip: Rect,
    tessellator: Tessellator,
    jobs: Vec<ClippedPrimitive>,
}
impl Painter {
    pub fn new(clip: Rect, scale: f32) -> Self {
        Self {
            clip,
            // The only non-image RGBA texture is the solid white texel.
            tessellator: Tessellator::new(scale, Default::default(), [1, 1], Vec::new()),
            jobs: Vec::new(),
        }
    }
    pub fn rect(&mut self, shape: RectShape) {
        self.clipped_rect(self.clip, shape);
    }
    pub fn clipped_rect(&mut self, clip: Rect, shape: RectShape) {
        if !clip.is_positive() {
            return;
        }
        self.tessellator.set_clip_rect(clip);
        let id = shape.fill_texture_id();
        if let Some(ClippedPrimitive {
            clip_rect,
            primitive: Primitive::Mesh(prev),
        }) = self.jobs.last_mut()
        {
            if *clip_rect == clip && prev.texture_id == id {
                self.tessellator.tessellate_rect(&shape, prev);
                return;
            }
        }
        let mut mesh = Mesh::with_texture(id);
        self.tessellator.tessellate_rect(&shape, &mut mesh);
        if !mesh.is_empty() {
            self.jobs.push(ClippedPrimitive {
                clip_rect: clip,
                primitive: Primitive::Mesh(mesh),
            });
        }
    }
    pub fn glyphs(&mut self, clip: Rect, mesh: Mesh) {
        if !clip.is_positive() || mesh.is_empty() {
            return;
        }
        if let Some(ClippedPrimitive {
            clip_rect,
            primitive: Primitive::Mesh(prev),
        }) = self.jobs.last_mut()
        {
            if *clip_rect == clip && prev.texture_id == mesh.texture_id {
                prev.append(mesh);
                return;
            }
        }
        self.jobs.push(ClippedPrimitive {
            clip_rect: clip,
            primitive: Primitive::Mesh(mesh),
        });
    }
    pub fn finish(self) -> Vec<ClippedPrimitive> {
        self.jobs
    }
}
