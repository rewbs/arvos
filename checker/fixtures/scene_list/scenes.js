/**
 * The scenes of the short-scores fixture: one for each section of the song, but none that would start in its last 1.5 s.
 * As it stands the first one always stays. `check_short_scores.mjs` makes the wrong one from it by putting another word in KIND:
 *   drops_all   the rule goes for the first scene too, so a song of 1.5 s or less has none
 */
const KIND = "keeps_first";
const TAIL_SEC = 1.5;

export function planScenes({ sections, duration }, kind = KIND) {
  const starts = sections.length ? sections.map((s) => s.time_sec) : [0];
  return starts.map((start, number) => ({ start, number }))
    .filter(({ start, number }) => (kind === "keeps_first" && number === 0) || start < duration - TAIL_SEC);
}

/** The scene that shows at a time. The first one also shows before it starts. */
export const sceneAt = (scenes, time) => scenes.findLast((s) => s.start <= time) ?? scenes[0];
