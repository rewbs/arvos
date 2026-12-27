/**
 * What the motion blur fixture shows at each instant, without a graphics card. As it stands it does everything right. The tests make
 * the wrong ones from it by putting another word in CUT or KICK:
 *   CUT "blended"   each instant looks up its own scene, so a frame around the cut shows both
 *   KICK "steps"    the figure is thrown to its place on the kick at once, so the frame around it shows two figures
 */
export const CUT = "held", KICK = "eases";
/** Seconds: a very quick way to the new place, though still with places in between, and how long the figure takes to come back. */
const RAMP = 0.012, BACK = 0.1;

/** Every kick throws the figure to the other side, from wherever it still is. */
export function planThrows(kicks, kick = KICK) {
  const throws = [];
  for (const [i, [time]] of kicks.entries()) throws.push({ time, side: i % 2 ? -1 : 1, from: placeAt(throws, time, kick) });
  return throws;
}
export function placeAt(throws, time, kick = KICK) {
  const last = throws.findLast((t) => t.time <= time);
  if (!last) return 0;
  const since = time - last.time, there = last.side * Math.exp(-since / BACK), arrived = kick === "steps" ? 1 : Math.min(1, since / RAMP);
  return last.from + (there - last.from) * arrived;
}

/** For each instant of a frame: its time, which scene it shows and where the figure is, from -1 on the left to 1 on the right. */
export function instantsOf({ time, duration, samples, shutter }, { cut, throws }, { cutKind = CUT, kick = KICK } = {}) {
  return Array.from({ length: samples }, (_, k) => {
    const now = Math.max(0, time + ((k + 0.5) / samples - 0.5) * shutter * duration);
    return { now, scene: (cutKind === "held" ? time : now) < cut ? 0 : 1, place: placeAt(throws, now, kick) };
  });
}
