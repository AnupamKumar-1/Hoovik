// Where in the transcript an evidence block points, for the "show me this line" control. Pure.
//
// An evidence block (see evidence.js) stores `segment`, the position in the array the transcript view was
// given, plus the time and speaker of the matched line. A summary can be opened later against a transcript
// that has since changed, so the stored position is trusted only while the segment there still has the
// stored speaker and start time. If it does not, the transcript is searched for a line with that speaker and
// time; if none is found there is nothing to jump to and the control is simply not offered.

import { isEvidence, EVIDENCE_STATUS } from "./evidence.js";

const START_TOLERANCE_SEC = 1; // the stored time is rounded to a tenth; leave room for normalisation
const SCAN_TOLERANCE_SEC = 0.5;

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const hasText = (seg) => !!seg && typeof seg === "object" && typeof seg.text === "string" && seg.text.trim() !== "";

// Stored speakers are capped, so a long label matches on its stored prefix.
function sameSpeaker(seg, stored) {
  const a = squash(seg?.speaker) || "unknown";
  const b = squash(stored) || "unknown";
  return a === b || (b.length >= 2 && a.startsWith(b)) || (a.length >= 2 && b.startsWith(a));
}

const startOf = (seg) => (typeof seg?.start === "number" && Number.isFinite(seg.start) ? seg.start : null);

function plausible(seg, evidence, tolerance) {
  if (!hasText(seg) || !sameSpeaker(seg, evidence.speaker)) return false;
  const start = startOf(seg);
  return start === null || Math.abs(start - evidence.start) <= tolerance;
}

/**
 * The run of transcript segments an evidence block refers to.
 * Returns { first, last, start, speaker } (positions in `segments`, inclusive) or null when the block is not
 * a verified one, or the transcript no longer has that line.
 */
export function resolveEvidenceTarget(evidence, segments) {
  if (!isEvidence(evidence) || evidence.status !== EVIDENCE_STATUS.VERIFIED) return null;
  if (!Array.isArray(segments) || !segments.length) return null;

  let first = -1;
  if (evidence.segment < segments.length && plausible(segments[evidence.segment], evidence, START_TOLERANCE_SEC)) {
    first = evidence.segment;
  } else {
    first = segments.findIndex((s) => plausible(s, evidence, SCAN_TOLERANCE_SEC) && startOf(s) !== null);
  }
  if (first < 0) return null;

  // The quote covered `span` segments that have text (empty ones are dropped before matching) of one speaker.
  let last = first;
  let counted = 1;
  for (let i = first + 1; i < segments.length && counted < evidence.span; i++) {
    const seg = segments[i];
    if (!hasText(seg)) continue;
    if (!sameSpeaker(seg, evidence.speaker)) break;
    last = i;
    counted += 1;
  }
  return { first, last, start: evidence.start, speaker: evidence.speaker };
}
