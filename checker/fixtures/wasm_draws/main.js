/**
 * Green when WebAssembly works, and in a browser only while what it could be misused with is shut. `add.bin` is
 *     (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
 */
const SHUT = {
  eval: () => (0, eval)("1"),
  function: () => new Function("return 1")(),
  // Memory that a helper can share would make a clock precise enough to spy on the computer.
  shared_memory: () => structuredClone(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer),
};
export async function create({ device, file }) {
  const { instance } = await WebAssembly.instantiate(file("add.bin"));
  // The page's policy shuts these. Only Deno and Node, where the dry run is, have no page: there the wall is what surrounds the worker.
  const opened = /^(Deno|Node\.js)\//.test(navigator.userAgent) ? [] : Object.entries(SHUT).filter(([name, run]) => {
    try { run(); return true; } catch (error) { console.debug(`${name} is shut: ${error?.name}`); return false; }
  }).map(([name]) => name);
  if (opened.length) throw new Error(`not shut: ${opened.join(", ")}`);
  return {
    update() {},
    draw({ index }, { view }) {
      const encoder = device.createCommandEncoder();
      const green = instance.exports.add(index, 40) === index + 40 ? 1 : 0;
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, green, 0, 1] }] }).end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
