const paint = (device, view, g) => {
  const encoder = device.createCommandEncoder();
  encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, g, 0, 1] }] }).end();
  device.queue.submit([encoder.finish()]);
};
export async function create({ device }) {
  return { update() {}, draw({ index }, { view }) { if (index > 0) throw new Error("broken on purpose"); paint(device, view, 1); } };
}
