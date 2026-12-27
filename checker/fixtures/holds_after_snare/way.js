/** How far the picture has travelled, from 0 to 1 per second of movement: it stands still for `hold` seconds after every snare. */
export function wayOf(score, hold) {
  const snares = score.hits("snare").map(([time]) => time), crest = score.moment("crest");
  return (time) => {
    let way = time - crest;
    if (hold > 0) for (const snare of snares) if (snare < time) way -= Math.min(hold, time - snare);
    return way;
  };
}
