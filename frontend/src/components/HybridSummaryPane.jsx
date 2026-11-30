import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/hybrid-ui.css";
import { useHybridSummary } from "../hooks/useHybridSummary.js";
import { SUMMARY_STATES } from "../ai/services/summaryMachine.js";
import { assessSensitivity } from "../ai/services/sensitivity.js";
import { resolvePolicy } from "../ai/services/policyChoice.js";
import PrivacySelector from "./PrivacySelector.jsx";
import ConsentDialog from "./ConsentDialog.jsx";
import ModelProgress from "./ModelProgress.jsx";
import ConfidentialToggle from "./ConfidentialToggle.jsx";
import PrivacyReceipt from "./PrivacyReceipt.jsx";

const ENABLE_HINT = "On-device analysis needs desktop Chrome with built-in AI turned on (for example chrome://flags/#gemma4-for-built-in-ai, then restart Chrome).";

/**
 * Everything needed to make a summary on this device (or, with approval, in the cloud):
 * the privacy toggle, the policy selector, the run button, progress, the consent dialog and any failure.
 * It owns no transcript data beyond the `segments` it is given and stores nothing itself.
 *
 *   segments        transcript segments
 *   confidential    the transcript's privacy setting is "confidential"
 *   hasAnalysis     a summary is already showing, so the setup collapses to an "Analyse again" button
 *   onAnalysis(a)   called once per finished run with the stored-format analysis
 *   onConfidentialChange(next) -> Promise<{ ok, message? }>   persists the privacy setting
 *   live            optional { emotionData, emotionNames, anchorMs? } live emotion readings kept in this browser. Compared with the
 *                   speech emotion on this device only; never sent to any model.
 *   storedOnServer  false on the public demo page, where nothing is saved (changes one sentence of the toggle's wording)
 *   onBusyChange(b) called with true while a run is in progress or waiting for consent, false otherwise,
 *                   so a parent can lock whatever feeds `segments`
 *   locked          something else on the page is running (for example a question to Ask this meeting), so a new run cannot start
 *   service         optional hybrid service, for tests
 */
export default function HybridSummaryPane({ segments, confidential = false, hasAnalysis = false, onAnalysis, onConfidentialChange, storedOnServer = true, onBusyChange, live, locked = false, service }) {
  const { state, cloudPreview, run, retry, approveCloud, declineCloud, reset } = useHybridSummary({ service });
  const [chosen, setChosen] = useState(null);
  const [rerun, setRerun] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyError, setPrivacyError] = useState(null);

  const sensitivity = useMemo(() => {
    try {
      return Array.isArray(segments) && segments.length ? assessSensitivity(segments) : null;
    } catch {
      return null;
    }
  }, [segments]);
  const choice = resolvePolicy({ chosen, confidential, level: sensitivity?.level });

  const onAnalysisRef = useRef(onAnalysis);
  onAnalysisRef.current = onAnalysis;
  const delivered = useRef(null);
  useEffect(() => {
    if (state.status === SUMMARY_STATES.DONE && state.analysis && delivered.current !== state.analysis) {
      delivered.current = state.analysis;
      setRerun(false);
      onAnalysisRef.current?.(state.analysis);
    }
  }, [state.status, state.analysis]);

  const running = state.status === SUMMARY_STATES.INITIALISING || state.status === SUMMARY_STATES.GENERATING;
  const consent = state.status === SUMMARY_STATES.CONSENT_REQUIRED;
  const busy = running || consent;
  const onBusyRef = useRef(onBusyChange);
  onBusyRef.current = onBusyChange;
  useEffect(() => {
    onBusyRef.current?.(busy);
    return () => onBusyRef.current?.(false);
  }, [busy]);
  const showSetup = (!hasAnalysis || rerun) && !running;
  const hasSegments = Array.isArray(segments) && segments.length > 0;

  const start = () => {
    if (!hasSegments || running || consent || locked) return;
    run({ segments, policy: choice.policy, privacy: confidential ? "confidential" : "standard", live });
  };

  const toggleConfidential = async (next) => {
    if (!onConfidentialChange) return;
    setPrivacyBusy(true);
    setPrivacyError(null);
    try {
      const r = await onConfidentialChange(next);
      if (r && r.ok === false) setPrivacyError(r.message || "The privacy setting could not be changed.");
    } catch {
      setPrivacyError("The privacy setting could not be changed.");
    } finally {
      setPrivacyBusy(false);
    }
  };

  const onRunAgain = () => {
    reset();
    setRerun(true);
  };

  const failed = state.status === SUMMARY_STATES.FAILED;
  const unsupported = state.status === SUMMARY_STATES.UNSUPPORTED;
  const tooLong = state.status === SUMMARY_STATES.TOO_LONG;
  const problem = failed || unsupported || tooLong;

  return (
    <section className="hu-pane" aria-label="Meeting summary controls">
      <ConfidentialToggle confidential={confidential} onChange={toggleConfidential} busy={privacyBusy} error={privacyError} storedOnServer={storedOnServer} />

      {showSetup && (
        <div className="hu-setup">
          <PrivacySelector
            value={choice.policy}
            onChange={setChosen}
            confidential={confidential}
            sensitivity={sensitivity}
            defaulted={choice.defaulted}
            disabled={consent}
          />
          <button type="button" className="hu-btn hu-btn--primary" onClick={start} disabled={!hasSegments || consent || locked}>
            {hasAnalysis ? "Analyse again" : "Generate summary"}
          </button>
          {!hasSegments && <p className="hu-note">There is no transcript text to analyse yet.</p>}
        </div>
      )}

      <ModelProgress state={state} policy={choice.policy} />

      {problem && (
        <div className="hu-problem" role="alert">
          <div className="hu-problem-title">
            {unsupported ? "On-device analysis is not available here" : tooLong ? "This meeting is too long" : "The summary could not be made"}
          </div>
          <p className="hu-problem-text">{state.error?.message ?? "Something went wrong while analysing the meeting."}</p>
          {unsupported && <p className="hu-note">{ENABLE_HINT}</p>}
          {(unsupported || tooLong) && !confidential && choice.policy === "local-only" && (
            <p className="hu-note">Choose “Local, ask before cloud” to be asked before anything is sent.</p>
          )}
          {failed && (
            <button type="button" className="hu-btn hu-btn--quiet" onClick={retry}>Try again</button>
          )}
        </div>
      )}

      {hasAnalysis && !showSetup && !running && (
        <button type="button" className="hu-btn hu-btn--quiet hu-rerun" onClick={onRunAgain}>Analyse again…</button>
      )}

      {problem && state.receipt && <PrivacyReceipt receipt={state.receipt} />}

      <ConsentDialog
        open={consent}
        preview={cloudPreview}
        reason={state.consent?.reason}
        onApprove={approveCloud}
        onDecline={declineCloud}
      />
    </section>
  );
}
