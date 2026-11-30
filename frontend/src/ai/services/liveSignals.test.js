import { describe, it, expect } from "vitest";
import { loadLiveSignals } from "./liveSignals.js";

const store = (entries) => ({ getItem: (k) => (k in entries ? entries[k] : null) });
const emotions = { p1: [{ label: "angry", score: 0.9, ts: 1000 }] };

describe("loadLiveSignals", () => {
  it("reads emotions and names for the meeting code, case-insensitively", () => {
    const s = store({ "emotions:ABC-123": JSON.stringify(emotions), "emotionNames:ABC-123": JSON.stringify({ p1: "Priya" }) });
    expect(loadLiveSignals(" abc-123 ", s)).toEqual({ emotionData: emotions, emotionNames: { p1: "Priya" } });
  });
  it("includes the anchor when one was saved", () => {
    const s = store({ "emotions:A": JSON.stringify(emotions), "emotionsAnchor:A": "1700000000000" });
    expect(loadLiveSignals("a", s)).toEqual({ emotionData: emotions, emotionNames: {}, anchorMs: 1700000000000 });
  });
  it("ignores a bad anchor", () => {
    for (const bad of ["abc", "0", "-5", ""]) {
      const s = store({ "emotions:A": JSON.stringify(emotions), "emotionsAnchor:A": bad });
      expect(loadLiveSignals("A", s)).not.toHaveProperty("anchorMs");
    }
  });
  it("returns null when nothing usable is stored", () => {
    expect(loadLiveSignals("A", store({}))).toBeNull();
    expect(loadLiveSignals("A", store({ "emotions:A": "{}" }))).toBeNull();
    expect(loadLiveSignals("A", store({ "emotions:A": "not json" }))).toBeNull();
    expect(loadLiveSignals("A", store({ "emotions:A": "[1,2]" }))).toBeNull();
    expect(loadLiveSignals("", store({ "emotions:": JSON.stringify(emotions) }))).toBeNull();
    expect(loadLiveSignals(undefined, store({}))).toBeNull();
    expect(loadLiveSignals("A", null)).toBeNull();
  });
  it("never throws when storage itself throws", () => {
    const boom = { getItem: () => { throw new Error("denied"); } };
    expect(loadLiveSignals("A", boom)).toBeNull();
  });
  it("bad names do not hide good emotion data", () => {
    const s = store({ "emotions:A": JSON.stringify(emotions), "emotionNames:A": "oops" });
    expect(loadLiveSignals("A", s)).toEqual({ emotionData: emotions, emotionNames: {} });
  });
});

describe("loadLiveSignals: whole-meeting history and per-person anchors (8b)", () => {
  const history = { p1: [{ label: "happy", score: 0.9, ts: 1000 }, { label: "happy", score: 0.9, ts: 2000 }] };
  const anchors = { p1: 1700000000000, p2: 1700000060000 };

  it("prefers the whole-meeting history over the short snapshot", () => {
    const s = store({ "emotions:A": JSON.stringify(emotions), "emotionsHistory:A": JSON.stringify(history) });
    expect(loadLiveSignals("A", s).emotionData).toEqual(history);
  });
  it("works with the history alone", () => {
    expect(loadLiveSignals("A", store({ "emotionsHistory:A": JSON.stringify(history) })).emotionData).toEqual(history);
  });
  it("falls back to the snapshot when the history is missing, empty or broken", () => {
    for (const bad of [undefined, "{}", "nope", "[1]"]) {
      const entries = { "emotions:A": JSON.stringify(emotions) };
      if (bad !== undefined) entries["emotionsHistory:A"] = bad;
      expect(loadLiveSignals("A", store(entries)).emotionData).toEqual(emotions);
    }
  });
  it("includes per-person anchors, dropping unusable ones", () => {
    const s = store({ "emotions:A": JSON.stringify(emotions), "emotionsAnchors:A": JSON.stringify({ ...anchors, bad: "x", zero: 0, neg: -4, nul: null }) });
    expect(loadLiveSignals("A", s).anchors).toEqual(anchors);
  });
  it("leaves anchors out when there are none or the entry is broken", () => {
    for (const raw of [undefined, "{}", "nope", "[1]", JSON.stringify({ a: "x" })]) {
      const entries = { "emotions:A": JSON.stringify(emotions) };
      if (raw !== undefined) entries["emotionsAnchors:A"] = raw;
      expect(loadLiveSignals("A", store(entries))).not.toHaveProperty("anchors");
    }
  });
  it("can carry the shared anchor and the per-person anchors together", () => {
    const s = store({ "emotions:A": JSON.stringify(emotions), "emotionsAnchor:A": "1700000000000", "emotionsAnchors:A": JSON.stringify(anchors) });
    expect(loadLiveSignals("A", s)).toMatchObject({ anchorMs: 1700000000000, anchors });
  });
});

