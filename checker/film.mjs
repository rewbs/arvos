/** Draws an instrument's pictures, without a browser or in one, and hands them to ffmpeg. */
import { spawn } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { createInterface } from "node:readline";
import { runPage } from "./browser.mjs";
import { ensureTools } from "./deno/install.mjs";
import { drawInDeno } from "./deno/run.mjs";
import { readBody } from "./serve.mjs";

/** How H.264 is told that the colours are BT.709, so that every player and the engine read them alike. */
export const BT709 = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
export const colours = (format) => ["-vf", `scale=out_color_matrix=bt709:out_range=tv,format=${format}`];

/** How the plates of a show are drawn, unless somebody asks for something else. */
export const PLATE_LOOK = { samples: 4, shutter: 0.62 };
/** Better than the final film and without halving its colour, since the renderer encodes these pictures once more. Film grain at 1080p takes about 10 MB a second. */
export const plateOutput = (fps, file) => [...colours("yuv444p"), "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-g", String(fps), ...BT709, file];

/**
 * Has `draw` write to a hidden file beside `file`, which gets its name only once it is whole. Nothing is left of one that failed.
 * `nameOf(result)` may give it another name in the same folder.
 */
export async function drawInto(file, draw, nameOf = () => file) {
  const type = extname(file), unfinished = join(dirname(file), `.${basename(file, type)}.unfinished${type}`);
  try {
    const result = await draw(unfinished);
    await rename(unfinished, nameOf(result));
    return result;
  } finally { await rm(unfinished, { force: true }); }
}

/** Waits until `child` takes more input or has ended. A long film waits here for most of its pieces, so nothing may stay behind. */
export const roomIn = (child) => new Promise((done) => {
  const on = [[child.stdin, "drain"], [child.stdin, "error"], [child, "close"], [child, "error"]];
  const end = () => { for (const [emitter, event] of on) emitter.off(event, end); done(); };
  for (const [emitter, event] of on) emitter.on(event, end);
});

/** Longer than any step can take by the host's own limits: loading, a picture, or a new start after the card dropped out. */
const STILL_MS = 180_000;

/**
 * Has ffmpeg make `output` of the pictures that `draw(take, signal)` hands to `take(bytes)`. Throws unless all `count` were drawn
 * and encoded. When neither a picture nor ffmpeg has moved for `stillMs`, both are ended.
 */
async function encode({ count, width, height, fps, output, progress, stillMs = STILL_MS }, draw) {
  const ffmpeg = spawn("ffmpeg", ["-y", "-loglevel", "error", "-progress", "pipe:1", "-f", "rawvideo", "-pix_fmt", "rgba",
    "-s", `${width}x${height}`, "-r", String(fps), "-i", "-", ...output], { stdio: ["pipe", "pipe", "inherit"] });
  const size = width * height * 4;
  let encoded = 0, drawn = 0, bytes = 0, ended = null, broken = "";
  const cancel = new AbortController(), stalled = new Promise((_, failed) => { cancel.signal.addEventListener("abort", () => failed(cancel.signal.reason), { once: true }); });
  stalled.catch(() => {});   // silent-catch-ok: whoever waits for something also waits for this
  let moved = performance.now();
  const watch = setInterval(() => {
    if (performance.now() - moved < stillMs) return;
    ended = `nothing moved for ${Math.round(stillMs / 1000)} s, after ${drawn} pictures drawn and ${encoded} encoded`;
    cancel.abort(new Error(ended));
    ffmpeg.kill("SIGKILL");
  }, Math.min(1000, stillMs / 4));
  createInterface({ input: ffmpeg.stdout }).on("line", (line) => {
    const n = Number(/^frame=\s*(\d+)/.exec(line)?.[1] ?? 0);
    if (n > encoded) { encoded = n; moved = performance.now(); }
  });
  const closed = new Promise((done) => {
    ffmpeg.once("error", (error) => done(`ffmpeg ${error.message}`));
    ffmpeg.once("close", (code, signal) => done(code === 0 ? "" : code === null && ended ? ended : `ffmpeg stopped with ${code ?? signal}`));
  }).then((problem) => {
    broken = problem;
    ended = broken || "ffmpeg finished early";
  });
  ffmpeg.stdin.on("error", (error) => {
    ended ??= `ffmpeg stopped reading: ${error.code}`;
    setTimeout(() => ffmpeg.kill("SIGKILL"), 2000).unref();   // time to say why it stopped, but it may also never end by itself
  });
  const take = async (pixels) => {
    if (!ended && !ffmpeg.stdin.write(pixels)) await roomIn(ffmpeg);
    if (ended) throw new Error(ended);
    moved = performance.now();
    bytes += pixels.length;
    while (drawn < Math.floor(bytes / size)) progress(++drawn);
  };
  let drawing;
  try {
    drawing = draw(take, cancel.signal);
    const result = await Promise.race([drawing, stalled]);
    ffmpeg.stdin.end();
    await Promise.race([closed, stalled]);
    if (broken) throw new Error(broken);
    if (bytes !== count * size || encoded !== count) throw new Error(`${count} pictures were asked for, ${drawn} drawn${bytes % size ? ` with ${bytes % size} bytes to spare` : ""} and ${encoded} encoded`);
    return result;
  } catch (error) {
    throw Object.assign(new Error(cancel.signal.aborted ? ended : broken || error.message), { drawn });
  } finally {
    clearInterval(watch);
    // On Linux an ffmpeg that waits for the next picture ignores a polite request to stop, and this would wait for ever.
    if (ffmpeg.exitCode === null && ffmpeg.signalCode === null) ffmpeg.kill("SIGKILL");
    await closed;
    await drawing?.catch(() => {});   // silent-catch-ok: thrown above already, unless it was ended, and then it only cleans up
  }
}

const inBrowser = ({ song, library, instrument, project, palette, plain, frames, width, height, fps, samples, shutter }) => (take, signal) => runPage({
  page: "render.html", song, signal, roots: library ? { "/library/": library } : {}, timeoutMs: 60_000 + frames.length * 2000,
  job: { instrument, library: Boolean(library), project, palette, plain, width, height, fps, samples, shutter, frames },
  routes: { "POST /frame": async (request, response) => {
    const pixels = await readBody(request, width * height * 4);
    if (pixels.length !== width * height * 4) throw new Error(`frame has ${pixels.length} bytes`);
    await take(pixels);
    response.writeHead(204).end();
  } },
});

export const RENDERERS = ["deno", "browser"];
const tell = (decision, reason, detail) => console.error(JSON.stringify({ event: "instrument_renderer", decision, reason, ...(detail && { detail }) }));

/** What will draw, and why: `{by, reason, detail, tools}`. `asked`: one of `RENDERERS`, or nothing. */
export async function pickRenderer(asked) {
  if (asked === "browser") return { by: "browser", reason: "asked" };
  try { return { by: "deno", reason: asked ? "asked" : "default", tools: await ensureTools() }; } catch (error) {
    if (asked) throw new Error(`Deno could not be fetched: ${error.message}`);
    return { by: "browser", reason: "deno_unavailable", detail: error.message };
  }
}

/**
 * `frames`: numbers of the pictures, at `fps`. `library`: a folder of instruments to use in place of the editor's own.
 * `project`: the artist's choices, in place of the song's `project.json`. `palette`: in place of the one chosen in it, as `readPalette` gives it. `output`: what ffmpeg makes of the pictures,
 * which are its first input. `plain`: true for the plain version, or a list that says so for each of the `frames`. `renderer`: one of `RENDERERS`, or what `pickRenderer` gave. Left out, it is Deno, and a browser only
 * where Deno can't be fetched or Lactoseq's fonts lack a letter of the words, which a browser may find on the computer.
 * Throws unless every picture was drawn and encoded; `error.drawn` says how far it came.
 */
export async function drawFilm({ renderer, output, progress = () => {}, stillMs, ...job }) {
  const { frames, width, height, fps } = job, film = { count: frames.length, width, height, fps, output, progress, stillMs };
  const drawn = async (by, how) => ({ ...await encode(film, how), renderer: by });
  const picked = typeof renderer === "object" ? renderer : await pickRenderer(renderer), { by, tools, reason, detail } = picked;
  tell(by, reason, detail);
  if (by === "browser") return drawn("browser", inBrowser(job));
  try { return await drawn("deno", (take, signal) => drawInDeno({ tools, take, signal, ...job })); } catch (error) {
    if (reason === "asked" || !/no letters for: /.test(error.message)) throw error;
    tell("browser", "letters_missing", error.message);
    return drawn("browser", inBrowser(job));
  }
}
