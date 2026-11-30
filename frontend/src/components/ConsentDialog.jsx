import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import "../styles/hybrid-ui.css";
import RedactionPreview from "./RedactionPreview.jsx";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const REASONS = {
  "local-unavailable": "The on-device model is not available here, so this meeting cannot be analysed on this device.",
  "too-long": "This meeting is too long for the on-device model.",
};

/**
 * The one place a person approves a cloud run. Shows exactly what would leave the device (the redaction
 * preview) and offers "Send this once". Keeping the transcript on the device is the default focus.
 *
 *   open       whether the dialog is shown
 *   preview    from buildCloudPreview / useHybridSummary().cloudPreview. If it is missing, nothing can be
 *              sent from here: only the "keep on this device" action is offered.
 *   reason     "local-unavailable" | "too-long"
 *   onApprove  explicit approval of a single cloud run
 *   onDecline  keep it on this device (also Escape)
 *   title, reasons  optional wording for other uses (the default is the summary wording)
 *
 * Accessible modal: labelled and described, focus moves in and is trapped, Escape declines (and does not
 * reach the transcript viewer behind it), and focus returns to where it was.
 */
export default function ConsentDialog({ open, preview, reason = "local-unavailable", onApprove, onDecline, title = "Send this transcript to the cloud?", reasons = REASONS }) {
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const dialogRef = useRef(null);
  const declineRef = useRef(null);
  const canSend = !!preview && Array.isArray(preview.rows);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    declineRef.current?.focus();
    return () => {
      if (previous && typeof previous.focus === "function" && document.contains(previous)) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      onDecline?.();
      return;
    }
    if (e.key !== "Tab") return;
    const nodes = [...(dialogRef.current?.querySelectorAll(FOCUSABLE) ?? [])];
    if (nodes.length === 0) {
      e.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className="hu-backdrop">
      <div
        ref={dialogRef}
        className="hu-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="hu-dialog-title">{title}</h2>
        <p id={descId} className="hu-dialog-text">
          {reasons[reason] ?? reasons["local-unavailable"] ?? REASONS["local-unavailable"]}{" "}
          {canSend
            ? "If you approve, only the text in the right-hand column below is sent, once, to Google’s Gemini service. Your original stays on this device."
            : "A redacted copy could not be prepared, so nothing can be sent."}
        </p>

        <div className="hu-dialog-body">{canSend && <RedactionPreview preview={preview} />}</div>

        <div className="hu-dialog-actions">
          <button ref={declineRef} type="button" className="hu-btn hu-btn--quiet" onClick={() => onDecline?.()}>
            Keep on this device
          </button>
          {canSend && (
            <button type="button" className="hu-btn hu-btn--warn" onClick={() => onApprove?.()}>
              Send this once
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
