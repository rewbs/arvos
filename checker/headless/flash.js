/**
 * Detects coherent local flashing (area brightness pulsing > 3 flashes/s) in rendered instrument
 * frames while ignoring moving fine grain, steady pictures, and single hard cuts.
 *
 * Notice: figures come from our own screen and are NOT a certified photosensitivity test
 * (`certified_photosensitivity_test: false`).
 *
 * Pure ES module (no DOM or Node dependencies) so both `headless/check.html` and unit tests
 * can import it directly.
 */

export const FLASH_DEFAULTS = {
  /** Canonical coarse cell grid (`48x27` = 40x40 px cells at 1920x1080, 2x2 px at 96x54). */
  gridW: 48,
  gridH: 27,
  /** Coherent patch size in cells (`4x4` = 160x160 px at 1920x1080, ~1.23% of frame). */
  patchCells: 4,
  /** Regional window size in cells (`10x10` = 400x400 px at 1920x1080, ~7.72% of frame). */
  windowCells: 10,
  /** Stride in cells for overlapping 400x400-equivalent regional windows. */
  windowStride: 2,
  /** Minimum WCAG 2.3.1 relative-luminance opposing swing (`0..1`) to count a transition. */
  minSwing: 0.10,
  /** Coherent net-direction threshold for a `4x4` patch (fraction of patch cells swinging together). */
  patchNetShare: 0.70,
  /** Coherent net-direction threshold for a `10x10` window (fraction of window cells swinging together). */
  windowNetShare: 0.25,
  /** Maximum permitted flashes/sec before warning (strictly `> 3.0` flashes/s warns). */
  maxFlashesPerSec: 3.0,
  /** Minimum sampling rate (Hz) needed to resolve > 3 Hz flashing without Nyquist aliasing. */
  minSampleHz: 8.0,
  /** Minimum clip span (seconds) required for a meaningful local flash measurement. */
  minSpanSec: 0.5,
  /** Maximum gap (seconds) between adjacent flagged 1-second windows merged into one event. */
  mergeGapSec: 0.5,
};

const round = (x, digits = 3) => Number(x.toFixed(digits));

export const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * Downsample each RGBA frame to a `(gh, gw)` grid of WCAG 2.3.1 linear relative luminance in `[0, 1]`.
 */
function buildRelativeLuminanceGrid(frames, width, height, gw, gh) {
  const n = frames.length;
  const nCells = gw * gh;
  const grid = new Float32Array(n * nCells);

  const colOf = new Uint16Array(width);
  for (let x = 0; x < width; x++) colOf[x] = Math.min(gw - 1, Math.floor((x * gw) / width));
  const rowOf = new Uint16Array(height);
  for (let y = 0; y < height; y++) rowOf[y] = Math.min(gh - 1, Math.floor((y * gh) / height));

  const cellCounts = new Uint32Array(nCells);
  for (let y = 0; y < height; y++) {
    const rowBase = rowOf[y] * gw;
    for (let x = 0; x < width; x++) cellCounts[rowBase + colOf[x]]++;
  }
  const invCounts = new Float32Array(nCells);
  for (let c = 0; c < nCells; c++) invCounts[c] = cellCounts[c] > 0 ? 1 / cellCounts[c] : 0;

  const sums = new Float32Array(nCells);
  for (let f = 0; f < n; f++) {
    sums.fill(0);
    const px = frames[f].pixels;
    let o = 0;
    for (let y = 0; y < height; y++) {
      const rowBase = rowOf[y] * gw;
      for (let x = 0; x < width; x++) {
        const lum = 0.2126 * SRGB_TO_LINEAR[px[o]]
          + 0.7152 * SRGB_TO_LINEAR[px[o + 1]]
          + 0.0722 * SRGB_TO_LINEAR[px[o + 2]];
        sums[rowBase + colOf[x]] += lum;
        o += 4;
      }
    }
    const base = f * nCells;
    for (let c = 0; c < nCells; c++) grid[base + c] = sums[c] * invCounts[c];
  }
  return grid;
}

/**
 * Signed zigzag opposing-swing detector for `nSeries` parallel sequences stored as `[t * nSeries + s]`.
 * Emits `+1` on a brightening reversal `>= thresh` and `-1` on a darkening reversal `>= thresh`.
 */
function detectSignedSwings(values, nFrames, nSeries, thresh, strictGreater = false) {
  const trend = new Int8Array(nSeries);
  const lo = new Float32Array(nSeries);
  const hi = new Float32Array(nSeries);
  const extreme = new Float32Array(nSeries);
  const signed = new Int8Array(nFrames * nSeries);

  for (let s = 0; s < nSeries; s++) {
    const v0 = values[s];
    lo[s] = v0;
    hi[s] = v0;
    extreme[s] = v0;
  }

  for (let t = 1; t < nFrames; t++) {
    const off = t * nSeries;
    for (let s = 0; s < nSeries; s++) {
      const v = values[off + s];
      const tr = trend[s];
      if (tr === 0) {
        if (v < lo[s]) lo[s] = v;
        if (v > hi[s]) hi[s] = v;
        const up = strictGreater ? (v - lo[s]) > thresh : (v - lo[s]) >= thresh;
        const dn = !up && (strictGreater ? (hi[s] - v) > thresh : (hi[s] - v) >= thresh);
        if (up) {
          trend[s] = 1;
          extreme[s] = v;
          signed[off + s] = 1;
        } else if (dn) {
          trend[s] = -1;
          extreme[s] = v;
          signed[off + s] = -1;
        }
      } else {
        if ((v - extreme[s]) * tr > 0) {
          extreme[s] = v;
        } else {
          const rev = strictGreater ? (extreme[s] - v) * tr > thresh : (extreme[s] - v) * tr >= thresh;
          if (rev) {
            const nextTr = -tr;
            trend[s] = nextTr;
            extreme[s] = v;
            signed[off + s] = nextTr;
          }
        }
      }
    }
  }
  return signed;
}

/** Build `(nFrames + 1) x nSeries` prefix sum of `Math.abs(signed[t, s])`. */
function buildAbsPrefix(signed, nFrames, nSeries) {
  const prefix = new Int32Array((nFrames + 1) * nSeries);
  for (let t = 0; t < nFrames; t++) {
    const sOff = t * nSeries;
    const prevOff = t * nSeries;
    const nextOff = (t + 1) * nSeries;
    for (let s = 0; s < nSeries; s++) {
      prefix[nextOff + s] = prefix[prevOff + s] + (signed[sOff + s] !== 0 ? 1 : 0);
    }
  }
  return prefix;
}

/** Enumerate overlapping window/patch top-left coordinates along one axis. */
function axisStarts(length, size, stride) {
  if (size >= length) return [0];
  const starts = [];
  for (let i = 0; i <= length - size; i += stride) starts.push(i);
  if (starts[starts.length - 1] !== length - size) starts.push(length - size);
  return starts;
}

/**
 * Build a unified scan timestamp schedule at `effFlashHz` (`lensHz * stride`) whose subsampled
 * lens indices land on the exact original `lensHz` mid-step timestamps (`scanFrom + (n + 0.5) / lensHz`).
 */
export function buildUnifiedScanSchedule(scanFrom, scanTo, lensHz = 10, flashHz = 20) {
  const effLensHz = Math.max(1, lensHz);
  const stride = Math.max(1, Math.round(Math.max(effLensHz, flashHz) / effLensHz));
  const effFlashHz = effLensHz * stride;
  const stepSec = 1 / effFlashHz;
  const lensOffsetIndex = stride % 2 === 0 ? stride / 2 : (stride - 1) / 2;
  const firstOffsetSec = stride % 2 === 0 ? 0 : stepSec * 0.5;
  const times = [];
  for (let i = 0; ; i++) {
    const t = scanFrom + firstOffsetSec + i * stepSec;
    if (t >= scanTo - 1e-9) break;
    times.push(t);
  }
  return { effLensHz, effFlashHz, stride, lensOffsetIndex, times };
}

/**
 * Analyze uniformly sampled RGBA frames for coherent local flashing (`> 3` flashes/s).
 *
 * Uses two complementary coherent spatial scales over a canonical `48x27` (`40x40` px @ 1080p)
 * WCAG 2.3.1 relative-luminance cell grid:
 *  1. Patch scale (`4x4` cells = `160x160` px @ 1080p, stride 1): requires BOTH patch mean
 *     relative-luminance opposing swings (`>= 0.10`) AND coherent net signed cell direction
 *     (`> 50%` of patch cells swinging together) to exceed `3` flashes/s.
 *  2. Window scale (`10x10` cells = `400x400` px @ 1080p, stride 5): tracks cumulative net signed
 *     cell direction (`> 25%` of window cells brightening/darkening together) exceeding `3` flashes/s.
 *
 * Because moving fine grain and sparkle produce balanced `+1` and `-1` cell transitions whose net
 * sum and patch spatial mean stay near zero, they do not trigger either scale.
 *
 * `onWindow`, if given, is called for every one-second window, also below the limit, with its `from_sec` and `to_sec`, the `rate_hz` of
 * its fastest place, and `area_frac`, the share of the frame that flashes above the limit, with `flash_from_sec` and `flash_to_sec` when that
 * is not 0. The report stays the same.
 */
export function detectLocalFlashes(frames, { width, height, sampleHz, onWindow, ...overrides }) {
  const cfg = { ...FLASH_DEFAULTS, ...overrides };
  const n = frames?.length ?? 0;
  const gw = Math.max(1, Math.min(cfg.gridW, width || cfg.gridW));
  const gh = Math.max(1, Math.min(cfg.gridH, height || cfg.gridH));

  if (!n || n < 4 || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return {
      decision: "insufficient_frames",
      reason: !n ? "no_frames" : `too_few_frames_${n}`,
      certified_photosensitivity_test: false,
      frames_scanned: n,
      sample_hz: Number.isFinite(sampleHz) ? round(sampleHz, 2) : 0,
      grid: [gw, gh],
      max_rate_hz: 0,
      max_area_frac: 0,
      events: [],
    };
  }

  const spanSec = Math.max(0, frames[n - 1].time - frames[0].time);
  const inferredHz = spanSec > 0 ? (n - 1) / spanSec : 0;
  const effHz = Number.isFinite(sampleHz) && sampleHz > 0 ? sampleHz : inferredHz;
  if (spanSec < cfg.minSpanSec || effHz < cfg.minSampleHz) {
    return {
      decision: "insufficient_frames",
      reason: spanSec < cfg.minSpanSec
        ? `span_too_short_${round(spanSec, 2)}s`
        : `sample_rate_too_low_${round(effHz, 2)}hz`,
      certified_photosensitivity_test: false,
      frames_scanned: n,
      sample_hz: round(effHz, 2),
      grid: [gw, gh],
      max_rate_hz: 0,
      max_area_frac: 0,
      events: [],
    };
  }

  const nCells = gw * gh;
  const grid = buildRelativeLuminanceGrid(frames, width, height, gw, gh);
  const cellSigned = detectSignedSwings(grid, n, nCells, cfg.minSwing, false);
  const cellAbsPrefix = buildAbsPrefix(cellSigned, n, nCells);

  // Patch scale: 4x4 cells (160x160 px @ 1080p), stride 1 via per-frame 2D integral images.
  const ps = Math.max(1, Math.min(cfg.patchCells, gw, gh));
  const pRows = gh - ps + 1;
  const pCols = gw - ps + 1;
  const nPatches = pRows * pCols;
  const invPatchArea = 1 / (ps * ps);

  // Window scale: 10x10 cells (400x400 px @ 1080p), overlapping stride 5.
  const wsH = Math.max(1, Math.min(cfg.windowCells, gh));
  const wsW = Math.max(1, Math.min(cfg.windowCells, gw));
  const winYs = axisStarts(gh, wsH, Math.max(1, Math.min(cfg.windowStride, wsH)));
  const winXs = axisStarts(gw, wsW, Math.max(1, Math.min(cfg.windowStride, wsW)));
  const nWins = winYs.length * winXs.length;
  const invWinArea = 1 / (wsH * wsW);

  const patchMeans = new Float32Array(n * nPatches);
  const patchCumNet = new Float32Array(n * nPatches);
  const winCumNet = new Float32Array(n * nWins);

  const lumInteg = new Float32Array((gh + 1) * (gw + 1));
  const sigInteg = new Int32Array((gh + 1) * (gw + 1));
  const integW = gw + 1;

  for (let t = 0; t < n; t++) {
    lumInteg.fill(0);
    sigInteg.fill(0);
    const fOff = t * nCells;
    for (let r = 0; r < gh; r++) {
      const rOff = fOff + r * gw;
      const iCur = (r + 1) * integW;
      const iPrev = r * integW;
      let rowLum = 0;
      let rowSig = 0;
      for (let c = 0; c < gw; c++) {
        rowLum += grid[rOff + c];
        rowSig += cellSigned[rOff + c];
        lumInteg[iCur + c + 1] = lumInteg[iPrev + c + 1] + rowLum;
        sigInteg[iCur + c + 1] = sigInteg[iPrev + c + 1] + rowSig;
      }
    }

    const pOff = t * nPatches;
    const pPrev = (t - 1) * nPatches;
    let pIdx = 0;
    for (let r = 0; r < pRows; r++) {
      const r0 = r * integW;
      const r1 = (r + ps) * integW;
      for (let c = 0; c < pCols; c++) {
        const c0 = c;
        const c1 = c + ps;
        const sumLum = lumInteg[r1 + c1] - lumInteg[r0 + c1] - lumInteg[r1 + c0] + lumInteg[r0 + c0];
        const sumSig = sigInteg[r1 + c1] - sigInteg[r0 + c1] - sigInteg[r1 + c0] + sigInteg[r0 + c0];
        patchMeans[pOff + pIdx] = sumLum * invPatchArea;
        const netStep = sumSig * invPatchArea;
        patchCumNet[pOff + pIdx] = t > 0 ? patchCumNet[pPrev + pIdx] + netStep : netStep;
        pIdx++;
      }
    }

    const wOff = t * nWins;
    const wPrev = (t - 1) * nWins;
    let wIdx = 0;
    for (const r of winYs) {
      const r0 = r * integW;
      const r1 = (r + wsH) * integW;
      for (const c of winXs) {
        const c0 = c;
        const c1 = c + wsW;
        const sumSig = sigInteg[r1 + c1] - sigInteg[r0 + c1] - sigInteg[r1 + c0] + sigInteg[r0 + c0];
        const netStep = sumSig * invWinArea;
        winCumNet[wOff + wIdx] = t > 0 ? winCumNet[wPrev + wIdx] + netStep : netStep;
        wIdx++;
      }
    }
  }

  const patchMeanSwings = detectSignedSwings(patchMeans, n, nPatches, cfg.minSwing, false);
  const patchNetSwings = detectSignedSwings(patchCumNet, n, nPatches, cfg.patchNetShare, true);
  const winNetSwings = detectSignedSwings(winCumNet, n, nWins, cfg.windowNetShare, true);

  const patchMeanPrefix = buildAbsPrefix(patchMeanSwings, n, nPatches);
  const patchNetPrefix = buildAbsPrefix(patchNetSwings, n, nPatches);
  const winNetPrefix = buildAbsPrefix(winNetSwings, n, nWins);

  // Evaluate every 1-second sliding window (or the full sampled clip when span < 1 s).
  // `signed[t]` encodes the transition from frame `t - 1` to frame `t`, so a window of `winSteps`
  // frame-to-frame steps `[frames[start].time, frames[end].time]` strictly contains the `winSteps`
  // transition slots `t in [start + 1, end]` (`prefix[end + 1] - prefix[start + 1]`).
  const winSteps = Math.max(2, Math.round(effHz));
  const subSecondClip = n <= winSteps;
  const endStart = subSecondClip ? n - 1 : winSteps;
  const rawWindows = [];
  let maxRateOverall = 0;

  const RATE_EPS = 1e-6;
  const warnLimit = cfg.maxFlashesPerSec + RATE_EPS;

  for (let end = endStart; end < n; end++) {
    const start = subSecondClip ? 0 : end - winSteps;
    const tStart = subSecondClip ? 0 : start + 1;
    const dt = subSecondClip
      ? Math.max(spanSec, n / effHz)
      : Math.max(1 / effHz, frames[end].time - frames[start].time);
    const pEndOff = (end + 1) * nPatches;
    const pStartOff = tStart * nPatches;
    const wEndOff = (end + 1) * nWins;
    const wStartOff = tStart * nWins;

    let bestRate = 0, fastest = 0;
    const triggeredPatches = [];
    for (let p = 0; p < nPatches; p++) {
      const mSwings = patchMeanPrefix[pEndOff + p] - patchMeanPrefix[pStartOff + p];
      const nSwings = patchNetPrefix[pEndOff + p] - patchNetPrefix[pStartOff + p];
      const rate = Math.floor(Math.min(mSwings, nSwings) / 2) / dt;
      if (rate > fastest) fastest = rate;
      if (rate > maxRateOverall) maxRateOverall = rate;
      if (rate > warnLimit) {
        triggeredPatches.push(p);
        if (rate > bestRate) bestRate = rate;
      }
    }

    const triggeredWins = [];
    for (let w = 0; w < nWins; w++) {
      const wSwings = winNetPrefix[wEndOff + w] - winNetPrefix[wStartOff + w];
      const rate = Math.floor(wSwings / 2) / dt;
      if (rate > fastest) fastest = rate;
      if (rate > maxRateOverall) maxRateOverall = rate;
      if (rate > warnLimit) {
        triggeredWins.push(w);
        if (rate > bestRate) bestRate = rate;
      }
    }

    const window = { from_sec: frames[start].time, to_sec: frames[end].time, rate_hz: fastest, area_frac: 0 };
    if (bestRate <= warnLimit) { onWindow?.(window); continue; }

    // Identify cells inside triggered coherent regions. Prefer cells individually exceeding
    // `maxFlashesPerSec`; if coherent regional flashing arises from alternating cell subsets
    // (each pulsing slower than the region as a whole), preserve the event using all cells inside
    // triggered regions that contributed opposing swings during this window.
    const inTriggered = new Uint8Array(nCells);
    for (const p of triggeredPatches) {
      const r0 = Math.floor(p / pCols);
      const c0 = p - r0 * pCols;
      for (let r = r0; r < r0 + ps; r++) {
        const ro = r * gw;
        for (let c = c0; c < c0 + ps; c++) inTriggered[ro + c] = 1;
      }
    }
    for (const w of triggeredWins) {
      const wy = winYs[Math.floor(w / winXs.length)];
      const wx = winXs[w % winXs.length];
      for (let r = wy; r < wy + wsH; r++) {
        const ro = r * gw;
        for (let c = wx; c < wx + wsW; c++) inTriggered[ro + c] = 1;
      }
    }

    const cEndOff = (end + 1) * nCells;
    const cStartOff = tStart * nCells;
    const minCellSwings = Math.floor(cfg.maxFlashesPerSec * 2 * dt) + 1;
    const activeCells = new Uint8Array(nCells);
    let activeCount = 0;
    let minR = gh;
    let maxR = -1;
    let minC = gw;
    let maxC = -1;
    const markCell = (idx) => {
      activeCells[idx] = 1;
      activeCount++;
      const r = Math.floor(idx / gw);
      const c = idx - r * gw;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
    };
    for (let idx = 0; idx < nCells; idx++) {
      if (!inTriggered[idx]) continue;
      if (cellAbsPrefix[cEndOff + idx] - cellAbsPrefix[cStartOff + idx] >= minCellSwings) {
        markCell(idx);
      }
    }
    if (activeCount === 0) {
      for (let idx = 0; idx < nCells; idx++) {
        if (!inTriggered[idx]) continue;
        if (cellAbsPrefix[cEndOff + idx] - cellAbsPrefix[cStartOff + idx] >= 2) {
          markCell(idx);
        }
      }
    }
    if (activeCount === 0) {
      for (let idx = 0; idx < nCells; idx++) {
        if (inTriggered[idx]) markCell(idx);
      }
    }

    // Peak fraction of flashing cells inside any 10x10 (400x400 px equiv) window.
    let bestWinFrac = 0;
    for (const wy of winYs) {
      for (const wx of winXs) {
        let cnt = 0;
        for (let r = wy; r < wy + wsH; r++) {
          const ro = r * gw;
          for (let c = wx; c < wx + wsW; c++) cnt += activeCells[ro + c];
        }
        const frac = cnt * invWinArea;
        if (frac > bestWinFrac) bestWinFrac = frac;
      }
    }

    // Tighten event timestamps to the earliest and latest actual swing frame of active cells.
    let firstActiveT = tStart;
    let lastActiveT = end;
    for (let t = tStart; t <= end; t++) {
      const off = t * nCells;
      let hit = false;
      for (let idx = 0; idx < nCells; idx++) {
        if (activeCells[idx] && cellSigned[off + idx] !== 0) { hit = true; break; }
      }
      if (hit) { firstActiveT = t; break; }
    }
    for (let t = end; t >= tStart; t--) {
      const off = t * nCells;
      let hit = false;
      for (let idx = 0; idx < nCells; idx++) {
        if (activeCells[idx] && cellSigned[off + idx] !== 0) { hit = true; break; }
      }
      if (hit) { lastActiveT = t; break; }
    }

    onWindow?.({ ...window, area_frac: activeCount / nCells, flash_from_sec: frames[firstActiveT].time, flash_to_sec: frames[lastActiveT].time });
    rawWindows.push({
      start_sec: frames[firstActiveT].time,
      end_sec: frames[lastActiveT].time,
      peak_sec: 0.5 * (frames[firstActiveT].time + frames[lastActiveT].time),
      rate_hz: bestRate,
      area_frac: activeCount / nCells,
      window_area_frac: bestWinFrac,
      bbox: [minC / gw, minR / gh, (maxC + 1) / gw, (maxR + 1) / gh],
    });
  }

  // Merge overlapping/adjacent flagged windows into distinct warning intervals.
  const merged = [];
  for (const w of rawWindows) {
    const prev = merged[merged.length - 1];
    if (prev && w.start_sec <= prev.end_sec + cfg.mergeGapSec) {
      prev.end_sec = Math.max(prev.end_sec, w.end_sec);
      if (w.rate_hz > prev.rate_hz || (w.rate_hz === prev.rate_hz && w.area_frac > prev.area_frac)) {
        prev.rate_hz = w.rate_hz;
        prev.peak_sec = w.peak_sec;
      }
      if (w.area_frac > prev.area_frac) prev.area_frac = w.area_frac;
      if (w.window_area_frac > prev.window_area_frac) prev.window_area_frac = w.window_area_frac;
      prev.bbox = [
        Math.min(prev.bbox[0], w.bbox[0]),
        Math.min(prev.bbox[1], w.bbox[1]),
        Math.max(prev.bbox[2], w.bbox[2]),
        Math.max(prev.bbox[3], w.bbox[3]),
      ];
    } else {
      merged.push({ ...w, bbox: [...w.bbox] });
    }
  }

  const events = merged.map((e) => ({
    start_sec: round(e.start_sec, 2),
    end_sec: round(e.end_sec, 2),
    time_sec: round(e.peak_sec, 2),
    duration_sec: round(Math.max(1 / effHz, e.end_sec - e.start_sec), 2),
    rate_hz: round(e.rate_hz, 2),
    area_frac: round(e.area_frac, 4),
    window_area_frac: round(e.window_area_frac, 4),
    bbox: e.bbox.map((v) => round(v, 3)),
  }));

  const maxAreaFrac = events.reduce((m, e) => Math.max(m, e.area_frac), 0);
  const decision = events.length > 0 ? "warn" : "clear";
  const reason = events.length > 0
    ? `coherent_local_flashing_${events.length}`
    : "no_coherent_local_flashing";

  return {
    decision,
    reason,
    certified_photosensitivity_test: false,
    frames_scanned: n,
    sample_hz: round(effHz, 2),
    grid: [gw, gh],
    max_rate_hz: round(maxRateOverall, 2),
    max_area_frac: round(maxAreaFrac, 4),
    events,
  };
}
