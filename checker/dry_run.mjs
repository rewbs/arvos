/**
 * Run an instrument's JavaScript in Node, without a browser or a graphics card. The first thing to run, before `check.mjs`.
 *
 *     node checker/dry_run.mjs <song folder> [--instrument <id>] [--library <folder>]
 *       [--moments <n>] [--limit <seconds>] [--shaders <folder>]
 *
 * It tests `instrument.json` and the imports by the sandbox's own rules, calls `create` and then `draw` at 400 moments of the song with a
 * stand-in for the graphics card, and does it again with a longer intro and with odd scores: 0.5, 1.5 and 4 seconds long, without
 * hits, without sections and bars, and, when the instrument uses words, with five voices at once and with a line of 300 words.
 *
 * An error is named with its file and line, and so is a write past the end of a buffer. The numbers in buffers that the longer intro
 * moves, and what may be a NaN or an infinity, are listed and fail nothing: only `check.mjs` can say whether they show.
 *
 * It cannot find mistakes in shaders, wrong bind groups or anything about the picture, nor tell whether letters can be read.
 *
 * NOT A SANDBOX: the instrument's code runs with all your rights, files and network included. Use it for your own code only.
 *
 * `--moments`: how many moments of the song. `--limit`: how long one step, such as `create` or one picture, may take (30).
 * The whole run ends after ten times that. `--shaders`: save every shader module it was given there, for `check-instrument-wgsl`.
 * Exits with 0 when everything ran, 1 when something is wrong, and 2 for wrong arguments.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { LIMIT_SEC, MOMENTS, dryRun, readSong, reportLines } from "./dry_run/run.mjs";

const USAGE = "usage: node checker/dry_run.mjs <song folder> [--instrument <id>] [--library <folder>] [--moments <n>] [--limit <seconds>] [--shaders <folder>]";
const wrong = (message) => { console.error(`${message}\n${USAGE}`); process.exit(2); };
let values, positionals;
try {
  ({ values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(["instrument", "library", "moments", "limit", "shaders"].map((name) => [name, { type: "string" }])) }));
} catch (error) { wrong(error.message); }
const moments = Number(values.moments ?? MOMENTS), limit = Number(values.limit ?? LIMIT_SEC);
if (positionals.length !== 1) wrong("one song folder is needed");
if (!Number.isInteger(moments) || moments < 1) wrong("--moments takes a whole number from 1 up");
if (!(limit > 0 && Number.isFinite(limit))) wrong("--limit takes a number of seconds above 0");
let song;
try { song = await readSong(resolve(positionals[0])); } catch (error) { wrong(`the song could not be read: ${error.message}`); }
if (!(values.instrument ?? song.project.instrument)) wrong("project.json names no instrument, so --instrument is needed");
const { shaders, ...report } = await dryRun({ song, id: values.instrument, library: values.library && resolve(values.library), moments, limit, say: (text) => process.stderr.write(text) });
if (values.shaders) try {
  await mkdir(values.shaders, { recursive: true });
  const name = ({ label }, i) => `${String(i + 1).padStart(2, "0")}${label ? `_${label.replaceAll(/[^\w-]+/g, "_").slice(0, 60)}` : ""}.wgsl`;
  await Promise.all(shaders.map((s, i) => writeFile(join(values.shaders, name(s, i)), s.code)));
} catch (error) {
  if (!report.errors.length) Object.assign(report, { decision: "failed", reason: "shaders_not_saved" });
  report.errors.push({ stage: "saving the shaders", reason: "shaders_not_saved", message: error.message });
}
for (const line of reportLines(report)) console.log(line);
console.log(JSON.stringify({ event: "instrument_dry_run", ...report, shaders: shaders.length }));
process.exitCode = report.decision === "passed" ? 0 : 1;
