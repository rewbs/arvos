/**
 * Test fixture for `--only passes`: three passes without a label, of which the second is heavy, and one that times itself where the
 * graphics card can. It reads those times once, and fails when they are missing because something else took their place.
 */
const SIDE = 512, STEPS = 1500;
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
  const heavy = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const own = device.createTexture({ size: [SIDE, SIDE], format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
  const querySet = device.features.has("timestamp-query") ? device.createQuerySet({ type: "timestamp", count: 2 }) : null;
  const usage = GPUBufferUsage, times = querySet && device.createBuffer({ size: 16, usage: usage.QUERY_RESOLVE | usage.COPY_SRC });
  let drawn = 0;
  return {
    update() {},
    draw({ time }, { view }) {
      const encoder = device.createCommandEncoder();
      const render = (to, pipe, more) => {
        const pass = encoder.beginRenderPass({ ...more, colorAttachments: [{ view: to, loadOp: "clear", storeOp: "store", clearValue: [time % 1, 0.4, 0.6, 1] }] });
        if (pipe) { pass.setPipeline(pipe); pass.draw(3); }
        pass.end();
      };
      render(own);
      render(own, heavy);
      render(view);
      if (querySet) {
        render(own, null, { label: "self timed", timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
        encoder.resolveQuerySet(querySet, 0, 2, times, 0);
      }
      const answer = querySet && ++drawn === 1 ? device.createBuffer({ size: 16, usage: usage.COPY_DST | usage.MAP_READ }) : null;
      if (answer) encoder.copyBufferToBuffer(times, 0, answer, 0, 16);
      device.queue.submit([encoder.finish()]);
      // Not awaited: a rejection stops the instrument, and with it the check.
      if (answer) answer.mapAsync(GPUMapMode.READ).then(() => {
        const [begin, end] = new BigUint64Array(answer.getMappedRange());
        if (!begin || end < begin) throw new Error(`the pass that times itself lost its times: ${begin} to ${end}`);
      });
    },
  };
}
