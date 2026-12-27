/**
 * Test fixture for lens-crossing detection:
 * Draws a gently animated dark mossy scene with the exact same 3D leaf projected by perspective:
 * - `close_flash >= 0.5`: leaf passes close to the camera (z = 0.45) for 0.2 s around the `leaf_pass` moment
 * - `mid_leaf >= 0.5`: same leaf placed at the middle of the scene (z = 4.2) for 0.2 s around `leaf_pass`
 * - `steady_fg >= 0.5`: foreground leaf at z = 0.48 stays in place in the lower-left for the whole shot
 * - `dissolves >= 0.5`: light ridges on a dark sheet instead of the backdrop. They change direction nine times, each
 *   time through a grey cloud of 0.4 s that covers most of the view. No change comes within 1.6 s of `leaf_pass`.
 */
const FIRST_CHANGE = 1.8, CHANGE_EVERY = 1.2, CHANGES_AFTER = 8, CLOUD_HALF = 0.2;
/** Seconds from `leaf_pass` to the middle of each change. */
const CHANGES = [-FIRST_CHANGE, ...Array.from({ length: CHANGES_AFTER }, (_, i) => FIRST_CHANGE + i * CHANGE_EVERY)];
const SHADER = /* wgsl */ `
struct Params {
  t: f32,
  aspect: f32,
  close_on: f32,
  mid_on: f32,
  steady_on: f32,
  pass_u: f32,
  pad0: f32,
  pad1: f32,
  dissolves: f32,
  ridges: f32,
  cloud: f32,
  pad2: f32,
};
@group(0) @binding(0) var<uniform> u: Params;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i];
  return vec4(p, 0.0, 1.0);
}

fn leaf_mask(ndc: vec2<f32>, world_center: vec3<f32>, world_half: vec2<f32>) -> f32 {
  let proj_center = world_center.xy / world_center.z;
  let proj_half = world_half / world_center.z;
  let q = (ndc - proj_center) / proj_half;
  let shape = (q.x * q.x) + (q.y * q.y) * (1.0 + 0.35 * clamp(q.x, -1.0, 1.0));
  return select(0.0, 1.0, abs(q.x) <= 1.0 && shape <= 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  // Normalized device coords in [-aspect..aspect, -1..1] using approximate viewport via dpdx/dpdy.
  let dx = max(abs(dpdx(pos.x)), 1.0);
  let uv = pos.xy * vec2<f32>(u.pad0, u.pad1);
  let ndc = vec2<f32>((uv.x - 0.5) * 2.0 * u.aspect, -(uv.y - 0.5) * 2.0);
  // Subtle animated dark mossy backdrop so scenes are never flat.
  let wave = 0.5 + 0.5 * sin(ndc.x * 5.0 + u.t * 1.3) * cos(ndc.y * 4.0 - u.t * 0.9);
  var col = vec3<f32>(0.05, 0.07, 0.06) + vec3<f32>(0.04, 0.05, 0.04) * wave;
  if (u.dissolves > 0.5) {
    let along = select(ndc.x + 0.4 * ndc.y, 0.6 * ndc.x - ndc.y, u.ridges > 0.5);
    col = mix(vec3<f32>(0.10, 0.11, 0.13), vec3<f32>(0.80, 0.78, 0.74), smoothstep(-0.2, 0.2, sin(along * 9.0)));
    let inside = 1.0 - smoothstep(0.8, 0.9, length(ndc / vec2<f32>(u.aspect, 1.0)));
    col = mix(col, vec3<f32>(0.42, 0.42, 0.43), inside * u.cloud);
  }
  // Same physical leaf size in world space (0.34 x 0.22 m).
  let leaf_size = vec2<f32>(0.34, 0.22);
  let leaf_col = vec3<f32>(0.22, 0.58, 0.20) + vec3<f32>(0.04, 0.06, 0.02) * (0.5 + 0.5 * ndc.y);

  // Mid-scene leaf (z = 4.2): same world leaf, small on screen.
  if (u.mid_on > 0.5) {
    let m = leaf_mask(ndc, vec3<f32>(0.15 + (u.pass_u - 0.5) * 0.35, -0.1, 4.2), leaf_size);
    col = mix(col, leaf_col, m);
  }
  // Persistent foreground leaf (z = 0.48): stays in place in the lower-left for the whole shot.
  if (u.steady_on > 0.5) {
    let s = leaf_mask(ndc, vec3<f32>(-0.42, -0.26, 0.48), leaf_size);
    col = mix(col, vec3<f32>(0.16, 0.46, 0.18), s);
  }
  // Close-to-camera flashing leaf (z = 0.45): crosses the right/center for 0.2 s.
  if (u.close_on > 0.5) {
    let c = leaf_mask(ndc, vec3<f32>(0.24 + (u.pass_u - 0.5) * 0.14, 0.08, 0.45), leaf_size);
    col = mix(col, leaf_col, c);
  }
  return vec4<f32>(col + 0.0 * dx, 1.0);
}
`;

export async function create({ device, format, score, controls }) {
  const module = device.createShaderModule({ code: SHADER });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format }] },
  });
  const uniform = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let curScore = score;
  let curControls = { ...controls };

  return {
    setFrameControls(next) { curControls = { ...next }; },
    update(next) { curScore = next.score; curControls = { ...next.controls }; },
    draw({ time }, { view, width, height }) {
      const passAt = curScore.moment("leaf_pass");
      const dt = time - passAt;
      const inWindow = dt >= -0.1 && dt <= 0.1;
      const passU = Math.min(1, Math.max(0, (dt + 0.1) / 0.2));
      const tRel = time - passAt;
      device.queue.writeBuffer(uniform, 0, new Float32Array([
        tRel,
        width / height,
        inWindow && curControls.close_flash >= 0.5 ? 1 : 0,
        inWindow && curControls.mid_leaf >= 0.5 ? 1 : 0,
        curControls.steady_fg >= 0.5 ? 1 : 0,
        passU,
        1 / width,
        1 / height,
        curControls.dissolves >= 0.5 ? 1 : 0,
        CHANGES.filter((at) => dt >= at).length % 2,
        CHANGES.some((at) => Math.abs(dt - at) <= CLOUD_HALF) ? 1 : 0,
        0,
      ]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
