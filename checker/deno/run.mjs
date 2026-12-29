/** Starts `draw.mjs` in Deno and passes its pictures on. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scoreText } from "../../instruments/text.js";
import { EDITOR_LIBRARY } from "../library.mjs";
import { hide, sungIn } from "../private_words.mjs";
import { readTextTrack } from "../serve.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Deno may read these folders and nothing else. The instrument itself may read nothing at all. */
export const denoFlags = (folders) => ["run", "--quiet", "--no-config", "--no-lock", "--no-remote", "--no-npm", "--no-prompt",
  "--unstable-webgpu", "--unstable-worker-options", `--allow-read=${folders.join(",")}`];

/** `take(bytes)` gets the pictures one after the other, in pieces, and may make them wait. `log(line)` gets what is logged. An
 * instrument may print the song's words or stop with them, so neither the log nor an error repeats a line of them. Resolves with what the drawing reports. `signal` ends it early. */
export async function drawInDeno({ tools, song, library, project, take, log = (line) => console.error(line), signal, ...job }) {
  const base = resolve(library ?? EDITOR_LIBRARY), text = project ? undefined : scoreText(await readTextTrack(song)), said = sungIn(text ?? project.text ?? []);
  const folders = [HERE, resolve(EDITOR_LIBRARY), base, resolve(song), dirname(tools.canvaskit)];
  if (folders.some((folder) => folder.includes(","))) throw new Error("a folder with a comma in its name cannot be drawn from without a browser");
  const child = spawn(tools.deno, [...denoFlags(folders), resolve(HERE, "draw.mjs")], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } });
  const token = randomUUID();
  let last;
  const lines = createInterface({ input: child.stderr });
  lines.on("line", (line) => {
    if (line.startsWith(`${token} `)) last = JSON.parse(line.slice(token.length)); else if (line) log(hide(line, said));
  });
  const read = new Promise((done) => { lines.once("close", done); });
  const closed = new Promise((done, failed) => { child.once("error", failed); child.once("close", (code, signal) => done(code ?? signal)); });
  closed.catch(() => {});   // silent-catch-ok: awaited below, but the pictures may fail first
  child.stdin.on("error", () => {});   // silent-catch-ok: a Deno that ends before it has read the job is reported by how it ended
  const stop = () => child.kill("SIGKILL");
  signal?.addEventListener("abort", stop, { once: true });
  child.stdin.end(JSON.stringify({ ...job, token, song: resolve(song), base: `${pathToFileURL(base).href.replace(/\/$/, "")}/`, project, text, canvaskit: tools.canvaskit, wasm: tools.wasm }));
  try {
    for await (const bytes of child.stdout) await take(bytes);
    const end = await closed;
    await read;
    if (last?.failed !== undefined) throw new Error(hide(last.failed, said));
    if (end !== 0 || last?.frames !== job.frames.length) throw new Error(`Deno stopped with ${end}`);
    return last;
  } finally {
    signal?.removeEventListener("abort", stop);
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await closed.catch(() => {}); }   // silent-catch-ok: the reason it is being ended is already on its way
  }
}
