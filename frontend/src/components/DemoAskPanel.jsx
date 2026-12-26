import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import "../styles/hybrid-ui.css";
import "../styles/demo.css";
import { useAskMeeting } from "../hooks/useAskMeeting.js";
import { ASK_STATES } from "../ai/services/askMachine.js";
import { assessSensitivity } from "../ai/services/sensitivity.js";
import { resolvePolicy } from "../ai/services/policyChoice.js";
import { POLICY_INFO } from "../ai/services/policy.js";
import { formatTime } from "../ai/services/prepare.js";
import { NOT_FOUND_TEXT } from "../ai/services/ragHybrid.js";
import PrivacySelector from "./PrivacySelector.jsx";
import { CHROME_HINT, isDesktopChrome } from "../ai/services/browser.js";
import ConsentDialog from "./ConsentDialog.jsx";
import ProvenanceBadge from "./ProvenanceBadge.jsx";
import PrivacyReceipt from "./PrivacyReceipt.jsx";
import { Progress } from "./AskMeetingPanel.jsx";

const MAX_QUESTION_CHARS = 500;
const COUNTER_FROM = 400;
const ENABLE_HINT = "On-device answers need desktop Chrome with built-in AI turned on (for example chrome://flags/#gemma4-for-built-in-ai, then restart Chrome).";
const CONSENT_REASONS = {
  "local-unavailable": "The on-device model is not available here, so this question cannot be answered on this device.",
  "too-long": "The passages for this question are too long for the on-device model.",
};

export const STARTER_QUESTIONS = Object.freeze([
  "What were the main decisions?",
  "Who is doing what, and by when?",
  "What risks or blockers came up?",
  "Summarise the meeting in three sentences.",
]);

function Quotes({ quotes }) {
  if (!Array.isArray(quotes) || quotes.length === 0) return null;
  return (
    <ul className="dm-quotes" aria-label="Quotes from the transcript">
      {quotes.map((q, i) => (
        <li key={i} className="dm-quote">
          <span aria-hidden="true">“</span>{q.text}<span aria-hidden="true">”</span>
          {q.evidence?.status === "verified" && (
            <span className="dm-quote-meta"> — {q.evidence.speaker ? `${q.evidence.speaker}, ` : ""}{formatTime(q.evidence.start)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Ask this meeting" for the public demo: the same on-device pipeline the signed-in app uses (the model picks
 * the passages worth reading, answers from them, and every quote is checked against the transcript), with the
 * same privacy policies, redaction preview, consent step and network receipt. The chat lives in the `service`
 * it is given, which the demo page backs with memory only, so nothing is saved.
 *
 *   transcriptId   key of the chat; a different id starts an empty chat
 *   segments       the transcript as shown on the page
 *   confidential   cloud-capable policies are blocked for this meeting
 *   disabled       something else on the page is running; asking waits
 *   onBusyChange   called with true while a question is running or waiting for consent
 *   service        the RAG service (injected by the page, and by tests)
 */
export default function DemoAskPanel({ transcriptId, segments, confidential = false, disabled = false, onBusyChange, service }) {
  const [chosen, setChosen] = useState(null);
  const [question, setQuestion] = useState("");
  const [policyOpen, setPolicyOpen] = useState(false);
  const inputRef = useRef(null);
  const logRef = useRef(null);
  const inputId = useId();
  const counterId = `${inputId}-count`;

  const hasSegments = Array.isArray(segments) && segments.length > 0;
  const { state, messages, pending, busy, cloudPreview, ask, retry, approveCloud, declineCloud, clear } = useAskMeeting(transcriptId, { service });

  const sensitivity = useMemo(() => {
    try {
      return hasSegments ? assessSensitivity(segments) : null;
    } catch {
      return null;
    }
  }, [segments, hasSegments]);
  const choice = resolvePolicy({ chosen, confidential, level: sensitivity?.level });

  const consent = state.status === ASK_STATES.CONSENT_REQUIRED;
  const failed = state.status === ASK_STATES.FAILED;
  const unsupported = state.status === ASK_STATES.UNSUPPORTED;
  const tooLong = state.status === ASK_STATES.TOO_LONG;
  const problem = failed || unsupported || tooLong;
  const working = busy || consent;
  const canAsk = hasSegments && !disabled && !working;
  const q = question.trim();

  const onBusyRef = useRef(onBusyChange);
  onBusyRef.current = onBusyChange;
  useEffect(() => {
    onBusyRef.current?.(working);
    return () => onBusyRef.current?.(false);
  }, [working]);

  // Keep the newest message in view by scrolling the chat itself, never the page.
  useEffect(() => {
    const el = logRef.current;
    if (el && (messages.length > 0 || pending)) el.scrollTop = el.scrollHeight;
  }, [messages, pending, state.status]);

  const send = (text) => {
    const t = (text ?? "").trim();
    if (!t || t.length > MAX_QUESTION_CHARS || !canAsk) return;
    setQuestion("");
    ask({ question: t, segments, policy: choice.policy, privacy: confidential ? "confidential" : "standard" });
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(question);
    }
  };

  const latest = state.status === ASK_STATES.IDLE && state.result ? state : null;
  const answer = latest?.result?.answer;
  const empty = messages.length === 0 && !pending && !working;

  return (
    <div className="dm-chat">
      <div className="dm-chat-bar">
        <details className="dm-chat-policy" open={policyOpen} onToggle={(e) => setPolicyOpen(e.currentTarget.open)}>
          <summary>Where answers are made: <strong>{POLICY_INFO[choice.policy]?.label}</strong></summary>
          {policyOpen && (
            <div className="dm-chat-policy-body">
              <PrivacySelector value={choice.policy} onChange={setChosen} confidential={confidential} sensitivity={sensitivity} defaulted={choice.defaulted} disabled={working} browserHint={false} />
            </div>
          )}
        </details>
        {messages.length > 0 && (
          <button type="button" className="hu-btn hu-btn--quiet dm-chat-clear" onClick={() => clear()} disabled={working}>
            Clear chat
          </button>
        )}
      </div>

      {!isDesktopChrome() && <p className="hu-note hu-note--medium">{CHROME_HINT}</p>}

      {confidential && (
        <p className="dm-lock" role="status">
          <span aria-hidden="true" className="hu-glyph">●</span> Confidential is on: answers are made on this device only.
        </p>
      )}

      <div className="dm-chat-log" ref={logRef} role="log" aria-live="polite" aria-label="Conversation about this meeting" tabIndex={0}>
        {empty && (
          <div className="dm-chat-empty">
            <p className="dm-chat-empty-title">Ask anything about this meeting</p>
            <p className="dm-chat-empty-sub">Answers quote the transcript, and a quote that cannot be found in it is never shown.</p>
            <div className="dm-chips" role="group" aria-label="Example questions">
              {STARTER_QUESTIONS.map((s) => (
                <button key={s} type="button" className="dm-chip" onClick={() => send(s)} disabled={!canAsk}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`dm-msg dm-msg--${msg.role}`}>
            <div className="dm-bubble">{msg.content}</div>
            {msg.role === "assistant" && msg.found && <Quotes quotes={msg.quotes} />}
            {msg.role === "assistant" && msg.found && msg.provenance?.source && <ProvenanceBadge provenance={msg.provenance} />}
          </div>
        ))}

        {pending && (
          <div className="dm-msg dm-msg--user">
            <div className="dm-bubble">{pending}</div>
          </div>
        )}

        <Progress state={state} />

        {problem && (
          <div className="hu-problem" role="alert">
            <div className="hu-problem-title">
              {unsupported ? "On-device answers are not available here" : tooLong ? "This question needs too much text" : "The question could not be answered"}
            </div>
            <p className="hu-problem-text">{state.error?.message ?? "Something went wrong while answering."}</p>
            {unsupported && <p className="hu-note">{ENABLE_HINT}</p>}
            {(unsupported || tooLong) && !confidential && choice.policy === "local-only" && (
              <p className="hu-note">Open “Where answers are made” and choose “Local, ask before cloud” to be asked before anything is sent.</p>
            )}
            {failed && <button type="button" className="hu-btn hu-btn--quiet" onClick={retry}>Try again</button>}
          </div>
        )}

        {latest?.receipt && <PrivacyReceipt receipt={latest.receipt} />}
        {problem && state.receipt && <PrivacyReceipt receipt={state.receipt} />}
        {answer?.text === NOT_FOUND_TEXT && answer.reason !== "unverified" && latest.result.meta?.retrieved > 0 && (
          <p className="hu-note">
            {latest.result.meta.used} of {latest.result.meta.retrieved} passages were read and none answered this. Try a more specific question.
          </p>
        )}
        {answer?.text === NOT_FOUND_TEXT && answer.reason === "unverified" && (
          <p className="hu-note">An answer was withheld because its quotes could not be found in the transcript.</p>
        )}
      </div>

      <div className="dm-composer">
        <label htmlFor={inputId} className="dm-sr">Question about this meeting</label>
        <textarea
          id={inputId}
          ref={inputRef}
          className="dm-textarea dm-composer-input"
          rows={2}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_QUESTION_CHARS}
          aria-describedby={question.length >= COUNTER_FROM ? counterId : undefined}
          placeholder={working ? "Working on your question…" : hasSegments ? "Ask about this meeting…" : "No transcript to ask about"}
          disabled={!hasSegments || disabled || working}
        />
        <button type="button" className="hu-btn hu-btn--primary dm-composer-send" onClick={() => send(question)} disabled={!q || !canAsk}>
          Ask
        </button>
        {question.length >= COUNTER_FROM && (
          <span id={counterId} className="dm-count">{question.length}/{MAX_QUESTION_CHARS}</span>
        )}
      </div>
      <p className="hu-note">Enter to send, Shift+Enter for a new line. Questions and answers stay in this tab and are gone when you close or reload it.</p>

      <ConsentDialog
        open={consent}
        preview={cloudPreview}
        reason={state.consent?.reason}
        reasons={CONSENT_REASONS}
        title="Send this question to the cloud?"
        onApprove={approveCloud}
        onDecline={declineCloud}
      />
    </div>
  );
}
