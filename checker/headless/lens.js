/**
 * Detects objects that come very close to the camera in rendered instrument frames,
 * separating brief lens crossings ("flashes") from persistent foreground objects
 * that stay in place across a shot ("steady_foreground") and from moments when the picture
 * itself turns into another one ("picture_changes").
 *
 * Pure ES module (no DOM or Node dependencies) so both `headless/check.html` and
 * unit tests can import it directly.
 */

export const LENS_DEFAULTS = {
  /** Minimum fraction of total frame pixels for an object to count as close to the lens. */
  minAreaFrac: 0.055,
  /** Maximum fraction of total frame pixels for a transient crossing (guards against whole-frame flashes). */
  maxTransientAreaFrac: 0.80,
  /** Maximum fraction of total frame pixels for a steady foreground object (guards against background sky/void). */
  maxSteadyAreaFrac: 0.55,
  /** Minimum bounding-box span (fraction of frame width or height). */
  minSpanFrac: 0.22,
  /** Per-pixel colour distance (0..255 scale) required to count as a transient foreground difference. */
  transientDiffThreshold: 24,
  /**
   * How far the picture before may differ from the picture after inside the object, as a share of how far the object differs
   * from the nearer of the two. Behind something that flew past the picture is much the same again. Above this limit the picture
   * itself changed (a dissolve or morph through a third state).
   *
   * Measured on two whole songs of `temper`, whose figures dissolve every few seconds, and on a leaf pasted for
   * 0.2 s into 12 clips of 11 instruments, most of which move all the time:
   *   limit 0.65: 8 warnings left of the 119 on dissolves, 246 of 283 leaves kept
   *   limit 0.75: 19 left, 263 of 283 kept
   *   limit 0.85: 33 left, 271 of 283 kept
   * A fast camera also changes what is behind the object. Dividing by the object's own contrast allows for much of that, where
   * counting changed pixels did not. Two things still count as a picture change although something passed: an object in front of a
   * moving background with much more contrast than its own, and one that passes during a cut or a dissolve.
   */
  maxBeforeAfterRatio: 0.75,
  /** Neighbour colour distance (0..255) for grouping adjacent pixels into one coherent object. */
  coherenceTolerance: 28,
  /** Minimum fraction of interior pixels with smooth local colour gradient (rejects scattered edge noise). */
  minTransientSmoothFrac: 0.32,
  /** Minimum fraction of smooth interior pixels for a steady foreground silhouette. */
  minSteadySmoothFrac: 0.42,
  /** Maximum per-pixel temporal mean-abs-diff (0..255) for a pixel to count as steady in a window. */
  steadyJitterMax: 16,
  /** Minimum colour contrast (0..255) across a steady object's perimeter against its surroundings. */
  minSteadyBoundaryContrast: 24,
  /** Minimum fraction of frames in a window where a steady foreground object stays present. */
  minSteadyPersistence: 0.65,
  /** Maximum gap (seconds) to merge adjacent transient detections into one crossing event. */
  mergeGapSec: 0.25,
  /** Window length (seconds) for persistent foreground analysis on longer songs. */
  steadyWindowSec: 8.0,
  /** Minimum duration (seconds) for a steady foreground window. */
  minSteadyDurationSec: 2.0,
};

const round = (x, digits = 3) => Number(x.toFixed(digits));

/** Blended L_inf + L1 colour distance in [0, 255]; sensitive to both chroma and luminance changes. */
export function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = Math.abs(r1 - r2);
  const dg = Math.abs(g1 - g2);
  const db = Math.abs(b1 - b2);
  const mx = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
  return 0.5 * mx + (dr + dg + db) * (0.5 / 3);
}

const median3 = (a, b, c) => {
  const lo = a < b ? (a < c ? a : c) : (b < c ? b : c);
  const hi = a > b ? (a > c ? a : c) : (b > c ? b : c);
  return a + b + c - lo - hi;
};

/**
 * Find colour-coherent 4-connected components inside `mask` (`Uint8Array` of 0/1) on `rgb` (RGBA bytes).
 * Returns metadata for every component meeting minimum area & span thresholds.
 */
function findCoherentComponents(mask, rgb, width, height, { minArea, maxArea, minSpanFrac, coherenceTol }) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const components = [];

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    visited[start] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;

    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let smoothCount = 0;
    let topEdge = 0;
    let bottomEdge = 0;
    let leftEdge = 0;
    let rightEdge = 0;
    let touchesEdge = false;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      const o = idx * 4;
      const r = rgb[o];
      const g = rgb[o + 1];
      const b = rgb[o + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (y === 0) { topEdge++; touchesEdge = true; }
      if (y === height - 1) { bottomEdge++; touchesEdge = true; }
      if (x === 0) { leftEdge++; touchesEdge = true; }
      if (x === width - 1) { rightEdge++; touchesEdge = true; }

      let maxGrad = 0;
      let inCompNeighbors = 0;
      const tryNeighbor = (nx, ny) => {
        const nIdx = ny * width + nx;
        const no = nIdx * 4;
        const d = colorDist(r, g, b, rgb[no], rgb[no + 1], rgb[no + 2]);
        if (mask[nIdx]) {
          if (d <= coherenceTol) {
            inCompNeighbors++;
            if (d > maxGrad) maxGrad = d;
            if (!visited[nIdx]) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      };
      if (x > 0) tryNeighbor(x - 1, y);
      if (x + 1 < width) tryNeighbor(x + 1, y);
      if (y > 0) tryNeighbor(x, y - 1);
      if (y + 1 < height) tryNeighbor(x, y + 1);
      if (inCompNeighbors >= 2 && maxGrad <= 18) smoothCount++;
    }

    const area = tail;
    if (area < minArea || area > maxArea) continue;
    const wFrac = (maxX - minX + 1) / width;
    const hFrac = (maxY - minY + 1) / height;
    const spanFrac = Math.max(wFrac, hFrac);
    if (spanFrac < minSpanFrac) continue;

    // Measure contrast across the component's boundary against non-component neighbours.
    let boundarySum = 0;
    let boundaryCount = 0;
    const inThis = new Uint8Array(total);
    for (let i = 0; i < area; i++) inThis[queue[i]] = 1;
    for (let i = 0; i < area; i++) {
      const idx = queue[i];
      const x = idx % width;
      const y = (idx - x) / width;
      const o = idx * 4;
      const r = rgb[o];
      const g = rgb[o + 1];
      const b = rgb[o + 2];
      const checkOut = (nx, ny) => {
        const nIdx = ny * width + nx;
        if (inThis[nIdx]) return;
        const no = nIdx * 4;
        boundarySum += colorDist(r, g, b, rgb[no], rgb[no + 1], rgb[no + 2]);
        boundaryCount++;
      };
      if (x > 0) checkOut(x - 1, y);
      if (x + 1 < width) checkOut(x + 1, y);
      if (y > 0) checkOut(x, y - 1);
      if (y + 1 < height) checkOut(x, y + 1);
    }

    const pixels = queue.slice(0, area);
    const meanR = sumR / area;
    const meanG = sumG / area;
    const meanB = sumB / area;
    const meanLuma = 0.2126 * meanR + 0.7152 * meanG + 0.0722 * meanB;

    components.push({
      area,
      coverage: area / total,
      bbox: [round(minX / width), round(minY / height), round((maxX + 1) / width), round((maxY + 1) / height)],
      widthFrac: wFrac,
      heightFrac: hFrac,
      spanFrac,
      smoothFrac: smoothCount / area,
      touchesEdge,
      topEdgeFrac: topEdge / width,
      bottomEdgeFrac: bottomEdge / width,
      leftEdgeFrac: leftEdge / height,
      rightEdgeFrac: rightEdge / height,
      boundaryContrast: boundaryCount ? boundarySum / boundaryCount : 0,
      meanRgb: [Math.round(meanR), Math.round(meanG), Math.round(meanB)],
      meanLuma,
      pixels,
    });
  }

  components.sort((a, b) => b.coverage - a.coverage);
  return components;
}

function bboxIoU(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]);
  const y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  return inter / Math.max(1e-6, areaA + areaB - inter);
}

/** How many pixels two regions share. The boxes around them can overlap when they share none. */
function sharedPixels(a, b) {
  const inA = new Set(a);
  let shared = 0;
  for (const p of b) if (inA.has(p)) shared++;
  return shared;
}

/**
 * Detect brief objects crossing close to the lens ("flashes") using flanking before/after 3-frame medians.
 * Scene cuts and persistent foreground objects cancel out cleanly because they match at least one side.
 * A change through a third state matches neither, so `splitPictureChanges` then compares the two sides with each other.
 */
function detectFlashes(frames, width, height, cfg, steadyForeground = []) {
  const n = frames.length;
  if (n < 3) return [];
  const total = width * height;
  const stepSec = n > 1 ? Math.max(0.02, (frames[n - 1].time - frames[0].time) / (n - 1)) : 0.1;
  // Adapt flank distances cleanly on short clips so centered 0.2 s crossings in ~0.6 s clips are never skipped.
  const maxFlank = Math.max(1, Math.floor((n - 1) / 2));
  const o1 = Math.min(maxFlank, Math.max(2, Math.round(0.4 / stepSec)));
  const o2 = Math.min(Math.max(o1, Math.floor((n - 1) * 0.75)), Math.max(o1 + 1, Math.round(0.9 / stepSec)));
  const o3 = Math.min(n - 1, Math.max(o2 + 1, Math.round(1.4 / stepSec)));
  const minArea = Math.ceil(total * cfg.minAreaFrac);
  const maxArea = Math.floor(total * cfg.maxTransientAreaFrac);

  const mask = new Uint8Array(total);
  const diffs = new Float32Array(total);
  const sideDiffs = new Float32Array(total);
  const frameHits = [];
  // On very short clips (< 16 frames), use the exact clip-wide median as the reference background
  // so a 2-frame crossing never contaminates a 3-frame flank median.
  const shortMedian = n < 16 ? temporalMedianAndMotion(frames, total).median : null;

  for (let i = 0; i < n; i++) {
    const cur = frames[i].pixels;
    const hasBefore = shortMedian ? true : i >= o1;
    const hasAfter = shortMedian ? true : i + o1 < n;
    if (!hasBefore && !hasAfter) continue;
    const oneSided = !shortMedian && (!hasBefore || !hasAfter);

    const b1 = !shortMedian && hasBefore ? frames[Math.max(0, i - o1)].pixels : null;
    const b2 = !shortMedian && hasBefore ? frames[Math.max(0, i - o2)].pixels : null;
    const b3 = !shortMedian && hasBefore ? frames[Math.max(0, i - o3)].pixels : null;
    const a1 = !shortMedian && hasAfter ? frames[Math.min(n - 1, i + o1)].pixels : null;
    const a2 = !shortMedian && hasAfter ? frames[Math.min(n - 1, i + o2)].pixels : null;
    const a3 = !shortMedian && hasAfter ? frames[Math.min(n - 1, i + o3)].pixels : null;

    let activeCount = 0;
    for (let px = 0; px < total; px++) {
      const o = px * 4;
      const r = cur[o];
      const g = cur[o + 1];
      const b = cur[o + 2];

      let d;
      if (shortMedian) {
        d = colorDist(r, g, b, shortMedian[o], shortMedian[o + 1], shortMedian[o + 2]);
      } else {
        let dBefore = Infinity, br = 0, bg = 0, bb = 0;
        if (hasBefore) {
          br = median3(b1[o], b2[o], b3[o]);
          bg = median3(b1[o + 1], b2[o + 1], b3[o + 1]);
          bb = median3(b1[o + 2], b2[o + 2], b3[o + 2]);
          dBefore = colorDist(r, g, b, br, bg, bb);
        }
        let dAfter = Infinity;
        if (hasAfter) {
          const ar = median3(a1[o], a2[o], a3[o]);
          const ag = median3(a1[o + 1], a2[o + 1], a3[o + 1]);
          const ab = median3(a1[o + 2], a2[o + 2], a3[o + 2]);
          dAfter = colorDist(r, g, b, ar, ag, ab);
          if (hasBefore) sideDiffs[px] = colorDist(br, bg, bb, ar, ag, ab);
        }
        d = hasBefore && hasAfter ? Math.min(dBefore, dAfter) : (hasBefore ? dBefore : dAfter);
      }
      diffs[px] = d;
      if (d >= cfg.transientDiffThreshold) {
        mask[px] = 1;
        activeCount++;
      } else {
        mask[px] = 0;
      }
    }

    const activeFrac = activeCount / total;
    if (activeCount < minArea || activeFrac > cfg.maxTransientAreaFrac) continue;

    const comps = findCoherentComponents(mask, cur, width, height, {
      minArea,
      maxArea,
      minSpanFrac: cfg.minSpanFrac,
      coherenceTol: cfg.coherenceTolerance,
    });
    if (!comps.length) continue;

    // Pick the strongest valid broad coherent crossing component in this frame.
    const best = comps.find((c) => {
      if (c.smoothFrac < cfg.minTransientSmoothFrac) return false;
      // Guard against whole-frame brightness flashes: compare mean diff inside the object vs outside.
      const inFlag = new Uint8Array(total);
      let inDiffSum = 0;
      for (let k = 0; k < c.pixels.length; k++) {
        const p = c.pixels[k];
        inFlag[p] = 1;
        inDiffSum += diffs[p];
      }
      let outDiffSum = 0;
      let outCount = 0;
      for (let p = 0; p < total; p++) {
        if (!inFlag[p]) {
          outDiffSum += diffs[p];
          outCount++;
        }
      }
      const inMean = inDiffSum / c.area;
      const outMean = outCount ? outDiffSum / outCount : 0;
      // A localized close object leaves most of the rest of the picture noticeably calmer than the object itself.
      return outMean < Math.max(18, inMean * 0.55);
    });

    if (best) {
      // Reconcile one-sided endpoint detections against persistent foreground objects:
      // when a steady foreground object enters just after t=0 (or leaves just before t=end),
      // the exposed background at the endpoint must not be misreported as a transient flash.
      const isExposedSteadyEndpoint = oneSided && steadyForeground.some((sf) => {
        const nearBoundary = (!hasBefore && sf.start_sec <= frames[i].time + 1.5)
          || (!hasAfter && sf.end_sec >= frames[i].time - 1.5);
        return nearBoundary && bboxIoU(best.bbox, sf.bbox) >= 0.35;
      });
      if (isExposedSteadyEndpoint) continue;
      // Both sums are over the object's pixels. Without a picture on each side there is nothing to compare.
      let objectDiff = 0;
      let sideDiff = 0;
      // Where the picture afterwards differs from the one before. Without both, any pixel may have changed. The least that counts
      // follows from the two limits: the object differs by the first one everywhere, and a picture change by the second one's share of it.
      const compared = !shortMedian && !oneSided;
      const changed = compared ? best.pixels.filter((p) => sideDiffs[p] >= cfg.transientDiffThreshold * cfg.maxBeforeAfterRatio) : best.pixels;
      if (compared) {
        for (const p of best.pixels) {
          objectDiff += diffs[p];
          sideDiff += sideDiffs[p];
        }
      }
      frameHits.push({
        objectDiff,
        sideDiff,
        pixels: best.pixels,
        changed,
        index: i,
        time: frames[i].time,
        coverage: best.coverage,
        bbox: best.bbox,
        meanRgb: best.meanRgb,
        smoothFrac: best.smoothFrac,
      });
    }
  }

  // Merge consecutive/nearby frame hits into distinct crossing events. Something that passes right before or after a change of the
  // picture in another place stays an event of its own, also when it is too close to the start or the end to be compared itself.
  //
  // A hit goes to the latest event that meets the first of these:
  // 1. The same change of the picture: 30% of the hit are pixels that changed for good in both, as when a dissolve shrinks. An event
  //    that looks like a crossing so far must have changed in most of its region, because behind something that flew past most is the same.
  // 2. The same kind, both compared, wherever it is: a fast object can jump between frames.
  // 3. Any overlap: a dissolve can fall into pieces.
  const joins = [
    ({ last, ...event }, hit) => (isPictureChange(compareSides(event, cfg)) || last.changed.length >= last.pixels.length * 0.5)
      && sharedPixels(last.changed, hit.changed) >= hit.pixels.length * 0.3,
    (event, hit) => hit.objectDiff > 0 && compareSides(event, cfg).class_reason === compareSides(hit, cfg).class_reason,
    ({ last }, hit) => sharedPixels(last.pixels, hit.pixels) >= Math.min(last.pixels.length, hit.pixels.length) * 0.1,
  ];
  const events = [];
  for (const hit of frameHits) {
    const recent = events.filter((e) => hit.time - e.end_sec <= Math.max(cfg.mergeGapSec, stepSec * 2.1));
    let prev;
    for (const join of joins) prev ??= recent.findLast((e) => join(e, hit));
    if (prev) {
      prev.last = hit;
      prev.end_sec = hit.time;
      prev.frame_count++;
      prev.objectDiff += hit.objectDiff;
      prev.sideDiff += hit.sideDiff;
      if (hit.coverage > prev.coverage) {
        prev.coverage = hit.coverage;
        prev.time_sec = hit.time;
        prev.bbox = hit.bbox;
        prev.mean_rgb = hit.meanRgb;
      }
    } else {
      events.push({
        time_sec: hit.time,
        start_sec: hit.time,
        end_sec: hit.time,
        frame_count: 1,
        coverage: hit.coverage,
        bbox: hit.bbox,
        last: hit,
        mean_rgb: hit.meanRgb,
        objectDiff: hit.objectDiff,
        sideDiff: hit.sideDiff,
      });
    }
  }

  return events.map((e) => ({
    time_sec: round(e.time_sec, 2),
    start_sec: round(Math.max(frames[0].time, e.start_sec - stepSec * 0.5), 2),
    end_sec: round(Math.min(frames[n - 1].time, e.end_sec + stepSec * 0.5), 2),
    duration_sec: round(Math.max(stepSec, e.end_sec - e.start_sec + stepSec), 2),
    coverage: round(e.coverage, 3),
    bbox: e.bbox,
    mean_rgb: e.mean_rgb,
    frame_count: e.frame_count,
    ...compareSides(e, cfg),
  }));
}

/**
 * Whether the picture behind an event is the same again afterwards. All frames of the event count together, because single frames
 * of a long dissolve can look like an object. An event that could not be compared stays a lens crossing.
 */
function compareSides({ objectDiff, sideDiff }, cfg) {
  if (!(objectDiff > 0)) return { before_after_ratio: null, class_reason: "no_picture_on_both_sides" };
  const ratio = sideDiff / objectDiff;
  return { before_after_ratio: round(ratio), class_reason: ratio > cfg.maxBeforeAfterRatio ? "before_differs_from_after" : "before_matches_after" };
}

const isPictureChange = (e) => e.class_reason === "before_differs_from_after";

/** Sorts the events into things that passed the lens and changes of the picture itself. */
function splitPictureChanges(events) {
  return { flashes: events.filter((e) => !isPictureChange(e)), picture_changes: events.filter(isPictureChange) };
}

/** Compute exact per-pixel RGB temporal median and mean-abs-diff across `sampleFrames`. */
function temporalMedianAndMotion(sampleFrames, total) {
  const k = sampleFrames.length;
  const median = new Uint8Array(total * 4);
  const motion = new Float32Array(total);
  const rs = new Uint8Array(k);
  const gs = new Uint8Array(k);
  const bs = new Uint8Array(k);
  const mid = k >> 1;

  for (let px = 0; px < total; px++) {
    const o = px * 4;
    for (let f = 0; f < k; f++) {
      const p = sampleFrames[f].pixels;
      rs[f] = p[o];
      gs[f] = p[o + 1];
      bs[f] = p[o + 2];
    }
    rs.sort();
    gs.sort();
    bs.sort();
    const mr = rs[mid];
    const mg = gs[mid];
    const mb = bs[mid];
    median[o] = mr;
    median[o + 1] = mg;
    median[o + 2] = mb;
    median[o + 3] = 255;

    let dSum = 0;
    for (let f = 0; f < k; f++) {
      const p = sampleFrames[f].pixels;
      dSum += colorDist(p[o], p[o + 1], p[o + 2], mr, mg, mb);
    }
    motion[px] = dSum / k;
  }
  return { median, motion };
}

/**
 * Detect large foreground objects that stay in place across a shot (or >= steadyWindowSec),
 * returning them separately from brief lens crossings.
 */
function detectSteadyForeground(frames, width, height, cfg) {
  const n = frames.length;
  if (n < 5) return [];
  const total = width * height;
  const span = frames[n - 1].time - frames[0].time;
  if (span < cfg.minSteadyDurationSec) return [];

  const minArea = Math.ceil(total * cfg.minAreaFrac);
  const maxArea = Math.floor(total * cfg.maxSteadyAreaFrac);

  // Build analysis windows (single window for short shots <= 10 s, overlapping 8 s windows for full songs).
  const windows = [];
  if (span <= cfg.steadyWindowSec * 1.35) {
    windows.push([0, n - 1]);
  } else {
    const stepSec = cfg.steadyWindowSec * 0.5;
    for (let t0 = frames[0].time; t0 <= frames[n - 1].time - cfg.minSteadyDurationSec; t0 += stepSec) {
      const t1 = Math.min(frames[n - 1].time, t0 + cfg.steadyWindowSec);
      const startIdx = frames.findIndex((f) => f.time >= t0 - 1e-6);
      let endIdx = startIdx;
      while (endIdx + 1 < n && frames[endIdx + 1].time <= t1 + 1e-6) endIdx++;
      if (startIdx >= 0 && endIdx - startIdx >= 6) windows.push([startIdx, endIdx]);
      if (t1 >= frames[n - 1].time - 1e-6) break;
    }
  }

  const rawDetections = [];
  for (const [startIdx, endIdx] of windows) {
    const count = endIdx - startIdx + 1;
    const sampleCount = Math.min(25, count);
    const sampleFrames = [];
    for (let s = 0; s < sampleCount; s++) {
      const idx = startIdx + Math.round((s * (count - 1)) / Math.max(1, sampleCount - 1));
      sampleFrames.push(frames[idx]);
    }

    const { median, motion } = temporalMedianAndMotion(sampleFrames, total);
    const steadyMask = new Uint8Array(total);
    let steadyCount = 0;
    for (let px = 0; px < total; px++) {
      if (motion[px] <= cfg.steadyJitterMax) {
        steadyMask[px] = 1;
        steadyCount++;
      }
    }
    if (steadyCount < minArea) continue;

    // Identify the largest steady region first so we never mistake the dominant background for foreground.
    const allComps = findCoherentComponents(steadyMask, median, width, height, {
      minArea,
      maxArea: total,
      minSpanFrac: cfg.minSpanFrac,
      coherenceTol: cfg.coherenceTolerance,
    });
    const dominantBg = allComps[0] && allComps[0].coverage > cfg.maxSteadyAreaFrac ? allComps[0] : null;

    for (const c of allComps) {
      if (c === dominantBg) continue;
      if (c.area > maxArea) continue;
      if (c.smoothFrac < cfg.minSteadySmoothFrac) continue;
      if (c.boundaryContrast < cfg.minSteadyBoundaryContrast) continue;
      // Exclude sky/ground half-planes that span nearly the full width along top or bottom.
      if (c.coverage >= 0.30 && c.widthFrac >= 0.90 && (c.topEdgeFrac >= 0.90 || c.bottomEdgeFrac >= 0.90)) continue;

      // Measure motion immediately outside the component's perimeter to distinguish dark voids from dark silhouettes.
      const inComp = new Uint8Array(total);
      for (let i = 0; i < c.pixels.length; i++) inComp[c.pixels[i]] = 1;
      let borderOutMotion = 0;
      let borderOutCount = 0;
      for (let i = 0; i < c.pixels.length; i++) {
        const idx = c.pixels[i];
        const x = idx % width;
        const y = (idx - x) / width;
        const check = (nx, ny) => {
          const nIdx = ny * width + nx;
          if (!inComp[nIdx]) {
            borderOutMotion += motion[nIdx];
            borderOutCount++;
          }
        };
        if (x > 0) check(x - 1, y);
        if (x + 1 < width) check(x + 1, y);
        if (y > 0) check(x, y - 1);
        if (y + 1 < height) check(x, y + 1);
      }
      const outsideMotion = borderOutCount ? borderOutMotion / borderOutCount : 0;

      // Near-black static area is usually background void unless it sharply occludes a brighter/moving scene.
      if (c.meanLuma < 14 && (c.boundaryContrast < 30 || outsideMotion < 12)) continue;

      // Verify true temporal persistence across sample frames.
      let presentFrames = 0;
      for (const sf of sampleFrames) {
        let matchPx = 0;
        const p = sf.pixels;
        for (let i = 0; i < c.pixels.length; i++) {
          const o = c.pixels[i] * 4;
          if (colorDist(p[o], p[o + 1], p[o + 2], median[o], median[o + 1], median[o + 2]) <= 24) matchPx++;
        }
        if (matchPx / c.area >= 0.70) presentFrames++;
      }
      const persistence = presentFrames / sampleFrames.length;
      if (persistence < cfg.minSteadyPersistence) continue;

      rawDetections.push({
        start_sec: frames[startIdx].time,
        end_sec: frames[endIdx].time,
        sample_sec: frames[Math.floor((startIdx + endIdx) / 2)].time,
        coverage: c.coverage,
        persistence,
        bbox: c.bbox,
        mean_rgb: c.meanRgb,
      });
    }
  }

  // Merge overlapping window detections belonging to the same persistent foreground object.
  const merged = [];
  for (const det of rawDetections) {
    const existing = merged.find((m) =>
      det.start_sec <= m.end_sec + 1.0
      && bboxIoU(m.bbox, det.bbox) >= 0.35
      && colorDist(m.mean_rgb[0], m.mean_rgb[1], m.mean_rgb[2], det.mean_rgb[0], det.mean_rgb[1], det.mean_rgb[2]) <= 36
    );
    if (existing) {
      existing.end_sec = Math.max(existing.end_sec, det.end_sec);
      existing.sample_sec = (existing.start_sec + existing.end_sec) * 0.5;
      existing.coverage = Math.max(existing.coverage, det.coverage);
      existing.persistence = Math.min(existing.persistence, det.persistence);
      existing.bbox = [
        Math.min(existing.bbox[0], det.bbox[0]),
        Math.min(existing.bbox[1], det.bbox[1]),
        Math.max(existing.bbox[2], det.bbox[2]),
        Math.max(existing.bbox[3], det.bbox[3]),
      ];
    } else {
      merged.push({ ...det });
    }
  }

  return merged
    .sort((a, b) => b.coverage - a.coverage)
    .map((m) => ({
      start_sec: round(m.start_sec, 2),
      end_sec: round(m.end_sec, 2),
      sample_sec: round(m.sample_sec, 2),
      coverage: round(m.coverage, 3),
      persistence: round(m.persistence, 3),
      bbox: m.bbox.map((v) => round(v, 3)),
      mean_rgb: m.mean_rgb,
    }));
}

/**
 * Analyze uniformly sampled RGBA frames for brief lens crossings (`flashes`), changes of the
 * picture itself (`picture_changes`) and persistent foreground objects (`steady_foreground`).
 * Each event of the first two says why it is there: `class_reason`, and `before_after_ratio` against `max_before_after_ratio`.
 */
export function detectLensCrossings(frames, { width, height, ...overrides }) {
  const cfg = { ...LENS_DEFAULTS, ...overrides };
  if (!frames?.length || frames.length < 3) {
    return {
      decision: "insufficient_frames",
      reason: !frames?.length ? "no_frames" : `too_few_frames_${frames.length}`,
      frames_scanned: frames?.length ?? 0,
      flashes: [],
      picture_changes: [],
      steady_foreground: [],
    };
  }
  const steady_foreground = detectSteadyForeground(frames, width, height, cfg);
  const { flashes, picture_changes } = splitPictureChanges(detectFlashes(frames, width, height, cfg, steady_foreground));
  const decision = flashes.length > 0 ? "warn" : "clear";
  const reason = flashes.length > 0
    ? `transient_lens_crossings_${flashes.length}`
    : picture_changes.length > 0
      ? `picture_changes_only_${picture_changes.length}`
      : steady_foreground.length > 0
        ? `steady_foreground_only_${steady_foreground.length}`
        : "no_close_lens_objects";
  return {
    decision,
    reason,
    frames_scanned: frames.length,
    max_before_after_ratio: cfg.maxBeforeAfterRatio,
    flashes,
    picture_changes,
    steady_foreground,
  };
}

/**
 * Which close-ups get one of the `maxFlashes` pictures, as a map to the reason. `quietest` of them go to those in the quietest music, and the
 * rest to the largest. A close-up in both groups takes one place, and the next quietest gets the other. Unknown loudness leaves only the size.
 * Loudness is rounded, so where two are equal the order of `flashes` decides, which `rankByLoudness` made from the exact values.
 */
export function flashesToPicture(flashes, maxFlashes, quietest = 0) {
  const chosen = new Map(), known = flashes.filter((f) => Number.isFinite(f.loud));
  const take = (list, most, why) => { for (const f of list) { if (chosen.size >= most) return; if (!chosen.has(f)) chosen.set(f, why); } };
  const largest = [...flashes].sort((a, b) => b.coverage - a.coverage);
  take(largest, maxFlashes - (known.length ? quietest : 0), "largest");
  take(known.sort((a, b) => a.loud - b.loud), maxFlashes, "quietest");
  take(largest, maxFlashes, "largest");
  return chosen;
}

/**
 * Capture and attach preview picture paths to detected lens flashes and steady foreground items. Picture changes get none, so
 * that they cannot use up the pictures meant for close-ups. A close-up's `picture_reason` says why it was chosen.
 * Picture-write failures are recorded per item as `picture_error` without discarding detections.
 */
export async function attachLensPictures(lens, savePicture, { maxFlashes = 8, quietest = 0, maxSteady = 4 } = {}) {
  let failures = 0;
  const captureOne = async (item, kind, idx, t) => {
    try {
      const res = await savePicture(kind, idx, t);
      if (res && typeof res === "object") {
        if (res.ok && typeof res.name === "string" && res.name) {
          item.picture = res.name;
          return;
        }
        item.picture_error = typeof res.error === "string" && res.error ? res.error : "picture_write_failed";
        failures++;
        return;
      }
      if (typeof res === "string" && res) {
        item.picture = res;
        return;
      }
      item.picture_error = "picture_write_failed";
      failures++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[lens] picture capture failed for ${kind}#${idx} at ${t}s: ${msg}`);
      item.picture_error = msg;
      failures++;
    }
  };

  const flashToSnap = flashesToPicture(lens.flashes ?? [], maxFlashes, quietest);
  let flashIdx = 0;
  for (const item of lens.flashes ?? []) {
    if (!flashToSnap.has(item)) continue;
    item.picture_reason = flashToSnap.get(item);
    await captureOne(item, "flash", flashIdx++, item.time_sec);
  }
  const steadyToSnap = (lens.steady_foreground ?? []).slice(0, maxSteady);
  for (let i = 0; i < steadyToSnap.length; i++) {
    await captureOne(steadyToSnap[i], "foreground", i, steadyToSnap[i].sample_sec);
  }
  if (failures > 0) lens.picture_write_failures = failures;
  return lens;
}
