//! A single indexed scene buffer. On scroll hits only a 16-byte projection
//! changes. No full-size intermediate render target or texture readback.
use super::PROJECTION_BYTES;
use epaint::{ClippedPrimitive, Primitive, Vertex};
use epaint::{Color32, Rect, TextureId};
use std::{collections::HashMap, mem::size_of, num::NonZeroU64, ops::Range};
use wgpu::{BufferUsages as Usage, Device, Queue};

struct Texture {
    resource: wgpu::Texture,
    binding: wgpu::BindGroup,
}
struct Draw {
    clip: Rect,
    texture: TextureId,
    indices: Range<u32>,
}

#[derive(Clone, Copy)]
pub struct View {
    pub size: [u32; 2],
    pub safe: Rect,
    pub scale: f32,
}

impl View {
    fn clip(self, area: Rect, shift: f32) -> Option<[u32; 4]> {
        let [w, h] = self.size;
        let rect = area
            .translate(epaint::vec2(0., -shift))
            .intersect(self.safe);
        if !rect.is_positive() {
            return None;
        }
        let px = |v: f32| (v * self.scale).round() as u32;
        let x = px(rect.left()).min(w);
        let y = px(rect.top()).min(h);
        let right = px(rect.right()).min(w);
        let bottom = px(rect.bottom()).min(h);
        (x < right && y < bottom).then_some([x, y, right - x, bottom - y])
    }
}

struct Uniform {
    buffer: wgpu::Buffer,
    binding: wgpu::BindGroup,
    last: [f32; 4],
}

pub struct Stream {
    pipeline: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    uniform: Option<Uniform>,
    textures: HashMap<TextureId, Texture>,
    buffer: wgpu::Buffer,
    index_start: u64,
    draws: Vec<Draw>,
}

fn geometry(device: &Device, size: u64) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Sinex scene"),
        size,
        usage: Usage::VERTEX | Usage::INDEX | Usage::COPY_DST,
        mapped_at_creation: false,
    })
}

impl Stream {
    pub fn new(device: &Device, format: wgpu::TextureFormat, push: bool) -> Self {
        // A uniform upload on each scroll hit allocates a staging copy even
        // though no geometry changed. Inline all four floats when available.
        let declaration = if push {
            "var<push_constant> projection: Projection;"
        } else {
            "@group(1) @binding(0) var<uniform> projection: Projection;"
        };
        let source = format!("{declaration}\n{}", include_str!("sinex.wgsl"));
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Sinex retained UI"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let layout = push.then(|| {
            let textures = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("Sinex image and sampler"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("Sinex inline viewport"),
                bind_group_layouts: &[&textures],
                push_constant_ranges: &[wgpu::PushConstantRange {
                    stages: wgpu::ShaderStages::VERTEX,
                    range: 0..PROJECTION_BYTES,
                }],
            })
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Sinex retained UI"),
            layout: layout.as_ref(),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("project"),
                buffers: &[wgpu::VertexBufferLayout {
                    array_stride: size_of::<Vertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![0=>Float32x2,1=>Float32x2,2=>Unorm8x4],
                }],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some(if format.is_srgb() {
                    "srgb_attachment"
                } else {
                    "rgba"
                }),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview: None,
            cache: None,
        });
        let uniform = (!push).then(|| {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("Sinex projection"),
                size: PROJECTION_BYTES.into(),
                usage: Usage::UNIFORM | Usage::COPY_DST,
                mapped_at_creation: false,
            });
            let binding = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("Sinex viewport"),
                layout: &pipeline.get_bind_group_layout(1),
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: buffer.as_entire_binding(),
                }],
            });
            Uniform {
                buffer,
                binding,
                last: [0.; 4],
            }
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Self {
            pipeline,
            sampler,
            uniform,
            textures: HashMap::new(),
            buffer: geometry(device, 65536),
            index_start: 0,
            draws: Vec::new(),
        }
    }

    fn allocate(
        &mut self,
        device: &Device,
        id: TextureId,
        size: wgpu::Extent3d,
        format: wgpu::TextureFormat,
    ) {
        let resource = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Sinex atlas or image"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = resource.create_view(&Default::default());
        let binding = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Sinex texture"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        });
        self.textures.insert(id, Texture { resource, binding });
    }

    pub fn update_glyphs(
        &mut self,
        device: &Device,
        queue: &Queue,
        delta: crate::text::AtlasDelta,
    ) {
        use crate::text::{AtlasDelta, SIDE};
        match delta {
            AtlasDelta::Free(id) => self.free_texture(&id),
            AtlasDelta::Shelf {
                texture,
                origin,
                size,
                pixels,
            } => {
                if !self.textures.contains_key(&texture) {
                    self.allocate(
                        device,
                        texture,
                        wgpu::Extent3d {
                            width: SIDE as u32,
                            height: SIDE as u32,
                            depth_or_array_layers: 1,
                        },
                        wgpu::TextureFormat::R8Unorm,
                    );
                }
                queue.write_texture(
                    wgpu::TexelCopyTextureInfo {
                        texture: &self.textures[&texture].resource,
                        mip_level: 0,
                        origin: wgpu::Origin3d {
                            x: origin[0] as u32,
                            y: origin[1] as u32,
                            z: 0,
                        },
                        aspect: wgpu::TextureAspect::All,
                    },
                    &pixels,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(SIDE as u32),
                        rows_per_image: None,
                    },
                    wgpu::Extent3d {
                        width: size[0] as u32,
                        height: size[1] as u32,
                        depth_or_array_layers: 1,
                    },
                );
            }
        }
    }
    pub fn upload_image(
        &mut self,
        device: &Device,
        queue: &Queue,
        id: TextureId,
        dimensions: [usize; 2],
        pixels: &[Color32],
    ) {
        let [width, height] = dimensions.map(|n| n as u32);
        let size = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        };
        self.allocate(device, id, size, wgpu::TextureFormat::Rgba8Unorm);
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.textures[&id].resource,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(pixels),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: None,
            },
            size,
        );
    }
    pub fn free_texture(&mut self, id: &TextureId) {
        self.textures.remove(id);
    }

    // Stage both arrays in one allocation and adjust all indices to address
    // the same vertex origin. This also works on downlevel devices.
    pub fn upload(&mut self, device: &Device, queue: &Queue, jobs: &[ClippedPrimitive]) -> usize {
        let mesh = |i: usize| match &jobs[i].primitive {
            Primitive::Mesh(m) => m,
            Primitive::Callback(_) => unreachable!("Sinex emits meshes only"),
        };
        let vertices: usize = (0..jobs.len()).map(|i| mesh(i).vertices.len()).sum();
        let indices: usize = (0..jobs.len()).map(|i| mesh(i).indices.len()).sum();
        let bytes = vertices * size_of::<Vertex>();
        let total = bytes + indices * 4;
        self.draws.clear();
        self.index_start = bytes as u64;
        if indices == 0 {
            return 0;
        }
        if total as u64 > self.buffer.size() {
            self.buffer = geometry(
                device,
                (total.next_power_of_two() as u64).min(device.limits().max_buffer_size),
            );
        }
        let mut staging = queue
            .write_buffer_with(&self.buffer, 0, NonZeroU64::new(total as u64).unwrap())
            .expect("Sinex mesh staging");
        let (vertex_bytes, index_bytes) = staging.split_at_mut(bytes);
        let mut v = 0;
        let mut i = 0;
        for (j, job) in jobs.iter().enumerate() {
            let m = mesh(j);
            let begin = i;
            let end = i + m.indices.len();
            for (dest, index) in index_bytes[i * 4..end * 4]
                .chunks_exact_mut(4)
                .zip(&m.indices)
            {
                dest.copy_from_slice(&(v as u32 + index).to_ne_bytes());
            }
            i = end;
            let start = v * size_of::<Vertex>();
            v += m.vertices.len();
            vertex_bytes[start..v * size_of::<Vertex>()]
                .copy_from_slice(bytemuck::cast_slice(&m.vertices));
            self.draws.push(Draw {
                clip: job.clip_rect,
                texture: m.texture_id,
                indices: begin as u32..i as u32,
            });
        }
        total
    }

    pub fn submit(
        &mut self,
        device: &Device,
        queue: &Queue,
        view: &wgpu::TextureView,
        viewport: View,
        scroll: f32,
        clear: wgpu::Color,
    ) -> usize {
        let [w, h] = viewport.size;
        let projection = [
            2. * viewport.scale / w as f32,
            -2. * viewport.scale / h as f32,
            scroll,
            0., // 16-byte projection alignment
        ];
        if let Some(u) = &mut self.uniform {
            if u.last != projection {
                u.last = projection;
                queue.write_buffer(&u.buffer, 0, bytemuck::cast_slice(&projection));
            }
        }
        let mut encoder = device.create_command_encoder(&Default::default());
        let mut issued = 0;
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Sinex frame"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(clear),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            if !self.draws.is_empty() {
                pass.set_pipeline(&self.pipeline);
                if let Some(u) = &self.uniform {
                    pass.set_bind_group(1, &u.binding, &[]);
                } else {
                    pass.set_push_constants(
                        wgpu::ShaderStages::VERTEX,
                        0,
                        bytemuck::cast_slice(&projection),
                    );
                }
                pass.set_vertex_buffer(0, self.buffer.slice(..self.index_start));
                pass.set_index_buffer(
                    self.buffer.slice(self.index_start..),
                    wgpu::IndexFormat::Uint32,
                );
                let mut previous = None;
                for draw in &self.draws {
                    let Some(area) = viewport.clip(draw.clip, scroll) else {
                        continue;
                    };
                    if previous != Some(area) {
                        pass.set_scissor_rect(area[0], area[1], area[2], area[3]);
                        previous = Some(area)
                    }
                    pass.set_bind_group(0, &self.textures[&draw.texture].binding, &[]);
                    pass.draw_indexed(draw.indices.clone(), 0, 0..1);
                    issued += 1;
                }
            }
        }
        queue.submit([encoder.finish()]);
        issued
    }
}
