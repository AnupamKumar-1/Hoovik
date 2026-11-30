import React, { useId, useState } from "react";
import "../styles/demo.css";
import { SAMPLES } from "../ai/demo/samples.js";
import { PASTE_LIMITS, parseTranscript } from "../ai/demo/pasteParser.js";

/**
 * Where the demo transcript comes from: a sample or text the person pastes.
 *
 *   selectedId   id of the chosen sample, or null while pasted text is in use
 *   onSample(sample)       a sample was chosen
 *   onPasted({ segments, speakers, charCount, labelled })   pasted text was accepted
 *   disabled     locks everything while an analysis is running
 */
export default function TranscriptSource({ selectedId, onSample, onPasted, disabled = false }) {
  const name = useId();
  const areaId = useId();
  const errId = `${areaId}-err`;
  const [text, setText] = useState("");
  const [error, setError] = useState(null);

  const usePasted = () => {
    const r = parseTranscript(text);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setError(null);
    onPasted?.(r);
  };

  return (
    <section className="dm-card" id="dm-source" aria-labelledby="dm-source-title">
      <div className="dm-card-head">
        <div>
          <h2 id="dm-source-title" className="dm-h2">1. Pick a transcript</h2>
          <p className="dm-sub">Start with a sample, or paste your own below.</p>
        </div>
      </div>

      <fieldset className="hu-selector" disabled={disabled}>
        <legend className="hu-legend">Sample meetings (made up for this demo)</legend>
        <div className="dm-samples">
          {SAMPLES.map((s) => (
            <label key={s.id} className="dm-sample">
              <input type="radio" name={name} value={s.id} checked={selectedId === s.id} onChange={() => onSample?.(s)} />
              <span className="dm-sample-body">
                <span className="dm-sample-title">{s.label}</span>
                <span className="dm-sample-desc">{s.blurb}</span>
                <span className="dm-sample-meta">
                  <span className={`dm-tag dm-tag--${s.tone ?? "info"}`}>{s.tag}</span>
                  <span className="dm-meta-chars">{s.charCount.toLocaleString("en-US")} characters</span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="dm-divider" role="separator" aria-label="or"><span>or</span></div>

      <div className="dm-paste">
        <label htmlFor={areaId} className="hu-legend">Or paste your own</label>
        <textarea
          id={areaId}
          className="dm-textarea"
          rows={6}
          value={text}
          disabled={disabled}
          maxLength={PASTE_LIMITS.maxChars}
          placeholder={"Priya: Let's ship on Friday.\nMarcus: I will fix the crash by Wednesday."}
          aria-describedby={`${areaId}-help${error ? ` ${errId}` : ""}`}
          aria-invalid={error ? "true" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
        />
        <p id={`${areaId}-help`} className="hu-note">
          One line per turn, as “Name: what they said”. Without names, everything is treated as one speaker. Pasted text has no emotion data, so no mood is shown for it. Do not paste anything you are not allowed to analyse.
        </p>
        {error && <p id={errId} className="hu-error" role="alert">{error}</p>}
        <button type="button" className="hu-btn hu-btn--quiet" onClick={usePasted} disabled={disabled || !text.trim()}>
          Use pasted text
        </button>
      </div>
    </section>
  );
}
