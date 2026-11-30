import React from "react";
import "../styles/hybrid-ui.css";
import { SUMMARY_STATES } from "../ai/services/summaryMachine.js";
import { POLICIES } from "../ai/services/policy.js";

/**
 * Progress while a summary is being made. `state` is the summary state machine's state.
 * Shows a real percentage only when the browser reports download progress; otherwise it says so
 * plainly instead of inventing one. The "on this device" line is only shown for the local-only policy,
 * where it is certain.
 */
export default function ModelProgress({ state, policy }) {
  const running = state?.status === SUMMARY_STATES.INITIALISING || state?.status === SUMMARY_STATES.GENERATING;
  if (!running) return null;

  const pct = typeof state.progress === "number" ? Math.round(state.progress * 100) : null;
  const generating = state.status === SUMMARY_STATES.GENERATING;
  const chunk = state.chunk && state.chunk.total > 1 ? `Analysing part ${state.chunk.index} of ${state.chunk.total}` : null;

  let title;
  let detail;
  if (generating) {
    title = chunk ?? "Analysing the meeting…";
    detail = "Longer meetings take longer.";
  } else if (pct !== null) {
    title = `Getting the on-device model ready… ${pct}%`;
    detail = "The first time, Chrome downloads the model. This happens once and it stays on your device.";
  } else {
    title = "Getting ready…";
    detail = "The first time on-device analysis runs, Chrome may need to download its model. That can take a few minutes.";
  }

  return (
    <div className="hu-progress" role="status" aria-live="polite" aria-busy="true">
      <div className="hu-progress-title">{title}</div>
      {!generating && pct !== null ? (
        <div className="hu-bar" role="progressbar" aria-label="Model download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="hu-bar-fill" style={{ width: `${pct}%` }} />
        </div>
      ) : (
        <div className="hu-bar hu-bar--indeterminate" aria-hidden="true"><div className="hu-bar-fill" /></div>
      )}
      <p className="hu-note">{detail}{policy === POLICIES.LOCAL_ONLY ? " Running on this device." : ""}</p>
    </div>
  );
}
