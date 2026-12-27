/**
 * Matched pictures of the same song with one signal held low and then high: `check.mjs --vary loud`. A film that repeats its biggest
 * moves on a clock passes every other test, and only its colours may follow the music. With the two pictures of a moment one above the
 * other, an author sees what the signal moves and what it leaves alone. Nothing here passes or fails: following only with colour can
 * be meant, and a number could not tell the two apart.
 */
import { change } from "./pictures.js";
import { createSheet } from "./sheet.js";

/** In the order of the sheet, from the top. */
export const LEVELS = [["quiet", 0.1], ["loud", 0.9]];
export const PAIRS = 6;
/** What a slow envelope may need to reach its new level. A song too short for that gives it a quarter of its length. */
const SETTLE_SEC = 20;
const LAYOUT = { gap: 6, dot: 3, label: 23 };
/** Mean change per channel below which nobody sees a difference. */
export const SAME_LOOK = 0.5;
/** A mistake the graphics card reports comes after the picture. See `short_scores.js`. */
const LATE_MS = 600;
/** A log that does not answer must not hold up the report. */
const LOG_MS = 2000;
const waitForLate = () => new Promise((resolve) => { setTimeout(resolve, LATE_MS); });

/** The song with every sample of this signal at `level`, in a buffer of its own. All else is the same. */
export function holdSignal(song, name, level) {
  const bin = song.bin.slice(0);
  for (const s of song.raw.signals.filter((one) => one.name === name)) new Float32Array(bin, s.offset, s.count).fill(level);
  return { ...song, bin };
}

/** Times spread evenly through the song after the start, whole hundredths so that a label says exactly when. */
export function pairTimes(duration) {
  const from = Math.min(SETTLE_SEC, duration / 4);
  return Array.from({ length: PAIRS }, (_, i) => Number((from + ((i + 0.5) * (duration - from)) / PAIRS).toFixed(2)));
}

/** One picture: a column for each time, quiet above loud. `rows`: for each level its pictures, in the order of `times`. */
export function composePairs({ signal, times, rows, size }) {
  const { gap, dot, label } = LAYOUT, cellW = size.width + gap, cellH = size.height + label + gap;
  const { write, place, fill, ...sheet } = createSheet(times.length * cellW + gap, LEVELS.length * cellH + gap);
  const fits = Math.floor(size.width / (4 * dot));
  /** The time and the level always stay. A name too long for the rest is cut. */
  const text = (time, level) => { const name = signal.slice(0, Math.max(0, fits - `${time}   ${level}`.length)); return `${time}  ${name} ${level}`; };
  rows.forEach((pictures, row) => pictures.forEach((pixels, i) => {
    const left = gap + i * cellW, top = gap + row * cellH;
    place(pixels, size, left, top);
    write(text(times[i].toFixed(2), LEVELS[row][1]), left, top + size.height + 4, dot);
  }));
  return sheet;
}

/**
 * `song`: `{raw, bin, project}`, with a resolved project. `declared`: the signals the instrument lists. `start(song)` gives a running
 * instrument, `shoot(host, time)` a picture of `size`, and `save(kind, index, time, picture)` answers like `savePicture`.
 * `left_ms`: time for all of it. Whatever goes wrong is told in `decision` and `reason`, and never costs the rest of the check.
 */
export async function drawQuietLoud({ song, signal, declared = [], size, start, shoot, save, log = () => {}, late = waitForLate, left_ms, log_ms = LOG_MS }) {
  const levels = Object.fromEntries(LEVELS), report = { signal, levels, times: [] };
  const answer = async (fields) => {
    Object.assign(report, fields);
    let wait;
    try {
      const silent = new Promise((_, reject) => { wait = setTimeout(() => reject(new Error(`no answer in ${log_ms} ms`)), log_ms); });
      await Promise.race([log("quiet_loud", report), silent]);
    } catch (error) { console.warn(`[quiet and loud] could not log ${report.decision}, ${report.reason}: ${error?.message ?? error}`); } finally { clearTimeout(wait); }
    return report;
  };
  if (!song.raw.signals?.some((s) => s.name === signal)) return answer({ decision: "skipped", reason: "signal_not_in_score" });
  if (!declared.includes(signal)) return answer({ decision: "skipped", reason: "signal_not_declared" });
  if (left_ms <= 0) return answer({ decision: "skipped", reason: "out_of_time" });

  let host, stage = "create", timer, over = false;
  const times = pairTimes(song.raw.duration_sec);
  const work = async () => {
    const rows = [];
    for (const [, level] of LEVELS) {
      stage = "create";
      const fresh = await start(holdSignal(song, signal, level));
      if (over) { fresh.stop(); return null; }
      host = fresh;
      stage = "draw";
      const row = [];
      for (const t of times) {
        row.push(await shoot(host, t));
        if (over) return null;
      }
      await late();
      if (over) return null;
      if (host.failed) throw new Error(host.failed);
      host.stop();
      rows.push(row);
    }
    stage = "picture";
    const saved = await save(`quiet_loud_${signal}`, 0, times[0], composePairs({ signal, times, rows, size }));
    if (!saved.ok) throw new Error(saved.error);
    const changes = times.map((_, i) => Number(change(rows[0][i], rows[1][i]).toFixed(2)));
    return { decision: "drawn", reason: changes.some((c) => c >= SAME_LOOK) ? "pairs_differ" : "pairs_look_the_same", times, changes, picture: saved.name };
  };
  const deadline = new Promise((resolve) => { timer = setTimeout(() => { over = true; resolve({ decision: "skipped", reason: "out_of_time" }); }, left_ms); });
  let found;
  try { found = await Promise.race([work(), deadline]); } catch (error) {
    found = { decision: "failed", reason: `${stage}_failed`, error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
    host?.stop();
  }
  return answer(found);
}
