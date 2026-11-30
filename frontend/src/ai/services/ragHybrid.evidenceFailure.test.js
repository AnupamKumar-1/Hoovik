import { describe, it, expect, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

// The evidence index cannot be built: no quote can be checked, so the answer must not be shown as grounded.
vi.mock("./evidence.js", async (orig) => ({
  ...(await orig()),
  buildEvidenceIndex: () => {
    throw new Error("evidence exploded");
  },
}));

import { createRagHybridService } from "./ragHybrid.js";
import { RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { newRequestId } from "./telemetry.js";
import { createSessionStore } from "./ragSessions.js";

const segments = [{ speaker: "Priya", start: 0, end: 8, text: "The marketing budget for the spring campaign is approved at forty thousand dollars." }];

// One fake model answers both steps: the selection prompt gets the first passage, the answer prompt gets `answerJson`.
const selecting = (prompt) => prompt.includes("deciding which parts of one meeting to read");
const modelFor = (answerJson, source = "on_device") => ({
  initializeDeviceModel: vi.fn(async () => {}),
  generateContent: vi.fn(async (prompt) => ({ response: { text: () => (selecting(prompt) ? JSON.stringify({ passages: [1] }) : answerJson), inferenceSource: source } })),
});

describe("evidence failure", () => {
  it("withholds the answer instead of presenting unchecked quotes", async () => {
    const model = modelFor(JSON.stringify({ found: true, answer: "Forty thousand.", quotes: [{ passage: 1, quote: "approved at forty thousand dollars" }] }));
    const f = new IDBFactory();
    const svc = createRagHybridService({
      getModel: async (mode) => (mode === MODES.ONLY_ON_DEVICE ? { status: "ready", model } : { status: "not-configured" }),
      telemetry: { recordRun: vi.fn(), newRequestId },
      isOnline: () => true,
      sessions: createSessionStore({ indexedDB: f }),
      witness: { start: () => ({ stop: () => ({ methods: { fetch: true }, durationMs: 0, startedAt: "x", counts: { total: 0, sameOrigin: 0, firebase: 0, ai: 0, other: 0 }, hosts: { firebase: [], ai: [], other: [] } }) }) },
    });
    const r = await svc.ask({ transcriptId: "t1", question: "What is the marketing budget?", segments, policy: POLICIES.LOCAL_ONLY });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer.found).toBe(false);
    expect(r.answer.reason).toBe("unverified");
    expect(JSON.stringify(r)).not.toContain("Forty thousand");
  });
});
