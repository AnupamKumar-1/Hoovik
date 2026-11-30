import { describe, it, expect, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

// Redaction itself breaks: nothing may be sent, and the original text must never be used instead.
vi.mock("./redact.js", async (orig) => ({
  ...(await orig()),
  createRedactor: () => {
    throw new Error("redaction exploded");
  },
}));

import { createRagHybridService } from "./ragHybrid.js";
import { RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { newRequestId } from "./telemetry.js";
import { createSessionStore } from "./ragSessions.js";

const segments = [
  { speaker: "Priya", start: 0, end: 8, text: "The marketing budget for the spring campaign is approved at forty thousand dollars." },
  { speaker: "Marcus", start: 12, end: 20, text: "The server migration is scheduled for the twelfth of March." },
];
// One fake model answers both steps: the selection prompt gets the first passage, the answer prompt gets `answerJson`.
const selecting = (prompt) => prompt.includes("deciding which parts of one meeting to read");
const modelFor = (answerJson, source = "on_device") => ({
  initializeDeviceModel: vi.fn(async () => {}),
  generateContent: vi.fn(async (prompt) => ({ response: { text: () => (selecting(prompt) ? JSON.stringify({ passages: [1] }) : answerJson), inferenceSource: source } })),
});
const build = (getModel) => {
  const f = new IDBFactory();
  return createRagHybridService({
    getModel,
    telemetry: { recordRun: vi.fn(), newRequestId },
    isOnline: () => true,
    sessions: createSessionStore({ indexedDB: f }),
    witness: { start: () => ({ stop: () => ({ methods: { fetch: true }, durationMs: 0, startedAt: "x", counts: { total: 0, sameOrigin: 0, firebase: 0, ai: 0, other: 0 }, hosts: { firebase: [], ai: [], other: [] } }) }) },
  });
};

describe("redaction failure", () => {
  it("a cloud run is refused without creating a model or sending anything", async () => {
    const generateContent = vi.fn();
    const getModel = vi.fn(async () => ({ status: "ready", model: { generateContent } }));
    const r = await build(getModel).ask({ transcriptId: "t1", question: "What is the marketing budget?", segments, policy: POLICIES.CLOUD_ONLY });
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe("INVALID_INPUT");
    expect(getModel).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("a local-only run does not depend on redaction at all", async () => {
    const model = modelFor(JSON.stringify({ found: true, answer: "Forty thousand.", quotes: [{ passage: 1, quote: "approved at forty thousand dollars" }] }));
    const getModel = vi.fn(async (mode) => (mode === MODES.ONLY_ON_DEVICE ? { status: "ready", model } : { status: "not-configured" }));
    const r = await build(getModel).ask({ transcriptId: "t1", question: "What is the marketing budget?", segments, policy: POLICIES.LOCAL_ONLY });
    expect(r.status).toBe(RESULT_STATUS.DONE);
  });

  it("an unexpected throw from the model provider is classified, not rethrown", async () => {
    const getModel = vi.fn(async () => {
      throw new Error("provider exploded");
    });
    const r = await build(getModel).ask({ transcriptId: "t1", question: "What is the marketing budget?", segments, policy: POLICIES.LOCAL_ONLY });
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(JSON.stringify(r)).not.toContain("exploded");
  });
});
