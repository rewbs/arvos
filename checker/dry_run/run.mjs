/** Runs one instrument in a thread of its own, with limits on its time, and says in words what came of it. See `../dry_run.mjs`. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { filmOf } from "../../instruments/manifest.js";
import { makePackage } from "../../instruments/package.js";
import { scoreText } from "../../instruments/text.js";
import { EDITOR_LIBRARY, readFolder } from "../library.mjs";
import { readTextTrack } from "../serve.mjs";
import { madeUpLines } from "./scores.js";

export const MOMENTS = 400, LIMIT_SEC = 30;
const WORKER = new URL("./worker.mjs", import.meta.url), own = (name) => readFile(join(EDITOR_LIBRARY, name), "utf8");

/** A song's folder as `check.mjs` reads it. */
export async function readSong(folder) {
  const json = async (name) => JSON.parse(await readFile(join(folder, name), "utf8"));
  const [raw, project, bin, track] = await Promise.all([json("score.json"), json("project.json"), readFile(join(folder, "score.bin")), readTextTrack(folder)]);
  return { raw, project, bin: Uint8Array.from(bin).buffer, text: scoreText(track) };
}

/**
 * `song`: as `readSong` gives it. Always answers with a report, whatever the instrument does. `shaders` of the report holds the modules
 * the instrument made for the song as it is, and is not part of what is printed.
 */
export async function dryRun({ song, id = song.project.instrument, library = EDITOR_LIBRARY, moments = MOMENTS, limit = LIMIT_SEC, say = () => {} }) {
  const started = performance.now(), report = { instrument: id, decision: "passed", reason: "everything_ran", cases: [], errors: [], odd_numbers: [], shaders: [] };
  const fail = (error) => { if (!report.errors.length) Object.assign(report, { decision: "failed", reason: error.reason }); report.errors.push(error); };
  const end = () => Object.assign(report, { ms: Math.round(performance.now() - started) });
  let instrument, given;
  try {
    instrument = await readFolder(library, id);
    await makePackage(instrument);   // refuses what could not be published
    const files = { ...instrument.files, "score.js": await own("score.js"), ...(instrument.manifest.palette && { "shot_palette.js": await own("shot_palette.js") }) }, { raw, bin } = song;
    const text = instrument.manifest.text && !song.text.length ? madeUpLines(raw.beats) : song.text;
    report.text_source = !instrument.manifest.text ? "not_used" : song.text.length ? "supplied" : "generated";
    given = { manifest: instrument.manifest, files, frame: await own("frame.html"), raw, bin, project: { ...filmOf(song.project, id), text }, moments };
  } catch (error) {
    fail({ stage: "read", reason: "instrument_refused", message: error.code === "ENOENT" ? `${error.path ?? "a file"} is not there` : error.message });
    return end();
  }
  const worker = new Worker(WORKER, { workerData: given, execArgv: ["--experimental-vm-modules", "--no-warnings"], stdout: true, stderr: true });
  // What the instrument prints must not pass for the report.
  for (const stream of [worker.stdout, worker.stderr]) stream.on("data", (chunk) => say(String(chunk)));
  let at = { stage: "load" }, since = started, done = false;
  await new Promise((resolve) => {
    const stop = (reason, message) => { clearInterval(watch); if (!done) { done = true; fail({ ...at, reason, message }); } worker.terminate().then(resolve); };
    const watch = setInterval(() => {
      const now = performance.now();
      if (now - since > limit * 1000) stop("hung", `no end after ${limit} s`);
      else if (now - started > limit * 10_000) stop("too_slow", `the whole run was not done after ${limit * 10} s`);
    }, 50);
    worker.on("message", (m) => {
      since = performance.now();
      if (m.at) at = m.at;
      if (m.error) fail(m.error);
      if (m.part === "error") done = true;
      if (m.part === "case") report.cases.push(m.case);
      if (m.part === "shader") report.shaders.push(m.shader);
      if (["plain", "drift"].includes(m.part)) report[m.part] = m[m.part];
      if (m.done) { done = true; report.odd_numbers = m.odd; }
    });
    worker.on("error", (error) => { if (!done) { done = true; fail({ ...at, reason: `${at.stage}_failed`, message: String(error?.message ?? error) }); } });
    worker.on("exit", () => {
      if (!done) { done = true; fail({ ...at, reason: "no_answer", message: "it ended without an answer: it waits for something that never comes" }); }
      clearInterval(watch);
      resolve();
    });
  });
  return end();
}

const sec = (t) => `${t.toFixed(2)} s`, short = (v) => (typeof v === "number" ? String(Number(v.toPrecision(6))) : v);
const count = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const spot = ({ buffer, byte }) => `${buffer}, number ${Math.floor(byte / 4)} (byte ${byte})`;

function errorLine({ stage, time, case: name, file, line, column, message }, id) {
  const place = file ? `${id}/${file}:${line}${column ? `:${column}` : ""}` : null;
  return `FAIL  ${stage}${typeof time === "number" ? ` at ${sec(time)}` : ""}${name ? ` with ${name}` : ""}: ${message}${place ? ` (${place})` : ""}`;
}

/** What to print, one string for each line. */
export function reportLines(r) {
  const lines = [], { plain, drift } = r;
  if (plain) lines.push(`pass  create, update and draw: ${plain.moments} moments, ${(plain.writes / plain.moments).toFixed(1)} writes to buffers each`);
  if (drift) {
    const { by, compared, changed, first, last, other_writes: other, numbers, places, places_capped: capped } = drift, start = `longer intro, by ${sec(by)}:`;
    if (!compared) lines.push(`note  ${start} no moment to compare`);
    else if (!changed) lines.push(`pass  ${start} the same numbers at all ${compared} moments`);
    else {
      lines.push(`note  ${start} other numbers at ${changed} of ${compared} moments, from ${sec(first)} to ${sec(last)}${numbers.length ? `. The largest changes of ${capped ? "at least " : ""}${places}:` : ""}`);
      for (const n of numbers) lines.push(`        ${spot(n)}: ${short(n.was)} became ${short(n.is)} at ${sec(n.time)}${Math.abs(n.is - n.was - by) < 1e-3 ? ", which is the longer intro itself" : ""}; ${count(n.moments, "moment")} from ${sec(n.first)}`);
      if (other.moments) lines.push(`        ${count(other.moments, "moment")} with writes to other places or of another length, the first at ${sec(other.first)}`);
    }
  }
  if (plain?.texture_writes) lines.push(`note  ${count(plain.texture_writes, "write")} to textures ${plain.texture_writes === 1 ? "was" : "were"} not looked at`);
  const drawn = r.cases.filter((c) => c.decision === "drawn");
  if (drawn.length) lines.push(`pass  odd scores: ${drawn.map((c) => c.name).join(", ")}`);
  if (r.odd_numbers.length) {
    lines.push(`note  what may be a NaN or an infinity, or is a whole number that looks like one, is written to ${count(r.odd_numbers.length, "buffer")}:`);
    for (const n of r.odd_numbers.slice(0, 5)) lines.push(`        ${spot(n)}: ${n.value}${n.time === null ? " in create" : ` at ${sec(n.time)}`}${n.case ? ` with ${n.case}` : ""}`);
  }
  return [...lines, ...r.errors.map((e) => errorLine(e, r.instrument))];
}
