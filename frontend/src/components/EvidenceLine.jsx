import React from "react";
import "../styles/hybrid-ui.css";
import { isEvidence, EVIDENCE_STATUS, MATCH } from "../ai/services/evidence.js";
import { resolveEvidenceTarget } from "../ai/services/evidenceJump.js";
import { formatTime } from "../ai/services/prepare.js";

/**
 * The quote and source line under a decision or action item.
 *
 * "Found in the transcript" is all a verified block claims: the words occur there, said by this person at
 * this time. It does not say the line proves the item, so the wording never does.
 *
 *   item       the decision or action item (reads `quote` and `evidence`)
 *   segments   the transcript the viewer shows; with `onJump`, lets the line be opened in the transcript
 *   onJump     called with { first, last, start, speaker } when the person asks to see the line.
 *              Without it (the public demo has no transcript tab) the source is shown as text only.
 *
 * Summaries made before evidence existed carry no block: their quote, if any, shows exactly as before.
 */
export default function EvidenceLine({ item, segments, onJump }) {
  const evidence = isEvidence(item?.evidence) ? item.evidence : null;
  const quote = typeof item?.quote === "string" && item.quote ? item.quote : null;

  if (!evidence) return quote ? <q className="hu-quote">{quote}</q> : null;

  if (evidence.status === EVIDENCE_STATUS.UNVERIFIED) {
    return <p className="hu-evidence-none">No matching line found in the transcript.</p>;
  }

  const time = formatTime(evidence.start);
  const target = onJump ? resolveEvidenceTarget(evidence, segments) : null;
  const closest = evidence.match === MATCH.FUZZY;

  return (
    <div className="hu-evidence">
      {quote && <q className="hu-quote">{quote}</q>}
      <div className="hu-evidence-meta">
        <span>{closest ? "Closest matching line" : "Found in the transcript"}</span>
        <span aria-hidden="true">·</span>
        <span>{evidence.speaker}</span>
        <span aria-hidden="true">·</span>
        <span>{time}</span>
        {target && (
          <button
            type="button"
            className="hu-jump"
            aria-label={`Show the line at ${time} by ${evidence.speaker} in the transcript`}
            onClick={() => onJump(target)}
          >
            Show in transcript
          </button>
        )}
      </div>
    </div>
  );
}
