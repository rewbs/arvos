/** Where the disc of this fixture is, how large, and how light the ground behind it: all from the score, so that tests need no card. */

/** "beat": the size swings with the beats, and only the ground follows the loudness. "loud": the size follows the smoothed loudness. */
export const SIZE = "beat";
const SMOOTH_SEC = 0.8;

/** `at(t)` of the signal after a slow follower that starts from silence. */
function smoothed({ rate, values }) {
  const out = new Float32Array(values.length), step = 1 - Math.exp(-1 / (rate * SMOOTH_SEC));
  let level = 0;
  for (let i = 0; i < values.length; i++) out[i] = level += (values[i] - level) * step;
  return (t) => out[Math.min(Math.max(Math.round(t * rate), 0), out.length - 1)];
}

/** Gives `time -> { x, radius, ground }`: the middle and the radius as shares of the height, and the ground from 0 to 1. */
export function poser(score, size = SIZE) {
  const crest = score.beatAt(score.moment("crest")), level = smoothed(score.signal("loud"));
  return (time) => {
    const beats = score.beatAt(time) - crest;
    return {
      x: 0.89 + 0.2 * Math.sin((beats * 2 * Math.PI) / 5),
      radius: size === "loud" ? 0.1 + 0.3 * level(time) : 0.25 + 0.12 * Math.cos((beats * 2 * Math.PI) / 4),
      ground: level(time),
    };
  };
}
