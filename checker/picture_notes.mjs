/** The lines `check.mjs` prints for what it only measures in the pictures it draws anyway, or reads in the shaders. None of them can fail or warn. */

const more = (n) => (n > 0 ? `; and ${n} weaker` : "");

/** `e`: what `emptiest` in `headless/pictures.js` gives. */
export function emptiestLine(e) {
  const percent = (share) => `${Math.round(share * 100)} %`;
  return `note  4 picture: emptiest at ${e.emptiest.map((p, i) => `${p.time.toFixed(1)} s (${percent(p.empty_share)}${i ? "" : " without an edge"})`).join(", ")}; median ${percent(e.median)}`;
}

/** See `headless/sudden_changes.js`. */
export function suddenChangesLine(s) {
  if (!s.places.length) return "note  sudden change without a drum: none";
  const drum = (p) => (p.nearest_drum_sec === null ? "the song has no kick or snare" : `nearest kick or snare ${p.nearest_drum_sec.toFixed(1)} s away`);
  const times = (p) => (p.times_usual >= 100 ? "over 100" : p.times_usual.toFixed(1));
  return `note  sudden change without a drum: ${s.places.map((p) => `${p.time.toFixed(1)} s (${times(p)} times the usual change, ${drum(p)}${p.moment ? `, where moment ${p.moment} starts` : ""})`).join("; ")}${more(s.found - s.places.length)}`;
}

const SKIPPED = {
  no_kicks_or_snares: "the song has no kicks or snares",
  no_stretch_of_drums: "no part of this has five strong kicks or snares close together",
  too_few_steps: "too few pictures on a hit, or without a drum near",
};
/** See `headless/hits_against_rest.js`. */
export function hitsAgainstRestLine(h) {
  if (h.decision === "skip") return `note  hits against the rest: not compared, ${SKIPPED[h.reason]}`;
  const times = (n) => (n >= 100 ? "over 100" : n.toFixed(1)), parts = [];
  if (h.kick_times_rest !== null) parts.push(`a kick changes the picture ${times(h.kick_times_rest)} times as much as the frames without a drum near (${h.kick.median} and ${h.rest.median})`);
  if (h.snare_times_rest !== null) parts.push(parts.length ? `a snare ${times(h.snare_times_rest)} times` : `a snare changes the picture ${times(h.snare_times_rest)} times as much as the frames without a drum near (${h.snare.median} and ${h.rest.median})`);
  const w = h.weakest;
  return `note  hits against the rest: ${parts.join(", ")}${w ? `; weakest: ${w.from_sec.toFixed(1)}-${w.to_sec.toFixed(1)} s, ${times(w.times_rest)} times` : ""}`;
}

const NOT_STILL = {
  no_loudness: "the song has no signal \"loud\"",
  no_kicks_or_snares: SKIPPED.no_kicks_or_snares,
  hardly_an_edge: "the picture has hardly an edge there that could show movement",
  too_few_drums_in_loud_music: "too few kicks or snares have 0.45 s to the next one where this is louder than half of the song",
};
const percentOf = (share) => `${Math.round(share * 100)}%`;
/** See `headless/still_places.js`. */
export function stillPlacesLine(s) {
  if (s.decision === "skip") return `note  standing still in loud music: not tested, ${NOT_STILL[s.reason]}`;
  if (s.decision === "none") return "note  standing still in loud music: no part of the picture stops after a kick or snare";
  const { after, before } = s.compared[s.drum][s.part], part = s.part === "whole" ? "the picture" : `the ${s.part} third`;
  const places = s.places.map((p) => `${p.from_sec.toFixed(2)}-${p.to_sec.toFixed(2)} s (${percentOf(p.share)} unchanged, ${p.since_drum_sec.toFixed(2)} s after the ${s.drum})`);
  return `note  standing still in loud music: ${part} stops after ${s.found} of ${s.gaps} ${s.drum}s (${percentOf(after)} of its edges unchanged just after one, ${percentOf(before)} just before the next); longest: ${places.join(", ")}`;
}

/** See `headless/shader_noise.js`. One line for each function, and none when there is nothing to say. */
export const noiseCutLines = ({ functions }) => functions.map((f) => `note  noise: ${f.file}:${f.line} \`${f.function}\` makes random numbers from fractions, and ${f.called_in}:${f.called_at} calls it for the next corner of a cell. `
  + "Two cells can then disagree about the corner they share, which cuts straight lines through the picture. You may not see it on your own graphics card. "
  + "Grain for single pixels is fine. For noise, count the corners in whole numbers, `vec2i(floor(p)) + vec2i(1, 0)`, as under \"Noise in a shader\" in the author guide");
