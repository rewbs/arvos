/** When the song's lines are sung, without a word of what they say, for `lyric_transitions.mjs`. */

const latest = (words) => words.reduce((a, b) => (b.start > a.start ? b : a));

/** `use`: the instrument's `text`. `lines`: the song's own as `scoreText` gives them, so not made-up ones. `last`: the word that starts last. */
export function lineTimes({ use = null, lines, duration }) {
  return { use, duration_sec: duration, lines: lines.map(({ lane, start, end, words }) => {
    const { start: from, end: to } = latest(words);
    return { lane, start, end, last: { start: from, end: to } };
  }) };
}
