// CSV export for the demo page's metrics table. Rows come from telemetry, which only ever holds
// numbers, booleans and short identifiers. They are passed through the telemetry whitelist again here,
// so a transcript or a speaker name could not reach the file even if something upstream let it through.

import { sanitizeRecord } from "../services/telemetry.js";

export const CSV_COLUMNS = Object.freeze([
  "requestId", "startedAt", "policy", "mode", "phase", "source", "status", "success", "fallback", "errorCode", "verdict",
  "latencyMs", "inputChars", "outputChars", "chunkCount", "failedChunks", "calls", "aiRequests", "externalRequests", "redacted", "redactedItems",
]);

// A cell that starts with one of these can be run as a formula by a spreadsheet.
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const iso = (ms) => {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};

/** records: telemetry records. Returns CSV text (CRLF line ends, header first). */
export function recordsToCsv(records) {
  const rows = (Array.isArray(records) ? records : []).map((r) => {
    const clean = sanitizeRecord(r);
    return CSV_COLUMNS.map((c) => cell(c === "startedAt" ? iso(clean.startedAt) : clean[c]));
  });
  return [CSV_COLUMNS.join(","), ...rows.map((r) => r.join(","))].join("\r\n") + "\r\n";
}

/** File name with a UTC stamp, e.g. hoovik-demo-metrics-20261129-104500.csv */
export function csvFilename(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date(0);
  return `hoovik-demo-metrics-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}.csv`;
}

/** Save the CSV as a file. Returns false when there is nothing to save. */
export function downloadCsv(records, { doc = document, urlApi = URL, now = () => new Date() } = {}) {
  if (!Array.isArray(records) || records.length === 0) return false;
  const href = urlApi.createObjectURL(new Blob([recordsToCsv(records)], { type: "text/csv;charset=utf-8" }));
  const a = doc.createElement("a");
  a.href = href;
  a.download = csvFilename(now());
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => urlApi.revokeObjectURL(href), 0);
  return true;
}
