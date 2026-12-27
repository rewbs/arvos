/**
 * Test fixture for the time test: every picture gives the graphics card the same work, on a texture of its own, so the size asked
 * for makes no difference. About 50 ms on the fast laptop card it was written on, and longer on most others.
 */
const SIDE = 1024, STEPS = 1500;
const WGSL = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  var v = pos.xy / ${SIDE}.0;
  for (var i = 0; i < ${STEPS}; i++) { v = fract(sin(v.yx * 1.7 + vec2(0.3, 0.1)) * 1.3 + v); }
  return vec4(v, 0.5, 1.0);
}`;

export async function create({ device, format }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const own = device.createTexture({ size: [SIDE, SIDE], format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
  return {
    update() {},
    draw({ time }, { view }) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: own, loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.draw(3);
      pass.end();
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [time % 1, 0.4, 0.6, 1] }] }).end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
