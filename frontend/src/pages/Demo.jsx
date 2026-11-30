import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import "../styles/transcript-viewer.css";
import "../styles/hybrid-ui.css";
import "../styles/demo.css";
import HybridSummaryPane from "../components/HybridSummaryPane.jsx";
import TranscriptSource from "../components/TranscriptSource.jsx";
import MetricsTable from "../components/MetricsTable.jsx";
import DemoAskPanel from "../components/DemoAskPanel.jsx";
import { SummaryPanel } from "./TranscriptViewer.jsx";
import { isFirebaseConfigured } from "../lib/firebase.js";
import { DEFAULT_SAMPLE_ID, sampleById } from "../ai/demo/samples.js";
import { withoutEmotion } from "../ai/demo/display.js";
import { createMemorySessionStore } from "../ai/demo/memorySessions.js";
import { createRagHybridService } from "../ai/services/ragHybrid.js";

const PREVIEW_TURNS = 8;
const PREVIEW_CHARS = 240;
const fmtChars = (n) => n.toLocaleString("en-US");

const TRUST = [
  { title: "On-device first", text: "Chrome’s built-in model does the work when it can." },
  { title: "Redacted before the cloud", text: "You see exactly what would leave, and approve it." },
  { title: "A receipt for every run", text: "The network requests seen while it ran." },
  { title: "Nothing saved by Hoovik", text: "Transcript, summary and chat stay in this tab." },
];

function TranscriptPreview({ source }) {
  const shown = source.segments.slice(0, PREVIEW_TURNS);
  const more = source.segments.length - shown.length;
  return (
    <details className="dm-preview">
      <summary>
        Transcript: {source.segments.length} turn{source.segments.length === 1 ? "" : "s"}, {fmtChars(source.charCount)} characters
      </summary>
      <ul className="dm-turns">
        {shown.map((s, i) => (
          <li key={i}>
            <span className="dm-speaker">{s.speaker}</span>{" "}
            {s.text.length > PREVIEW_CHARS ? `${s.text.slice(0, PREVIEW_CHARS)}…` : s.text}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="hu-note">…and {more} more turn{more === 1 ? "" : "s"}.</p>}
    </details>
  );
}

/**
 * Public demo. No login, no server calls of its own, nothing saved: the transcript, the summary, the chat
 * and the run metrics live in this tab. Everything that decides where analysis runs is the same code the
 * signed-in app uses, for the summary and for "Ask this meeting" (RAG) alike.
 *
 *   askService   optional "Ask this meeting" service, for tests. By default one is created whose chat history is
 *                kept in memory only, so even the browser's IndexedDB is not written.
 */
export default function DemoPage({ askService } = {}) {
  const configured = isFirebaseConfigured();
  const [source, setSource] = useState(() => ({ kind: "sample", ...sampleById(DEFAULT_SAMPLE_ID) }));
  const [analysis, setAnalysis] = useState(null);
  const [confidential, setConfidential] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [tab, setTab] = useState("summary");
  const busy = summaryBusy || askBusy;

  const ragService = useMemo(() => askService ?? createRagHybridService({ sessions: createMemorySessionStore() }), [askService]);

  useEffect(() => {
    const previous = document.title;
    document.title = "Live demo | Hoovik";
    return () => {
      document.title = previous;
    };
  }, []);

  // A new transcript starts from a clean slate: the panes remount, so no state from the old one survives.
  const choose = (next) => {
    setSource(next);
    setAnalysis(null);
    setTab("summary");
    setRunKey((k) => k + 1);
  };

  const shown = useMemo(() => (analysis && source.kind === "pasted" ? withoutEmotion(analysis) : analysis), [analysis, source.kind]);

  return (
    <div className="dm-root">
      <div className="dm-bg" aria-hidden="true" />

      <header className="dm-nav">
        <Link to="/" className="dm-brand" aria-label="Hoovik home">
          <img src="/logo.svg" alt="" width="32" height="32" />
          <span>Hoovik</span>
        </Link>
        <nav className="dm-nav-links" aria-label="On this page">
          <a href="#dm-ask" className="dm-nav-link" onClick={() => setTab("ask")}>Ask this meeting</a>
          <a href="#dm-metrics" className="dm-nav-link">Run metrics</a>
          <Link to="/auth" className="dm-signin">Sign in</Link>
        </nav>
      </header>

      <main className="dm-main">
        <div className="dm-intro">
          <div className="dm-intro-copy">
          <span className="dm-eyebrow"><span className="dm-dot" aria-hidden="true" />Live demo</span>
          <h1 className="dm-h1">
            Summaries and answers from your meetings, <span className="dm-grad">made on your device.</span>
          </h1>
          <p className="dm-lead">
            Pick a meeting, choose where the analysis runs, then read the summary or ask it questions. It can stay on your device, or ask you first before anything goes to the cloud.
          </p>
          </div>
          <div className="dm-intro-side">
          <ul className="dm-trust">
            {TRUST.map((t) => (
              <li key={t.title} className="dm-trust-item">
                <span className="dm-trust-title">{t.title}</span>
                <span className="dm-trust-text">{t.text}</span>
              </li>
            ))}
          </ul>
          <p className="hu-note">This page does not save your transcript or summary. Sample meetings are made up.</p>
          </div>
        </div>

        <div className="dm-workspace">
        <div className="dm-col dm-col--setup">
        <TranscriptSource
          selectedId={source.kind === "sample" ? source.id : null}
          onSample={(s) => choose({ kind: "sample", ...s })}
          onPasted={(p) => choose({ kind: "pasted", id: null, label: "Pasted text", ...p })}
          disabled={busy}
        />

        <section className="dm-card" id="dm-run" aria-labelledby="dm-run-title">
          <div className="dm-card-head">
            <div>
              <h2 id="dm-run-title" className="dm-h2">2. Choose where it runs</h2>
              <p className="dm-sub">Then make the summary. Each run comes with a receipt of the network requests seen while it was made.</p>
            </div>
          </div>
          <TranscriptPreview source={source} />
          {source.kind === "pasted" && !source.labelled && (
            <p className="hu-note">No speaker names were found, so everything is attributed to “Speaker”. Use “Name: text” lines to separate speakers.</p>
          )}

          {configured ? (
            <HybridSummaryPane
              key={runKey}
              segments={source.segments}
              confidential={confidential}
              hasAnalysis={!!analysis}
              onAnalysis={(a) => {
                setAnalysis(a);
                if (a) setTab("summary");
              }}
              onConfidentialChange={async (next) => {
                setConfidential(!!next);
                return { ok: true };
              }}
              storedOnServer={false}
              onBusyChange={setSummaryBusy}
              locked={askBusy}
            />
          ) : (
            <div className="hu-problem" role="status">
              <div className="hu-problem-title">Analysis is not set up on this deployment</div>
              <p className="hu-problem-text">This copy of the demo has no Firebase configuration, so it cannot run a summary. The samples and the metrics table still work.</p>
            </div>
          )}
        </section>
        </div>

        <div className="dm-col dm-col--output">
        <div className="dm-tabs" role="tablist" aria-label="Results">
          <button type="button" role="tab" id="dm-tab-summary" aria-selected={tab === "summary"} aria-controls="dm-pane-summary" className={`dm-tab${tab === "summary" ? " is-active" : ""}`} onClick={() => setTab("summary")}>
            Summary{shown ? <span className="dm-tab-dot" aria-hidden="true" /> : null}
          </button>
          <button type="button" role="tab" id="dm-tab-ask" aria-selected={tab === "ask"} aria-controls="dm-pane-ask" className={`dm-tab${tab === "ask" ? " is-active" : ""}`} onClick={() => setTab("ask")}>
            {"Meeting Q&A"}
          </button>
        </div>
        <div id="dm-pane-summary" role="tabpanel" aria-labelledby="dm-tab-summary" className={`dm-pane${tab === "summary" ? "" : " dm-pane--off"}`}>
        {!shown && (
          <aside className="dm-placeholder" aria-label="Where the summary will appear">
            <span className="dm-placeholder-icon" aria-hidden="true">✦</span>
            <p className="dm-placeholder-title">Your summary appears here</p>
            <p className="dm-placeholder-text">Pick a meeting, choose where it runs, then generate. You can ask questions right away, too.</p>
          </aside>
        )}
        {shown && (
          <section className="dm-card dm-result" id="dm-result" aria-labelledby="dm-result-title">
            <div className="dm-card-head">
              <h2 id="dm-result-title" className="dm-h2">3. Summary</h2>
            </div>
            <SummaryPanel analysis={shown} />
          </section>
        )}

        </div>
        <div id="dm-pane-ask" role="tabpanel" aria-labelledby="dm-tab-ask" className={`dm-pane${tab === "ask" ? "" : " dm-pane--off"}`}>
        <section className="dm-card" id="dm-ask" aria-labelledby="dm-ask-title">
          <div className="dm-card-head">
            <div>
              <h2 id="dm-ask-title" className="dm-h2">4. Ask this meeting</h2>
              <p className="dm-sub">
                Ask a question about the transcript above. The model picks the passages worth reading, answers from them, and every quote is checked against the transcript.
              </p>
            </div>
          </div>
          {configured ? (
            <DemoAskPanel
              key={runKey}
              transcriptId={`demo-${runKey}`}
              segments={source.segments}
              confidential={confidential}
              disabled={summaryBusy}
              onBusyChange={setAskBusy}
              service={ragService}
            />
          ) : (
            <div className="hu-problem" role="status">
              <div className="hu-problem-title">Questions are not set up on this deployment</div>
              <p className="hu-problem-text">This copy of the demo has no Firebase configuration, so it cannot answer questions.</p>
            </div>
          )}
        </section>
        </div>
        </div>
        </div>

        <MetricsTable />
      </main>
    </div>
  );
}
