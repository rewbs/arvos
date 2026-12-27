/** Test fixture for the time test: every picture keeps the processor busy for the same 40 ms, at any size and on any computer. */
const COST_MS = 40;

export async function create({ device }) {
  return {
    update() {},
    draw({ time }, { view }) {
      const until = performance.now() + COST_MS;
      while (performance.now() < until);
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [time % 1, 0.4, 0.6, 1] }] }).end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
