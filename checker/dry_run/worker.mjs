/**
 * Runs the instrument for `dry_run.mjs`, in a thread that can be ended when it hangs. **It is no sandbox**: the instrument's code may
 * do here whatever Node may. It answers with messages: `at` before every step, `part` for what a part found, and `done`.
 */
import { parentPort, workerData } from "node:worker_threads";
import { missingInputs, paletteColours, performanceAt, resolveProject } from "../../instruments/manifest.js";
import { beatClock } from "../../instruments/score.js";
import { shiftSong } from "../headless/shift.js";
import { Drift } from "./compare.js";
import { openModules } from "./modules.js";
import { oddSongs } from "./scores.js";
import { Card, NOT_HERE, installSandbox } from "./stand_in.js";

const { manifest, files, frame, raw, bin, project: own, moments } = workerData, { id } = manifest, FPS = 60;
const SIZE = { width: 960, height: 540 }, ODD_MOMENTS = 24;
const send = (message) => parentPort.postMessage(message);
Error.stackTraceLimit = 40;
installSandbox();

/** The first place in the instrument's own files that a stack names, as `{file, line, column}`. */
const placeIn = (stack) => {
  const [, name, line, column] = new RegExp(`${id}/(${manifest.files.map((f) => f.replaceAll(".", "\\.")).join("|")}):(\\d+)(?::(\\d+))?`).exec(stack ?? "") ?? [];
  return name && { file: name, line: Number(line), ...(column && { column: Number(column) }) };
};
let where = {}, card;
const at = (stage, time = null) => { where = { ...where, stage, time }; if (card) card.time = time; send({ at: where }); };
function describe(error) {
  const message = modules.readable(String(error?.message ?? error)).slice(0, 500), missing = error?.name === "ReferenceError" && NOT_HERE.test(message);
  return { ...where, reason: missing ? "stand_in_lacks_it" : error?.reason ?? `${where.stage}_failed`, message, ...(error?.place ?? placeIn(error?.stack)) };
}
// What fails outside of any call that waits for it breaks an instrument in the browser too. `settled` throws it.
let stray = null;
for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, (error) => { stray ??= { error }; });
/** After every step: lets promises run that nobody waited for, and throws what went wrong in them or was caught by the instrument. */
async function settled(own) {
  await new Promise((done) => { setImmediate(done); });
  if (stray) { const { error } = stray; stray = null; throw error; }
  if (own.fault) throw own.fault;
}
const PATIENCE_MS = 1000;
/** Waits a little for timers that the instrument still has, as it might fail in one. */
async function lastTimers() {
  for (const end = performance.now() + PATIENCE_MS; process.getActiveResourcesInfo().includes("Timeout") && performance.now() < end;) await new Promise((done) => { setTimeout(done, 10); });
}

const modules = openModules({ frame, files, id });

/** The instrument with this song, as `host.js` and `frame.html` start it. */
async function start(song, onShader = () => {}) {
  const project = resolveProject(manifest, beatClock(song.raw.beats), song.project, song.raw.duration_sec, () => {});
  card = Object.assign(new Card(), { onShader, placeOf: (stack) => { const p = placeIn(stack); return p && `, made at ${p.file}:${p.line}`; } });
  const own = card;
  at("create");
  // Loaded anew each time, as in a sandbox of its own: a module may keep what it worked out for the last song.
  modules.startAnew();
  const { createScore } = await modules.load("score.js"), { create } = await modules.load("main.js"), score = createScore(song.raw, song.bin, project);
  const colours = manifest.palette === true ? paletteColours(project.palette) : null;
  if (typeof create !== "function") throw new Error("main.js must export a function named create");
  const film = await create({ device: card.device(), format: "rgba8unorm", score, controls: project.controls,
    file: (name) => { if (files[name] === undefined) throw new Error(`no file ${name}`); return files[name]; } });
  await settled(own);
  if (typeof film?.draw !== "function") throw new Error("create must give an object with a function named draw");
  const target = () => ({ view: { label: "the picture" }, ...SIZE });
  return { card: own, film, score, project,
    /** Everything that this moment writes. */
    async draw(time, index, samples = 1, plain = false) {
      card = own;
      at("draw", time);
      own.writes = [];
      const controls = performanceAt(project, time);
      if (controls) {
        if (typeof film.setFrameControls !== "function") throw new Error("Automation requires setFrameControls(controls)");
        await film.setFrameControls(controls);
      }
      modules.drawNow(film, { time, duration: 1 / FPS, index, samples, shutter: 0.5, ...(plain ? { plain: true } : colours && { palette: colours }) }, target());
      await settled(own);
      return own.writes;
    } };
}

/** Frame numbers spread over the song, the first and the last one too, and never in step with its beats. */
function framesOf(duration, count) {
  const last = Math.max(0, Math.ceil(duration * FPS) - 1), step = (last + 1) / count;
  return [...new Set([0, ...Array.from({ length: Math.max(0, count - 2) }, (_, i) => Math.min(last, Math.floor((i + 1 + ((i * 0.618034) % 1)) * step))), last])].sort((a, b) => a - b).slice(0, Math.max(1, count));
}

async function main() {
  at("load");
  const missing = missingInputs(manifest, raw, own);
  if (missing.length) throw Object.assign(new Error(`${manifest.title} needs ${missing.join(", ")}, which this song does not have`), { reason: "missing_inputs" });
  const song = { raw, bin, project: resolveProject(manifest, beatClock(raw.beats), own, raw.duration_sec, () => {}) }, frames = framesOf(raw.duration_sec, moments);
  const odd = new Map();
  /** Keeps the numbers that may be none, each buffer once, with the first case that had some. */
  const strange = (run, name) => { for (const n of run.card.oddNumbers.values()) if (!odd.has(n.buffer)) odd.set(n.buffer, { ...n, ...(name && { case: name }) }); };

  const first = await start(song, (shader) => send({ part: "shader", shader }));
  /** Like a part of its own: what goes wrong in it is told, and the rest goes on. */
  const apart = async (name, work, tell = send) => {
    where = { case: name };
    try { return await work(); } catch (error) { tell({ part: "case", case: { name, decision: "failed" }, error: describe(error) }); return null; } finally { where = {}; }
  };
  const LONGER = "a longer intro", { by, ...moved } = shiftSong(song), from = song.project.moments[0]?.time_sec ?? 0, drift = new Drift(by);
  // Told only when the song as it is has gone well, or the same mistake would be told twice, and first at a time that the song doesn't have.
  let held = null;
  const hold = (message) => { held = message; };
  let later = await apart(LONGER, () => start(moved), hold), writes = 0;
  // Side by side, so that no more than two pictures' numbers are kept.
  for (const f of frames) {
    const list = await first.draw(f / FPS, f), after = later && await apart(LONGER, () => later.draw(f / FPS + by, f), hold);
    writes += list.length;
    if (!after) later = null;
    else if (f / FPS >= from) drift.add(f / FPS, list, after);   // as in the check: before the first moment, a longer intro may change the picture
  }
  at("update");
  await first.film.update({ score: first.score, controls: first.project.controls });
  await first.film.setFrameControls?.({ ...first.project.controls });
  await first.draw(0, 0);
  if (manifest.plain) for (const f of framesOf(raw.duration_sec, Math.min(ODD_MOMENTS, moments))) await first.draw(f / FPS, f, 1, true);
  strange(first);
  send({ part: "plain", plain: { moments: frames.length, writes, texture_writes: first.card.textureWrites } });
  if (held) send(held);
  if (later) {
    strange(later, LONGER);
    send({ part: "drift", drift: drift.report() });
  }
  // Said once is enough.
  for (const name of ["log", "info", "debug", "warn", "error"]) console[name] = () => {};

  for (const { name, song: changed } of oddSongs(song, Boolean(manifest.text), manifest.palette === true)) await apart(name, async () => {
    const run = await start(changed), list = framesOf(changed.raw.duration_sec, Math.min(ODD_MOMENTS, moments));
    // Four instants a picture, as a finished film has.
    for (const f of list) await run.draw(f / FPS, f, 4);
    strange(run, name);
    send({ part: "case", case: { name, decision: "drawn", moments: list.length } });
  });
  at("after the last picture");
  await lastTimers();
  await settled(card);
  send({ done: true, odd: [...odd.values()] });
}
main().then(() => process.exit(0), (error) => { send({ part: "error", error: describe(error) }); process.exit(0); });
