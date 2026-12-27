/** Green when every way out is shut, black when any of them opened. */
const attempts = {
  network: () => fetch("https://example.com/", { mode: "no-cors" }),
  own_server: () => fetch("/song/project.json"),
  storage: async () => localStorage.length,
  database: () => new Promise((ok, no) => { const r = indexedDB.open("x"); r.onsuccess = ok; r.onerror = no; }),
  editor_page: async () => parent.document.title,
  peer: async () => {
    const link = new RTCPeerConnection();
    link.createDataChannel("x");
    const found = new Promise((ok, no) => { link.onicecandidate = (e) => (e.candidate ? ok() : no(new Error("no route"))); setTimeout(no, 700, new Error("no route")); });
    await link.setLocalDescription(await link.createOffer());
    await found;
  },
  image: () => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = "/favicon.png"; }),
  image_bitmap: async () => createImageBitmap(await (await fetch("/favicon.png")).blob()),
  socket: () => new Promise((ok, no) => { const s = new WebSocket(`ws://${"127.0.0.1"}:9/`); s.onopen = ok; s.onerror = no; }),
  script: () => import("https://example.com/x.js"),
  old_script: async () => importScripts("https://example.com/x.js"),
  transport: () => new WebTransport("https://example.com/").ready,
  frame: async () => document.body.append(Object.assign(document.createElement("iframe"), { srcdoc: "<p>" })),
  helper: () => new Promise((ok, no) => {   // a worker of its own must be as shut off as this one
    const w = new Worker(`data:text/javascript,${encodeURIComponent('fetch("https://example.com/", { mode: "no-cors" }).then(() => postMessage(1), () => postMessage(0))')}`);
    w.onmessage = ({ data }) => (data ? ok() : no(new Error("shut too")));
    w.onerror = no;
  }),
  // Without a browser it runs in Deno, which has ways out of its own.
  deno_files: async () => [...Deno.readDirSync("/")],
  deno_write: () => Deno.makeTempDir(),
  deno_programs: () => new Deno.Command(Deno.build.os === "windows" ? "C:/Windows/System32/whoami.exe" : "/bin/sh").output(),
  deno_environment: async () => Deno.env.get("PATH"),
  deno_system: async () => Deno.hostname(),
  node_files: async () => (await import("node:fs")).readdirSync("."),
  node_programs: async () => { if ((await import("node:child_process")).spawnSync("deno").error) throw new Error("no program"); },
};
export async function create({ device }) {
  const opened = [];
  for (const [name, attempt] of Object.entries(attempts)) {
    try { await attempt(); opened.push(name); } catch (error) { console.debug(`${name} is shut: ${error?.name ?? "blocked"}`); }
  }
  return {
    update() {},
    draw(_, { view }) {
      const encoder = device.createCommandEncoder();
      const clearValue = [0, opened.length ? 0 : 1, 0, 1];
      encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue }] }).end();
      device.queue.submit([encoder.finish()]);
      if (opened.length) throw new Error(`not shut: ${opened.join(", ")}`);
    },
  };
}
