/**
 * Test an instrument's five promises against a real song, fail when short consecutive-frame bursts
 * contain invalid pixels or sudden single-frame black patches (a warning when one drum hit turns the picture dark and a later one ends it), warn when something large crosses
 * close to the lens (separating brief flashes from persistent foreground objects), and warn
 * when a coherent local area flashes more than 3 times a second (excluding fine moving grain).
 * Warn when it flashes with a short run of busy made-up drums, at places spread over the song's sections and the instrument's moments.
 * Warn when a frame with motion blur shows two pictures at once, because it blends across a cut or a figure that jumps on a hit.
 * Close-ups and flashing places come with how loud the music is and which hits fall there, the quietest first.
 * Say where much of the picture stands still after a drum in loud music.
 * Close-ups, flashing places and such frames are saved as pictures in `--lens-out`, or in `.check-lens` in the song folder.
 * After an edit of the hits, fail when the picture is not the one a fresh load of the edited project gives.
 * When it draws the words, fail when a made-up line on another lane than the lead's does not show.
 * When it draws the words, warn when a line is hidden or cut off by the edge for part of its time, or one of its words all the time.
 * When it draws the words, list the brief moments between two lines, to look at in stills. This never fails the check.
 * With the song cut to a few very short lengths, fail when the instrument cannot be created or drawn.
 * Warn where the drums play on but the score has no kick or snare, and where the bass went into the drums stem. The bass never fails the check.
 * With `--vary <signal>`, also save matched pictures with that signal held low and high, to see what follows it. This never fails the check.
 * With recorded controls, fail when a picture depends on the ones drawn before it, and warn when that is too slow or not possible.
 *
 *     node checker/check.mjs <song folder> [--instrument <id>] [--library <folder>]
 *       [--from <sec>] [--to <sec>] [--lens-out <folder>] [--vary <signal>] [--only time|automation|passes|scan]
 *       [--against <folder>] [--palette <name or three colours>]
 *
 * `--vary loud` draws the song twice in fresh sandboxes, once with every sample of `loud` at 0.1 and once at 0.9, and saves one sheet with
 * the quiet picture above the loud one at six times. Hits, beats, sections, words, moments and controls stay the same.
 * The time test also draws a reference picture, and warns instead of failing when that shows the graphics card was busy.
 * `--only time` repeats just this test, and `--only automation` the one of recorded controls. `--only passes` is no test: it lists
 * what each pass of a picture costs at 960x540, slowest first and by its `label`, beside the time spent in `draw` itself.
 * `--only time --against <folder>` also times the instrument of the same id in a second library, such as an earlier commit, picture by picture
 * beside this one, and says how much longer this one takes. That changes no verdict.
 * `--only scan --against <folder>` also scans that other version over the same times, and names where this one flashes more. That changes no verdict either.
 * `--only scan` looks for flashing and close-ups alone, over the whole song or over `--from` and `--to`. Use it after a change to how hits
 * move or light things. The other parts refuse `--from`, `--to` and `--lens-out`.
 * Exits with 0 only when the whole check passes; 1: something is wrong; 2: wrong arguments, or a score to build again; 3: nothing is
 * wrong, but the check is not complete, because the card was too busy or cannot time passes, because the song has no two hits to edit,
 * or because of `--only`.
 *
 * The instrument is read once, at the start, and every sandbox gets that copy, so editing it meanwhile is safe. The report has the copy's digest,
 * and a note names the files that changed since.
 *
 * Promise 5's second half (failing alone) belongs to the sandbox: see check_sandbox.mjs.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { automationLines, judgeAutomation } from "./automation_verdict.mjs";
import { MAX_RESULT_BYTES, runPage } from "./browser.mjs";
import { bassGapsLine, judgeBassGaps } from "./bass_gaps.mjs";
import { blackPatchLines, blackPatchPassed } from "./black_patch_line.mjs";
import { busyDrumsLine } from "./busy_drums_line.mjs";
import { editedHitsLine, judgeEditedHits } from "./edited_hits_verdict.mjs";
import { flashAgainstLine } from "./flash_against_line.mjs";
import { localFlashLine, resolvePictures } from "./flash_report.mjs";
import { lensLines } from "./lens_report.mjs";
import { judgeLineSight, lineSightLines } from "./line_sight_verdict.mjs";
import { judgeKickSnareGaps, kickSnareGapsLine } from "./kick_snare_gaps.mjs";
import { judgeLongerIntro, longerIntroDetail } from "./longer_intro_verdict.mjs";
import { judgeLyricTransitions, lyricTransitionLines } from "./lyric_transitions.mjs";
import { judgeMotionBlur } from "./headless/motion_blur.js";
import { SAME } from "./headless/pictures.js";
import { motionBlurLine } from "./motion_blur_line.mjs";
import { readPalette } from "./palette.mjs";
import { PASS_FLAGS, judgePasses, passLines } from "./pass_verdict.mjs";
import { emptiestLine, hitsAgainstRestLine, noiseCutLines, stillPlacesLine, suddenChangesLine } from "./picture_notes.mjs";
import { encodePngRgba } from "./png.mjs";
import { quietLoudLine, withoutPairs } from "./quiet_loud_line.mjs";
import { readBody } from "./serve.mjs";
import { judgeShortScores, shortScoresLine } from "./short_scores_verdict.mjs";
import { EXIT, ONLY, againstLine, decide, judgeTiming, timingLine } from "./timing_verdict.mjs";
import { judgeWordLanes, wordLanesLine } from "./word_lanes_verdict.mjs";

const USAGE = "usage: node checker/check.mjs <song folder> [--instrument <id>] [--library <folder>] [--from <sec>] [--to <sec>] [--lens-out <folder>] [--vary <signal>] [--only time|automation|passes|scan] [--against <folder>] [--palette <name or three colours>]";
function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        instrument: { type: "string" },
        library: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        "lens-out": { type: "string" },
        vary: { type: "string" },
        only: { type: "string" },
        against: { type: "string" },
        palette: { type: "string" },
      },
    });
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
}
const { values: { instrument, library, from, to, "lens-out": lensOut, vary, only, against, palette: paletteText }, positionals: [song, ...more] } = readArguments();
if (!song || more.length) {
  console.error(USAGE);
  process.exit(2);
}
if (only !== undefined && !ONLY.includes(only)) {
  console.error(`--only takes ${ONLY.slice(0, -1).join(", ")} or ${ONLY.at(-1)}, not "${only}"`);
  process.exit(2);
}
if (only && only !== "scan" && [from, to, lensOut].some((v) => v !== undefined)) {
  console.error(`--from, --to and --lens-out belong to the lens, flashing and motion blur tests, which --only ${only} leaves out`);
  process.exit(2);
}
if (vary !== undefined && (only || !/^[a-z][a-z0-9_]*$/.test(vary))) {
  console.error(only ? `--vary belongs to the whole check, and --only ${only} leaves it out` : `--vary takes the name of a signal, such as loud, not "${vary}"`);
  process.exit(2);
}
if (against !== undefined && only !== "time" && only !== "scan") {
  console.error("--against compares the time or the flashing of two versions, so it needs --only time or --only scan");
  process.exit(2);
}
let palette;
try { palette = await readPalette(paletteText); } catch (error) { console.error(error.message); process.exit(2); }
const songDir = resolve(song);
const lensFrom = from !== undefined ? Number(from) : undefined;
const lensTo = to !== undefined ? Number(to) : undefined;
if ((lensFrom !== undefined && (!Number.isFinite(lensFrom) || lensFrom < 0)) || (lensTo !== undefined && (!Number.isFinite(lensTo) || lensTo <= 0)) || (lensFrom !== undefined && lensTo !== undefined && lensTo <= lensFrom)) {
  console.error("--from and --to must define a valid non-empty range in seconds (0 <= from < to)");
  process.exit(2);
}
const songFile = async (name) => JSON.parse(await readFile(join(songDir, name), "utf8"));
const raw = only ? null : await songFile("score.json");
const kickSnareGaps = raw && judgeKickSnareGaps(raw, (await songFile("project.json")).hits);
const bassGaps = raw && judgeBassGaps(raw);
if (kickSnareGaps?.decision === "refused") {
  console.log(JSON.stringify({ event: "instrument_check", decision: "refused", reason: kickSnareGaps.reason }));
  console.error(kickSnareGapsLine(kickSnareGaps));
  process.exit(2);
}
const pictureDir = lensOut ? resolve(lensOut) : join(songDir, ".check-lens");
const savedPictures = new Map();
const SAFE_PNG = /^[a-z0-9_.-]+\.png$/;

/** For all tests together. */
const TIMEOUT_MS = 300_000;
/** For `--vary`, from when the tests are done: their own time stays the same. The page gives up a little sooner, so that it can still say why. */
const VARY_MS = 60_000, VARY_MARGIN_MS = 5_000;
const VISIBLE = 0.5, MOVED = 0.1, RENUMBERED = 1, SIZES = [[640, 360], [960, 540], [1280, 720]].map(([width, height]) => ({ width, height })), PASS_SIZE = SIZES[1];
/** With `--vary`: what the tests found, which the page hands over before it draws the pairs. */
let tested = null;
const r = await runPage({
  page: "check.html",
  song: songDir,
  flags: only === "passes" ? PASS_FLAGS : [],
  job: { timeout_ms: TIMEOUT_MS, sizes: only === "passes" ? [PASS_SIZE] : SIZES, only, palette, limits: { moved: MOVED, renumbered: RENUMBERED }, ...(vary && { vary: { signal: vary, left_ms: VARY_MS - VARY_MARGIN_MS } }), instrument, library: Boolean(library), against: against !== undefined, ...(lensFrom !== undefined ? { lensFrom } : {}), ...(lensTo !== undefined ? { lensTo } : {}) },
  roots: { ...(library && { "/library/": resolve(library) }), ...(against !== undefined && { "/against/": resolve(against) }) },
  routes: ({ allow }) => ({
    "POST /finished": async (request, response) => {
      tested = JSON.parse((await readBody(request, MAX_RESULT_BYTES)).toString("utf8"));
      allow(VARY_MS);
      console.error(JSON.stringify({ event: "quiet_loud", signal: vary, decision: "started", reason: "tests_finished" }));
      response.writeHead(204).end();
    },
    "POST /lens-picture": async (request, response) => {
      const params = new URL(request.url, "http://local").searchParams;
      const name = params.get("name") ?? "";
      const width = Number(params.get("w"));
      const height = Number(params.get("h"));
      if (!SAFE_PNG.test(name) || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > 2_000_000) {
        return response.writeHead(400).end();
      }
      const rgba = await readBody(request, width * height * 4);
      if (rgba.length !== width * height * 4) return response.writeHead(400).end();
      try {
        await mkdir(pictureDir, { recursive: true });
        const file = join(pictureDir, name);
        await writeFile(file, encodePngRgba(rgba, width, height));
        savedPictures.set(name, file);
        response.writeHead(204).end();
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        console.error(JSON.stringify({ event: "lens_picture_write", decision: "failed", name, dir: pictureDir, reason }));
        response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: reason }));
      }
    },
  }),
  timeoutMs: TIMEOUT_MS,
}).catch((error) => {
  if (!tested) throw error;
  const kept = withoutPairs(tested, vary, error);
  console.error(JSON.stringify({ event: "quiet_loud", ...kept.quiet_loud }));
  return kept;
});

if (r.lens) resolvePictures(r.lens, [...r.lens.flashes, ...r.lens.steady_foreground], savedPictures, pictureDir);
if (r.local_flash) resolvePictures(r.local_flash, r.local_flash.events, savedPictures, pictureDir);
if (r.busy_drums) resolvePictures(r.busy_drums, r.busy_drums.places.flatMap((p) => p.events), savedPictures, pictureDir);
if (r.motion_blur) resolvePictures(r.motion_blur, r.motion_blur.events, savedPictures, pictureDir);
if (r.line_sight) resolvePictures(r.line_sight, r.line_sight.pictures ?? [], savedPictures, pictureDir);
if (r.quiet_loud) resolvePictures(r.quiet_loud, [r.quiet_loud], savedPictures, pictureDir);

const time = only && only !== "time" ? null : judgeTiming(r);
const automation = r.automation ? judgeAutomation(r.automation, { budget_ms: r.budget_ms, same: SAME }) : null;
const editedHits = r.edited_hits ? judgeEditedHits(r.edited_hits, { same: SAME }) : null;
const wordLanes = r.word_lanes ? judgeWordLanes(r.word_lanes, { visible: VISIBLE }) : null;
const shortScores = r.short_scores ? judgeShortScores(r.short_scores) : null;
const motionBlur = r.motion_blur ? judgeMotionBlur(r.motion_blur) : null;
const lyricTransitions = r.lyric_transitions ? judgeLyricTransitions(r.lyric_transitions) : null;
const longerIntro = r.shifted ? judgeLongerIntro(r.shifted, { moved: MOVED, renumbered: RENUMBERED }) : null;
const lineSight = r.line_sight ? judgeLineSight(r.line_sight) : null;
const passes = r.pass_timing ? judgePasses(r.pass_timing) : null;
// The browser logs what it measured. What that means is only known here.
for (const [event, verdict] of [["longer_intro_verdict", longerIntro], ["line_sight_verdict", lineSight]]) if (verdict) console.error(JSON.stringify({ event, ...verdict }));
// Loaded only here: Node writes a warning when it loads files of the editor, and refused arguments answer with their reason alone.
const { packageChanges, packageLines } = await import("./package_changes.mjs");
const changes = await packageChanges(r.package, library && resolve(library));
console.error(JSON.stringify({ event: "instrument_package_changes", instrument: r.package.instrument, digest: r.package.digest, ...changes }));
/** The report ends with one line of JSON, which begins with the event and the decision. */
async function finish(passed) {
  for (const line of packageLines(r.package, changes, r.against ?? r.flash_against)) console.log(line);
  const decision = decide({ passed, time, only, complete: editedHits?.decision !== "warn" && passes?.decision !== "incomplete" });
  const line = JSON.stringify({ event: "instrument_check", decision, partial: Boolean(only), only: only ?? null, ...r, package_changes: changes, timing_verdict: time, automation_verdict: automation, edited_hits_verdict: editedHits, word_lanes_verdict: wordLanes, longer_intro_verdict: longerIntro, lyric_transitions_verdict: lyricTransitions, short_scores_verdict: shortScores, kick_snare_gaps_verdict: kickSnareGaps, bass_gaps_verdict: bassGaps, motion_blur_verdict: motionBlur, line_sight_verdict: lineSight, ...(passes && { passes_verdict: passes }) });
  // Written to a pipe, a long report is still on its way when the call returns.
  await new Promise((done) => { process.stdout.write(`${line}\n`, done); });
  process.exit(EXIT[decision]);
}
const scanLines = () => [...lensLines(r.lens), localFlashLine(r.local_flash), busyDrumsLine(r.busy_drums), suddenChangesLine(r.sudden_changes), hitsAgainstRestLine(r.hits_against_rest), stillPlacesLine(r.still_places), ...(r.flash_against ? [flashAgainstLine(r.flash_against)] : [])];
/** Too few pictures to judge is a failure, in a scan of its own too. */
const scanJudged = [r.lens, r.local_flash].every((found) => found?.decision !== "insufficient_frames");
if (only) {
  console.log(r.title);
  const lines = { time: () => [timingLine(r, time), ...(r.against ? [againstLine(r.against)] : [])], automation: () => automationLines(r.automation, automation, r), passes: () => passLines(r.pass_timing, passes), scan: scanLines };
  for (const line of lines[only]()) console.log(line);
  const part = r.scan?.window === "part" ? ` from ${r.scan.from_sec} to ${r.scan.to_sec} s of ${r.scan.duration_sec} s` : "";
  console.log(`note  --only ${only}${part}: every other test was left out${part ? ", and so was the rest of the song" : ""}, so this is not a full pass`);
  await finish(automation?.decision !== "fail" && scanJudged);
}

const unseen = (items) => items.filter((i) => i.change < VISIBLE).map((i) => i.id);
const list = (items) => items.map((i) => `${i.id} ${i.by === 0 ? "has no room to move" : i.change}${i.change ? ` at ${i.time.toFixed(1)} s` : ""}`).join(", ");
const allowedFlat = r.spots / 10, { shifted, words } = r;
const results = [
  ["1 same picture", r.repeat.change <= SAME, `${r.spots} moments redrawn backwards in a new sandbox, largest change ${r.repeat.change}`],
  ["2 timing", !unseen(r.moments).length, `each moment moved by a beat, or as far as its neighbours allow: ${list(r.moments)}`],
  ["2 events", !unseen(r.events).length && r.events.every((e) => !e.ignored.length && Math.max(e.flat_with_none, e.flat_with_many) <= r.blank.length + allowedFlat),
    r.events.length ? r.events.map((e) => `${list([e])} when moved one beat; ${e.count - e.ignored.length} of ${e.count} events show`
      + `${e.ignored.length ? ` (not those at ${e.ignored.join(", ")} s)` : ""}; flat pictures with none ${e.flat_with_none}, with many ${e.flat_with_many}`).join(" | ") : "none declared"],
  // One that only reads the words may care for some lines and only for their times. One that draws them must show what they say.
  ["2 words", !words || (words.change >= VISIBLE && Math.max(words.flat_with_none, words.flat_with_many) <= r.blank.length + allowedFlat
    && (words.use === "reads" || (words.reworded.change >= VISIBLE && !words.ignored.length))),
    words ? `${words.use} them${words.stand_in ? ", tested with made-up lines" : ""}; ${list([words])} when moved one beat, ${words.reworded.change} with other words; `
      + `${words.count - words.ignored.length} of ${words.count} lines show${words.ignored.length ? ` (not those at ${words.ignored.join(", ")} s)` : ""}; `
      + `flat pictures with none ${words.flat_with_none}, with many ${words.flat_with_many}` : "not used"],
  ["2 longer intro", longerIntro.decision === "pass", longerIntroDetail(shifted, longerIntro)],
  ["2 suggestions", !r.hints.unheard.length, r.hints.unheard.length ? `this song has nothing called ${r.hints.unheard.join(", ")}` : r.hints.moments.length
    ? `${r.hints.moments.filter((m) => Math.abs(m.beats_away) <= 1.05).length} of ${r.hints.moments.length} moments would be suggested within a beat of where they are` : "no listen hints"],
  ["3 controls", !unseen(r.controls).length, `each control at its limits: ${list(r.controls)}`],
  ["4 picture", r.blank.length <= allowedFlat, `${r.blank.length} of ${r.spots} pictures are one flat colour`],
];
console.log(r.title);
for (const [name, ok, detail] of results) console.log(`${ok ? "pass" : "FAIL"}  ${name}: ${detail}`);
console.log(emptiestLine(r.empty_pictures));
console.log(wordLanesLine(r.word_lanes, wordLanes));
for (const line of lineSightLines(r.line_sight, lineSight)) console.log(line);
for (const line of lyricTransitionLines(lyricTransitions)) console.log(line);
console.log(editedHitsLine(r.edited_hits, editedHits));
console.log(shortScoresLine(r.short_scores, shortScores));
console.log(kickSnareGapsLine(kickSnareGaps));
console.log(bassGapsLine(bassGaps));
console.log(timingLine(r, time));
for (const line of automationLines(r.automation, automation, r)) console.log(line);
for (const line of scanLines()) console.log(line);
if (motionBlur) console.log(motionBlurLine(r.motion_blur, motionBlur));
if (r.quiet_loud) console.log(quietLoudLine(r.quiet_loud));
for (const line of blackPatchLines(r.black_patch)) console.log(line);
for (const line of noiseCutLines(r.noise_cuts)) console.log(line);
await finish(results.every(([, ok]) => ok) && scanJudged && blackPatchPassed(r.black_patch) && automation.decision !== "fail" && editedHits.decision !== "fail" && wordLanes.decision !== "fail" && shortScores.decision !== "fail");
