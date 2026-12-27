const paint = (device, view, g) => {
  const encoder = device.createCommandEncoder();
  encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, g, 0, 1] }] }).end();
  device.queue.submit([encoder.finish()]);
};
// Destroying the device looks the same from outside as a driver that restarts. Each new sandbox starts counting again.
export async function create({ device }) {
  let drawn = 0;
  return { update() {}, draw(_, { view }) { paint(device, view, 1); if (drawn++) device.destroy(); } };
}
