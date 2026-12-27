struct Now { size: vec2f, lead: f32, spare: f32 }
@group(0) @binding(0) var<uniform> now: Now;
struct Grain { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) light: vec3f }

@vertex fn place(@builtin(vertex_index) i: u32, @location(0) grain: vec4f) -> Grain {
  let q = vec2f(f32((0x1Cu >> i) & 1u), f32((0x32u >> i) & 1u)) * 2. - 1.;
  let near = 1. + grain.z * 0.6;
  let shape = vec2f(min(1., now.size.y / now.size.x), min(1., now.size.x / now.size.y));
  let spot = grain.xy * near * 1.5 + q * (0.009 + 0.002 * clamp(grain.z, 0., 1.));
  let color = mix(vec3f(0.88, 0.95, 1.), vec3f(0.13, 0.12, 0.96), clamp(grain.w * 1.6 - now.lead, 0., 1.));
  return Grain(vec4f(spot * shape, 0., 1.), q, color * (0.8 + 0.2 * clamp(grain.z, 0., 1.)));
}
@fragment fn show(g: Grain) -> @location(0) vec4f {
  return vec4f(g.light * smoothstep(1., 0.2, length(g.q)), 1.);
}
