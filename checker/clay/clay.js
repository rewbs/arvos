/**
 * Gives a flat picture the body of clay, for the plain version of an instrument whose matter has no fixed shapes: fluid, ink, smoke, cloth, a field.
 * An AI video model follows such a picture. It ignored the same areas when they were flat. See checker/plain.md.
 *
 *     const clay = openClay({ device, format });                       // once, in create
 *     const encoder = device.createCommandEncoder();
 *     const flat = clay.flat(width, height);                           // draw into this view, whose format is `clay.format`:
 *     ...                                                              //   colour: the grey, times alpha. alpha: 1 for matter and 0 for the ground
 *     clay.finish(encoder, view);
 *
 * Every edge between matter and ground becomes round and is lit from the upper left. Edges between two greys of the matter stay flat.
 */
const ROWS = 360, LONGEST = 4096, ROUND = 35, STEPS = [32, 16, 8, 4, 2, 1];   // on a small grid: how far from its edge the matter is round, about a tenth of the picture's height
const CODE = `
struct Way { step: vec2f, size: vec2f }
@group(0) @binding(0) var given: texture_2d<f32>;
@group(0) @binding(1) var<uniform> way: Way;
@group(0) @binding(2) var soft: sampler;
@group(0) @binding(3) var heights: texture_2d<f32>;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.); }
fn ground(at: vec2f) -> bool { return textureSampleLevel(given, soft, at / way.size, 0.).a < .5; }
// The nearest place of the ground, for every place: first itself, then what its neighbours know, from far to near.
@fragment fn seed(@builtin(position) at: vec4f) -> @location(0) vec4f { return select(vec4f(-1.), vec4f(at.xy, 0., 1.), ground(at.xy)); }
@fragment fn spread(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let last = vec2i(textureDimensions(given)) - 1; var best = vec4f(-1.); var least = 1e9;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let known = textureLoad(given, clamp(vec2i(at.xy) + vec2i(x, y) * i32(way.step.x), vec2i(0), last), 0);
    if (known.x >= 0.) { let far = distance(known.xy, at.xy); if (far < least) { least = far; best = known; } }
  } }
  return best;
}
/** The height over the ground: steep at the edge, level once it is \`ROUND\` away from it. */
@fragment fn rise(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let known = textureLoad(given, vec2i(at.xy), 0); let x = 1. - select(1., min(distance(known.xy, at.xy) / ${ROUND}., 1.), known.x >= 0.);
  return vec4f(sqrt(1. - x * x) * ${ROUND}., 0., 0., 1.);
}
@fragment fn smooth_(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let last = vec2i(textureDimensions(given)) - 1; var sum = 0.; var all = 0.;
  for (var i = -9; i <= 9; i++) { let w = exp(-f32(i * i) / 24.5); sum += w * textureLoad(given, clamp(vec2i(at.xy) + i * vec2i(way.step), vec2i(0), last), 0).x; all += w; }
  return vec4f(sum / all, 0., 0., 1.);
}
@fragment fn light(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let flat_ = textureLoad(given, vec2i(at.xy), 0); let one = 1. / vec2f(textureDimensions(heights)); let uv = at.xy / way.size;
  let slope = .5 * vec2f(textureSampleLevel(heights, soft, uv + vec2f(one.x, 0.), 0.).x - textureSampleLevel(heights, soft, uv - vec2f(one.x, 0.), 0.).x,
    textureSampleLevel(heights, soft, uv + vec2f(0., one.y), 0.).x - textureSampleLevel(heights, soft, uv - vec2f(0., one.y), 0.).x);
  let lit = .25 + clamp((dot(slope, vec2f(.45, .6)) + .66) / sqrt(dot(slope, slope) + 1.), 0., 1.);
  return vec4f(min(flat_.rgb * mix(1., lit, flat_.a), vec3f(1.)), 1.);
}`;

export function openClay({ device, format }) {
  const module = device.createShaderModule({ label: "clay", code: CODE }), { UNIFORM, COPY_DST } = GPUBufferUsage, { RENDER_ATTACHMENT, TEXTURE_BINDING } = GPUTextureUsage;
  const FLAT = "rgba8unorm", PLACES = "rgba16float";
  const pipe = (entryPoint, to) => device.createRenderPipeline({ label: `clay ${entryPoint}`, layout: "auto", vertex: { module, entryPoint: "corner" }, fragment: { module, entryPoint, targets: [{ format: to }] } });
  const pipes = { seed: pipe("seed", PLACES), spread: pipe("spread", PLACES), rise: pipe("rise", PLACES), smooth_: pipe("smooth_", PLACES), light: pipe("light", format) };
  const soft = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  let made = null;
  function make(width, height) {
    for (const t of made?.textures ?? []) t.destroy();
    for (const b of made?.buffers ?? []) b.destroy();
    // the shorter side has ROWS, so that an upright picture is as round as a wide one. Fewer in a very long one, whose textures would be refused
    const share = Math.min(ROWS / Math.min(width, height), LONGEST / Math.max(width, height)), small = [width, height].map((n) => Math.max(1, Math.round(n * share))), textures = [], buffers = [];
    const texture = (size, format_) => { const t = device.createTexture({ label: "clay", size, format: format_, usage: RENDER_ATTACHMENT | TEXTURE_BINDING }); textures.push(t); return t.createView(); };
    const way = (step, size) => { const b = device.createBuffer({ size: 16, usage: UNIFORM | COPY_DST }); device.queue.writeBuffer(b, 0, new Float32Array([...step, ...size])); buffers.push(b); return { buffer: b }; };
    const flat = texture([width, height], FLAT), two = [texture(small, PLACES), texture(small, PLACES)], passes = [];
    const pass = (name, to, items) => passes.push({ name, to, group: device.createBindGroup({ layout: pipes[name].getBindGroupLayout(0), entries: Object.entries(items).map(([binding, resource]) => ({ binding: Number(binding), resource })) }) });
    pass("seed", two[0], { 0: flat, 1: way([0, 0], small), 2: soft });
    let now = 0;
    const next = (name, items = {}) => { pass(name, two[1 - now], { 0: two[now], ...items }); now = 1 - now; };
    for (const step of STEPS) next("spread", { 1: way([step, 0], small) });
    next("rise");
    for (const step of [[1, 0], [0, 1]]) next("smooth_", { 1: way(step, small) });
    pass("light", null, { 0: flat, 1: way([0, 0], [width, height]), 2: soft, 3: two[now] });
    made = { width, height, flat, passes, textures, buffers };
  }
  return {
    format: FLAT,
    /** The view to draw the flat picture into. It stays until another size is asked for. */
    flat(width, height) { if (made?.width !== width || made.height !== height) make(width, height); return made.flat; },
    finish(encoder, view) {
      for (const { name, to, group } of made.passes) { const p = encoder.beginRenderPass({ label: `clay ${name}`, colorAttachments: [{ view: to ?? view, loadOp: "clear", storeOp: "store" }] }); p.setPipeline(pipes[name]); p.setBindGroup(0, group); p.draw(3); p.end(); }
    },
  };
}
