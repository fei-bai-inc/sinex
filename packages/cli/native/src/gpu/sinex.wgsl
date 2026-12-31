// The attachment clear covers the insets. All meshes use the same projection.
struct Projection {
    factor: vec2<f32>,
    scroll: f32,
    padding: f32,
}
// Stream adds the projection binding for the selected device.
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var filtering: sampler;

struct Output {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) tint: vec4<f32>,
}

@vertex fn project(
    @location(0) pos: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) tint: vec4<f32>,
) -> Output {
    let xy = (pos - vec2(0., projection.scroll)) * projection.factor + vec2(-1., 1.);
    return Output(vec4(xy, 0., 1.), uv, tint);
}

// Atlas UVs occupy [-1,0), image and solid UVs [0,1]. Expand glyph
// coverage to premultiplied white without switching pipelines.
fn sample_ui(in: Output) -> vec4<f32> {
    let mask = in.uv.x < 0.;
    let uv = in.uv + vec2(select(0., 1., mask), 0.);
    let pixel = textureSample(image, filtering, uv);
    return in.tint * select(pixel, pixel.rrrr, mask);
}

@fragment fn rgba(in: Output) -> @location(0) vec4<f32> {
    return sample_ui(in);
}

// Some swapchains perform the final transfer function in hardware.
@fragment fn srgb_attachment(in: Output) -> @location(0) vec4<f32> {
    let c = sample_ui(in);
    let linear = select(pow((c.rgb + 0.055) / 1.055, vec3(2.4)),
                        c.rgb / 12.92, c.rgb <= vec3(0.04045));
    return vec4(linear, c.a);
}
