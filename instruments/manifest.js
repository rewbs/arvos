/** `instrument.json`: what an instrument needs and what an artist may change. Read without running its code. */
export const INSTRUMENT_SCHEMA = "lactoseq.instrument/1";
/** Ids become keys of plain objects, so the one that every object already has is not free to use. */
const ID = /^(?!constructor$)[a-z][a-z0-9_]{0,47}$/;
/** What one instrument may declare. Far more than an artist could work with, so that reading a manifest always stays quick. */
const MOST = { files: 64, needs: 64, moments: 64, events: 32, controls: 64, plain: 8, fields: 16, default: 2000 };
const FILE = /^[a-z0-9_]+(\.[a-z0-9_]+)*\.(js|wgsl|json|bin)$/;
/** Files the sandbox host provides itself, so an instrument may not list them. */
export const RESERVED_FILES = Object.freeze(["score.js", "shot_palette.js", "recolour.js"]);
/** Moments keep at least this distance, so no stretch of the piece can collapse to nothing. */
export const MIN_MOMENT_GAP_SEC = 0.1;
/** The shortest event that has an end. */
export const MIN_EVENT_SEC = 0.02;
/** Which way a signal or hit track goes at a moment or during an event. See `suggest.js`. */
const WAYS = ["up", "down"];
/** What an instrument does with the show's words: only knows them, or puts them in the picture itself, so that no captions go on top. */
const TEXT = ["reads", "draws"];
/** Single hits. An event track follows a signal that moves, and a hit has no beginning and end to follow. */
const ONLY_HITS = ["kick", "snare", "tom"];
/** Names an event's own timing uses, so no field may take them. */
const TIMING = ["start", "end", "beat", "end_beat", "time_sec", "end_sec"];

export function validateManifest(m) {
  const errors = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };
  const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  const isId = (v) => typeof v === "string" && ID.test(v);
  /** A list that may be left out. Anything else is an error, and is read as empty so that the other rules still run. */
  const listOf = (v, right, where, what) => {
    const most = MOST[where.split(".")[0] === "needs" ? "needs" : where.split(".").at(-1)];
    if (Array.isArray(v) && v.length > most) { check(false, `${where} must list no more than ${most} ${what}`); return []; }
    const ok = v === undefined || (Array.isArray(v) && v.every(right));
    check(ok, `${where} must be a list of ${what}`);
    return ok ? v ?? [] : [];
  };
  const objects = (v, where) => listOf(v, isObject, where, "objects");
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  /** Controls, and the fields of an event: a named number with a range. */
  const range = (item, where) => {
    check([item.min, item.max, item.default].every(Number.isFinite) && item.min < item.max && item.default >= item.min && item.default <= item.max,
      `${where}: min, max and default must be numbers, and default must lie between min and max`);
    check(item.unit === undefined || text(item.unit), `${where}: unit must be text`);
  };
  /** What to listen for in a song the film was not made for. May be left out. */
  const listen = (item, where) => {
    if (item.listen === undefined) return [];
    const hints = isObject(item.listen) ? Object.entries(item.listen) : [];
    check(hints.length > 0 && hints.every(([name, way]) => isId(name) && WAYS.includes(way)), `${where}: listen must say "up" or "down" for signals or hits`);
    return hints;
  };
  const eventTrack = (track, where) => {
    const hints = listen(track, where);
    check(hints.length <= 1 && !hints.some(([name]) => ONLY_HITS.includes(name)), `${where}: an event track listens to one signal, not to hits`);
    const { between } = track, ids = Array.isArray(m.moments) ? m.moments.map((x) => x?.id) : [];
    check(between === undefined || (Array.isArray(between) && between.length === 2 && ids.includes(between[0]) && ids.indexOf(between[1]) > ids.indexOf(between[0])),
      `${where}: between must name two moments in playing order`);
    const seen = new Set();
    const fields = objects(track.fields, `${where}.fields`);
    for (const field of fields) {
      const at = `${where}.${isId(field.id) ? field.id : "?"}`;
      check(isId(field.id) && !TIMING.includes(field.id) && !seen.has(field.id), `${at}: id must be unique snake_case and not a timing name`);
      seen.add(field.id);
      check(text(field.label), `${at}: label is required`);
      range(field, at);
    }
    check(Array.isArray(track.default), `${where}: default must list events, or be []`);
    for (const [i, e] of objects(track.default, `${where}.default`).entries()) {
      check(Number.isFinite(e.beat), `${where}.default[${i}]: beat must be a number`);
      check(track.span ? Number.isFinite(e.end_beat) && e.end_beat > e.beat : e.end_beat === undefined,
        `${where}.default[${i}]: end_beat must follow beat, and only tracks with "span" have one`);
      for (const { id } of fields) check(e[id] === undefined || Number.isFinite(e[id]), `${where}.default[${i}]: ${id} must be a number`);
    }
  };
  if (!isObject(m)) return ["instrument.json must hold one object"];
  check(m.schema === INSTRUMENT_SCHEMA, `schema must be ${INSTRUMENT_SCHEMA}`);
  check(isId(m.id), "id must be snake_case");
  check(text(m.title), "title is missing");
  const files = listOf(m.files, (f) => typeof f === "string" && FILE.test(f), "files", "plain file names");
  check(files.includes("main.js"), "files must include main.js");
  for (const name of RESERVED_FILES) {
    check(!files.includes(name), `files must not include ${name}, which is reserved by Lactoseq`);
  }
  check(m.text === undefined || TEXT.includes(m.text), 'text must be "reads" or "draws", or be left out');
  check(m.palette === undefined || m.palette === true, "palette must be true, or be left out");
  check(m.needs === undefined || isObject(m.needs), "needs must be an object");
  check([undefined, true, false, "optional"].includes(m.needs?.spectrum), 'needs.spectrum must be true or "optional"');
  for (const kind of ["hits", "signals"]) listOf(m.needs?.[kind], text, `needs.${kind}`, "names");
  // The big parts of the plain version, which an AI video model paints over. One that has none is left out, and not an empty list.
  check(m.plain === undefined || !Array.isArray(m.plain) || m.plain.length > 0, "plain must name at least one part, or be left out");
  for (const kind of ["moments", "events", "controls", "plain"]) {
    const seen = new Set();
    for (const item of objects(m[kind], kind)) {
      const where = `${kind}.${isId(item.id) ? item.id : "?"}`;
      check(isId(item.id) && !seen.has(item.id), `${where}: id must be unique snake_case`);
      seen.add(item.id);
      check(text(item.label) && text(item.about), `${where}: label and about are required`);
      if (kind === "moments") {
        check(Number.isFinite(item.default_beat), `${where}: default_beat must be a number`);
        listen(item, where);
      }
      if (kind === "controls") range(item, where);
      if (kind === "events") eventTrack(item, where);
    }
  }
  const beats = (Array.isArray(m.moments) ? m.moments : []).map((x) => x?.default_beat);
  check(beats.every((b, i) => i === 0 || b > beats[i - 1]), "moments must be listed in playing order");
  return errors;
}

/**
 * The part of a song's `project.json` one instrument works with. Corrected hits are facts about the song, so every
 * instrument shares them. Moments, events, controls and the palette belong to one film. One without a palette says so, so that
 * resolving it takes an earlier choice away.
 */
export const filmOf = (project, id = project.instrument) => ({ palette: undefined, ...project.films?.[id], hits: project.hits ?? {} });

/** The three colours of a palette chosen for a shot, `{name, colours}`, as numbers from 0 to 1. Null when it is not one. */
export function paletteColours(chosen) {
  const colours = chosen?.colours;
  const right = Array.isArray(colours) && colours.length === 3 && colours.every((c) => Array.isArray(c) && c.length === 3 && c.every(Number.isFinite));
  return right ? colours.map((c) => c.map((v) => Math.min(1, Math.max(0, v)))) : null;
}

/** A film as the artist's file keeps it: what the lab resolved, laid over the file's own, so nothing it does not know is lost. */
export function mergeFilm({ palette: _replaced, ...original } = {}, { moments, events, controls, palette }) {
  const before = new Map((original.moments ?? []).map(({ bar_start, ...m }) => [m.id, m])), known = new Set(moments.map((m) => m.id));
  return { ...original, moments: [...moments.map((m) => ({ ...before.get(m.id), ...m })), ...(original.moments ?? []).filter((m) => !known.has(m.id))],
    events: { ...original.events, ...events }, controls: { ...original.controls, ...controls }, ...(palette && { palette }) };
}

/** What this song's score lacks. An instrument with missing inputs is refused before any of its code runs. */
export function missingInputs(manifest, raw, project = {}) {
  const needs = manifest.needs ?? {};
  const signals = new Set((raw.signals ?? []).map((s) => s.name));
  return [
    ...(needs.hits ?? []).filter((n) => !project.hits?.[n] && !raw.hits?.[n]).map((n) => `hits:${n}`),
    ...(needs.signals ?? []).filter((n) => !signals.has(n)).map((n) => `signal:${n}`),
    ...(needs.spectrum === true && !raw.spectrum ? ["spectrum"] : []),
  ];
}

const inRange = (spec, v) => (Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, v)) : spec.default);

/** One event with every field present and in range, inside a song of `duration` seconds. Fields it does not know are kept. */
export function resolveEvent(track, { time_sec, end_sec, ...own }, duration = Infinity) {
  const start = Math.max(0, Math.min(time_sec, duration - (track.span ? MIN_EVENT_SEC : 0)));
  return { ...own, time_sec: start,
    ...(track.span ? { end_sec: Math.max(start + MIN_EVENT_SEC, Math.min(duration, Number.isFinite(end_sec) ? end_sec : 0)) } : {}),
    ...Object.fromEntries((track.fields ?? []).map((spec) => [spec.id, inRange(spec, own[spec.id])])) };
}

/** An artist's own list counts even when it is empty. Only a film that has none yet gets the instrument's. */
function resolveEvents(track, at, own, duration) {
  const list = Array.isArray(own) ? own.filter((e) => Number.isFinite(e?.time_sec))
    : track.default.map(({ beat, end_beat, ...e }) => ({ ...e, time_sec: at(beat), end_sec: at(end_beat ?? beat) }));
  return list.map((e) => resolveEvent(track, e, duration)).sort((a, b) => a.time_sec - b.time_sec);
}

/**
 * Where a film's own beats fall in this song. A film made for a longer song is drawn together to fit, so that every moment
 * and event starts out where the artist can see and move it.
 */
function placing(manifest, clock, duration) {
  const last = Math.max(0, ...(manifest.moments ?? []).map((m) => clock.timeAt(m.default_beat)),
    ...(manifest.events ?? []).flatMap((track) => track.default.map((e) => clock.timeAt(e.end_beat ?? e.beat))));
  const fit = last > duration ? (duration * 0.95) / last : 1;
  return (beat) => clock.timeAt(beat) * fit;
}

/** Fill gaps with the instrument's defaults, keep moments in playing order and in the song, and controls in range. The show's words
 * are only for an instrument that asks for them, so that editing them leaves the pictures of all others as they are. */
export function resolveProject(manifest, clock, project = {}, duration = Infinity, log) {
  const saved = new Map((project.moments ?? []).map((m) => [m.id, m])), specs = manifest.moments ?? [], at = placing(manifest, clock, duration);
  const gap = Math.min(MIN_MOMENT_GAP_SEC, duration / (specs.length + 1));
  let previous = 0;
  const moments = specs.map((spec, i) => {
    const own = saved.get(spec.id), wanted = Number.isFinite(own?.time_sec) ? own.time_sec : at(spec.default_beat);
    previous = Math.max(Math.min(wanted, duration - gap * (specs.length - i)), previous + gap);
    return { id: spec.id, name: spec.label, time_sec: previous, ...(own?.bar_start ? { bar_start: true } : {}) };
  });
  const events = Object.fromEntries((manifest.events ?? []).map((track) => [track.id, resolveEvents(track, at, project.events?.[track.id], duration)]));
  const controls = Object.fromEntries((manifest.controls ?? []).map((spec) => [spec.id, inRange(spec, project.controls?.[spec.id])]));
  const resolved = { ...project, moments, events, controls, text: manifest.text ? project.text ?? [] : [] };
  if (project.automation !== undefined) resolved.automation = resolveAutomation(manifest, project.automation, duration, log);
  return resolved;
}

function resolveAutomation(manifest, raw, duration, log) {
  const reasons = new Set();
  const specs = new Map((manifest.controls ?? []).map((spec) => [spec.id, spec]));
  const curves = [];
  const validMap = raw !== null && typeof raw === "object" && !Array.isArray(raw);
  const entries = validMap ? Object.entries(raw) : [];
  if (!validMap) reasons.add("invalid_automation");
  let droppedKeys = 0;
  for (const [id, curve] of entries) {
    if (Array.isArray(curve)) droppedKeys += curve.length;
    const spec = specs.get(id);
    if (!spec) { reasons.add("unknown_control"); continue; }
    if (!Array.isArray(curve)) { reasons.add("invalid_curve"); continue; }
    if (!curve.length) { reasons.add("empty_curve"); continue; }
    const valid = curve.filter((p) => Number.isFinite(p?.time_sec) && p.time_sec >= 0 && Number.isFinite(p.value));
    if (valid.length < curve.length) reasons.add("invalid_key");
    if (valid.length > MAX_KEYS) reasons.add("key_limit");
    const keys = valid.slice(0, MAX_KEYS)
      .map((p) => ({ time_sec: Math.min(duration, p.time_sec), value: inRange(spec, p.value) }))
      .sort((a, b) => a.time_sec - b.time_sec);
    droppedKeys -= keys.length;
    if (keys.length) curves.push([id, keys]);
  }
  if (reasons.size) {
    const detail = { instrument: manifest.id, decision: curves.length ? "trimmed" : "discarded",
      reasons: [...reasons], dropped_curves: entries.length - curves.length, dropped_keys: droppedKeys };
    if (log) log("instrument_automation", detail);
    else console.warn(JSON.stringify({ event: "instrument_automation", ...detail }));
  }
  return Object.fromEntries(curves);
}

/** Absolute song seconds. Hold the outer keys and interpolate linearly between them. */
export const MAX_KEYS = 4096;
export function valueAt(keys, time, fallback) {
  if (!keys?.length) return fallback;
  let lo = 0, hi = keys.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (keys[i].time_sec <= time) lo = i + 1; else hi = i;
  }
  const a = keys[lo - 1], b = keys[lo];
  if (!a || !b) return (a ?? b).value;
  const t = (time - a.time_sec) / (b.time_sec - a.time_sec);
  return a.value * (1 - t) + b.value * t;
}

export function performanceAt(project, time) {
  const curves = Object.entries(project?.automation ?? {});
  if (!curves.length) return undefined;
  return { ...project.controls, ...Object.fromEntries(curves.map(([id, keys]) => [id, valueAt(keys, time, project.controls[id])])) };
}
