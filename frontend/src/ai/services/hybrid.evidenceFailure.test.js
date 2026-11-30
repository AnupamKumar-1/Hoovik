import { describe, it, expect, vi } from "vitest";

// Checking quotes breaks: the summary is still delivered, but without any unchecked quote.
vi.mock("./evidence.js", () => ({
  attachEvidence: () => {
    throw new Error("evidence exploded");
  },
}));

import { createHybridService, RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { newRequestId } from "./telemetry.js";
import { shortMeeting } from "../golden/index.js";
import { goodJson } from "../golden/modelOutputs.js";

describe("evidence failure", () => {
  it("the run still succeeds, quotes are removed, and the issue is recorded", async () => {
    const model = {
      initializeDeviceModel: vi.fn(async () => {}),
      generateContent: vi.fn(async () => ({ response: { text: () => goodJson("short"), inferenceSource: "on_device" } })),
    };
    const getModel = vi.fn(async (mode) => (mode === MODES.ONLY_ON_DEVICE ? { status: "ready", model } : { status: "not-configured" }));
    const svc = createHybridService({ getModel, telemetry: { recordRun: vi.fn(), newRequestId }, isOnline: () => true });
    const r = await svc.summarize({ segments: shortMeeting.segments, policy: POLICIES.LOCAL_ONLY });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.analysis.decisions.length).toBeGreaterThan(0);
    for (const item of [...r.analysis.decisions, ...r.analysis.action_items]) {
      expect(item).not.toHaveProperty("quote");
      expect(item).not.toHaveProperty("evidence");
    }
    expect(r.analysis.provenance.validationIssues).toContain("EVIDENCE_FAILED");
    expect(r.meta.evidence).toBeNull();
  });
});
