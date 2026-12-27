/**
 * How bright the lamp of this fixture is, from 0 to 1, from the score alone, so that tests need no card. It hangs only in the second view,
 * which begins with the song's second section. As it stands it flashes when the drums come fast enough. The tests make the harmless ones by
 * putting another word in ANSWER:
 *   ANSWER "pulse"   full light on every hit, soon gone
 *   ANSWER "small"   the same, but too faint to count as a flash
 *   ANSWER "slow"    the lamp follows how busy the drums are, over more than a second
 */
export const ANSWER = "pulse";
const GONE_SEC = 0.04, RISE_SEC = 0.4, FALL_SEC = 1.5, FAINT = 0.08;

export function lampOf(score, answer = ANSWER) {
  const from = score.sections[1]?.time_sec ?? Infinity;
  const times = [...score.hits("kick"), ...score.hits("snare")].map(([time]) => time).sort((a, b) => a - b);
  return (time) => {
    if (time < from) return 0;
    if (answer === "slow") {
      const busy = times.reduce((sum, t) => (t > time ? sum : sum + Math.exp((t - time) / FALL_SEC) * (1 - Math.exp((t - time) / RISE_SEC))), 0);
      return busy / (busy + 4);
    }
    const last = times.findLast((t) => t <= time);
    return last === undefined ? 0 : Math.exp((last - time) / GONE_SEC) * (answer === "small" ? FAINT : 1);
  };
}
