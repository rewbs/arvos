/**
 * Test fixture for the local-flashing test: drifting stripes, and a patch in the bottom right corner that goes on and off five times a
 * second for a while. `check_local_flash.mjs` makes the steady one from it by setting FLASHES to 0.
 */
const FLASHES = 5;
/** Seconds after the crest. The odd part keeps the changes away from the times the check looks at. */
const FROM = 3.02, SPAN = 1.6;
const WGSL = /* wgsl */ `
struct Params { phase: f32, lit: f32, inv_w: f32, inv_h: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * vec2(u.inv_w, u.inv_h);
  let stripe = 0.5 + 0.5 * sin(uv.x * 9.0 + uv.y * 3.0 + u.phase);
  let patch_light = select(0.0, 0.6 * u.lit, all(uv > vec2(0.8, 0.7)));
  return vec4(vec3(0.2, 0.25, 0.3) + stripe * 0.3 + patch_light, 1.0);
}`;

export async function create({ device, format, score }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let crest = score.moment("crest");
  return {
    update(next) { crest = next.score.moment("crest"); },
    draw({ time }, { view, width, height }) {
      const since = time - crest - FROM, lit = since >= 0 && since < SPAN && Math.floor(since * FLASHES * 2) % 2 ? 1 : 0;
      device.queue.writeBuffer(uniform, 0, new Float32Array([1.3 * (time - crest), lit, 1 / width, 1 / height]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
