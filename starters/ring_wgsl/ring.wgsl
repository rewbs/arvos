struct Now { size: vec2f, time: f32, kick: f32, turn: f32, lead: f32, bass: f32, spare: f32 }
@group(0) @binding(0) var<uniform> now: Now;

const BLADES = 48.;
const COLD = vec3f(0.13, 0.12, 0.96);
const HOT = vec3f(0.88, 0.95, 1.0);

@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.);
}

@fragment fn show(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = (p.xy - now.size * 0.5) / min(now.size.x, now.size.y);
  let angle = atan2(at.y, at.x) / 6.2831853 + now.turn;
  let blade = floor(angle * BLADES);
  let across = abs(fract(angle * BLADES) - 0.5);

  // Each blade has a length of its own, and the kick runs through them as a wave.
  let own = 0.5 + 0.5 * sin(blade * 2.399 + now.time * 0.6);
  let inner = 0.14 + 0.03 * now.kick;
  let outer = inner + 0.08 + 0.05 * own + 0.15 * now.kick * (0.4 + own) + 0.05 * now.bass;

  let far = length(at);
  let edge = 1.5 / min(now.size.x, now.size.y);
  let inside = smoothstep(inner - edge, inner + edge, far) * (1. - smoothstep(outer - edge, outer + edge, far));
  let thin = 1. - smoothstep(0.30, 0.34, across + (far - inner) * 0.5);
  let color = mix(COLD, HOT, clamp((far - inner) / 0.3 + now.lead * own * 0.35, 0., 1.));
  return vec4f(color * inside * thin, 1.);
}
