/**
 * The test of lines that are hidden or cut off for part of their time. That a line shows somewhere is not enough: a panel may cover its
 * end, a hit may throw it out of the picture for a tenth of a second, or a camera may cut to a shot in which it does not fit.
 *
 * Each picture is drawn twice at the same moment, with the line as it is and with other letters of the same width in it. The rest of the
 * scene then stays as it was, so what differs is the letters themselves: hardly anything means that they do not show, and a difference that
 * touches the border means that they leave the picture there. The same with one word at a time, while it is sung, finds a hidden row or page.
 *
 * It looks where such things happen: in the middle and near the ends of a line, just after strong drums, on both sides of a cut, and where
 * lines overlap. `line_sight_verdict.mjs` says what the numbers mean. Nothing here repeats what a line says.
 */
import { locate, outlines, soften } from "./jumps.js";
import { tell } from "./busy_drums.js";
import { labelsFit, lettersIn, rewrite } from "./line_letters.js";
import { LIMITS as JUMP, stepChanges } from "./motion_blur.js";

/** `cuts`: jumps of the scan looked at more closely. `pictures`: cuts of which pictures are saved. `ms`: time for all of it. */
export const MOST = { cuts: 24, pictures: 4, ms: 60_000 };
const FPS = 60, MIDDLE = [0.2, 0.5, 0.8], INSIDE_SEC = 0.05, AFTER_HIT_SEC = [0.05, 0.1], HITS = 2, SETTLED_SEC = 0.3;
/**
 * Shares of what a line changes at its own best moment. `hidden`: below this it does not show. `both`: below this two lines that hand over
 * to each other are both nearly gone. `word`: of the change per letter that is usual in its line. `edge`: strong pixels at a border.
 * Measured on the 20 library instruments that draw words: lines in full sight went down to 0.26 and their words to 0.24, and what lay below was
 * covered (overfired), or a second page in far smaller letters (smaller_box). The reflection of a line in water put 5 pixels on the border,
 * while a row that crosses it puts there 8 or more. `scene`: a line that changes the picture by more than this, in the units of `change`, moves
 * more than its letters. Letters alone gave at most 9.3, and a camera that frames the width of its words 25.5.
 */
export const LIMITS = { hidden: 0.15, both: 0.3, word: 0.2, edge: 8, scene: 15 };
/** Lines this far apart are respelled together. */
const APART_SEC = 1;
/** When most of a word has been sung, and a second look a little later, for letters that take their time to arrive. */
const SUNG = 2 / 3, LATER_SEC = 0.15;
/** A border is touched when this many of the pixels in its outer `DEEP` rows change by more than this share of what the strongest letters do. */
const DEEP = 2, STRONG = 0.6, LEAST = 60;
const round = (v) => Number(v.toFixed(3));

/** The changed pixels: their mean over the picture, as in `change`, and how many strong ones touch each border. */
export function compareLetters(a, b, { width, height }) {
  const diff = new Uint16Array(width * height);
  let sum = 0, most = 0;
  for (let i = 0; i < diff.length; i++) {
    const d = Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]);
    diff[i] = d;
    sum += d;
    if (d > most) most = d;
  }
  const strong = Math.max(LEAST, STRONG * most), count = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (diff[y * width + x] >= strong) n++; return n; };
  const all = { top: count(0, 0, width, DEEP), bottom: count(0, height - DEEP, width, height), left: count(0, 0, DEEP, height), right: count(width - DEEP, 0, width, height) };
  return { change: sum / (diff.length * 3), edges: Object.fromEntries(Object.entries(all).filter(([, n]) => n)) };
}

/** Lines in groups, so that those of one group are never near each other in time, and one edit can change all of them. */
export function groupLines(lines) {
  const groups = [];
  for (const line of [...lines].sort((a, b) => a.start - b.start)) {
    const free = groups.find((g) => g.at(-1).end + APART_SEC <= line.start);
    if (free) free.push(line); else groups.push([line]);
  }
  return groups;
}

/** Where to look at a line. `cuts`: `{before, after}` in seconds. Each time has a `why`, and a hit or cut the time that caused it. */
export function sampleTimes(line, { lines, hits, cuts, length }) {
  const { start, end } = line, long = end - start, out = [];
  const add = (time, why, more) => { if (time >= start && time < Math.min(end, length) && !out.some((s) => Math.abs(s.time - time) < 0.002)) out.push({ time: round(time), why, ...more }); };
  for (const o of lines) {
    if (o === line) continue;
    const from = Math.max(start, o.start), to = Math.min(end, o.end);
    if (to > from) add((from + to) / 2, "overlap", { with: o.id, same_lane: o.lane === line.lane });
  }
  const drums = ["kick", "snare"].flatMap((drum) => (hits[drum] ?? []).map((h) => (Array.isArray(h) ? { drum, time: h[0], strength: h[1] ?? 1 } : { drum, time: h, strength: 1 })));
  const strongest = drums.filter((h) => h.time >= start && h.time < end).sort((a, b) => b.strength - a.strength || a.time - b.time).slice(0, HITS);
  for (const h of strongest) for (const after of AFTER_HIT_SEC) add(h.time + after, "hit", { drum: h.drum, cause_sec: round(h.time) });
  for (const c of cuts) if (c.after > start && c.before < end) {
    add(c.before, "before_cut", { cause_sec: round(c.at) });
    add(c.after, "after_cut", { cause_sec: round(c.at) });
  }
  const inside = Math.min(INSIDE_SEC, long / 10);
  add(start + inside, "start");
  for (const n of MIDDLE) add(start + n * long, "middle");
  add(end - inside, "end");
  return out.sort((a, b) => a.time - b.time);
}

/** The share of a line's letters whose words have begun by then. Many instruments show a word only once it is sung. */
const sungBy = (line, time) => { const count = (list) => list.reduce((n, w) => n + lettersIn(w.text), 0), all = count(line.words); return all ? round(count(line.words.filter((w) => w.start <= time)) / all) : 1; };

/** The words of a line, the likeliest to be lost first: the ends of the line, where rows wrap, and then the short ones. */
export function wordOrder(line) {
  const last = line.words.length - 1, rank = (w) => (w.index === 0 || w.index === last ? 0 : w.letters <= 3 ? 1 : 2);
  return line.words.map((w, index) => ({ index, letters: lettersIn(w.text), start: w.start, end: w.end })).filter((w) => w.letters).sort((a, b) => rank(a) - rank(b) || a.index - b.index);
}

const middle = (list) => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** A letter that changes the picture by less than this does not show: a fifth of one white pixel. The faintest word of the library gave 134. */
const NOTHING = 50;
/**
 * The words of a line that change far less for each letter than its other words do, with the `share` of what is usual there. Usual is the
 * median of those that show at all, or a line with most of its words covered would have nothing to compare with. Their strongest is no
 * measure: the "I" of one line changed forty times as much as its other words.
 */
export function faintWords(words) {
  const found = [];
  if (words.length < 3) return found;
  for (const w of words) {
    const shown = words.filter((o) => o !== w && o.per_letter >= NOTHING).map((o) => o.per_letter);
    const share = shown.length ? w.per_letter / middle(shown) : 1;
    if (share < LIMITS.word) found.push({ ...w, share });
  }
  return found;
}

class OutOfTime extends Error {}

/** An instrument may put the words it was given into its error, so of what it says only the names that the host itself gives are kept. */
const KNOWN = /^(?:(?:ready|load|update|draw)_timeout|device_lost|no_device|the picture at [\d.]+ s has \d+ bytes)/;
const plain = (error) => String(error?.message ?? error).match(KNOWN)?.[0] ?? "error_in_the_instrument";
/** The log for a sandbox of this test. */
export const logWithoutWords = (log) => (event, fields) => log(event, event === "instrument_stopped" ? { ...fields, reason: plain(fields.reason) } : fields);

/**
 * `song`: `{raw, bin, project}` with a resolved project. `start(song)` gives a running instrument in a sandbox of its own, `shoot(host, time, size)`
 * the bytes of a picture, and `save(kind, index, time, picture)` answers like `savePicture`. `scan`: the pictures of the scan at `scanSize`, in
 * which cuts are found. `until`: the millisecond of `now()` at which it ends, also when the instrument hangs.
 */
export async function testLineSight({ song, start, shoot, manifest, size, picture, hits, scan, scanSize, stand_in, save, log = () => {}, log_ms, now = () => performance.now(), until = Infinity }) {
  const { project } = song, length = song.raw.duration_sec, lines = project.text.filter((l) => l.start < length);
  const skip = async (reason) => { await tell(log, "line_sight", { decision: "skipped", reason }, log_ms); return { ran: false, reason }; };
  if (manifest.text !== "draws") return skip(manifest.text ? "only_reads_words" : "uses_no_words");
  if (!lines.length) return skip("no_lines_in_the_song");
  const began = now(), last = Math.min(until, began + MOST.ms), report = { ran: true, reason: "all_looked_at", stand_in, cuts: 0, drawn: 0, words: { tested: 0, untested: 0, other_labels: 0 }, lines: [], pictures: [] };
  const kept = lines.map((line) => ({ id: line.id, lane: line.lane, start: line.start, end: line.end, samples: [], words: [] })), of = new Map(lines.map((l, i) => [l, kept[i]]));
  // Two words have no neighbours to compare with, and a label that is not in the text names no word that is drawn.
  const byWord = lines.filter((l) => l.words.length > 2 && labelsFit(l)), wanted = byWord.reduce((n, l) => n + wordOrder(l).length, 0);
  report.words.other_labels = lines.filter((l) => !labelsFit(l)).length;
  let host, timer, over = false, stage = "start";
  const inTime = () => { if (over || now() >= last) throw new OutOfTime(); };
  const look = async (time, at = size) => {
    inTime();
    report.drawn++;
    return shoot(host, time, at);
  };
  const write = async (text) => { inTime(); await host.update({ ...project, text }); };
  /** `rounds` of `{line, time, edit}`, a line with one edit in each: first the song's own pictures for all of them, then every round with its edits. */
  const compare = async (rounds, each) => {
    const own = new Map();
    await write(lines);
    for (const { time } of rounds.flat()) if (!own.has(time)) own.set(time, await look(time));
    for (const jobs of rounds) {
      const edits = new Map(jobs.map((j) => [j.line, j.edit]));
      await write(lines.map((line) => edits.get(line) ?? line));
      for (const j of jobs) each(j, compareLetters(own.get(j.time), await look(j.time), size));
    }
  };
  const findCuts = async () => {
    const steps = stepChanges(scan, scanSize).filter((s) => s.change - s.usual > JUMP.outlines && lines.some((l) => s.to > l.start && s.from < l.end))
      .sort((a, b) => (b.change - b.usual) - (a.change - a.usual)).slice(0, MOST.cuts), cuts = [];
    for (const s of steps) {
      const found = await locate(async (time) => soften(await look(time), size), s.from, s.to, size, { least: JUMP.patch });
      if (!found) continue;
      const o = outlines(found.before.soft, found.after.soft, size);
      if (Math.min(o.gone, o.fresh) < JUMP.outlines) continue;
      // The film's own frames on both sides.
      const at = (found.before.time + found.after.time) / 2, after = Math.ceil(at * FPS) / FPS;
      cuts.push({ at, before: Math.max(0, after - 1 / FPS), after });
    }
    return cuts.sort((a, b) => a.at - b.at);
  };
  const savePictures = async (cuts) => {
    // Whether letters in pieces can be read is for a person to say, so these are only saved.
    const inside = cuts.flatMap((c) => lines.filter((l) => c.after > l.start && c.after < l.end).map((line) => ({ line, cut: c, left: line.end - c.after }))).sort((a, b) => b.left - a.left);
    const chosen = inside.filter((p, i) => inside.findIndex((q) => q.cut === p.cut) === i).slice(0, MOST.pictures);
    await write(lines);
    for (const { line, cut } of chosen) for (const time of [cut.after, cut.after + SETTLED_SEC]) {
      if (time >= Math.min(line.end, length)) continue;
      const item = { line: line.id, cut_sec: round(cut.at), time: round(time) }, answer = await save("line_cut", report.pictures.length, time, { ...picture, pixels: await look(time, picture) });
      inTime();
      if (answer.ok) item.picture = answer.name;
      else { item.picture_error = answer.error; console.warn(`[line sight] no picture of the cut at ${item.cut_sec} s: ${answer.error}`); }
      report.pictures.push(item);
    }
  };
  const work = async () => {
    inTime();
    const fresh = await start(song);
    if (over) { fresh.stop(); return; }
    host = fresh;
    stage = "cuts";
    const cuts = await findCuts();
    report.cuts = cuts.length;
    stage = "lines";
    for (const group of groupLines(lines)) {
      const jobs = group.flatMap((line) => { const edit = rewrite(line); return sampleTimes(line, { lines, hits, cuts, length }).map((s) => ({ line, edit, ...s })); });
      await compare([jobs], ({ line, edit, ...s }, { change, edges }) => of.get(line).samples.push({ ...s, sung: sungBy(line, s.time), change: round(change), edges }));
    }
    stage = "pictures";
    await savePictures(cuts);
    stage = "words";
    // Lines of a group take turns: the first word of each, then the second, and so on.
    for (const group of groupLines(byWord)) {
      const order = new Map(group.map((l) => [l, wordOrder(l)])), rounds = Math.max(...[...order.values()].map((o) => o.length));
      const turns = Array.from({ length: rounds }, (_, n) => group.filter((l) => order.get(l)[n]).map((line) => {
          const word = order.get(line)[n], sung = word.start + SUNG * (word.end - word.start), stop = Math.min(line.end, length) - 0.02, inside = (t) => round(Math.max(line.start, Math.min(stop, t)));
          return { line, word, edit: rewrite(line, (i) => i === word.index), time: inside(sung), later: inside(word.end + LATER_SEC) };
      }));
      const perLetter = (word, change) => round(change * size.width * size.height / word.letters);
      await compare(turns, ({ line, word, time }, { change }) => {
        of.get(line).words.push({ word: word.index + 1, time, per_letter: perLetter(word, change) });
        report.words.tested++;
      });
      const faint = new Map(group.map((l) => [l, new Set(faintWords(of.get(l).words).map((w) => w.word))]));
      const again = turns.map((jobs) => jobs.filter((j) => faint.get(j.line).has(j.word.index + 1)).map((j) => ({ ...j, time: j.later }))).filter((jobs) => jobs.length);
      if (again.length) await compare(again, ({ line, word }, { change }) => { const w = of.get(line).words.find((o) => o.word === word.index + 1); w.per_letter = Math.max(w.per_letter, perLetter(word, change)); });
    }
    if (host.failed) throw new Error(host.failed);
  };
  const deadline = new Promise((_, reject) => { if (last < Infinity) timer = setTimeout(() => { over = true; reject(new OutOfTime()); }, Math.max(0, last - began)); });
  try { await Promise.race([work(), deadline]); } catch (error) {
    // This test can only warn, so nothing that goes wrong in it may cost the others.
    report.reason = error instanceof OutOfTime ? "out_of_time" : "instrument_failed";
    if (report.reason === "instrument_failed") { report.error = plain(error); console.warn(`[line sight] stopped at ${stage}: ${report.error}`); }
  } finally { over = true; clearTimeout(timer); host?.stop(); }
  report.stopped_at = report.reason === "all_looked_at" ? null : stage;
  report.words.untested = wanted - report.words.tested;
  report.lines = kept;
  report.ms = Math.round(now() - began);
  await tell(log, "line_sight", { decision: report.reason === "all_looked_at" ? "measured" : "incomplete", reason: report.reason, error: report.error, stopped_at: report.stopped_at, lines: kept.length, samples: kept.reduce((n, l) => n + l.samples.length, 0),
    words: report.words, cuts: report.cuts, pictures: report.pictures.length, drawn: report.drawn, ms: report.ms }, log_ms);
  return report;
}
