import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

const h = vi.hoisted(() => ({ summarize: null }));
vi.mock("../lib/firebase.js", () => ({ isFirebaseConfigured: () => true }));
vi.mock("../ai/services/hybrid.js", () => ({ getHybridService: () => ({ summarize: (...a) => h.summarize(...a) }) }));

import TranscriptViewer from "./TranscriptViewer.jsx";
import { shortMeeting } from "../ai/golden/index.js";

const t = { _id: "t1", meetingCode: "ab12cd", createdAt: "2026-11-28T10:00:00Z", metadata: { segments: shortMeeting.segments } };
const analysis = { summary: "Done.", key_points: [], insights: {}, provenance: { source: "on-device", policy: "local-only", mode: "only_on_device", chunkCount: 1, receipt: null, redaction: null } };
const generate = async () => {
  fireEvent.click(screen.getByRole("button", { name: /AI Summary/ }));
  fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));
  await screen.findByText("Done.");
};

beforeEach(() => {
  localStorage.clear();
  h.summarize = vi.fn(async () => ({ status: "done", analysis }));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TranscriptViewer passes this browser's live emotion readings to the summary run", () => {
  it("hands over the stored readings, names and anchor for this meeting code", async () => {
    const emotions = { p1: [{ label: "angry", score: 0.9, ts: 1700000001000, modality: "face", anomaly: false }] };
    localStorage.setItem("emotions:AB12CD", JSON.stringify(emotions));
    localStorage.setItem("emotionNames:AB12CD", JSON.stringify({ p1: "Priya" }));
    localStorage.setItem("emotionsAnchor:AB12CD", "1700000000000");
    render(<TranscriptViewer t={t} onClose={() => {}} />);
    await generate();
    expect(h.summarize.mock.calls[0][0].live).toEqual({ emotionData: emotions, emotionNames: { p1: "Priya" }, anchorMs: 1700000000000 });
  });

  it("passes nothing when no live readings were saved", async () => {
    render(<TranscriptViewer t={t} onClose={() => {}} />);
    await generate();
    expect(h.summarize.mock.calls[0][0].live ?? null).toBeNull();
  });

  it("never sends the live readings over the network itself", async () => {
    localStorage.setItem("emotions:AB12CD", JSON.stringify({ p1: [{ label: "angry", score: 0.9, ts: 1, anomaly: false }] }));
    render(<TranscriptViewer t={t} onClose={() => {}} />);
    await generate();
    for (const [, init] of fetch.mock.calls) expect(String(init?.body ?? "")).not.toMatch(/angry|emotionData/);
  });
});
