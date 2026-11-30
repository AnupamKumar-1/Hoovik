import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHybridService, RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { clearRecords, recordRun, newRequestId } from "./telemetry.js";
import { checkPanelShape } from "./adapter.js";

const ANCHOR = 1_700_000_000_000;
const CANARY = "ZEBRA-CANARY";
const reply = (text, source) => ({ response: { text: () => text, inferenceSource: source } });
const answer = () => JSON.stringify({ summary: "The team agreed on next steps.", key_points: ["Next steps agreed"], decisions: [{ text: "Go ahead" }], action_items: [{ task: "Send the estimate", owner: null, deadline: null }] });

function recordingModel(source) {
  const prompts = [];
  return {
    prompts,
    initializeDeviceModel: vi.fn(async () => {}),
    generateContent: vi.fn(async (prompt) => {
      prompts.push(prompt);
      return reply(answer(), source);
    }),
  };
}
const serviceWith = (models) => {
  const getModel = vi.fn(async (mode) => (models[mode] ? { status: "ready", model: models[mode] } : { status: "not-configured" }));
  return createHybridService({ getModel, telemetry: { recordRun: vi.fn(recordRun), newRequestId }, isOnline: () => true });
};

const segments = [
  { speaker: "Priya", text: "Yes that sounds great to me", start: 10, end: 14, emotion: "joy", emoji: "" },
  { speaker: "Marcus", text: "I will send the revised estimate on Monday", start: 15, end: 20, emotion: "neutral", emoji: "" },
];
const angry = (name = "p1") => ({
  emotionData: { [name]: Array.from({ length: 5 }, (_, i) => ({ label: "angry", score: 0.9, ts: ANCHOR + (10.4 + i * 0.8) * 1000, modality: "face", anomaly: false })) },
  emotionNames: { [name]: "Priya" },
  anchorMs: ANCHOR,
});

beforeEach(() => clearRecords());

describe("live signals in a hybrid run", () => {
  it("fills discrepancies and live_dominant_emotion, and the result still fits the panel", async () => {
    const local = recordingModel("on_device");
    const r = await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY, live: angry() });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const { insights } = r.analysis;
    expect(insights.discrepancies).toHaveLength(1);
    expect(insights.discrepancies[0]).toMatchObject({ participant: "Priya", nlp_emotion: "joy", live_emotion: "anger", at_sec: 10 });
    expect(insights.speaker_stats.Priya.live_dominant_emotion).toBe("anger");
    expect(checkPanelShape(r.analysis)).toEqual({ ok: true, problems: [] });
  });

  it("without live data nothing changes: no discrepancies, no extra fields", async () => {
    const local = recordingModel("on_device");
    const r = await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY });
    expect(r.analysis.insights.discrepancies).toEqual([]);
    expect(r.analysis.insights.speaker_stats.Priya).not.toHaveProperty("live_dominant_emotion");
  });

  it("live data that cannot be aligned yields no discrepancies and no failure", async () => {
    const local = recordingModel("on_device");
    const live = angry();
    delete live.anchorMs;
    const r = await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY, live });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.analysis.insights.discrepancies).toEqual([]);
    expect(r.analysis.provenance.validationIssues).not.toContain("LIVE_SIGNALS_FAILED");
  });

  it("a failure while comparing leaves the summary intact and records an issue code", async () => {
    const local = recordingModel("on_device");
    const live = { get emotionData() { throw new Error("boom"); } };
    const r = await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY, live });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.analysis.summary).toBe("The team agreed on next steps.");
    expect(r.analysis.insights.discrepancies).toEqual([]);
    expect(r.analysis.provenance.validationIssues).toContain("LIVE_SIGNALS_FAILED");
  });

  it("live readings and names never appear in a prompt, locally or in the cloud", async () => {
    const live = angry();
    live.emotionNames = { p1: `Priya ${CANARY}` };
    const local = recordingModel("on_device");
    await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY, live });
    const cloud = recordingModel("in_cloud");
    const r = await serviceWith({ [MODES.ONLY_IN_CLOUD]: cloud }).summarize({ segments, policy: POLICIES.CLOUD_ONLY, live });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    for (const prompt of [...local.prompts, ...cloud.prompts]) {
      const text = JSON.stringify(prompt);
      expect(text).not.toContain(CANARY);
      expect(text).not.toMatch(/angry|anomaly|modality|emotionData/);
    }
  });

  it("a cloud run still shows the original wording in discrepancies (restored on this device)", async () => {
    const cloud = recordingModel("in_cloud");
    const r = await serviceWith({ [MODES.ONLY_IN_CLOUD]: cloud }).summarize({ segments, policy: POLICIES.CLOUD_ONLY, live: angry() });
    expect(r.analysis.insights.discrepancies[0].participant).toBe("Priya");
    expect(r.analysis.insights.discrepancies[0].said).toBe("Yes that sounds great to me");
  });

  it("the receipt and provenance carry no live names or readings", async () => {
    const live = angry();
    live.emotionNames = { p1: "Priya" };
    const local = recordingModel("on_device");
    const r = await serviceWith({ [MODES.ONLY_ON_DEVICE]: local }).summarize({ segments, policy: POLICIES.LOCAL_ONLY, live });
    expect(JSON.stringify(r.analysis.provenance)).not.toMatch(/emotionData|anomaly|modality|"ts"/);
  });
});
