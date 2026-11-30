import React, { useId } from "react";
import "../styles/hybrid-ui.css";

/**
 * Marks a meeting confidential. Presentational: `onChange(next)` does the work and the parent owns the
 * state. The wording is plain about what the setting does not do: the transcript is still stored on
 * Hoovik's server. `storedOnServer={false}` is for the public demo page, which saves nothing.
 */
export default function ConfidentialToggle({ confidential, onChange, busy = false, error = null, storedOnServer = true }) {
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className={`hu-conf${confidential ? " hu-conf--on" : ""}`}>
      <label className="hu-conf-row" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={!!confidential}
          disabled={busy}
          aria-describedby={descId}
          onChange={(e) => onChange?.(e.target.checked)}
        />
        <span className="hu-conf-title">Confidential meeting</span>
        {confidential && <span className="hu-badge hu-badge--lock"><span aria-hidden="true" className="hu-glyph">●</span>On</span>}
      </label>
      <p id={descId} className="hu-note">
        Turns off cloud analysis and Ask-this-meeting for this meeting, so analysis can only run on this device.{" "}
        {storedOnServer ? "The transcript itself is still stored on Hoovik’s server." : "This demo page does not save your transcript or summary."}
      </p>
      {error && <p className="hu-error" role="alert">{error}</p>}
    </div>
  );
}
