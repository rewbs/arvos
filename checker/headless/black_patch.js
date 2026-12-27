/**
 * Detects single-frame (and brief) solid black patches and non-finite/invalid pixels in
 * consecutive-frame instrument renders.
 *
 * Catches GPU shader `NaN` dropouts (such as unclamped `pow(1. - abs(dot(N, V)), 3.)`
 * spread across 12-54% of the picture by bloom) by rendering short runs of consecutive
 * frames at full render cadence (60 fps) and verifying BOTH:
 *   1. The frame's near-black pixel share spikes by `>= minSpikeFrac` above the flanking
 *      before/after lower medians (`max(lowerMedian(before), lowerMedian(after))`), AND
 *   2. At least `minSpikeFrac` of the picture dropped to near-black (`<= nearBlackMaxChannel`)
 *      from clearly lit pixels (`>= minNeighborBrightChannel`) on BOTH flanking sides.
 *
 * Requiring both conditions prevents false positives on hard cuts, fade-outs, fade-ins,
 * steady dark shots, and 1-level dark-background quantization (`5 -> 4`), while catching
 * 1-to-3-frame black-patch dropouts and alternating glitches. When floating-point pixel
 * buffers are inspected directly, non-finite (`NaN`/`Infinity`) pixels also fail immediately;
 * on `rgba8unorm` captures the report explicitly sets `invalid_pixel_check: "unavailable_rgba8_black_patch_only"`.
 *
 * Dark frames that begin on one drum hit and end on a later one only warn: see `black_patch_runs.js`. Invalid pixels always fail.
 *
 * Pure ES module (no DOM or Node dependencies) so both `headless/check.html` and unit tests
 * can import it directly.
 */

import { darkRuns, judgeRun } from "./black_patch_runs.js";

export const BLACK_PATCH_DEFAULTS = {
  /** Render cadence in frames per second for consecutive-frame bursts. */
  sampleFps: 60,
  /** Consecutive frames per burst (16 frames = 0.267 s @ 60 fps -> 10 scored interior frames). */
  burstFrames: 16,
  /** Evenly spaced background bursts placed across the scanned window. */
  burstCount: 14,
  /** Soft ceiling on total burst frames (expanded automatically if declared moments alone exceed it). */
  maxTotalFrames: 300,
  /** Maximum 8-bit RGB channel value (0..255) counted as near-black. */
  nearBlackMaxChannel: 4,
  /** Minimum 8-bit max(R,G,B) value required in flanking frames before a pixel counts as a sudden drop to black. */
  minNeighborBrightChannel: 16,
  /** Flanking frames inspected on each side (before and after) of a candidate frame. */
  sideRadius: 4,
  /** Minimum flanking frames required on EACH side (hard-cut & fade immunity). */
  minSideFrames: 3,
  /** Minimum near-black pixel-share spike (`0..1`) above the flanking baseline to fail (5%). */
  minSpikeFrac: 0.05,
  /** Cap on serialized anomaly records in `anomalies[]` (`total_anomalies` reports exact count). */
  maxReportedAnomalies: 50,
};

const round = (x, digits = 4) => Number(x.toFixed(digits));

/** Lower median of a non-empty numeric array (`sorted[floor((n - 1) / 2)]`). */
function lowerMedian(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[(sorted.length - 1) >> 1];
}

function mergeIntervals(raw) {
  const sorted = [...raw].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const iv of sorted) {
    const prev = out[out.length - 1];
    if (prev && iv.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, iv.end);
    } else {
      out.push({ start: iv.start, end: iv.end });
    }
  }
  return out;
}

function intervalTotal(intervals) {
  let sum = 0;
  for (const iv of intervals) sum += iv.end - iv.start + 1;
  return sum;
}

/**
 * Build a deterministic schedule of short consecutive-frame bursts at `sampleFps` across
 * `[scanFrom, scanTo]`, ALWAYS reserving coverage for every declared moment inside the range
 * first and filling remaining frame budget with evenly spaced background bursts.
 */
export function buildBlackPatchBursts(scanFrom, scanTo, overrides = {}) {
  const cfg = { ...BLACK_PATCH_DEFAULTS, ...overrides };
  const sampleFps = Math.max(1, Math.round(cfg.sampleFps));
  const burstFrames = Math.max(cfg.minSideFrames * 2 + 1, Math.round(cfg.burstFrames));
  const burstCount = Math.max(1, Math.round(cfg.burstCount));
  const maxTotalFrames = Math.max(burstFrames, Math.round(cfg.maxTotalFrames));
  const rawMoments = Array.isArray(overrides.momentTimes) ? overrides.momentTimes : [];
  const inRangeMoments = Number.isFinite(scanFrom) && Number.isFinite(scanTo) && scanTo > scanFrom
    ? rawMoments.filter((t) => Number.isFinite(t) && t >= scanFrom && t <= scanTo)
    : [];

  if (!Number.isFinite(scanFrom) || !Number.isFinite(scanTo) || scanTo <= scanFrom) {
    return {
      sampleFps,
      bursts: [],
      totalFrames: 0,
      moments_total: 0,
      moments_covered: 0,
      burst_thinning_reason: "invalid_window",
    };
  }

  const firstIdx = Math.max(0, Math.ceil(scanFrom * sampleFps - 1e-9));
  const lastIdx = Math.floor(scanTo * sampleFps - 1e-9);
  const avail = lastIdx - firstIdx + 1;
  const sideRadius = Math.max(1, Math.round(cfg.sideRadius));
  const minSideFrames = Math.max(1, Math.min(sideRadius, Math.round(cfg.minSideFrames)));
  // When the caller supplies the full song duration, allow flanking context frames outside
  // `[scanFrom, scanTo]` (within `[0, durationSec]`) so boundary moments can still be scored
  // without scoring or flagging out-of-window frames.
  const songLastIdx = Number.isFinite(overrides.durationSec) && overrides.durationSec > scanTo
    ? Math.floor(overrides.durationSec * sampleFps - 1e-9)
    : lastIdx;
  const flankMinIdx = Math.max(0, firstIdx - sideRadius);
  const flankMaxIdx = Math.min(songLastIdx, lastIdx + sideRadius);
  const totalFlankedAvail = flankMaxIdx - flankMinIdx + 1;
  const scorableStart = Math.max(firstIdx, flankMinIdx + minSideFrames);
  const scorableEnd = Math.min(lastIdx, flankMaxIdx - minSideFrames);
  const minRequired = minSideFrames * 2 + 1;
  if (avail <= 0 || totalFlankedAvail < minRequired || scorableStart > scorableEnd) {
    return {
      sampleFps,
      bursts: [],
      totalFrames: 0,
      moments_total: inRangeMoments.length,
      moments_covered: 0,
      burst_thinning_reason: "window_too_short",
    };
  }

  const makeInterval = (centerIdx, len, minBound = firstIdx, maxBound = lastIdx) => {
    const boundAvail = maxBound - minBound + 1;
    const effLen = Math.min(len, boundAvail);
    const half = Math.floor(effLen / 2);
    const start = Math.max(minBound, Math.min(maxBound - effLen + 1, centerIdx - half));
    return { start, end: start + effLen - 1 };
  };

  let intervals;
  let thinningReason = "all_bursts_fit";

  if (totalFlankedAvail <= Math.min(maxTotalFrames, burstFrames * 2)) {
    intervals = [{ start: flankMinIdx, end: flankMaxIdx }];
    thinningReason = "contiguous_short_window";
  } else {
    // 1. Always reserve bursts covering every declared moment in range, extending into
    //    available flanking frames outside `[scanFrom, scanTo]` when a moment sits near an edge.
    const momentIntervals = mergeIntervals(
      inRangeMoments.map((t) => makeInterval(Math.round(t * sampleFps), burstFrames, flankMinIdx, flankMaxIdx)),
    );
    const momentFrames = intervalTotal(momentIntervals);

    // 2. Plan evenly spaced background bursts across the scanned window.
    const bgMin = avail >= burstFrames ? firstIdx : flankMinIdx;
    const bgMax = avail >= burstFrames ? lastIdx : flankMaxIdx;
    const span = Math.max(0, (bgMax - bgMin + 1) - burstFrames);
    const bgCandidates = [];
    for (let i = 0; i < burstCount; i++) {
      const frac = (i + 0.5) / burstCount;
      const start = bgMin + Math.round(frac * span);
      bgCandidates.push(makeInterval(start + Math.floor(burstFrames / 2), burstFrames, bgMin, bgMax));
    }

    const fullMerged = mergeIntervals([...momentIntervals, ...bgCandidates]);
    if (intervalTotal(fullMerged) <= maxTotalFrames) {
      intervals = fullMerged;
      thinningReason = "all_bursts_fit";
    } else if (momentFrames >= maxTotalFrames) {
      // Declared moments alone fill or exceed the soft frame budget: expand budget rather than
      // silently dropping any declared moment, and skip redundant background bursts.
      intervals = momentIntervals;
      thinningReason = "budget_expanded_for_moments";
    } else {
      // Keep every moment burst intact and evenly add non-redundant background bursts within budget.
      intervals = momentIntervals;
      thinningReason = "background_bursts_thinned_for_moments";
      const remainingSlots = Math.max(0, Math.floor((maxTotalFrames - momentFrames) / burstFrames));
      if (remainingSlots > 0) {
        const chosenBg = [];
        for (let i = 0; i < remainingSlots; i++) {
          const idx = remainingSlots === 1
            ? Math.floor(bgCandidates.length / 2)
            : Math.round((i * (bgCandidates.length - 1)) / (remainingSlots - 1));
          const cand = bgCandidates[idx];
          const trial = mergeIntervals([...intervals, ...chosenBg, cand]);
          if (intervalTotal(trial) <= maxTotalFrames) chosenBg.push(cand);
        }
        intervals = mergeIntervals([...intervals, ...chosenBg]);
      }
    }
  }

  let totalFrames = 0;
  const bursts = intervals.map((iv) => {
    const frames = [];
    for (let idx = iv.start; idx <= iv.end; idx++) {
      const inWindow = idx >= firstIdx && idx <= lastIdx;
      frames.push({ index: idx, time: idx / sampleFps, score: inWindow });
    }
    totalFrames += frames.length;
    return { startIndex: iv.start, endIndex: iv.end, frames };
  });

  // Count a moment as covered ONLY if its nearest in-window frame has >= minSideFrames
  // flanking frames on BOTH sides inside its burst so it will actually be scored.
  const momentsCovered = inRangeMoments.filter((t) => {
    const idx = Math.max(firstIdx, Math.min(lastIdx, Math.round(t * sampleFps)));
    return intervals.some((iv) => idx - iv.start >= minSideFrames && iv.end - idx >= minSideFrames);
  }).length;

  return {
    sampleFps,
    bursts,
    totalFrames,
    moments_total: inRangeMoments.length,
    moments_covered: momentsCovered,
    burst_thinning_reason: thinningReason,
  };
}

/**
 * Inspect one RGBA frame buffer (either 8-bit `Uint8Array`/`Uint8ClampedArray` or floating-point
 * `Float32Array`/`Float64Array`/`Array`) for non-finite values, near-black pixel share, and
 * compact per-pixel masks for flanking brightness-drop comparison.
 */
export function measureFrameBlackShare(
  pixels,
  width,
  height,
  nearBlackMaxChannel = BLACK_PATCH_DEFAULTS.nearBlackMaxChannel,
  minNeighborBrightChannel = BLACK_PATCH_DEFAULTS.minNeighborBrightChannel,
) {
  const totalPixels = width * height;
  if (!pixels || pixels.length !== totalPixels * 4 || totalPixels <= 0) {
    throw new Error(`invalid RGBA buffer length ${pixels?.length ?? 0} for ${width}x${height}`);
  }
  const isByteBuffer = pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray;
  const nearBlackMask = new Uint8Array(totalPixels);
  const brightMask = new Uint8Array(totalPixels);
  let nearBlack = 0;
  let invalid = 0;

  if (isByteBuffer) {
    for (let p = 0, o = 0; p < totalPixels; p++, o += 4) {
      const r = pixels[o];
      const g = pixels[o + 1];
      const b = pixels[o + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (mx <= nearBlackMaxChannel) {
        nearBlackMask[p] = 1;
        nearBlack++;
      } else if (mx >= minNeighborBrightChannel) {
        brightMask[p] = 1;
      }
    }
  } else {
    const maxNorm = nearBlackMaxChannel / 255;
    const brightNorm = minNeighborBrightChannel / 255;
    for (let p = 0, o = 0; p < totalPixels; p++, o += 4) {
      const r = pixels[o];
      const g = pixels[o + 1];
      const b = pixels[o + 2];
      const a = pixels[o + 3];
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) {
        invalid++;
      } else {
        const mx = Math.max(r, g, b);
        if (mx <= maxNorm) {
          nearBlackMask[p] = 1;
          nearBlack++;
        } else if (mx >= brightNorm) {
          brightMask[p] = 1;
        }
      }
    }
  }

  return {
    isByteBuffer,
    nearBlackShare: nearBlack / totalPixels,
    invalidPixelCount: invalid,
    invalidPixelFrac: invalid / totalPixels,
    nearBlackMask,
    brightMask,
  };
}

/**
 * Analyze one or more bursts of consecutive rendered RGBA frames for invalid (non-finite) pixels
 * and sudden single-frame (or brief) near-black patches.
 *
 * Accepts either `[{ frames: [{ time, index?, pixels }, ...] }, ...]` or a flat array of frames
 * `[{ time, index?, pixels }, ...]` (treated as one burst). `hits`: the song's, by track, each `[seconds, strength]` or only its seconds.
 * Without them no dark frame is excused.
 */
export function detectBlackPatches(inputBursts, { width, height, sampleFps = BLACK_PATCH_DEFAULTS.sampleFps, hits = {}, ...overrides } = {}) {
  const cfg = { ...BLACK_PATCH_DEFAULTS, ...overrides };
  const sideRadius = Math.max(1, Math.round(cfg.sideRadius));
  const minSideFrames = Math.max(1, Math.min(sideRadius, Math.round(cfg.minSideFrames)));

  const baseMeta = (pixelFormat, invalidCheckMode) => ({
    sample_fps: round(sampleFps, 2),
    pixel_format: pixelFormat,
    invalid_pixel_check: invalidCheckMode,
    near_black_max_channel: cfg.nearBlackMaxChannel,
    min_neighbor_bright_channel: cfg.minNeighborBrightChannel,
    min_spike_frac: cfg.minSpikeFrac,
  });

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return {
      decision: "insufficient_frames",
      reason: "invalid_dimensions",
      bursts_scanned: 0,
      frames_scanned: 0,
      interior_frames_checked: 0,
      ...baseMeta("unknown", "not_run"),
      max_delta: 0,
      max_sudden_black_share: 0,
      max_near_black_share: 0,
      invalid_pixel_frames: 0,
      black_patch_frames: 0,
      total_anomalies: 0,
      excused_frames: 0,
      unexcused_frames: 0,
      runs: { excused: 0, unexcused: 0 },
      anomalies: [],
    };
  }

  let bursts;
  if (!Array.isArray(inputBursts) || inputBursts.length === 0) {
    bursts = [];
  } else if (Array.isArray(inputBursts[0]?.frames)) {
    bursts = inputBursts.map((b) => b.frames);
  } else if (inputBursts[0]?.pixels) {
    bursts = [inputBursts];
  } else {
    bursts = [];
  }

  const totalPixels = width * height;
  let totalFrames = 0;
  let interiorChecked = 0;
  let maxDelta = 0;
  let maxSuddenBlack = 0;
  let maxShare = 0;
  let invalidFrameCount = 0;
  let blackPatchFrameCount = 0;
  let sawByte = false;
  let sawFloat = false;
  const anomalies = [], runs = { excused: 0, unexcused: 0 };

  for (let bIdx = 0; bIdx < bursts.length; bIdx++) {
    const frames = bursts[bIdx];
    if (!Array.isArray(frames) || frames.length === 0) continue;
    const m = frames.length;
    totalFrames += m;

    const stats = new Array(m);
    const shares = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const s = measureFrameBlackShare(
        frames[i].pixels,
        width,
        height,
        cfg.nearBlackMaxChannel,
        cfg.minNeighborBrightChannel,
      );
      if (s.isByteBuffer) sawByte = true;
      else sawFloat = true;
      stats[i] = s;
      shares[i] = s.nearBlackShare;
      if (s.nearBlackShare > maxShare) maxShare = s.nearBlackShare;
    }

    const flagged = [], lost = new Map();
    for (let i = 0; i < m; i++) {
      const frame = frames[i];
      if (frame.score === false) continue;
      const st = stats[i];
      const isInterior = i >= minSideFrames && i <= m - 1 - minSideFrames;

      let baseline = null;
      let surroundMed = null;
      let delta = 0;
      let suddenBlackShare = 0;

      if (isInterior) {
        interiorChecked++;
        const beforeStart = Math.max(0, i - sideRadius);
        const afterEnd = Math.min(m, i + 1 + sideRadius);
        const beforeCount = i - beforeStart;
        const afterCount = afterEnd - (i + 1);
        const before = [];
        for (let k = beforeStart; k < i; k++) before.push(shares[k]);
        const after = [];
        for (let k = i + 1; k < afterEnd; k++) after.push(shares[k]);
        const medBefore = lowerMedian(before);
        const medAfter = lowerMedian(after);
        baseline = Math.max(medBefore, medAfter);
        surroundMed = lowerMedian([...before, ...after]);
        delta = shares[i] - baseline;

        // Only evaluate per-pixel flanking brightness drop when frame-level share spiked enough.
        if (delta >= cfg.minSpikeFrac) {
          const minBeforeHits = Math.ceil(beforeCount / 2);
          const minAfterHits = Math.ceil(afterCount / 2);
          const curBlack = st.nearBlackMask;
          const dropped = [];
          for (let p = 0; p < totalPixels; p++) {
            if (!curBlack[p]) continue;
            let bHits = 0;
            for (let k = beforeStart; k < i; k++) bHits += stats[k].brightMask[p];
            if (bHits < minBeforeHits) continue;
            let aHits = 0;
            for (let k = i + 1; k < afterEnd; k++) aHits += stats[k].brightMask[p];
            if (aHits >= minAfterHits) dropped.push(p);
          }
          suddenBlackShare = dropped.length / totalPixels;
          lost.set(i, dropped);
          if (suddenBlackShare > maxSuddenBlack) maxSuddenBlack = suddenBlackShare;
          if (suddenBlackShare >= cfg.minSpikeFrac && delta > maxDelta) maxDelta = delta;
        }
      }

      if (st.invalidPixelCount > 0) {
        invalidFrameCount++;
        flagged.push({
          at: i,
          kind: "invalid_pixels",
          time_sec: round(frame.time, 3),
          frame_index: Number.isInteger(frame.index) ? frame.index : null,
          burst_index: bIdx,
          near_black_share: round(shares[i], 4),
          baseline_median: baseline !== null ? round(baseline, 4) : null,
          surround_median: surroundMed !== null ? round(surroundMed, 4) : null,
          delta: round(Math.max(0, delta), 4),
          sudden_black_share: round(suddenBlackShare, 4),
          invalid_pixel_count: st.invalidPixelCount,
          invalid_pixel_frac: round(st.invalidPixelFrac, 6),
        });
      } else if (isInterior && delta >= cfg.minSpikeFrac && suddenBlackShare >= cfg.minSpikeFrac) {
        blackPatchFrameCount++;
        flagged.push({
          at: i,
          kind: "black_patch",
          time_sec: round(frame.time, 3),
          frame_index: Number.isInteger(frame.index) ? frame.index : null,
          burst_index: bIdx,
          near_black_share: round(shares[i], 4),
          baseline_median: round(baseline, 4),
          surround_median: round(surroundMed, 4),
          delta: round(delta, 4),
          sudden_black_share: round(suddenBlackShare, 4),
          invalid_pixel_count: 0,
          invalid_pixel_frac: 0,
        });
      }
    }

    // The pixels that no two hits explain fail the frame when they alone would be a patch. The report then tells of the most common run among them.
    const masks = stats.map((st) => st.nearBlackMask), judge = (run) => ({ run, verdict: judgeRun(run, frames, hits, sampleFps) });
    const seen = new Set();
    for (const { at, ...anomaly } of flagged) {
      const invalid = anomaly.kind === "invalid_pixels", judged = invalid ? [judge({ first: at, last: at })] : darkRuns(lost.get(at), at, masks).map(judge);
      const unexplained = judged.filter((j) => !j.verdict.excused), share = unexplained.reduce((sum, j) => sum + j.run.pixels, 0) / totalPixels;
      const { run, verdict: found } = invalid ? judged[0] : share >= cfg.minSpikeFrac ? unexplained[0] : judged.find((j) => j.verdict.excused);
      const verdict = { ...found, ...(invalid ? { excused: false, reason: "invalid_pixels" } : { unexplained_share: round(share, 4) }) };
      const key = `${run.first} ${run.last} ${verdict.excused}`;
      if (!seen.has(key)) { seen.add(key); runs[verdict.excused ? "excused" : "unexcused"]++; }
      anomalies.push({ ...anomaly, ...verdict });
    }
  }

  const pixelFormat = sawFloat && sawByte ? "mixed" : sawFloat ? "float" : sawByte ? "rgba8" : "unknown";
  const invalidCheckMode = sawFloat
    ? "direct_non_finite"
    : sawByte
      ? "unavailable_rgba8_black_patch_only"
      : "not_run";

  const inOrder = (list) => list.sort((a, b) => a.time_sec - b.time_sec || a.burst_index - b.burst_index);
  // Decided from every frame, not from those that fit into the report. Of these most are ones that fail, and some of each kind are kept.
  const unexcused = inOrder(anomalies.filter((a) => !a.excused)), excused = inOrder(anomalies.filter((a) => a.excused));

  const kept = Math.min(excused.length, Math.ceil(cfg.maxReportedAnomalies / 5));

  if (anomalies.length > 0) {
    const reason = !unexcused.length ? `dark_between_drum_hits_${excused.length}` : invalidFrameCount > 0 && blackPatchFrameCount > 0
      ? `invalid_pixels_and_black_patch_detected_${anomalies.length}`
      : invalidFrameCount > 0
        ? `invalid_pixels_detected_${invalidFrameCount}`
        : `black_patch_detected_${blackPatchFrameCount}`;
    return {
      decision: unexcused.length ? "fail" : "warn",
      reason,
      bursts_scanned: bursts.length,
      frames_scanned: totalFrames,
      interior_frames_checked: interiorChecked,
      ...baseMeta(pixelFormat, invalidCheckMode),
      max_delta: round(maxDelta, 4),
      max_sudden_black_share: round(maxSuddenBlack, 4),
      max_near_black_share: round(maxShare, 4),
      invalid_pixel_frames: invalidFrameCount,
      black_patch_frames: blackPatchFrameCount,
      total_anomalies: anomalies.length,
      excused_frames: excused.length,
      unexcused_frames: unexcused.length,
      runs,
      anomalies: inOrder([...unexcused.slice(0, cfg.maxReportedAnomalies - kept), ...excused].slice(0, cfg.maxReportedAnomalies)),
    };
  }

  if (interiorChecked === 0) {
    return {
      decision: "insufficient_frames",
      reason: totalFrames === 0 ? "no_frames" : `too_few_consecutive_frames_${totalFrames}`,
      bursts_scanned: bursts.length,
      frames_scanned: totalFrames,
      interior_frames_checked: 0,
      ...baseMeta(pixelFormat, invalidCheckMode),
      max_delta: 0,
      max_sudden_black_share: 0,
      max_near_black_share: round(maxShare, 4),
      invalid_pixel_frames: 0,
      black_patch_frames: 0,
      total_anomalies: 0,
      excused_frames: 0,
      unexcused_frames: 0,
      runs: { excused: 0, unexcused: 0 },
      anomalies: [],
    };
  }

  return {
    decision: "clear",
    reason: "no_black_patches",
    bursts_scanned: bursts.length,
    frames_scanned: totalFrames,
    interior_frames_checked: interiorChecked,
    ...baseMeta(pixelFormat, invalidCheckMode),
    max_delta: round(maxDelta, 4),
    max_sudden_black_share: round(maxSuddenBlack, 4),
    max_near_black_share: round(maxShare, 4),
    invalid_pixel_frames: 0,
    black_patch_frames: 0,
    total_anomalies: 0,
    excused_frames: 0,
    unexcused_frames: 0,
    runs: { excused: 0, unexcused: 0 },
    anomalies: [],
  };
}
