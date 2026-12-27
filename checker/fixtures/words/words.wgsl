struct Scene { aspect: f32, sphere: f32, mirror: f32, floor: f32 }
// `state`: how much light it has, and the page its cell is on.
struct Letter { place: vec4f, cell: vec4f, state: vec4f }
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<storage, read> words: array<Letter>;
@group(0) @binding(2) var letters: texture_2d_array<f32>;
@group(0) @binding(3) var smoothly: sampler;

struct Point { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) light: f32, @location(2) @interpolate(flat) page: u32 }

@vertex fn whole(@builtin(vertex_index) i: u32) -> Point {
  let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 4.0 - 1.0;
  return Point(vec4f(p, 0.0, 1.0), p * vec2f(scene.aspect, 1.0), 1.0, 0u);
}

@fragment fn room(p: Point) -> @location(0) vec4f {
  let above = max(0.0, p.uv.y - scene.floor);
  let wall = mix(vec3f(0.10, 0.07, 0.16), vec3f(0.01, 0.01, 0.03), smoothstep(0.0, 1.3, above));
  let ground = vec3f(0.035, 0.03, 0.06) * smoothstep(-1.4, scene.floor, p.uv.y);
  return vec4f(select(ground, wall, p.uv.y > scene.floor), 1.0);
}

// Every letter twice: as it stands, and upside down in the floor.
@vertex fn stand(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Point {
  let one = words[n / 2u];
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  var at = one.place.xy + corner * one.place.zw;
  var light = one.state.x;
  if (n % 2u == 1u) { at.y = 2.0 * scene.floor - at.y; light *= scene.mirror; }
  return Point(vec4f(at.x / scene.aspect, at.y, 0.0, 1.0), mix(one.cell.xy, one.cell.zw, vec2f(corner.x, 1.0 - corner.y)), light, u32(one.state.y));
}

@fragment fn letter(p: Point) -> @location(0) vec4f {
  let ink = textureSample(letters, smoothly, p.uv, p.page).r;
  return vec4f(mix(vec3f(0.45, 0.38, 0.75), vec3f(1.0, 0.93, 0.78), p.light) * p.light, p.light) * ink;
}

// Drawn last, so it hides the words behind it.
@fragment fn sphere(p: Point) -> @location(0) vec4f {
  let radius = 0.24;
  let d = (p.uv - vec2f(scene.sphere, scene.floor + radius)) / radius;
  let r2 = dot(d, d);
  let edge = 1.0 - smoothstep(0.96, 1.0, sqrt(r2));
  let normal = vec3f(d, sqrt(max(0.0, 1.0 - r2)));
  let lit = max(0.0, dot(normal, normalize(vec3f(-0.5, 0.7, 0.5))));
  let rim = pow(1.0 - normal.z, 3.0);
  return vec4f(vec3f(0.55, 0.16, 0.10) * lit + vec3f(0.35, 0.25, 0.5) * rim + 0.02, 1.0) * edge;
}
