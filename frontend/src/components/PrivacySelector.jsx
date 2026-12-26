import React, { useId } from "react";
import "../styles/hybrid-ui.css";
import { POLICY_INFO } from "../ai/services/policy.js";
import { POLICY_ORDER, isPolicySelectable, suggestedPolicy } from "../ai/services/policyChoice.js";
import { LEVELS } from "../ai/services/sensitivity.js";
import { CHROME_HINT, isDesktopChrome } from "../ai/services/browser.js";

/**
 * Where should the analysis run? One radio per policy, each with a plain-language description.
 * `confidential` disables every cloud-capable policy and says why. `sensitivity` and `defaulted` come
 * from the sensitivity check: they only explain the preselection, they never change the choice.
 */
export default function PrivacySelector({ value, onChange, confidential = false, sensitivity = null, defaulted = false, disabled = false, browserHint = true }) {
  const name = useId();
  const level = sensitivity?.level;
  const sensitive = level === LEVELS.MEDIUM || level === LEVELS.HIGH;
  const chrome = isDesktopChrome();
  const recommended = suggestedPolicy(chrome);

  return (
    <fieldset className="hu-selector" disabled={disabled}>
      <legend className="hu-legend">Where should the analysis run?</legend>
      <div className="hu-options">
        {POLICY_ORDER.map((p) => {
          const selectable = isPolicySelectable(p, { confidential });
          const info = POLICY_INFO[p];
          return (
            <label key={p} className={`hu-option${value === p ? " hu-option--on" : ""}${selectable ? "" : " hu-option--off"}`}>
              <input
                type="radio"
                name={name}
                value={p}
                checked={value === p}
                disabled={!selectable}
                onChange={() => selectable && onChange?.(p)}
              />
              <span className="hu-option-text">
                <span className="hu-option-title">
                  {info.label}
                  {p === recommended && !confidential && <span className="hu-tag">Suggested</span>}
                </span>
                <span className="hu-option-desc">{info.description}</span>
              </span>
            </label>
          );
        })}
      </div>

      {browserHint && !chrome && <p className="hu-note hu-note--medium">{CHROME_HINT}</p>}

      {confidential && (
        <p className="hu-note hu-note--lock">This meeting is confidential, so it can only be analysed on this device.</p>
      )}
      {!confidential && sensitive && (
        <p className={`hu-note hu-note--${level}`}>
          This transcript looks {level} sensitivity{sensitivity.reasons?.length ? ` (${sensitivity.reasons.join(", ")})` : ""}.
          {defaulted ? " Local only is preselected." : " Keeping it on this device is the safer choice."} This is a rough estimate and can be wrong.
        </p>
      )}
    </fieldset>
  );
}
