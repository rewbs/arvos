/**
 * Draws an instrument's pictures without a browser. `film.mjs` starts it in Deno: the job arrives as JSON on stdin, the
 * pictures leave as RGBA on stdout, and everything else is a line on stderr. The last line says how it ended. It starts with
 * the job's `token`, which the instrument never sees, so nothing that an instrument prints can pass for it.
 *
 * The editor's own `host.js` runs the instrument, so its rules and time limits are the same as in a browser. In place of the
 * sandboxed page there is only that page's worker, with no permissions: no files, no network, no programs, no environment.
 */
import { InstrumentHost } from "../../instruments/host.js";
import { filmOf } from "../../instruments/manifest.js";

const QUIET = `for (const name of ["log", "info", "debug", "dir", "dirxml", "table", "group", "groupCollapsed", "count", "timeEnd", "timeLog"]) console[name] = console.error;`;
(0, eval)(QUIET);   // stdout is for pictures
const say = (event, fields) => console.error(JSON.stringify({ event, ...fields }));
const job = JSON.parse(await new Response(Deno.stdin.readable).text());
const end = (report, code) => { console.error(`\n${job.token} ${JSON.stringify(report)}`); Deno.exit(code); };
const beside = (name) => new URL(name, import.meta.url), json = async (path) => JSON.parse(await Deno.readTextFile(path));

const canvas = (await Deno.readTextFile(beside("canvas2d.js"))).replace("export async function", "async function");
const PRELUDE = `${QUIET}
${canvas}
const paper = await new Promise((done) => { onmessage = (e) => done(e.data); });
onmessage = null;
await installCanvas(paper);
`;
const paper = { source: await Deno.readTextFile(job.canvaskit), wasm: (await Deno.readFile(job.wasm)).buffer, colours: await json(beside("colours.json")) };

/** What the host takes for its frame. Its page is not shown: only the worker in it runs. */
class Frame {
  start() {
    const own = this.srcdoc.match(/id="worker">([\s\S]*?)<\/script>/)[1];
    const url = URL.createObjectURL(new Blob([PRELUDE, own], { type: "text/javascript" }));
    this.worker = new Worker(url, { type: "module", deno: { permissions: "none" } });
    this.contentWindow = { postMessage: (message) => this.worker.postMessage(message) };
    const tell = (data) => host.receive({ source: this.contentWindow, data });
    this.worker.onmessage = ({ data }) => tell(data);
    this.worker.onerror = (e) => { e.preventDefault(); tell({ type: "error", stage: "script", message: e.message }); };
    this.worker.postMessage(paper);
  }
  remove() { this.worker?.terminate(); }
}
globalThis.document = { createElement: () => new Frame() };
const host = new InstrumentHost({ container: { append: (frame) => frame.start() }, log: say });

async function write(bytes) { for (let at = 0; at < bytes.length;) at += await Deno.stdout.write(bytes.subarray(at)); }

try {
  const { song, base, width, height, fps, samples, shutter, frames, plain } = job;
  const [raw, own, bin] = await Promise.all([json(`${song}/score.json`), json(`${song}/project.json`), Deno.readFile(`${song}/score.bin`)]);
  const id = job.instrument ?? own.instrument;
  const film = job.project ?? { ...filmOf(own, id), text: job.text };
  await host.start({ id, base: new URL(base), raw, bin: bin.buffer, project: job.palette === undefined ? film : { ...film, palette: job.palette } });
  const started = performance.now(), waiting = [];
  let sent = Promise.resolve(), card = 0;
  for (const [i, index] of frames.entries()) {
    const drawn = host.draw({ time: index / fps, duration: 1 / fps, index, samples, shutter, plain: Array.isArray(plain) ? plain[i] : plain }, { width, height, capture: true });
    sent = Promise.all([drawn, sent]).then(async ([picture]) => {
      card += picture.ms;
      await write(new Uint8Array(picture.pixels));
    });
    sent.catch(() => {});   // silent-catch-ok: awaited below, but it may fail while an earlier picture still waits to be taken
    waiting.push(sent);
    if (waiting.length >= 3) await waiting.shift();
  }
  await sent;
  end({ frames: frames.length, seconds: (performance.now() - started) / 1000, draw_ms: Math.round(card / frames.length) }, 0);
} catch (error) {
  end({ failed: String(error?.message ?? error) }, 1);
}
