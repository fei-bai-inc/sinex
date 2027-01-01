//! Run with npm run test:gpu. Read back both rendering paths from an actual
//! adapter, including the edges of the safe area and partially clipped rows.
use super::*;
use crate::scene::{Frame, Node};
use std::sync::Weak;

const WIDTH: u32 = 640;
const HEIGHT: u32 = 576;
fn rows(width: f32, origin: f32) -> Scene {
    let mut nodes = Vec::new();
    for i in 0..70 {
        let rect = if i == 0 {
            Rect::from_min_size(pos2(0., 0.), vec2(width, origin + 2500.))
        } else {
            Rect::from_min_size(
                pos2(9.5, origin + (i - 1) as f32 * 36.25 + 3.),
                vec2(width - 19., if i % 3 == 0 { 15. } else { 32. }),
            )
        };
        nodes.push(Node {
            id: i + 1,
            rect,
            fill: if i == 0 {
                Color32::from_rgb(232, 235, 245)
            } else {
                Color32::WHITE
            },
            border: Color32::from_rgb(42, 56, 139),
            ink: Color32::from_rgb(21, 29, 67),
            radius: if i == 0 { 0. } else { 9. },
            line: if i % 3 == 1 { 1. } else { 0. },
            font: 16.,
            flags: if i % 2 == 1 { 1 } else { 4 },
            text: if i == 0 {
                String::new()
            } else {
                format!("Record {i}    Test glyphs café / 0123456789")
            },
            label: String::new(),
            field: None,
        })
    }
    let mut scene = Scene::default();
    scene
        .apply(Frame {
            revision: 1,
            scroll_range: None,
            scroll_coverage: None,
            width,
            height: 500.,
            content: origin + 2500.,
            order: Some(nodes.iter().map(|x| x.id).collect()),
            removed: vec![],
            changed: nodes,
        })
        .unwrap();
    scene
}

fn pixels(device: &wgpu::Device, queue: &wgpu::Queue, texture: &wgpu::Texture) -> Vec<u8> {
    let target = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Sinex GPU comparison"),
        size: (WIDTH * HEIGHT * 4) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &target,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(WIDTH * 4),
                rows_per_image: None,
            },
        },
        texture.size(),
    );
    queue.submit([encoder.finish()]);
    let slice = target.slice(..);
    slice.map_async(wgpu::MapMode::Read, Result::unwrap);
    let _ = device.poll(wgpu::Maintain::Wait);
    let result = slice.get_mapped_range().to_vec();
    target.unmap();
    result
}
fn setup() -> (wgpu::Device, wgpu::Queue, wgpu::Texture, bool) {
    let instance = wgpu::Instance::default();
    let adapter =
        pollster::block_on(instance.request_adapter(&Default::default())).expect("No GPU adapter");
    println!("GPU: {:?}", adapter.get_info());
    let options = device_options(&adapter);
    let push = options
        .required_features
        .contains(wgpu::Features::PUSH_CONSTANTS);
    println!("Inline projection: {push}");
    let (device, queue) = pollster::block_on(adapter.request_device(&options, None)).unwrap();
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let image = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Sinex offscreen"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    (device, queue, image, push)
}

fn graphics(device: &wgpu::Device, queue: &wgpu::Queue, inline: bool) -> Graphics {
    Graphics::new(
        device.clone(),
        queue.clone(),
        wgpu::TextureFormat::Rgba8Unorm,
        None,
        Arc::new(|_| None),
        Weak::new(),
        inline,
    )
}

// Cover the hardware sRGB transfer function with a real render pass. The
// background changes while the scroll is cached, then becomes ineligible.
fn check_bar_colors(device: &wgpu::Device, queue: &wgpu::Queue, inline: bool) {
    let format = wgpu::TextureFormat::Rgba8UnormSrgb;
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Sinex sRGB insets"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let target = texture.create_view(&Default::default());
    let mut core = Graphics::new(
        device.clone(),
        queue.clone(),
        format,
        None,
        Arc::new(|_| None),
        Weak::new(),
        inline,
    );
    let viewport = View {
        size: [WIDTH, HEIGHT],
        safe: Rect::from_min_max(pos2(12., 43.), pos2(628., 529.)),
        scale: 1.,
    };
    let mut scene = rows(viewport.safe.width(), 0.);
    for (fill, radius) in [
        (Color32::from_rgb(245, 247, 251), 0.),
        (Color32::from_rgb(18, 22, 35), 0.),
        (Color32::from_rgba_unmultiplied(30, 40, 50, 150), 0.),
        (Color32::BLACK, 6.),
    ] {
        let root = scene.nodes.get_mut(&1).unwrap();
        root.fill = fill;
        root.radius = radius;
        scene.revision += 1;
        let opaque = fill.a() == 255 && radius == 0.;
        let expected = if opaque { fill } else { Color32::WHITE };
        for offset in [0., 8.] {
            let bg = core.paint(
                &target,
                &scene,
                viewport,
                offset,
                Interaction {
                    pressed: None,
                    focus: None,
                    editor: None,
                },
            );
            assert_eq!(core.stats.reused, offset > 0.);
            assert_eq!(bg, expected);
            let image = pixels(device, queue, &texture);
            for (x, y) in [(0, 0), (9, 120), (300, 10), (635, 230), (250, 561)] {
                let i = (y * WIDTH as usize + x) * 4;
                for (value, want) in image[i..i + 4].iter().zip(expected.to_array()) {
                    assert!(
                        value.abs_diff(want) <= 1,
                        "inset {x},{y} got {value} expected {want}"
                    );
                }
            }
        }
    }
}

#[test]
#[ignore = "requires a graphics adapter"]
fn compare_retained_and_repaint() {
    let (device, queue, image, push) = setup();
    check_bar_colors(&device, &queue, push);
    let target = image.create_view(&Default::default());
    let core = |inline| graphics(&device, &queue, inline);
    let mut fast = core(push);
    let mut fallback = push.then(|| core(false));
    let mut control = core(false);
    control.reuse = false;
    let mut failures = Vec::new();
    let mut records = Vec::new();
    for (scale, origin) in [1., 2., 2.625, 3.]
        .into_iter()
        .flat_map(|s| [(s, 0.), (s, 5_196_000.)])
    {
        let safe = Rect::from_min_max(
            pos2(12. / scale, 43. / scale),
            pos2(628. / scale, 529. / scale),
        );
        let viewport = View {
            size: [WIDTH, HEIGHT],
            safe,
            scale,
        };
        let mut scene = rows(safe.width(), origin);
        let mut hits = 0;
        for (i, offset) in [
            0., 7.25, 33., 55.375, 8.5, 635., 667., 676., 667., 735., 900., 907., 908., 909., 910.,
            911.,
        ]
        .into_iter()
        .enumerate()
        {
            let offset = offset + origin;
            if i == 12 {
                scene.nodes.get_mut(&27).unwrap().fill = Color32::RED;
                scene.revision += 1;
            }
            let draw = |g: &mut Graphics| {
                g.paint(
                    &target,
                    &scene,
                    viewport,
                    offset,
                    Interaction {
                        pressed: if i == 13 { Some(27) } else { None },
                        focus: None,
                        editor: None,
                    },
                );
                pixels(&device, &queue, &image)
            };
            let a = draw(&mut fast);
            let b = draw(&mut control);
            if let Some(uniform) = fallback.as_mut() {
                let c = draw(uniform);
                assert!(
                    a == c,
                    "projection mismatch at {scale}x, {origin}, frame {i}"
                );
                assert_eq!(uniform.stats.reused, fast.stats.reused);
            }
            if let Some(dir) = std::env::var_os("SINEX_PIXEL_SAMPLES") {
                if i == 1 || i == 12 {
                    std::fs::write(
                        std::path::Path::new(&dir).join(format!("{scale}-{origin}-{i}.rgba")),
                        &b,
                    )
                    .unwrap();
                }
            }
            assert!(!control.stats.reused);
            if [0, 5, 12, 13, 14].contains(&i) {
                assert!(!fast.stats.reused)
            }
            if fast.stats.reused {
                hits += 1;
                assert_eq!(fast.stats.mesh_bytes, 0)
            }
            // Only the opaque root may extend behind any of the four insets.
            let (rows, _) = a.as_chunks::<{ WIDTH as usize * 4 }>();
            for (y, row) in rows.iter().enumerate() {
                let filled = |bytes: &[u8]| {
                    bytes
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .all(|p| *p == [232, 235, 245, 255])
                };
                if (43..529).contains(&y) {
                    assert!(filled(&row[..12 * 4]) && filled(&row[628 * 4..]));
                } else {
                    assert!(filled(row));
                }
            }
            assert!(a.iter().filter(|v| **v < 128).count() > 1500);
            let mut different_pixels = 0_u32;
            let mut max_delta = 0_u8;
            let errors = a
                .as_chunks::<4>()
                .0
                .iter()
                .zip(b.as_chunks::<4>().0)
                .enumerate()
                .filter_map(|(p, (x, y))| {
                    let n = x.iter().zip(y).map(|(u, v)| u.abs_diff(*v)).max().unwrap();
                    max_delta = max_delta.max(n);
                    different_pixels += u32::from(n != 0);
                    (n > 2).then_some((n, p % WIDTH as usize, p / WIDTH as usize))
                })
                .collect::<Vec<_>>();
            if !errors.is_empty() {
                failures.push((scale, offset, errors.len(), errors.iter().max().copied()));
            }
            records.push(serde_json::json!({
                "scale":scale, "origin":origin, "offset":offset, "frame":i, "reused":fast.stats.reused,
                "differentPixels":different_pixels, "maxChannelDelta":max_delta,
            }));
        }
        println!("scale={scale} origin={origin} reused={hits}/16");
        assert!(hits >= 8);
    }
    assert!(
        failures.is_empty(),
        "Pixel mismatches (scale, offset, count, maximum): {failures:?}"
    );
    if let Some(dir) = std::env::var_os("SINEX_PIXEL_SAMPLES") {
        let report = serde_json::json!({
            "width":WIDTH,"height":HEIGHT,"format":"RGBA8Unorm","inlineCompared":push,
            "samples":records
        });
        std::fs::write(
            std::path::Path::new(&dir).join("readback.json"),
            serde_json::to_string_pretty(&report).unwrap() + "\n",
        )
        .unwrap();
    }
}

#[test]
#[ignore = "run with npm run bench:projection on a capable GPU"]
fn bench_projection() {
    let (device, queue, image, push) = setup();
    assert!(push, "Projection benchmark needs push constants");
    let target = image.create_view(&Default::default());
    let scale = 2.625;
    let safe = Rect::from_min_max(
        pos2(12. / scale, 43. / scale),
        pos2(628. / scale, 529. / scale),
    );
    let viewport = View {
        size: [WIDTH, HEIGHT],
        safe,
        scale,
    };
    let scene = rows(safe.width(), 0.);
    let mut graphics = [
        graphics(&device, &queue, true),
        graphics(&device, &queue, false),
    ];
    let mut rounds = Vec::new();
    // Submit identical scroll offsets to the same texture. Alternate which
    // path goes first on every pair and wait for GPU idle outside the timer.
    for round in 0..6 {
        let mut samples: [Vec<u64>; 2] = [Vec::with_capacity(300), Vec::with_capacity(300)];
        for index in 0..330 {
            let offset = (index % 80) as f32;
            let first = (round + index) % 2;
            for path in [first, 1 - first] {
                let g = &mut graphics[path];
                let start = Instant::now();
                g.paint(
                    &target,
                    &scene,
                    viewport,
                    offset,
                    Interaction {
                        pressed: None,
                        focus: None,
                        editor: None,
                    },
                );
                let ns = start.elapsed().as_nanos() as u64;
                let _ = device.poll(wgpu::Maintain::Wait);
                if index >= 30 {
                    assert!(g.stats.reused);
                    assert_eq!(g.stats.mesh_bytes, 0);
                    assert!(g.stats.draws > 0);
                    samples[path].push(ns);
                }
            }
        }
        rounds.push(serde_json::json!({"pushNs":samples[0],"uniformNs":samples[1]}));
    }
    println!(
        "projection_results={}",
        serde_json::json!({
            "width":WIDTH,"height":HEIGHT,"scale":scale,"warmup":30,"rounds":rounds
        })
    );
}
