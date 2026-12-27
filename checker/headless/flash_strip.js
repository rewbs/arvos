/**
 * What a local-flashing warning needs so that somebody can find its cause: the frames the detector looked at, side by side with the
 * flashing place outlined, and the hits of the song that fall inside it. Neither draws anything: the frames are the scan's own, at the
 * scan's own times, because pictures taken at other times can miss the very peak that was counted.
 */
import { HIT_LEAD_SEC, hitsBetween } from "./event_music.js";
import { SRGB_TO_LINEAR } from "./flash.js";
import { createSheet } from "./sheet.js";

/** `maxFrames`: a little over a second at the scan's 20 Hz. A longer event shows that many frames of it. */
export const STRIP = { maxFrames: 24, columns: 6, scale: 2, gap: 6, label: 16, outline: 2 };
/** Differences in relative luminance too small to call one frame brighter than another. */
const SAME_LIGHT = 0.01;
const BOX = [255, 0, 200];

const nearest = (frames, time) => frames.reduce((best, f, i) => (Math.abs(f.time - time) < Math.abs(frames[best].time - time) ? i : best), 0);

/**
 * The scan's frames of an event, with the one before and the one after it. A longer event gives the frames around its busiest second and,
 * when none of those is as bright as the brightest of the event, that one between its neighbours. `lightOf(frame)` says how bright one is.
 */
export function framesOf(event, scan, lightOf, maxFrames = STRIP.maxFrames) {
  const frames = scan.slice(Math.max(0, nearest(scan, event.start_sec) - 1), nearest(scan, event.end_sec) + 2);
  if (frames.length <= maxFrames) return { frames, whole_event: true };
  const around = (middle, count) => {
    const from = Math.min(Math.max(middle - Math.floor(count / 2), 0), frames.length - count);
    return Array.from({ length: count }, (_, i) => from + i);
  };
  const light = frames.map(lightOf), top = light.indexOf(Math.max(...light)), busiest = nearest(frames, event.time_sec);
  let shown = around(busiest, maxFrames);
  if (light[top] - Math.max(...shown.map((i) => light[i])) > SAME_LIGHT) {
    shown = [...new Set([...around(busiest, maxFrames - 3), ...around(top, 3)])].sort((a, b) => a - b);
  }
  return { frames: shown.map((i) => frames[i]), whole_event: false };
}

/** Mean relative luminance inside a box of pixels. */
function lightIn(pixels, width, [x0, y0, x1, y1]) {
  let sum = 0;
  for (let y = y0; y < y1; y++) {
    for (let o = (y * width + x0) * 4, end = (y * width + x1) * 4; o < end; o += 4) {
      sum += 0.2126 * SRGB_TO_LINEAR[pixels[o]] + 0.7152 * SRGB_TO_LINEAR[pixels[o + 1]] + 0.0722 * SRGB_TO_LINEAR[pixels[o + 2]];
    }
  }
  return sum / ((x1 - x0) * (y1 - y0));
}

/**
 * One picture of an event's frames in playing order, left to right and then down. Each has its time below it, with + at the brightest
 * inside the box and - at the darkest. The outline lies just outside the box, so it hides none of the place it marks.
 */
export function composeStrip(event, scan, { width, height }) {
  const { columns, scale, gap, label, outline } = STRIP;
  const box = [event.bbox[0] * width, event.bbox[1] * height, event.bbox[2] * width, event.bbox[3] * height].map(Math.round);
  const lightOf = (frame) => lightIn(frame.pixels, width, box), { frames, whole_event } = framesOf(event, scan, lightOf), light = frames.map(lightOf);
  const brightest = light.indexOf(Math.max(...light)), darkest = light.indexOf(Math.min(...light));
  const across = Math.min(columns, frames.length), cellW = width * scale + gap, cellH = height * scale + gap + label;
  const { fill, write, place, ...out } = createSheet(across * cellW + gap, Math.ceil(frames.length / across) * cellH + gap);
  const tiles = frames.map((frame, i) => {
    const left = gap + (i % across) * cellW, top = gap + Math.floor(i / across) * cellH;
    place(frame.pixels, { width, height }, left, top, scale);
    const [x0, y0, x1, y1] = box.map((v, n) => (n % 2 ? top : left) + v * scale), w = x1 - x0 + 2 * outline, h = y1 - y0 + 2 * outline;
    fill(x0 - outline, y0 - outline, w, outline, BOX);
    fill(x0 - outline, y1, w, outline, BOX);
    fill(x0 - outline, y0, outline, h - 2 * outline, BOX);
    fill(x1, y0, outline, h - 2 * outline, BOX);
    write(`${i === brightest ? "+" : i === darkest ? "-" : " "}${frame.time.toFixed(2)}`, left, top + height * scale + 4);
    return { time: frame.time, left, top };
  });
  const seconds = (frame) => Number(frame.time.toFixed(6));
  return {
    ...out, tiles,
    strip: { times: frames.map(seconds), brightest_sec: seconds(frames[brightest]), darkest_sec: seconds(frames[darkest]), whole_event },
  };
}

/**
 * How many hits of each track fall inside an event or shortly before it. An event's own times are rounded, so the scan's are used.
 */
export function countHits(event, hits, scan) {
  return hitsBetween(hits, scan[nearest(scan, event.start_sec)].time - HIT_LEAD_SEC, scan[nearest(scan, event.end_sec)].time);
}

/**
 * Adds to every event the `hits` inside it, and to the first `maxStrips` a `picture` with what is on it in `strip`.
 * `save(kind, index, time, picture)` answers like the one of `attachLensPictures`. A picture that cannot be made or written leaves a
 * `picture_error` and never loses the warning. `strips` sums it up, also when there was nothing to save.
 */
export async function attachFlashStrips(local_flash, scan, size, { hits, save, maxStrips = 8 }) {
  const { events } = local_flash;
  let saved = 0, failed = 0;
  for (const [i, event] of events.entries()) {
    event.hits = countHits(event, hits, scan);
    if (i >= maxStrips) continue;
    try {
      const { strip, ...picture } = composeStrip(event, scan, size);
      const answer = await save("local_flash", i, event.start_sec, picture);
      if (!answer.ok) throw new Error(answer.error);
      Object.assign(event, { picture: answer.name, strip });
      saved++;
    } catch (error) {
      event.picture_error = error instanceof Error ? error.message : String(error);
      console.warn(`[flash] no strip for the event at ${event.start_sec} s: ${event.picture_error}`);
      failed++;
    }
  }
  const skipped = Math.max(0, events.length - maxStrips);
  const decision = !events.length ? "none" : failed ? "failed" : skipped ? "first_only" : "saved";
  const reason = !events.length ? "no_flashing" : failed ? "picture_failed" : skipped ? `more_than_${maxStrips}_events` : "all_events";
  local_flash.strips = { decision, reason, saved, failed, skipped };
  return local_flash;
}
