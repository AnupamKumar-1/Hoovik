import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHybridService, RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { checkPanelShape } from "./adapter.js";
import { clearRecords, recordRun, newRequestId } from "./telemetry.js";
import { redactTranscript } from "./cloudPreview.js";
import { isEvidence, summariseEvidence } from "./evidence.js";
import { shortMeeting, longMeeting, piiMeeting } from "../golden/index.js";
import { goodJson, goodOutput } from "../golden/modelOutputs.js";

const reply = (text, source = "on_device") => ({ response: { text: () => text, inferenceSource: source } });
function fakeModel(impl) {
  let n = 0;
  return {
    prompts: [],
    initializeDeviceModel: vi.fn(async () => {}),
    generateContent: vi.fn(async function (prompt) {
      this.prompts.push(prompt);
      return impl(prompt, n++);
    }),
  };
}
const serviceWith = (models, extra = {}) => {
  const getModel = vi.fn(async (mode) => (models[mode] ? { status: "ready", model: models[mode] } : { status: "not-configured" }));
  return createHybridService({ getModel, telemetry: { recordRun: vi.fn(recordRun), newRequestId }, isOnline: () => true, ...extra });
};
const local = (m) => serviceWith({ [MODES.ONLY_ON_DEVICE]: m });
const run = (svc, o = {}) => svc.summarize({ segments: shortMeeting.segments, policy: POLICIES.LOCAL_ONLY, ...o });

beforeEach(() => clearRecords());

describe("evidence in a finished summary", () => {
  it("verified quotes carry where and when, pointing into the transcript as given", async () => {
    const r = await run(local(fakeModel(() => reply(goodJson("short")))));
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const { decisions, action_items } = r.analysis;
    for (const item of [...decisions, ...action_items]) {
      expect(isEvidence(item.evidence), JSON.stringify(item)).toBe(true);
      expect(item.evidence.status).toBe("verified");
      const said = shortMeeting.segments[item.evidence.segment];
      expect(said.text.toLowerCase()).toContain(item.quote.toLowerCase().slice(0, 10));
      expect(said.speaker).toBe(item.evidence.speaker);
    }
    expect(action_items.find((a) => a.owner === "Marcus").evidence.speaker).toBe("Marcus");
    expect(r.meta.evidence).toEqual({ total: 6, verified: 6, unverified: 0, byMatch: { exact: 6, normalised: 0, fuzzy: 0 } });
    expect(summariseEvidence(r.analysis)).toEqual({ total: 6, verified: 6, unverified: 0 });
    expect(r.analysis.provenance.validationIssues).not.toContain("QUOTE_UNVERIFIED");
    expect(checkPanelShape(r.analysis)).toEqual({ ok: true, problems: [] });
  });

  it("an invented quote is dropped, the item is kept and marked unverified, and the run says so", async () => {
    const out = goodOutput("short");
    out.action_items[0].quote = "I solemnly promise to rewrite the entire backend in Rust";
    out.decisions[0] = { text: out.decisions[0].text };
    const r = await run(local(fakeModel(() => reply(JSON.stringify(out)))));
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const a0 = r.analysis.action_items[0];
    expect(a0).toMatchObject({ task: out.action_items[0].task, owner: "Marcus", deadline: "Wednesday" });
    expect(a0.evidence).toEqual({ status: "unverified" });
    expect(a0).not.toHaveProperty("quote");
    expect(JSON.stringify(r.analysis)).not.toContain("Rust");
    expect(r.analysis.decisions[0].evidence).toEqual({ status: "unverified" });
    expect(r.meta.evidence).toMatchObject({ total: 6, verified: 4, unverified: 2 });
    expect(r.analysis.provenance.validationIssues).toContain("QUOTE_UNVERIFIED");
  });

  it("a quote that copies the line prefix or changes case and punctuation still verifies", async () => {
    const out = goodOutput("short");
    out.action_items[0].quote = "[0:41] Marcus: I WILL FIX THE ONBOARDING CRASH, BY WEDNESDAY";
    const r = await run(local(fakeModel(() => reply(JSON.stringify(out)))));
    expect(r.analysis.action_items[0].evidence).toMatchObject({ status: "verified", match: "normalised", speaker: "Marcus" });
  });

  it("the model cannot supply evidence of its own", async () => {
    const out = goodOutput("short");
    out.action_items[0].evidence = { status: "verified", match: "exact", segment: 999, span: 1, start: 0, end: 1, speaker: "Nobody" };
    out.action_items[0].quote = "not in the meeting at all, nothing like it";
    const r = await run(local(fakeModel(() => reply(JSON.stringify(out)))));
    expect(r.analysis.action_items[0].evidence).toEqual({ status: "unverified" });
  });

  it("segment positions refer to the array the person's view was given, not to the cleaned copy", async () => {
    const original = shortMeeting.segments;
    const idx = original.findIndex((s) => s.text.startsWith("I will fix the onboarding crash"));
    const messy = [{ speaker: "Priya", text: "   ", start: 0, end: 0 }, null, ...original, { ...original[idx] }];
    const r = await run(local(fakeModel(() => reply(goodJson("short")))), { segments: messy });
    const a = r.analysis.action_items.find((x) => x.owner === "Marcus");
    expect(a.evidence.segment).toBe(idx + 2);
    expect(messy[a.evidence.segment].text).toContain("I will fix the onboarding crash");
  });

  it("old-style output with no quotes still works: every item is unverified, nothing breaks", async () => {
    const out = JSON.stringify({ summary: "s", key_points: [], decisions: [{ text: "d" }], action_items: [{ task: "t", owner: null, deadline: null }] });
    const r = await run(local(fakeModel(() => reply(out))));
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.analysis.decisions[0].evidence).toEqual({ status: "unverified" });
    expect(r.meta.evidence).toMatchObject({ total: 2, verified: 0, unverified: 2 });
  });

  it("the prompt asks for a quote, word for word, without the time and the speaker", async () => {
    const m = fakeModel(() => reply(goodJson("short")));
    await run(local(m));
    expect(m.prompts[0]).toMatch(/quote: for every decision and action item/);
    expect(m.prompts[0]).toMatch(/word for word/);
    expect(m.prompts[0]).toMatch(/Leave out the \[m:ss\] time and the speaker's name/);
  });
});

describe("evidence when the text went through redaction", () => {
  const { redacted } = redactTranscript(piiMeeting.segments);
  const MARCUS = redacted[5].speaker;
  const MARIA = redacted[5].text.match(/<PERSON_\d+>/)?.[0];

  it("the model's quote has placeholders; the stored quote and evidence use the original words", async () => {
    // The model sees redacted text, so it quotes redacted text.
    const quote = redacted[5].text.replace(/\.$/, "");
    expect(quote).toContain(MARIA);
    const cloud = fakeModel(() => reply(JSON.stringify({
      summary: "The team will counter the offer.",
      key_points: [],
      decisions: [],
      action_items: [{ task: `send ${MARIA} the counter proposal`, owner: MARCUS, deadline: "Thursday", quote }],
    }), "in_cloud"));
    const svc = serviceWith({ [MODES.ONLY_IN_CLOUD]: cloud });
    const r = await svc.summarize({ segments: piiMeeting.segments, policy: POLICIES.CLOUD_ONLY });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const a = r.analysis.action_items[0];
    // Putting placeholders back restores the first spelling of the name ("Maria Lopez"), not the short form said in
    // this line ("Maria"), so the quote is a near match and the stored quote is the transcript's own line.
    expect(a.evidence).toMatchObject({ status: "verified", match: "fuzzy", speaker: "Marcus" });
    expect(a.quote).toBe("I will send Maria the counter proposal by Thursday.");
    expect(piiMeeting.segments[a.evidence.segment].text).toContain("counter proposal");
    expect(a.task).toContain("Maria");
    expect(cloud.prompts[0]).not.toContain("Maria");
  });

  it("a placeholder the model made up is never shown: the quote is either the transcript's own line or dropped", async () => {
    const cloud = fakeModel(() => reply(JSON.stringify({
      summary: "s", key_points: [], decisions: [],
      action_items: [{ task: "x", owner: null, deadline: null, quote: "I will send <PERSON_99> the counter proposal by Thursday" }],
    }), "in_cloud"));
    const r = await serviceWith({ [MODES.ONLY_IN_CLOUD]: cloud }).summarize({ segments: piiMeeting.segments, policy: POLICIES.CLOUD_ONLY });
    const a = r.analysis.action_items[0];
    expect(JSON.stringify(a)).not.toMatch(/PERSON_\d+/);
    if (a.evidence.status === "verified") expect(a.quote).toBe("I will send Maria the counter proposal by Thursday.");
    else expect(a).not.toHaveProperty("quote");
  });
});

describe("evidence across chunks and the merge step", () => {
  const items = longMeeting.expected.actionItems;
  const first = items[0];
  const last = items[items.length - 1];
  const part = (item, n) => JSON.stringify({
    summary: `Part ${n}.`, key_points: [],
    decisions: [],
    action_items: [{ task: item.task, owner: item.owner, deadline: item.deadline, quote: item.quote }],
  });

  it("merged items get their quotes back from the part they came from; the merge prompt holds no quotes", async () => {
    const m = fakeModel((_p, i) => {
      if (i === 0) return reply(part(first, 1));
      if (i === 1) return reply(part(last, 2));
      // The merge model rewords a little and invents a quote of its own for the first item.
      return reply(JSON.stringify({
        summary: "Merged.", key_points: [], decisions: [],
        action_items: [{ task: first.task, owner: first.owner, deadline: first.deadline, quote: "an invented merge quote" }, { task: last.task, owner: last.owner, deadline: last.deadline }],
      }));
    });
    const r = await run(local(m), { segments: longMeeting.segments });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(m.prompts[2]).not.toContain(first.quote);
    const [a, b] = r.analysis.action_items;
    expect(a.quote).toBe(first.quote);
    expect(b.quote).toBe(last.quote);
    expect(a.evidence).toMatchObject({ status: "verified", match: "exact" });
    expect(b.evidence).toMatchObject({ status: "verified", match: "exact" });
    expect(longMeeting.segments[a.evidence.segment].text).toContain(first.quote);
    expect(longMeeting.segments[b.evidence.segment].text).toContain(last.quote);
    expect(a.evidence.start).toBeLessThan(b.evidence.start);
    expect(JSON.stringify(r.analysis)).not.toContain("invented merge quote");
  });

  it("when the merge falls back to a plain union, the quotes still come through", async () => {
    const m = fakeModel((_p, i) => (i === 0 ? reply(part(first, 1)) : i === 1 ? reply(part(last, 2)) : reply("not json at all")));
    const r = await run(local(m), { segments: longMeeting.segments });
    expect(r.analysis.provenance.validationIssues).toContain("MERGE_FALLBACK");
    expect(r.analysis.action_items.map((x) => x.evidence.status)).toEqual(["verified", "verified"]);
  });

  it("a merged item that matches no part has no quote and is unverified", async () => {
    const m = fakeModel((_p, i) => (i < 2 ? reply(part(i === 0 ? first : last, i + 1)) : reply(JSON.stringify({
      summary: "Merged.", key_points: [], decisions: [],
      action_items: [{ task: "migrate every service to a new vendor", owner: null, deadline: null, quote: first.quote }],
    }))));
    const r = await run(local(m), { segments: longMeeting.segments });
    expect(r.analysis.action_items[0].evidence).toEqual({ status: "unverified" });
    expect(r.analysis.action_items[0]).not.toHaveProperty("quote");
  });
});
