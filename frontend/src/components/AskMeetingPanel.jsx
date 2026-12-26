import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/hybrid-ui.css";
import { useAskMeeting } from "../hooks/useAskMeeting.js";
import { ASK_STAGES, ASK_STATES } from "../ai/services/askMachine.js";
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

/**
 * Decision point: may a confidential meeting be asked about? Nothing leaves the
 * device for it (cloud modes stay blocked by the policy gate), so the old reason for refusing, which was
 * Nomic and Groq, is gone. Set to false to restore the old behaviour of refusing confidential meetings.
 */
export const ALLOW_CONFIDENTIAL_ASK = true;

const ENABLE_HINT = "On-device answers need desktop Chrome with built-in AI turned on (for example chrome://flags/#gemma4-for-built-in-ai, then restart Chrome).";
const MAX_QUESTION_CHARS = 500;
const CONSENT_REASONS = {
  "local-unavailable": "The on-device model is not available here, so this question cannot be answered on this device.",
  "too-long": "The passages for this question are too long for the on-device model.",
};

const idOf = (t) => t?._id || t?.meetingCode || null;

export function Progress({ state }) {
  if (state.status !== ASK_STATES.RUNNING) return null;
  const pct = typeof state.progress === "number" ? Math.round(state.progress * 100) : null;
  let title = "Preparing this meeting…";
  let detail = "The transcript is split into passages in your browser.";
  if (state.stage === ASK_STAGES.INITIALISING) {
    title = pct !== null ? `Getting the on-device model ready… ${pct}%` : "Getting the on-device model ready…";
    detail = "The first time, Chrome downloads the model. It stays on your device.";
  } else if (state.stage === ASK_STAGES.SELECTING) {
    title = "Choosing the passages that matter…";
    detail = "The model reads a short excerpt of each passage to decide which to read in full. This stays on your device unless you approve the cloud.";
  } else if (state.stage === ASK_STAGES.GENERATING) {
    title = "Writing the answer…";
    detail = "Every quote is checked against the transcript before it is shown.";
  }
  return (
    <div className="hu-progress" role="status" aria-live="polite" aria-busy="true">
      <div className="hu-progress-title">{title}</div>
      {pct !== null && state.stage === ASK_STAGES.INITIALISING ? (
        <div className="hu-bar" role="progressbar" aria-label="Model download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="hu-bar-fill" style={{ width: `${pct}%` }} />
        </div>
      ) : (
        <div className="hu-bar hu-bar--indeterminate" aria-hidden="true"><div className="hu-bar-fill" /></div>
      )}
      <p className="hu-note">{detail}</p>
    </div>
  );
}

function Quotes({ quotes }) {
  if (!Array.isArray(quotes) || quotes.length === 0) return null;
  return (
    <ul aria-label="Quotes from the transcript" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4, maxWidth: "88%" }}>
      {quotes.map((q, i) => (
        <li key={i} style={{ fontSize: "0.72rem", color: "var(--text-2)", padding: "5px 9px", borderRadius: 6, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
          <span aria-hidden="true">“</span>{q.text}<span aria-hidden="true">”</span>
          {q.evidence?.status === "verified" && (
            <span style={{ color: "var(--text-3)" }}> — {q.evidence.speaker ? `${q.evidence.speaker}, ` : ""}{formatTime(q.evidence.start)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Ask your transcripts": questions about one meeting, answered on this device. Retrieval, the answer and the chat
 * history all stay in this browser; with approval (and only for a standard meeting) one redacted request can go
 * to Google Gemini. There is no Hoovik server call and no Groq or Nomic in this path.
 *
 *   transcripts  meetings from the home list; each has metadata.segments and privacy
 *   service      optional RAG service, for tests
 */
export default function AskMeetingPanel({ transcripts = [], service }) {
  const [selectedId, setSelectedId] = useState(null);
  const [question, setQuestion] = useState("");
  const [chosen, setChosen] = useState(null);
  const inputRef = useRef(null);
  const chatEndRef = useRef(null);

  const selected = transcripts.find((t) => idOf(t) === selectedId) ?? null;
  const askId = idOf(selected);
  const segments = selected?.metadata?.segments;
  const hasSegments = Array.isArray(segments) && segments.length > 0;
  const confidential = selected?.privacy === "confidential";
  const blocked = confidential && !ALLOW_CONFIDENTIAL_ASK;

  const { state, messages, pending, busy, cloudPreview, ask, retry, approveCloud, declineCloud, clear } = useAskMeeting(askId, { service });

  const sensitivity = useMemo(() => {
    try {
      return hasSegments ? assessSensitivity(segments) : null;
    } catch {
      return null;
    }
  }, [segments, hasSegments]);
  const choice = resolvePolicy({ chosen, confidential, level: sensitivity?.level });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages, pending, state.status]);

  const consent = state.status === ASK_STATES.CONSENT_REQUIRED;
  const failed = state.status === ASK_STATES.FAILED;
  const unsupported = state.status === ASK_STATES.UNSUPPORTED;
  const tooLong = state.status === ASK_STATES.TOO_LONG;
  const problem = failed || unsupported || tooLong;
  const canAsk = !!askId && hasSegments && !blocked && !busy && !consent;
  const q = question.trim();

  function handleAsk() {
    if (!q || q.length > MAX_QUESTION_CHARS || !canAsk) return;
    setQuestion("");
    ask({ question: q, segments, policy: choice.policy, privacy: confidential ? "confidential" : "standard" });
    inputRef.current?.focus();
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleAsk();
    }
  }

  const latest = state.status === ASK_STATES.IDLE && state.result ? state : null;
  const hasTranscripts = transcripts.length > 0;

  return (
    <div className="hm-card hm-rag-panel" style={{ display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 480 }}>
      <div className="hm-card-header">
        <div>
          <div className="hm-card-title">Ask your transcripts</div>
          <div className="hm-card-sub">Answers made on your device, with quotes from the transcript</div>
        </div>
        {askId && messages.length > 0 && (
          <button className="hm-tx-refresh-btn" onClick={() => clear()} title="Clear conversation" style={{ fontSize: "0.7rem", padding: "4px 10px", borderRadius: 6 }}>
            Clear
          </button>
        )}
      </div>
      <div className="hm-divider" />

      {!hasTranscripts ? (
        <div className="hm-activity-empty" style={{ flex: 1 }}>
          <p className="hm-activity-empty-title">No transcripts yet</p>
          <p className="hm-activity-empty-sub">Host a meeting to start asking questions about it.</p>
        </div>
      ) : (
        <>
          <div style={{ padding: "12px 16px 0" }}>
            <label style={{ fontSize: "0.7rem", color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.06em", display: "block", marginBottom: 6 }}>Select meeting</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 140, overflowY: "auto" }}>
              {transcripts.slice(0, 10).map((t) => {
                const id = idOf(t);
                const isSelected = id === selectedId;
                return (
                  <button
                    key={id}
                    aria-pressed={isSelected}
                    onClick={() => !isSelected && !busy && !consent && setSelectedId(id)}
                    disabled={!isSelected && (busy || consent)}
                    style={{
                      textAlign: "left", padding: "7px 10px", borderRadius: 8,
                      border: isSelected ? "1px solid rgba(56,189,248,0.5)" : "1px solid rgba(255,255,255,0.06)",
                      background: isSelected ? "rgba(56,189,248,0.08)" : "rgba(255,255,255,0.03)",
                      color: isSelected ? "var(--text-1)" : "var(--text-2)", fontSize: "0.78rem", cursor: "pointer",
                      display: "flex", alignItems: "center", gap: 8, transition: "all 0.15s",
                    }}
                  >
                    <span style={{ fontFamily: "monospace", fontSize: "0.75rem", opacity: 0.7 }}>{t.meetingCode}</span>
                    {t.privacy === "confidential" && <span style={{ fontSize: "0.65rem", color: "var(--text-3)" }}>confidential</span>}
                    {t.createdAt && (
                      <span style={{ fontSize: "0.7rem", color: "var(--text-3)", marginLeft: "auto" }}>
                        {new Date(t.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedId && !blocked && hasSegments && !isDesktopChrome() && (
            <p className="hu-note hu-note--medium" style={{ padding: "0 16px" }}>{CHROME_HINT}</p>
          )}

          {selectedId && !blocked && hasSegments && (
            <details style={{ padding: "8px 16px 0" }}>
              <summary style={{ fontSize: "0.74rem", color: "var(--text-2)", cursor: "pointer" }}>
                Where answers are made: {POLICY_INFO[choice.policy]?.label}
              </summary>
              <PrivacySelector value={choice.policy} onChange={setChosen} confidential={confidential} sensitivity={sensitivity} defaulted={choice.defaulted} disabled={busy || consent} browserHint={false} />
            </details>
          )}

          <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px", display: "flex", flexDirection: "column", gap: 10, minHeight: 160 }} aria-live="polite">
            {!selectedId && <div style={{ color: "var(--text-3)", fontSize: "0.8rem", textAlign: "center", marginTop: 32 }}>Select a meeting above to start asking questions</div>}

            {selectedId && blocked && (
              <div className="hu-problem" role="alert">
                <div className="hu-problem-title">This meeting is confidential</div>
                <p className="hu-problem-text">Ask-this-meeting is turned off for confidential meetings.</p>
              </div>
            )}

            {selectedId && !blocked && !hasSegments && (
              <div style={{ color: "var(--text-3)", fontSize: "0.8rem", textAlign: "center", marginTop: 32 }}>
                No transcript content. Only meetings with a full transcript can be asked about.
              </div>
            )}

            {selectedId && !blocked && hasSegments && messages.length === 0 && !pending && (
              <div style={{ color: "var(--text-3)", fontSize: "0.8rem", textAlign: "center", marginTop: 32 }}>Ask anything about this meeting</div>
            )}

            {messages.map((msg) => (
              <div key={msg.id} style={{ display: "flex", flexDirection: "column", alignItems: msg.role === "user" ? "flex-end" : "flex-start", gap: 4 }}>
                <div
                  style={{
                    maxWidth: "88%", padding: "9px 13px",
                    borderRadius: msg.role === "user" ? "12px 12px 4px 12px" : "12px 12px 12px 4px",
                    background: msg.role === "user" ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.05)",
                    border: msg.role === "user" ? "1px solid rgba(56,189,248,0.2)" : "1px solid rgba(255,255,255,0.07)",
                    fontSize: "0.82rem", lineHeight: 1.55, color: "var(--text-1)", whiteSpace: "pre-wrap",
                  }}
                >
                  {msg.content}
                </div>
                {msg.role === "assistant" && msg.found && <Quotes quotes={msg.quotes} />}
                {msg.role === "assistant" && msg.found && msg.provenance?.source && <ProvenanceBadge provenance={msg.provenance} />}
              </div>
            ))}

            {pending && (
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <div style={{ maxWidth: "88%", padding: "9px 13px", borderRadius: "12px 12px 4px 12px", background: "rgba(56,189,248,0.12)", border: "1px solid rgba(56,189,248,0.2)", fontSize: "0.82rem", color: "var(--text-1)", whiteSpace: "pre-wrap" }}>
                  {pending}
                </div>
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
            {latest?.result?.answer && latest.result.answer.text === NOT_FOUND_TEXT && latest.result.answer.reason !== "unverified" && latest.result.meta?.retrieved > 0 && (
              <p className="hu-note">
                {latest.result.meta.used} of {latest.result.meta.retrieved} passages were read and none answered this. Try a more specific question.
              </p>
            )}
            {latest?.result?.answer && latest.result.answer.text === NOT_FOUND_TEXT && latest.result.answer.reason === "unverified" && (
              <p className="hu-note">An answer was withheld because its quotes could not be found in the transcript.</p>
            )}

            <div ref={chatEndRef} />
          </div>

          {selectedId && !blocked && (
            <div style={{ padding: "10px 14px 14px", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <textarea
                  ref={inputRef}
                  aria-label="Question about this meeting"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={onKeyDown}
                  maxLength={MAX_QUESTION_CHARS}
                  placeholder={busy ? "Working on your question…" : hasSegments ? "Ask about this meeting…" : "No content available"}
                  disabled={!hasSegments || busy || consent}
                  rows={2}
                  style={{ flex: 1, resize: "none", padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.04)", color: "var(--text-1)", fontSize: "0.82rem", lineHeight: 1.5, outline: "none", fontFamily: "inherit", opacity: busy ? 0.5 : 1 }}
                />
                <button type="button" className="hu-btn hu-btn--primary" onClick={handleAsk} disabled={!q || !canAsk}>
                  Ask
                </button>
              </div>
            </div>
          )}
        </>
      )}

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
