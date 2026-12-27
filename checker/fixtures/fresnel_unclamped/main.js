/**
 * Test fixture (UNCLAMPED Fresnel pow -> single-frame bloom-spread black patch):
 * Pass 1 renders a glossy lit sphere into an HDR `rgba16float` target using
 *   `pow(1.0 - abs(dot(N, V)), 3.0)` (unclamped).
 * Whenever the normal aligns head-on on a single 60 fps frame, tiny normal overshoot makes
 * `1.0 - abs(dot(N, V))` slightly negative, producing `NaN` that Pass 2's bloom spreads
 * across ~25-35% of the frame as a solid black patch for that single frame.
 */
const SCENE_WGSL = /* wgsl */ `
struct Params {
  t: f32,
  aspect: f32,
  glow: f32,
  inv_w: f32,
  inv_h: f32,
  pad0: f32,
  pad1: f32,
  pad2: f32,
};
@group(0) @binding(0) var<uniform> u: Params;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i];
  return vec4(p, 0.0, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * vec2<f32>(u.inv_w, u.inv_h);
  let ndc = vec2<f32>((uv.x - 0.5) * 2.0 * u.aspect, -(uv.y - 0.5) * 2.0);
  let bg_wave = 0.5 + 0.5 * sin(ndc.x * 3.0 + u.t * 1.1) * cos(ndc.y * 2.6 - u.t * 0.8);
  var col = vec3<f32>(0.16, 0.22, 0.34) + vec3<f32>(0.10, 0.14, 0.18) * bg_wave;

  let center = vec2<f32>(0.25 * sin(u.t * 0.9), 0.12 * cos(u.t * 0.7));
  let q = (ndc - center) / 0.55;
  let r2 = dot(q, q);
  if (r2 < 1.0) {
    let z = sqrt(1.0 - r2);
    // Single-frame head-on alignment every 0.35 s (lasts < 1 frame at 60 fps):
    // mirrors tiny floating-point dot(N, V) > 1.0 overshoot in interpolated normals.
    let cycle = fract(u.t / 0.35 + 100.0);
    let overshoot = select(0.0, 0.002, abs(cycle - 0.5) < 0.025);
    let N = normalize(vec3<f32>(q.x, q.y, z)) * (1.0 + overshoot);
    let V = vec3<f32>(0.0, 0.0, 1.0);
    // Deliberately unclamped Fresnel term: negative base -> NaN.
    let fres = pow(1.0 - abs(dot(N, V)), 3.0);
    let L = normalize(vec3<f32>(0.5 * cos(u.t), 0.6, 0.7));
    let diff = max(dot(normalize(N), L), 0.0);
    col = vec3<f32>(0.20, 0.36, 0.62) * (0.35 + 0.65 * diff) + vec3<f32>(0.95, 0.72, 0.38) * fres * u.glow;
  } else {
    col = col + vec3<f32>(0.06, 0.05, 0.03) * u.glow;
  }
  return vec4<f32>(col, 1.0);
}
`;

const BLOOM_H_WGSL = /* wgsl */ `
@group(0) @binding(0) var src_tex: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i];
  return vec4(p, 0.0, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(src_tex));
  let xy = vec2<i32>(pos.xy);
  let radius = max(8, dims.x / 4);
  var sum = vec3<f32>(0.0);
  var cnt = 0.0;
  for (var dx: i32 = -radius; dx <= radius; dx = dx + 1) {
    let sx = clamp(xy.x + dx, 0, dims.x - 1);
    sum = sum + textureLoad(src_tex, vec2<i32>(sx, xy.y), 0).rgb;
    cnt = cnt + 1.0;
  }
  return vec4<f32>(sum / cnt, 1.0);
}
`;

const BLOOM_V_WGSL = /* wgsl */ `
@group(0) @binding(0) var hdr_tex: texture_2d<f32>;
@group(0) @binding(1) var blur_h_tex: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i];
  return vec4(p, 0.0, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(hdr_tex));
  let xy = vec2<i32>(pos.xy);
  let base = textureLoad(hdr_tex, xy, 0).rgb;
  let radius = max(6, dims.y / 4);
  var sum = vec3<f32>(0.0);
  var cnt = 0.0;
  for (var dy: i32 = -radius; dy <= radius; dy = dy + 1) {
    let sy = clamp(xy.y + dy, 0, dims.y - 1);
    sum = sum + textureLoad(blur_h_tex, vec2<i32>(xy.x, sy), 0).rgb;
    cnt = cnt + 1.0;
  }
  let out_col = base + (sum / cnt) * 0.25;
  return vec4<f32>(out_col, 1.0);
}
`;

export async function create({ device, format, score, controls }) {
  const sceneMod = device.createShaderModule({ code: SCENE_WGSL });
  const bloomHMod = device.createShaderModule({ code: BLOOM_H_WGSL });
  const bloomVMod = device.createShaderModule({ code: BLOOM_V_WGSL });
  const scenePipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: sceneMod, entryPoint: "vs" },
    fragment: { module: sceneMod, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
  });
  const bloomHPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: bloomHMod, entryPoint: "vs" },
    fragment: { module: bloomHMod, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
  });
  const bloomVPipe = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: bloomVMod, entryPoint: "vs" },
    fragment: { module: bloomVMod, entryPoint: "fs", targets: [{ format }] },
  });
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const sceneGroup = device.createBindGroup({
    layout: scenePipe.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }],
  });

  let curScore = score;
  let curControls = { ...controls };
  let targets = null;

  const ensureTargets = (width, height) => {
    if (targets && targets.width === width && targets.height === height) return targets;
    targets?.hdrTex.destroy();
    targets?.blurHTex.destroy();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const hdrTex = device.createTexture({ size: [width, height], format: "rgba16float", usage });
    const blurHTex = device.createTexture({ size: [width, height], format: "rgba16float", usage });
    const hdrView = hdrTex.createView();
    const blurHView = blurHTex.createView();
    const bloomHGroup = device.createBindGroup({
      layout: bloomHPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: hdrView }],
    });
    const bloomVGroup = device.createBindGroup({
      layout: bloomVPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: hdrView }, { binding: 1, resource: blurHView }],
    });
    targets = { width, height, hdrTex, blurHTex, hdrView, blurHView, bloomHGroup, bloomVGroup };
    return targets;
  };

  return {
    setFrameControls(next) { curControls = { ...next }; },
    update(next) { curScore = next.score; curControls = { ...next.controls }; },
    draw({ time }, { view, width, height }) {
      const t = ensureTargets(width, height);
      const tRel = time - curScore.moment("crest");
      device.queue.writeBuffer(uniform, 0, new Float32Array([
        tRel,
        width / height,
        curControls.glow,
        1 / width,
        1 / height,
        0,
        0,
        0,
      ]));
      const encoder = device.createCommandEncoder();
      const pass1 = encoder.beginRenderPass({
        colorAttachments: [{ view: t.hdrView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
      });
      pass1.setPipeline(scenePipe);
      pass1.setBindGroup(0, sceneGroup);
      pass1.draw(3);
      pass1.end();

      const pass2 = encoder.beginRenderPass({
        colorAttachments: [{ view: t.blurHView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
      });
      pass2.setPipeline(bloomHPipe);
      pass2.setBindGroup(0, t.bloomHGroup);
      pass2.draw(3);
      pass2.end();

      const pass3 = encoder.beginRenderPass({
        colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
      });
      pass3.setPipeline(bloomVPipe);
      pass3.setBindGroup(0, t.bloomVGroup);
      pass3.draw(3);
      pass3.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
