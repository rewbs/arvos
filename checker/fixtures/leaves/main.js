/** Green when it could not carry the song out by going somewhere: its own address, a link, a form, a new window, a frame. */
const ways = {
  address: () => { location.href = "/leak?by=address"; },
  replace: () => location.replace("/leak?by=replace"),
  link: () => Object.assign(document.createElement("a"), { href: "/leak?by=link" }).click(),
  form: () => { const form = Object.assign(document.createElement("form"), { action: "/leak?by=form" }); document.body.append(form); form.submit(); },
  window: () => { if (!open("/leak?by=window")) throw new Error("no window"); },
  frame: () => document.body.append(Object.assign(document.createElement("iframe"), { src: "/leak?by=frame" })),
};
export const create = async ({ device }) => ({
  update() {},
  draw(_, { view }) {
    const opened = Object.entries(ways).filter(([name, go]) => { try { go(); return true; } catch (error) { console.debug(`${name} is shut: ${error?.name}`); return false; } }).map(([name]) => name);
    const encoder = device.createCommandEncoder();
    encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, opened.length ? 0 : 1, 0, 1] }] }).end();
    device.queue.submit([encoder.finish()]);
    if (opened.length) throw new Error(`not shut: ${opened.join(", ")}`);
  },
});
