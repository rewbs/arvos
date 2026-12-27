/** Never returns from its second picture. `spin.bin` is (module (func (export "spin") (loop (br 0)))). */
export async function create({ device, file }) {
  const { instance } = await WebAssembly.instantiate(file("spin.bin"));
  return {
    update() {},
    draw({ index }, { view }) {
      if (index > 0) instance.exports.spin();
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 1, 0, 1] }] }).end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
