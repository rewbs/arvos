/**
 * The same song, starting later: a longer intro of silence, with everything heard or marked moved by the same time.
 * A film whose timing comes from the score moves with it exactly. One that hides a time in its code does not.
 */
import { songBin } from "./song_bin.js";

const FPS = 60;
/** Long enough that a slow drift shows. */
const BEATS = 23;

/** Lines of words, every line and word later by this much. */
export function moveText(text, by) {
  const move = (list) => list.map((w) => ({ ...w, start: w.start + by, end: w.end + by }));
  return move(text).map((line) => ({ ...line, words: move(line.words) }));
}

/** The same lines at the same times with every letter another one, so that only what is written differs. */
export function respell(text) {
  const other = (written) => written.replace(/\S/gu, (letter) => (letter === "X" ? "O" : "X"));
  return text.map((line) => ({ ...line, text: other(line.text), words: line.words.map((w) => ({ ...w, text: other(w.text) })) }));
}

/** Where to look for a line that was moved by this much: in the middle of the time when only the old one shows, and of that when only the new one does. */
export const edges = ({ start, end }, by) => [(start + Math.min(end, start + by)) / 2, (Math.max(end, start + by) + end + by) / 2];

/** `song`: `{raw, bin, project}`, with a resolved project. Gives the moved song and `by`, in seconds. */
export function shiftSong({ raw, bin, project, ...rest }) {
  const gap = raw.beats[1] - raw.beats[0];
  // Whole video frames, so every sample lands on a sample. The beats added are an odd number and not a whole number of
  // bars, so that a film which counts beats from the start of the song is found out. With one beat to a bar they always are.
  const shift = (beats) => Math.round(beats * gap * FPS) / FPS, added = (beats) => Math.floor((shift(beats) + raw.beats[0]) / gap + 1e-6);
  const bar = raw.beats_per_bar ?? 4;
  let beats = BEATS;
  while (added(beats) % 2 === 0 || (bar > 1 && added(beats) % bar === 0)) beats++;
  const by = shift(beats), later = (t) => t + by;
  const early = Array.from({ length: added(beats) }, (_, i) => later(raw.beats[0]) - (i + 1) * gap).reverse().map((t) => Math.max(0, t));
  // A corrected track may be null, which leaves the detected hits, and a hit may be a bare time.
  const hits = (tracks) => Object.fromEntries(Object.entries(tracks ?? {}).map(([name, list]) =>
    [name, list && list.map((hit) => (Array.isArray(hit) ? [later(hit[0]), ...hit.slice(1)] : later(hit)))]));
  // What the builder found in the drums and bass, when it looked: strokes have one time, gaps a start and an end.
  const found = (name, times) => (raw[name] ? { [name]: raw[name].map((item) => item.map((v, i) => (i < times ? later(v) : v))) } : {});
  const marks = (list = []) => list.map((m) => ({ ...m, time_sec: later(m.time_sec), ...(m.end_sec === undefined ? {} : { end_sec: later(m.end_sec) }) }));

  const { store, join } = songBin();
  const signals = (raw.signals ?? []).map((s) => {
    const more = Math.round(by * s.rate_hz), old = new Float32Array(bin, s.offset, s.count), values = new Float32Array(s.count + more);
    values.set(old, more);
    return { ...s, count: values.length, offset: store(values) };
  });
  let spectrum;
  if (raw.spectrum) {
    const { bins, frames, rate_hz } = raw.spectrum, more = Math.round(by * rate_hz), wide = frames + more;
    const old = new Uint16Array(bin, raw.spectrum.offset, bins * frames * 4), values = new Uint16Array(bins * wide * 4);
    for (let b = 0; b < bins; b++) values.set(old.subarray(b * frames * 4, (b + 1) * frames * 4), (b * wide + more) * 4);
    spectrum = { ...raw.spectrum, frames: wide, offset: store(values) };
  }

  return { ...rest, by, bin: join(),
    raw: { ...raw, duration_sec: later(raw.duration_sec), beats: [...early, ...raw.beats.map(later)], downbeats: (raw.downbeats ?? []).map(later),
      sections: marks(raw.sections), hits: hits(raw.hits), ...found("drum_strokes", 1), ...found("kick_snare_gaps", 2), ...found("bass_gaps", 2), signals, ...(spectrum ? { spectrum } : {}) },
    project: { ...project, text: moveText(project.text ?? [], by), hits: hits(project.hits), moments: marks(project.moments),
      events: Object.fromEntries(Object.entries(project.events ?? {}).map(([id, list]) => [id, marks(list)])),
      ...(project.automation && { automation: Object.fromEntries(Object.entries(project.automation).map(([id, keys]) => [id, marks(keys)])) }) } };
}

/**
 * The machine-readable result of the comparison. `by` is exact, so that the shifted song can be made again from it. `use`: the
 * manifest's `text`. `stand_in`: the lines were made up, because the song has none. `drifted` and `renumbered`: `{time, change}` for
 * every picture, with the old and with the new frame numbers. `limits`: how far either may change. `changed` counts the pictures over one
 * of them, and `first` is the earliest: where one choice leads to the next, it lies nearer to the cause than the largest change.
 */
export function shiftedReport({ by, use, stand_in, drifted, renumbered, limits }) {
  const over = drifted.map(({ time, change }, i) => ({ time, change, renumbered: renumbered[i].change })).filter((p) => !(p.change <= limits.moved && p.renumbered <= limits.renumbered));
  const first = over.reduce((a, b) => (a && a.time <= b.time ? a : b), null);
  const worst = (list) => [...list].sort((a, b) => b.change - a.change).slice(0, 5);
  return { by, text_source: !use ? "not_used" : stand_in ? "generated" : "supplied", spots: drifted.length, changed: over.length, first, worst: worst(drifted), renumbered: worst(renumbered) };
}
