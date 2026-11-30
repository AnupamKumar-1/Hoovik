import { describe, it, expect } from "vitest";
import { createLiveHistory, collectAnchors, persistLiveHistory, HISTORY_LIMITS } from "./liveHistory.js";

const r = (ts, label = "happy", score = 0.8, extra = {}) => ({ label, score, ts, modality: null, anomaly: false, ...extra });

describe("createLiveHistory: what is kept", () => {
  it("keeps one reading per second per person, not every frame", () => {
    const h = createLiveHistory();
    for (let ts = 1000; ts < 6000; ts += 200) h.record("p1", r(ts));
    expect(h.snapshot().p1.length).toBe(5);
  });

  it("within a second the strongest reading wins, wherever it arrives", () => {
    const h = createLiveHistory();
    h.record("p1", r(1000, "sad", 0.5));
    h.record("p1", r(1200, "happy", 0.9));
    h.record("p1", r(1400, "angry", 0.7));
    expect(h.snapshot().p1).toEqual([{ label: "happy", score: 0.9, ts: 1200, modality: null, anomaly: false }]);
  });

  it("a rising run of scores cannot hold a slot open forever", () => {
    const h = createLiveHistory();
    for (let i = 0; i < 30; i++) h.record("p1", r(1000 + i * 200, "happy", 0.5 + i * 0.01));
    expect(h.snapshot().p1.length).toBe(6);
  });

  it("an anomaly never replaces a clean reading, and a clean one replaces an anomaly", () => {
    const h = createLiveHistory();
    h.record("p1", r(1000, "happy", 0.6));
    h.record("p1", r(1100, "angry", 0.99, { anomaly: true }));
    expect(h.snapshot().p1[0].label).toBe("happy");
    const g = createLiveHistory();
    g.record("p1", r(1000, "angry", 0.99, { anomaly: true }));
    g.record("p1", r(1100, "happy", 0.4));
    expect(g.snapshot().p1[0]).toMatchObject({ label: "happy", anomaly: false });
  });

  it("keeps people apart", () => {
    const h = createLiveHistory();
    h.record("a", r(1000));
    h.record("b", r(1000, "sad"));
    const s = h.snapshot();
    expect(Object.keys(s).sort()).toEqual(["a", "b"]);
    expect(s.b[0].label).toBe("sad");
  });

  it("normalises what it stores", () => {
    const h = createLiveHistory();
    h.record("p1", { label: "  HAPPY ", score: 0.83333, ts: 1000.7, modality: " Face ", anomaly: 1 });
    expect(h.snapshot().p1[0]).toEqual({ label: "happy", score: 0.83, ts: 1001, modality: "face", anomaly: true });
  });

  it("rejects junk without throwing", () => {
    const h = createLiveHistory();
    for (const [pid, reading] of [
      ["", r(1)], [null, r(1)], ["p", null], ["p", []], ["p", "x"], ["p", { label: "", score: 1, ts: 1 }],
      ["p", { label: "happy", score: NaN, ts: 1 }], ["p", { label: "happy", score: 1, ts: Infinity }],
      ["p", { label: 5, score: 1, ts: 1 }], ["p", { label: "happy", score: "0.9", ts: 1 }],
    ]) expect(h.record(pid, reading)).toBe(false);
    expect(h.size()).toBe(0);
    expect(h.snapshot()).toEqual({});
  });

  it("ignores a reading older than the last one kept", () => {
    const h = createLiveHistory();
    h.record("p1", r(5000));
    expect(h.record("p1", r(2000))).toBe(false);
    expect(h.snapshot().p1.length).toBe(1);
  });

  it("accepts a numeric participant id as text", () => {
    const h = createLiveHistory();
    expect(h.record(7, r(1000))).toBe(true);
    expect(Object.keys(h.snapshot())).toEqual(["7"]);
  });
});

describe("createLiveHistory: bounds", () => {
  it("drops the oldest past the per-person cap", () => {
    const h = createLiveHistory({ maxPerParticipant: 5 });
    for (let i = 0; i < 12; i++) h.record("p1", r(i * 1000));
    const ts = h.snapshot().p1.map((x) => x.ts);
    expect(ts).toEqual([7000, 8000, 9000, 10000, 11000]);
  });

  it("stops taking new people past the cap but keeps feeding the ones it has", () => {
    const h = createLiveHistory({ maxParticipants: 2 });
    expect(h.record("a", r(1000))).toBe(true);
    expect(h.record("b", r(1000))).toBe(true);
    expect(h.record("c", r(1000))).toBe(false);
    expect(h.record("a", r(3000))).toBe(true);
    expect(Object.keys(h.snapshot()).sort()).toEqual(["a", "b"]);
  });

  it("one hour at the default rate fits in the default cap", () => {
    expect(3600 * 1000 / HISTORY_LIMITS.minGapMs).toBeLessThanOrEqual(HISTORY_LIMITS.maxPerParticipant);
  });

  it("a long meeting stays bounded", () => {
    const h = createLiveHistory();
    for (let ts = 0; ts < 2 * 3600 * 1000; ts += 250) h.record("p1", r(ts));
    expect(h.snapshot().p1.length).toBe(HISTORY_LIMITS.maxPerParticipant);
  });

  it("snapshot is a copy; changing it does not change the history", () => {
    const h = createLiveHistory();
    h.record("p1", r(1000));
    const s = h.snapshot();
    s.p1[0].label = "x";
    s.p1.push({});
    expect(h.snapshot().p1).toHaveLength(1);
    expect(h.snapshot().p1[0].label).toBe("happy");
  });

  it("clear empties it", () => {
    const h = createLiveHistory();
    h.record("p1", r(1000));
    h.clear();
    expect(h.size()).toBe(0);
    expect(h.record("p1", r(10))).toBe(true);
  });
});

describe("collectAnchors", () => {
  const recorders = { local: { startedAtMs: 1_700_000_000_000 }, peerA: { startedAtMs: 1_700_000_060_000 }, peerB: { startedAtMs: 1_700_000_090_000 } };

  it("uses the user id as the key when the person has one, and keeps the stream id too", () => {
    const a = collectAnchors(recorders, [{ id: "peerA", meta: { userId: "u-a" } }, { id: "peerB", meta: {} }]);
    expect(a).toEqual({ local: 1_700_000_000_000, "u-a": 1_700_000_060_000, peerA: 1_700_000_060_000, peerB: 1_700_000_090_000 });
  });

  it("leaves out a recorder with no usable start time", () => {
    const a = collectAnchors({ x: {}, y: { startedAtMs: NaN }, z: { startedAtMs: 0 }, w: { startedAtMs: -5 }, v: { startedAtMs: "123" }, ok: { startedAtMs: 5000.4 } });
    expect(a).toEqual({ ok: 5000 });
  });

  it("tolerates bad input", () => {
    for (const bad of [null, undefined, [], "x", 5]) expect(collectAnchors(bad)).toEqual({});
    expect(collectAnchors(recorders, null)).toHaveProperty("local");
    expect(collectAnchors(recorders, [null, {}, { id: "peerA" }, { meta: { userId: "u" } }])).toHaveProperty("peerA");
  });
});

describe("persistLiveHistory", () => {
  const mem = (limit = Infinity) => {
    const data = {};
    return {
      data,
      setItem(k, v) {
        const used = Object.entries(data).filter(([key]) => key !== k).reduce((n, [, val]) => n + val.length, 0);
        if (used + v.length > limit) throw new DOMException("full", "QuotaExceededError");
        data[k] = v;
      },
    };
  };
  const history = { p1: Array.from({ length: 200 }, (_, i) => r(1000 * i)) };

  it("saves history and anchors under their own keys, upper-casing the code", () => {
    const s = mem();
    const out = persistLiveHistory(s, " ab12 ", { history, anchors: { p1: 1_700_000_000_000 } });
    expect(out).toEqual({ historySaved: true, anchorsSaved: true, thinned: 0 });
    expect(JSON.parse(s.data["emotionsHistory:AB12"]).p1).toHaveLength(200);
    expect(JSON.parse(s.data["emotionsAnchors:AB12"])).toEqual({ p1: 1_700_000_000_000 });
  });

  it("never writes the key the cloud summary reads", () => {
    const s = mem();
    persistLiveHistory(s, "A", { history, anchors: { p1: 1e12 } });
    expect(Object.keys(s.data).some((k) => k.startsWith("emotions:"))).toBe(false);
  });

  it("thins the history when storage is full instead of losing it", () => {
    const full = JSON.stringify(history).length;
    const s = mem(Math.floor(full * 0.6));
    const out = persistLiveHistory(s, "A", { history });
    expect(out.historySaved).toBe(true);
    expect(out.thinned).toBeGreaterThan(0);
    const saved = JSON.parse(s.data["emotionsHistory:A"]).p1;
    expect(saved.length).toBeLessThan(200);
    expect(saved[0].ts).toBe(0);
  });

  it("gives up quietly when nothing fits", () => {
    const s = mem(10);
    expect(persistLiveHistory(s, "A", { history, anchors: { p: 1e12 } })).toMatchObject({ historySaved: false, anchorsSaved: false });
    expect(s.data).toEqual({});
  });

  it("saves nothing for empty input or a missing code or storage", () => {
    const s = mem();
    expect(persistLiveHistory(s, "A", { history: {}, anchors: {} })).toEqual({ historySaved: false, anchorsSaved: false, thinned: 0 });
    expect(persistLiveHistory(s, "", { history, anchors: { p: 1e12 } }).historySaved).toBe(false);
    expect(persistLiveHistory(null, "A", { history }).historySaved).toBe(false);
    expect(persistLiveHistory({}, "A", { history }).historySaved).toBe(false);
    expect(persistLiveHistory(s, "A").historySaved).toBe(false);
    expect(s.data).toEqual({});
  });

  it("a failing anchor write does not stop the history", () => {
    const s = { data: {}, setItem(k, v) { if (k.startsWith("emotionsAnchors")) throw new Error("no"); this.data[k] = v; } };
    expect(persistLiveHistory(s, "A", { history, anchors: { p: 1e12 } })).toMatchObject({ historySaved: true, anchorsSaved: false });
  });
});
