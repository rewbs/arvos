/** The parts of a cue that say how long it may show and what its times rest on, as `lyrics_import.py` writes them. */

const floor3 = (v) => Math.floor(v * 1000 + 1e-6) / 1000;

/**
 * `display_end_sec`: when the exit fade has to be over, so it never runs into a passage without captions. Rounded down
 * for that reason. `authoredEnd`: the end the cue was given; the cutoff goes once somebody moved the cue to end after it.
 */
export function cueDisplayEnd(cue, authoredEnd) {
  const cutoff = typeof cue.display_end_sec === "number" ? cue.display_end_sec : NaN;
  return Number.isFinite(cutoff) && authoredEnd <= cutoff + 0.0015 ? { display_end_sec: floor3(cutoff) } : {};
}

/** The times of a cue after rounding, a shortest time or a repair, held to the cutoff if it has one. */
export function holdToCutoff(cue, start_sec, end_sec) {
  const { display_end_sec: cutoff } = cueDisplayEnd(cue, cue.start_sec);
  if (!(cutoff >= 0.001)) return { start_sec, end_sec };
  // Rounding can put the start of a very short cue on the cutoff or after it; the cue still needs a duration.
  return { start_sec: Math.min(start_sec, Math.round(cutoff * 1000 - 1) / 1000), end_sec: Math.min(end_sec, cutoff) };
}

/** `phrase_timing`: a reviewed line whose words nobody timed. It shows as one unit, without a running highlight. */
export function cuePhraseTiming(cue) {
  const from = cue.phrase_timing;
  if (!from || typeof from !== "object" || typeof from.provenance !== "string" || !from.provenance.trim()) return {};
  const rows = from.raw_row_range;
  return { phrase_timing: { provenance: from.provenance.trim(),
    ...(Array.isArray(rows) && rows.length === 2 && rows.every((n) => Number.isInteger(n) && n >= 0) ? { raw_row_range: [...rows] } : {}),
    ...(typeof from.evidence_method === "string" && from.evidence_method.trim() ? { evidence_method: from.evidence_method.trim() } : {}) } };
}

/** After an edit of its words or times a phrase still has no word times, but the review no longer vouches for it. */
export function editedPhraseTiming(before, after) {
  const same = ["text", "start_sec", "end_sec"].every((k) => before[k] === after[k]);
  return before.phrase_timing && after.phrase_timing && !same ? { phrase_timing: { provenance: "edited_in_editor" } } : {};
}

/** What an edit did to cutoffs and reviewed phrases, as reason codes for the debug log. */
export function timingDecisions(before = [], after = []) {
  const old = new Map(before.map((c) => [c.id, c])), found = [];
  for (const cue of after) {
    const was = old.get(cue.id), add = (reason) => found.push({ cue_id: cue.id, reason, end_sec: cue.end_sec });
    if (!was) continue;
    if (was.phrase_timing && was.phrase_timing.provenance !== cue.phrase_timing?.provenance) add("phrase_review_no_longer_valid");
    if (was.display_end_sec === undefined) continue;
    if (cue.display_end_sec === undefined) add("display_cutoff_dropped_cue_ends_later");
    else if (cue.end_sec !== was.end_sec && cue.end_sec === cue.display_end_sec) add("end_held_to_display_cutoff");
  }
  return found;
}
