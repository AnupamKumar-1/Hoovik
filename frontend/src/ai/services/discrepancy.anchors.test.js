import { describe, it, expect } from "vitest";
import { detectDiscrepancies, resolveAlignment, STATUS } from "./discrepancy.js";

// Two people whose recordings started at different moments. Each person's segment is at 10-16 s of THEIR recording,
// so in real time the segments are a minute apart. Priya speaks angry-sounding words while smiling; Marcus is steady.
const PRIYA_START = 1_700_000_000_000;
const MARCUS_START = 1_700_000_060_000;
const seg = (speaker, start, end, text, emotion) => ({ speaker, start, end, text, emotion });
const segments = [
  seg("Priya", 10, 16, "This plan is a disaster and I hate every part of it", "anger"),
  seg("Marcus", 10, 16, "I think this plan is a disaster and I hate it too", "anger"),
];
const readings = (start, label, n = 6) => Array.from({ length: n }, (_, i) => ({ label, score: 0.85, ts: start + 10_000 + i * 1000, modality: "face", anomaly: false }));
const names = { p1: "Priya", p2: "Marcus" };

describe("per-person anchors", () => {
  it("lines each person up with their own recording start", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy"), p2: readings(MARCUS_START, "angry") };
    const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START, p2: MARCUS_START } });
    expect(out.status).toBe(STATUS.OK);
    expect(out.alignment.kind).toBe("anchors");
    expect(out.discrepancies.map((d) => d.participant)).toEqual(["Priya"]);
    expect(out.discrepancies[0]).toMatchObject({ nlp_emotion: "anger", live_emotion: "happy", at_sec: 10 });
  });

  it("one shared anchor leaves the second person with nothing to compare (why per-person anchors exist)", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy"), p2: readings(MARCUS_START, "angry") };
    const shared = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchorMs: PRIYA_START });
    expect(shared.discrepancies.map((d) => d.participant)).toEqual(["Priya"]);
    expect(shared.stats.windows).toBe(1); // Marcus's readings fall a minute outside his window: nothing to evaluate
    const right = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START, p2: MARCUS_START } });
    expect(right.stats.windows).toBe(2);
  });

  it("a person with no anchor and no shared one is skipped, not guessed", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy"), p2: readings(MARCUS_START, "happy") };
    const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START } });
    expect(out.status).toBe(STATUS.OK);
    expect(out.discrepancies.map((d) => d.participant)).toEqual(["Priya"]);
    expect(out.stats.windows).toBe(1);
  });

  it("a shared anchor covers people who have none of their own", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy"), p2: readings(PRIYA_START, "happy") };
    const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START }, anchorMs: PRIYA_START });
    expect(out.discrepancies.map((d) => d.participant).sort()).toEqual(["Marcus", "Priya"]);
  });

  it("per-person anchors win over the shared one", () => {
    const emotionData = { p1: readings(MARCUS_START, "happy") };
    const out = detectDiscrepancies([segments[0]], { emotionData, emotionNames: names, anchors: { p1: MARCUS_START }, anchorMs: PRIYA_START });
    expect(out.discrepancies).toHaveLength(1);
  });

  it("unusable anchors are dropped, and absolute readings then report no anchor", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy") };
    for (const bad of [{ p1: "x" }, { p1: NaN }, { p1: 0 }, { p1: -1 }, { p1: null }, [], "a", 5, null]) {
      const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: bad });
      expect(out.status).toBe(STATUS.NO_ANCHOR);
    }
  });

  it("anchors for people who have no readings change nothing", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy") };
    const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START, ghost: 1_600_000_000_000 } });
    expect(out.discrepancies.map((d) => d.participant)).toEqual(["Priya"]);
  });

  it("a wrong anchor means no result rather than a wrong one", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy") };
    const out = detectDiscrepancies(segments, { emotionData, emotionNames: names, anchors: { p1: PRIYA_START + 5 * 60_000 } });
    expect(out.discrepancies).toEqual([]);
  });

  it("is deterministic and does not change its input", () => {
    const emotionData = { p1: readings(PRIYA_START, "happy"), p2: readings(MARCUS_START, "angry") };
    const live = { emotionData, emotionNames: names, anchors: { p1: PRIYA_START, p2: MARCUS_START } };
    const before = JSON.stringify(live);
    const a = detectDiscrepancies(segments, live);
    const b = detectDiscrepancies(segments, live);
    expect(a).toEqual(b);
    expect(JSON.stringify(live)).toBe(before);
  });
});

describe("resolveAlignment with anchors", () => {
  it("reports the per-person kind and only the usable anchors", () => {
    const a = resolveAlignment({ p: [{ ts: 1_700_000_000_000 }] }, undefined, { p: 5, q: "x" });
    expect(a).toEqual({ ok: true, anchorMs: null, anchors: { p: 5 }, kind: "anchors" });
  });
  it("keeps the shared anchor as the fallback", () => {
    expect(resolveAlignment({ p: [{ ts: 1_700_000_000_000 }] }, 7, { p: 5 })).toMatchObject({ anchorMs: 7, kind: "anchors" });
  });
  it("anchors never override missing data", () => {
    expect(resolveAlignment({}, 5, { p: 5 })).toEqual({ ok: false, reason: STATUS.NO_LIVE_DATA });
  });
  it("the two-argument form behaves as before", () => {
    expect(resolveAlignment({ p: [{ ts: 1_700_000_000_000 }] }, 9)).toEqual({ ok: true, anchorMs: 9, kind: "anchor" });
    expect(resolveAlignment({ p: [{ ts: 1500 }] })).toEqual({ ok: true, anchorMs: 0, kind: "relative" });
  });
});
