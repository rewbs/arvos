/**
 * The song score: everything an instrument may know about the song, as pure functions of time.
 *
 * `raw` is the JSON written by `checker/build_score.py`, `bin` its binary half. `project` is what the
 * artist edits: named moments, event tracks, corrected hits that replace a detected track of the same name, and the
 * show's words as `text.js` gives them.
 */
export const SCORE_SCHEMA = "lactoseq.score/1";

/** A drum stroke this close to a kick or snare is that hit, as in `build_score.py`. Half a step of the four decimals decides one on the limit. */
const NEAR_HIT_SEC = 0.1 + 5e-5;

/** The strokes away from every kick and snare, the artist's own ones too, so that nobody plays one twice. */
function strokesApart(strokes, tracks) {
  const struck = tracks.flatMap((hits) => (hits ?? []).map((hit) => (Array.isArray(hit) ? hit[0] : hit)));
  return strokes.filter(([t]) => struck.every((hit) => Math.abs(hit - t) > NEAR_HIT_SEC));
}

function sampler(values, rate) {
  const last = values.length - 1;
  return (t) => {
    const x = Math.min(Math.max(t * rate, 0), last);
    const i = Math.min(Math.floor(x), Math.max(0, last - 1));
    return values[i] + (values[Math.min(i + 1, last)] - values[i]) * (x - i);
  };
}

/** Beat number at a time and back. Beyond the tracked beats the nearest beat length carries on. */
export function beatClock(beats) {
  const n = beats.length;
  if (n < 2) throw new Error("score: at least two beats are needed");
  const gap = (i) => beats[i + 1] - beats[i];
  const beatAt = (t) => {
    if (t <= beats[0]) return (t - beats[0]) / gap(0);
    if (t >= beats[n - 1]) return n - 1 + (t - beats[n - 1]) / gap(n - 2);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (beats[mid] <= t) lo = mid; else hi = mid; }
    return lo + (t - beats[lo]) / gap(lo);
  };
  const timeAt = (beat) => {
    if (beat <= 0) return beats[0] + beat * gap(0);
    if (beat >= n - 1) return beats[n - 1] + (beat - n + 1) * gap(n - 2);
    const i = Math.floor(beat);
    return beats[i] + (beat - i) * gap(i);
  };
  return { beatAt, timeAt };
}

/** Bar starts. A moment marked `bar_start` is the artist saying "bar one is here", and re-counts every bar. */
export function barStarts(raw, clock, moments = []) {
  const anchor = moments.find((m) => m.bar_start);
  if (!anchor) return raw.downbeats ?? [];
  const meter = raw.beats_per_bar ?? 4;
  const phase = ((Math.round(clock.beatAt(anchor.time_sec)) % meter) + meter) % meter;
  return raw.beats.filter((_, i) => i % meter === phase);
}

/** Times in the song to the times a film was written in. Steady between two moments, and at its own pace outside them. */
function retimer(from, to) {
  const last = from.length - 1;
  return (t) => {
    if (t <= from[0]) return (t * to[0]) / from[0];
    if (t >= from[last]) return t - from[last] + to[last];
    let i = 0;
    while (t >= from[i + 1]) i++;
    return to[i] + ((t - from[i]) * (to[i + 1] - to[i])) / (from[i + 1] - from[i]);
  };
}

/**
 * When the music plays on after `from`, the end that a film was made for: the stretches in which the film goes on too, each with `quiet` for one
 * without its force. They follow the song's sections, start on a beat, and none is longer than about half a minute. Empty when the music stops.
 */
function encore({ duration, beats, sections, loud, from }) {
  const mean = (a, b) => {
    let sum = 0, n = 0;
    for (let t = a; t < b; t += 0.1, n++) sum += loud(t);
    return n ? sum / n : 0;
  };
  const levels = [];
  for (let t = from - 0.1; t > 0; t -= 0.25) if (loud(t) > 0.02) levels.push(loud(t));
  levels.sort((a, b) => a - b);
  const usual = levels[levels.length >> 1] ?? 0, until = duration;
  let start = from + 2.5;
  while (start < until && mean(start, start + 1) < 0.5 * usual) start += 0.5;
  if (!usual || until - start < 3) return [];
  const onBeat = (t) => beats.find((beat) => beat >= t - 0.01) ?? t;
  const marks = [onBeat(start)];
  for (const at of [...sections.map((s) => s.time_sec).filter((t) => t > from), until]) {
    const last = marks.at(-1), length = at - last;
    if (length < 12) continue;
    const parts = Math.ceil(length / 32);
    for (let i = 1; i < parts; i++) marks.push(onBeat(last + length * i / parts));
    if (at < until - 6) marks.push(at);
  }
  return marks.map((at, i) => ({ start: at, end: marks[i + 1] ?? until })).map((part) => ({ ...part, quiet: mean(part.start, part.end) < 0.6 * usual }));
}

/**
 * The words of `line.text` in its order, each with a time. Words that share a label share its time. When the labels say something else than
 * the text, their times belong to other words, and each printed word gets an equal share of the line.
 *
 * It is worked out here and not in `text.js`: whoever changes a line need not keep a second list in step, and the sandbox of an instrument
 * holds no other file than this one.
 */
function printedWords({ text, words, start, end }) {
  if (words.map((w) => w.text).join(" ") === text) return words.flatMap((w) => w.text.split(" ").map((word) => ({ text: word, start: w.start, end: w.end })));
  const shown = text.split(" "), share = (end - start) / shown.length;
  return shown.map((word, i) => ({ text: word, start: start + i * share, end: start + (i + 1) * share }));
}

export function createScore(raw, bin, project = {}) {
  if (raw?.schema !== SCORE_SCHEMA) throw new Error(`score: expected ${SCORE_SCHEMA}, got ${raw?.schema}`);
  const clock = beatClock(raw.beats);
  const moments = Object.fromEntries((project.moments ?? []).map((m) => [m.id, m.time_sec]));
  const events = Object.fromEntries(Object.entries(project.events ?? {}).map(([id, list]) =>
    [id, Object.freeze(list.map(({ time_sec, end_sec, ...fields }) => Object.freeze({ start: time_sec, end: end_sec ?? time_sec, ...fields })))]));
  // An instrument gets copies it cannot change, because the next edit is worked out from the same song.
  const frozen = (list = []) => Object.freeze(list.map((item) => (typeof item === "object" ? Object.freeze(Array.isArray(item) ? [...item] : { ...item }) : item)));
  const hits = new Map();
  const hitsOf = (name) => {
    const list = project.hits?.[name] ?? raw.hits?.[name];
    if (list && !hits.has(name)) hits.set(name, frozen(list));
    return hits.get(name);
  };
  const signals = new Map();
  for (const s of raw.signals ?? []) {
    const values = new Float32Array(bin, s.offset, s.count);
    signals.set(s.name, { rate: s.rate_hz, values, at: sampler(values, s.rate_hz) });
  }
  const spectrum = raw.spectrum && {
    ...raw.spectrum,
    halfFloats: new Uint16Array(bin, raw.spectrum.offset, raw.spectrum.bins * raw.spectrum.frames * 4),
  };
  const need = (map, kind) => (name) => {
    const found = map(name);
    if (found === undefined) throw new Error(`score: this song has no ${kind} "${name}"`);
    return found;
  };
  const moment = need((id) => moments[id], "moment");
  return Object.freeze({
    duration: raw.duration_sec,
    bpm: raw.bpm,
    beatsPerBar: raw.beats_per_bar ?? 4,
    beats: frozen(raw.beats),
    bars: frozen(barStarts(raw, clock, project.moments)),
    sections: frozen(raw.sections),
    /** `[{id, start, end, text, lane, speaker?, words: [{text, start, end}, ...], printed: [{text, start, end}, ...]}, ...]`, for an instrument that declares `text`.
     * `words` are the labels as they were timed. `printed` are the words of the line's text. */
    text: frozen((project.text ?? []).map((line) => ({ ...line, words: frozen(line.words), printed: frozen(printedWords(line)) }))),
    ...clock,
    /** Seconds of a named moment. */
    moment,
    /** `written` says when each moment fell in the arrangement a film was made for. Gives song time -> written time. */
    retime: (written) => retimer(Object.keys(written).map(moment), Object.values(written)),
    /** `[{start, end, quiet}, ...]`: where a film goes on after its end at `from`, while the music does. `loud(t)` stands in for the signal `loud`. */
    encore: (from, loud = need((name) => signals.get(name), "signal")("loud").at) => encore({ duration: raw.duration_sec, beats: raw.beats, sections: raw.sections ?? [], loud, from }),
    /** `[{start, end, ...fields}, ...]` in playing order. May be empty. Without an end of its own an event ends as it starts. */
    events: need((id) => events[id], "event track"),
    /** `[[seconds, strength 0..1], ...]`, the artist's corrected track when there is one. */
    hits: need(hitsOf, "hit track"),
    /** `[[seconds, strength 0..1, share below 200 Hz 0..1], ...]`: clear strokes that are no kick or snare here. `undefined` when nobody looked for them. */
    drumStrokes: raw.drum_strokes && frozen(strokesApart(raw.drum_strokes, [hitsOf("kick"), hitsOf("snare")])),
    /** `[[start, end], ...]` in seconds: the drums play on, but the analysis found no kick or snare. `undefined` when nobody looked. */
    kickSnareGaps: raw.kick_snare_gaps && frozen(raw.kick_snare_gaps),
    /** `at(t)` reads between samples. `values` and the spectrum are the song's own memory: read them, never write to them. */
    signal: need((name) => signals.get(name), "signal"),
    spectrum,
  });
}
