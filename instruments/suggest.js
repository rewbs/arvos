/**
 * First guesses for where a film's moments and events fall in a song it was not made for.
 *
 * An author may give a moment or an event track a `listen` hint: which measured signals or hits go up or down there. The
 * song is searched for the places that fit best. Moments keep their order, and roughly their share of the song.
 * It is a guess for the artist to correct, and each one says what it heard.
 */
import { MIN_MOMENT_GAP_SEC } from "./manifest.js";

const FAR_OFF = 0.12;          // what a gap costs when it is e times too long or too short, against a full change in every signal
const ON_THE_BAR = 0.05;
const HEARD = 0.15;            // a smaller change is not given as a reason
const FITS = 0.2;              // the least a place must fit to be offered on its own
/** A slide in a signal: how far it moves, how far it may turn back on the way, and how much of it may come at once. */
const SLIDE = { size: 0.25, back: 0.12, jump: 0.75, shortest: 0.15, longestBeats: 2, rate: 60 };
/** The pitch of a silent voice means nothing. */
const VOICE = { lead_pitch: { signal: "lead", least: 0.15 } };
const WORDS = {
  kick: ["more kick", "less kick"], snare: ["more snare", "less snare"], hat: ["more cymbals", "fewer cymbals"],
  tom: ["more toms", "fewer toms"], bass: ["more bass", "less bass"],
  lead: ["more synth", "less synth"], lead_pitch: ["higher synth", "lower synth"], loud: ["louder", "quieter"], brightness: ["brighter", "darker"],
  spark: ["sharper attacks", "softer attacks"], gate: ["steadier synth", "choppier synth"],
};

const words = (name, way) => (WORDS[name] ?? [`more ${name}`, `less ${name}`])[way === "up" ? 0 : 1];
/** Where a moment ends up when it is put at `time`: a little away from the ends of the song. */
const inside = (time, duration) => Math.max(MIN_MOMENT_GAP_SEC, Math.min(duration - MIN_MOMENT_GAP_SEC, time));
const find = (get, name) => { try { return get(name); } catch { return null; } };   // silent-catch-ok: a song may lack a signal; `unheard` lists it

/**
 * How strong a signal, or how busy a hit track, is on each beat, from the start of the sound to its end. 1 is what only a
 * tenth of the beats go beyond. A beat on which a voice is silent has no pitch, and is NaN.
 */
function levels(score, name, first, count) {
  const signal = find(score.signal, name), hits = signal ? null : find(score.hits, name), voice = VOICE[name] && find(score.signal, VOICE[name].signal);
  if (!signal && !hits) return null;
  const out = new Array(count).fill(0);
  if (signal) {
    for (let i = 0; i < count; i++) {
      const from = Math.max(0, Math.round(score.timeAt(first + i) * signal.rate)), to = Math.min(signal.values.length, Math.round(score.timeAt(first + i + 1) * signal.rate));
      let sum = 0, heard = 0;
      for (let k = from; k < to; k++) if (!voice || voice.at(k / signal.rate) >= VOICE[name].least) { sum += signal.values[k]; heard++; }
      out[i] = heard ? sum / heard : voice ? NaN : 0;
    }
  }
  for (const [time, strength] of hits ?? []) {
    const beat = Math.floor(score.beatAt(time + 0.04)) - first;   // a hit a little early belongs to the beat it was meant for
    if (beat >= 0 && beat < count) out[beat] += strength;
  }
  const real = out.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b), high = real[Math.floor(real.length * 0.9)] || 1;
  return out.map((v) => Math.min(1.2, v / high));
}

/** The mean of what there is in part of a list. Nothing at all is silence, but a silent voice has no pitch to compare. */
function mean(list, from, to) {
  let sum = 0, count = 0, silent = false;
  for (let i = Math.max(0, from); i < Math.min(list.length, to); i++) if (Number.isNaN(list[i])) silent = true; else { sum += list[i]; count++; }
  return count ? sum / count : silent ? NaN : 0;
}

/** Listens to one song. `changes(name)` gives, for each beat, how much a signal differs between the bar after it and the bar before. */
export function listener(score) {
  const known = new Map(), slid = new Map(), count = score.beats.length, bar = score.beatsPerBar;
  // The tracked beats may begin after the sound does and end before it.
  const lead = Math.max(0, Math.ceil(-score.beatAt(0) - 0.01)), all = lead + Math.max(count, Math.ceil(score.beatAt(score.duration)));
  const changes = (name) => {
    if (!known.has(name)) {
      const level = levels(score, name, -lead, all);
      known.set(name, level && Float64Array.from(score.beats, (_, i) => mean(level, lead + i, lead + i + bar) - mean(level, lead + i - bar, lead + i) || 0));
    }
    return known.get(name);
  };
  const bars = new Set(score.bars.map((t) => Math.round(score.beatAt(t))));
  const hintsOf = (moment) => Object.entries(moment.listen ?? {}).filter(([name]) => changes(name));
  const change = (name, way, beat) => (way === "up" ? 1 : -1) * changes(name)[beat];
  const fit = (moment, beat) => {
    const hints = hintsOf(moment);
    return (hints.length ? hints.reduce((sum, [name, way]) => sum + change(name, way, beat), 0) / hints.length : 0) + (bars.has(beat) ? ON_THE_BAR : 0);
  };
  const heard = (moment, beat) => hintsOf(moment).filter(([name, way]) => change(name, way, beat) >= HEARD).map(([name, way]) => words(name, way));

  return {
    /** Names that hints ask for and this song does not have. */
    unheard: (manifest) => {
      const names = (items = []) => items.flatMap((item) => Object.keys(item.listen ?? {}));
      return [...new Set([...names(manifest.moments).filter((name) => !changes(name)), ...names(manifest.events).filter((name) => !find(score.signal, name))])];
    },

    /** `[{id, time_sec, heard}, ...]` for every moment, or null when nothing the film listens for happens, or the song has too few beats. */
    moments(specs = []) {
      if (!specs.some((m) => hintsOf(m).length) || count < specs.length) return null;
      // The film's own beats say how far apart its moments are. Its last one is taken to come shortly before the end.
      const scale = count / Math.max(1, specs.at(-1).default_beat * 1.05);
      /** What each distance from the moment before costs. Worked out once, because the search asks for it millions of times. */
      const strains = (m) => {
        const wanted = Math.log(Math.max(0.5, (specs[m].default_beat - (specs[m - 1]?.default_beat ?? -1)) * scale));
        return Float64Array.from({ length: count + 1 }, (_, gap) => (gap ? FAR_OFF * Math.abs(Math.log(gap) - wanted) : Infinity));
      };
      const opening = strains(0);
      let best = Float64Array.from({ length: count }, (_, i) => fit(specs[0], i) - opening[i + 1]);
      const cameFrom = [];
      for (let m = 1; m < specs.length; m++) {
        const next = new Float64Array(count).fill(-Infinity), from = new Int32Array(count), strain = strains(m);
        for (let i = m; i < count; i++) {
          for (let j = m - 1; j < i; j++) {
            const total = best[j] - strain[i - j];
            if (total > next[i]) { next[i] = total; from[i] = j; }
          }
          next[i] += fit(specs[m], i);
        }
        best = next;
        cameFrom.push(from);
      }
      const beats = [best.indexOf(Math.max(...best))];
      for (const from of cameFrom.reverse()) beats.unshift(from[beats[0]]);
      const found = specs.map((spec, m) => ({ id: spec.id, time_sec: inside(score.beats[beats[m]], score.duration), heard: heard(spec, beats[m]) }));
      return found.some((m) => m.heard.length) ? found : null;
    },

    /** The best few places for one moment between its neighbours, best first. `before` or `after` is null when it has none there. */
    places(spec, before, after, most = 3) {
      if (!hintsOf(spec).length) return [];
      const free = (t) => t >= (before === null ? 0 : before + MIN_MOMENT_GAP_SEC) && t <= (after === null ? score.duration : after - MIN_MOMENT_GAP_SEC);
      const fits = score.beats.map((_, i) => fit(spec, i));
      // The beats beside a good place fit a little too, but they are the same change.
      const peak = (i) => fits[i] >= FITS && fits[i] >= (fits[i - 1] ?? 0) && fits[i] >= (fits[i + 1] ?? 0);
      const ranked = [...fits.keys()].filter((i) => free(score.beats[i]) && peak(i) && heard(spec, i).length).sort((a, b) => fits[b] - fits[a]);
      const chosen = [];
      for (const i of ranked) if (chosen.length < most && chosen.every((c) => Math.abs(c - i) >= bar)) chosen.push(i);
      return chosen.map((i) => ({ time_sec: inside(score.beats[i], score.duration), heard: heard(spec, i) }));
    },

    /**
     * Events for a track: every slide of its signal, within the stretch the track names. `moments` is where the film's
     * moments are now. Null when the track has no hint, or the song lacks what it listens for.
     */
    events(track, moments = []) {
      const [[name, way] = []] = Object.entries(track.listen ?? {});
      const signal = name && find(score.signal, name);
      if (!signal) return null;
      const at = (id, otherwise) => moments.find((m) => m.id === id)?.time_sec ?? otherwise;
      const from = at(track.between?.[0], 0), to = at(track.between?.[1], score.duration), voice = VOICE[name] && find(score.signal, VOICE[name].signal);
      const key = `${name} ${way} ${!!track.span}`;
      if (!slid.has(key)) slid.set(key, slides(score, signal, way, track.span));
      return slid.get(key).filter(({ start, end }) => start >= from - 0.05 && end <= to + 0.05
        && (!voice || voice.at((start + end) / 2) >= VOICE[name].least))
        .map(({ start, end }) => ({ time_sec: start, ...(track.span ? { end_sec: end } : {}) }));
    },
  };
}

/** Stretches where a signal goes one way, from just before it leaves the bottom to just after it nears the top. */
function slides(score, signal, way, gradual) {
  const { size, back, jump, shortest, longestBeats, rate } = SLIDE, sign = way === "up" ? 1 : -1;
  const v = Float32Array.from({ length: Math.floor(score.duration * rate) }, (_, i) => sign * signal.at(i / rate)), found = [];
  const beat = (score.beats.at(-1) - score.beats[0]) / (score.beats.length - 1);
  let low = 0, high = 0;
  const close = () => {
    const rise = v[high] - v[low];
    if (rise < size) return;
    let a = low, b = high;
    for (let i = low; i < high; i++) if (v[i] < v[low] + 0.1 * rise) a = i;
    for (let i = high; i > a; i--) if (v[i] > v[high] - 0.1 * rise) b = i;
    // A new note jumps to its pitch. A slide takes its time.
    const quarter = Math.max(1, Math.round((b - a) / 4)), length = (b - a) / rate;
    let steepest = 0;
    for (let i = a; i + quarter <= b; i++) steepest = Math.max(steepest, v[i + quarter] - v[i]);
    if (!gradual || (length >= shortest && length <= longestBeats * beat && steepest <= jump * rise)) found.push({ start: a / rate, end: b / rate });
  };
  for (let i = 1; i < v.length; i++) {
    if (v[i] >= v[high]) high = i;
    if (v[high] - v[i] > back) { close(); low = high = i; } else if (v[i] < v[low]) low = high = i;
  }
  close();
  return found;
}

/**
 * What to change in a film to follow the suggestions, or null when there are none: every moment, and each event track nobody
 * has worked on. That is one that is empty, or still as in `untouched`, the film with the events of the song it was made for.
 */
export function suggestions(ears, manifest, project, untouched) {
  const places = new Map(ears.moments(manifest.moments)?.map((m) => [m.id, m.time_sec]));
  const moments = project.moments.map((m) => ({ ...m, time_sec: places.get(m.id) ?? m.time_sec }));
  const same = (a, b) => Object.keys({ ...a, ...b }).every((key) => a[key] === b[key]);
  const foreign = (id) => project.events[id].length === untouched.events[id].length && project.events[id].every((e, i) => same(e, untouched.events[id][i]));
  const events = Object.fromEntries((manifest.events ?? []).filter((track) => track.listen && (!project.events[track.id].length || foreign(track.id)))
    .map((track) => [track.id, ears.events(track, moments)]).filter(([, found]) => found));
  if (!places.size && !Object.keys(events).some((id) => events[id].length || project.events[id].length)) return null;
  return { moments, events: { ...project.events, ...events } };
}

/** Suggested events that do not touch one the track already has. Both lists are in playing order. */
export function missingFrom(items, suggested) {
  let next = 0, last = -Infinity;   // the latest end of all items that begin before the suggestion is over
  return suggested.filter((s) => {
    for (; next < items.length && items[next].time_sec < (s.end_sec ?? s.time_sec) + 0.05; next++) last = Math.max(last, items[next].end_sec ?? items[next].time_sec);
    return last <= s.time_sec - 0.05;
  });
}
