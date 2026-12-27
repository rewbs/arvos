import { MIN_MOMENT_GAP_SEC as GAP } from "/instruments/manifest.js";

/**
 * How far one moment can move while every other moment stays where it is, up to `wanted` seconds, later if possible.
 * Pushed further, a moment pushes its neighbours, and then a film that ignores it would still change. 0: no room.
 */
export function roomToMove(moments, i, wanted, length) {
  const at = moments[i].time_sec, spare = GAP + 1e-6;
  const later = (moments[i + 1]?.time_sec ?? length) - spare - at, earlier = at - spare - (moments[i - 1]?.time_sec ?? 0);
  const move = later >= wanted || later >= earlier ? Math.min(later, wanted) : -Math.min(earlier, wanted);
  return Math.abs(move) < GAP ? 0 : move;
}
