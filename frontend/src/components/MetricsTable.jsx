import React, { useEffect, useState } from "react";
import "../styles/demo.css";
import { POLICY_INFO, normalizeSource } from "../ai/services/policy.js";
import { VERDICTS } from "../ai/services/witness.js";
import { clearRecords, getRecords, subscribe } from "../ai/services/telemetry.js";
import { downloadCsv } from "../ai/demo/metricsCsv.js";

const SOURCE_LABEL = { "on-device": "This device", cloud: "Cloud" };
const STATUS_LABEL = {
  done: "Done",
  "consent-required": "Asked for consent",
  unsupported: "Not available",
  "too-long": "Too long",
  failed: "Failed",
};
const VERDICT_LABEL = {
  [VERDICTS.LOCAL_VERIFIED]: "Stayed on device",
  [VERDICTS.NO_AI_REQUESTS]: "No AI requests",
  [VERDICTS.CLOUD]: "Sent to cloud",
  [VERDICTS.VIOLATION]: "Check failed",
  [VERDICTS.INCONCLUSIVE]: "Could not confirm",
};

const TASK_LABEL = { rag: "Ask" };
const dash = "—";
const num = (n) => (typeof n === "number" ? n.toLocaleString("en-US") : dash);
const seconds = (ms) => (typeof ms === "number" ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : dash);

/**
 * Live table of the runs made in this tab, read from the metrics-only telemetry store. It holds numbers
 * and labels, never transcript text. `onDownload` and `records` can be injected for tests.
 */
export default function MetricsTable({ onDownload = downloadCsv, records: injected }) {
  const [records, setRecords] = useState(() => injected ?? getRecords());

  useEffect(() => {
    if (injected) {
      setRecords(injected);
      return undefined;
    }
    setRecords(getRecords());
    return subscribe(() => setRecords(getRecords()));
  }, [injected]);

  const clear = () => {
    clearRecords();
    setRecords([]);
  };

  return (
    <section className="dm-card" id="dm-metrics" aria-labelledby="dm-metrics-title">
      <div className="dm-card-head">
        <h2 id="dm-metrics-title" className="dm-h2">Run metrics</h2>
        <div className="dm-actions">
          <button type="button" className="hu-btn hu-btn--quiet" onClick={() => onDownload(records)} disabled={records.length === 0}>
            Download CSV
          </button>
          <button type="button" className="hu-btn hu-btn--quiet" onClick={clear} disabled={records.length === 0}>
            Clear
          </button>
        </div>
      </div>
      <p className="hu-note">Measured in this tab only. Each row is numbers and labels; no transcript text is recorded or exported.</p>

      {records.length === 0 ? (
        <p className="dm-empty" role="status">No runs yet. Generate a summary and its measurements appear here.</p>
      ) : (
        <div className="dm-table-wrap" tabIndex={0} role="region" aria-label="Run metrics table">
          <table className="dm-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Task</th>
                <th scope="col">Policy</th>
                <th scope="col">Ran on</th>
                <th scope="col">Result</th>
                <th scope="col" className="dm-num">Time</th>
                <th scope="col" className="dm-num">Input chars</th>
                <th scope="col" className="dm-num">Parts</th>
                <th scope="col" className="dm-num">AI requests</th>
                <th scope="col">Network check</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r, i) => {
                const source = normalizeSource(r.source);
                return (
                  <tr key={r.requestId ?? i}>
                    <th scope="row">{i + 1}</th>
                    <td>{TASK_LABEL[r.task] ?? "Summary"}</td>
                    <td>{POLICY_INFO[r.policy]?.label ?? dash}</td>
                    <td>{source ? SOURCE_LABEL[source] : dash}</td>
                    <td>{STATUS_LABEL[r.status] ?? dash}</td>
                    <td className="dm-num">{seconds(r.latencyMs)}</td>
                    <td className="dm-num">{num(r.inputChars)}</td>
                    <td className="dm-num">{num(r.chunkCount)}</td>
                    <td className="dm-num">{num(r.aiRequests)}</td>
                    <td>{VERDICT_LABEL[r.verdict] ?? dash}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
