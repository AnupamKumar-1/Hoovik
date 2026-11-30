import { describe, it, expect, vi } from "vitest";
import { CSV_COLUMNS, recordsToCsv, csvFilename, downloadCsv } from "./metricsCsv.js";

const rec = { requestId: "req-1", startedAt: Date.UTC(2026, 10, 29, 10, 45, 0), policy: "local-only", mode: "only_on_device", phase: "local", source: "on-device", status: "done", success: true, fallback: false, verdict: "local-verified", latencyMs: 1234, inputChars: 1900, outputChars: 800, chunkCount: 1, failedChunks: 0, calls: 1, aiRequests: 0, externalRequests: 0 };
const lines = (csv) => csv.split("\r\n");

describe("recordsToCsv", () => {
  it("writes a header with the fixed columns, then one row per record, with CRLF line ends", () => {
    const csv = recordsToCsv([rec, { ...rec, requestId: "req-2" }]);
    const l = lines(csv);
    expect(l[0]).toBe(CSV_COLUMNS.join(","));
    expect(l).toHaveLength(4); // header, two rows, trailing empty
    expect(l[3]).toBe("");
    expect(l[1].split(",")).toHaveLength(CSV_COLUMNS.length);
    expect(l[1].startsWith("req-1,2026-11-29T10:45:00.000Z,local-only,")).toBe(true);
  });

  it("an empty list is just the header", () => {
    expect(recordsToCsv([])).toBe(CSV_COLUMNS.join(",") + "\r\n");
    expect(recordsToCsv(undefined)).toBe(CSV_COLUMNS.join(",") + "\r\n");
  });

  it("writes booleans and numbers plainly, and leaves unknown values empty", () => {
    const row = lines(recordsToCsv([{ requestId: "r", success: false, latencyMs: 0 }]))[1].split(",");
    expect(row[CSV_COLUMNS.indexOf("success")]).toBe("false");
    expect(row[CSV_COLUMNS.indexOf("latencyMs")]).toBe("0");
    expect(row[CSV_COLUMNS.indexOf("verdict")]).toBe("");
    expect(row[CSV_COLUMNS.indexOf("startedAt")]).toBe("");
  });

  it("carries no transcript text, speaker names or unknown fields, even if a record has them", () => {
    const canary = "CANARY Priya said the secret plan";
    const csv = recordsToCsv([{ ...rec, text: canary, speaker: "Priya", summary: canary, errorCode: canary, source: canary }]);
    expect(csv).not.toContain("CANARY");
    expect(csv).not.toContain("Priya");
  });

  it("is deterministic", () => {
    expect(recordsToCsv([rec])).toBe(recordsToCsv([rec]));
  });

  it("ignores non-object records without throwing", () => {
    const csv = recordsToCsv([null, "x", 5, rec]);
    expect(lines(csv)).toHaveLength(6);
  });

  it("ignores an unusable start time", () => {
    const row = lines(recordsToCsv([{ startedAt: 8.64e15 + 1 }]))[1].split(",");
    expect(row[CSV_COLUMNS.indexOf("startedAt")]).toBe("");
  });
});

describe("csv safety", () => {
  // Telemetry only lets short identifiers through, so these strings cannot arrive through recordRun;
  // the guard still has to hold if the whitelist ever widens. Exercise it through a module mock.
  it("quotes commas and quotes, and defuses formula starts", async () => {
    vi.resetModules();
    vi.doMock("../services/telemetry.js", () => ({ sanitizeRecord: (r) => r }));
    const { recordsToCsv: raw } = await import("./metricsCsv.js");
    const row = raw([{ requestId: "=cmd|' /C calc'!A0", policy: 'a,b"c', status: "+1", mode: "-1", phase: "@x", source: "ok" }]).split("\r\n")[1].split(",");
    vi.doUnmock("../services/telemetry.js");
    vi.resetModules();
    const joined = raw([{ requestId: "=1+1" }]).split("\r\n")[1];
    expect(joined.startsWith("'=1+1")).toBe(true);
    expect(row[0].startsWith("'=")).toBe(true);
    const quoted = raw([{ policy: 'a,b"c' }]).split("\r\n")[1];
    expect(quoted).toContain('"a,b""c"');
  });
});

describe("csvFilename", () => {
  it("uses a UTC stamp", () => {
    expect(csvFilename(new Date(Date.UTC(2026, 10, 29, 4, 5, 6)))).toBe("hoovik-demo-metrics-20261129-040506.csv");
  });
  it("copes with an invalid date", () => {
    expect(csvFilename(new Date("nope"))).toBe("hoovik-demo-metrics-19700101-000000.csv");
    expect(csvFilename("x")).toBe("hoovik-demo-metrics-19700101-000000.csv");
  });
  it("defaults to now", () => {
    expect(csvFilename()).toMatch(/^hoovik-demo-metrics-\d{8}-\d{6}\.csv$/);
  });
});

describe("downloadCsv", () => {
  const harness = () => {
    const a = { click: vi.fn(), remove: vi.fn() };
    const doc = { createElement: vi.fn(() => a), body: { appendChild: vi.fn() } };
    const urlApi = { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() };
    return { a, doc, urlApi };
  };

  it("saves a CSV file and releases the object URL", async () => {
    const { a, doc, urlApi } = harness();
    expect(downloadCsv([rec], { doc, urlApi, now: () => new Date(Date.UTC(2026, 10, 29, 0, 0, 0)) })).toBe(true);
    expect(urlApi.createObjectURL.mock.calls[0][0].type).toBe("text/csv;charset=utf-8");
    expect(a.download).toBe("hoovik-demo-metrics-20261129-000000.csv");
    expect(a.href).toBe("blob:x");
    expect(a.click).toHaveBeenCalledTimes(1);
    expect(a.remove).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 5));
    expect(urlApi.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("names the file from the current time when none is injected", () => {
    const { a, doc, urlApi } = harness();
    downloadCsv([rec], { doc, urlApi });
    expect(a.download).toMatch(/^hoovik-demo-metrics-\d{8}-\d{6}\.csv$/);
  });

  it("does nothing when there are no records", () => {
    const { doc, urlApi } = harness();
    expect(downloadCsv([], { doc, urlApi })).toBe(false);
    expect(downloadCsv(undefined, { doc, urlApi })).toBe(false);
    expect(urlApi.createObjectURL).not.toHaveBeenCalled();
  });
});
