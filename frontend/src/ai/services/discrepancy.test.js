import { describe, it, expect } from "vitest";
import {
  THRESHOLDS,
  STATUS,
  applyLiveSignals,
  detectDiscrepancies,
  dominantLive,
  liveLabel,
  matchSpeakers,
  normalizeName,
  resolveAlignment,
} from "./discrepancy.js";
import { checkPanelShape } from "./adapter.js";
import { computeInsights } from "./insights.js";

const ANCHOR = 1_700_000_000_000; // epoch ms of transcript time zero
const seg = (speaker, text, start, end, emotion = "neutral") => ({ speaker, text, start, end, emotion, emoji: "" });
const SAID = "Yes that sounds great to me";

/** n readings spread evenly across [fromSec, toSec] of transcript time. */
function readings(label, score, fromSec, toSec, n = 5, extra = {}) {
  return Array.from({ length: n }, (_, i) => ({
    label,
    score,
    ts: ANCHOR + (fromSec + ((toSec - fromSec) * (i + 0.5)) / n) * 1000,
    modality: "face",
    anomaly: false,
    ...extra,
  }));
}
const live = (emotionData, emotionNames = { p1: "Priya", p2: "Marcus" }, anchorMs = ANCHOR) => ({ emotionData, emotionNames, anchorMs });

const SEGS = [seg("Priya", SAID, 10, 14, "joy"), seg("Marcus", "I will send the revised estimate on Monday", 15, 20, "neutral")];

describe("name normalisation and matching", () => {
  it("ignores case, punctuation, spacing and accents, in any script", () => {
    expect(normalizeName("  Priya S. ")).toBe("priyas");
    expect(normalizeName("José-María")).toBe("josemaria");
    expect(normalizeName("प्रिया")).not.toBe("");
    expect(normalizeName("")).toBe("");
    expect(normalizeName(null)).toBe("");
    expect(normalizeName("!!!")).toBe("");
  });

  it("matches exactly first", () => {
    const m = matchSpeakers(["Priya", "Marcus"], { a: "priya", b: "MARCUS" });
    expect(m.get("Priya")).toEqual({ pids: ["a"], how: "exact" });
    expect(m.get("Marcus")).toEqual({ pids: ["b"], how: "exact" });
  });

  it("falls back to a prefix match in either direction", () => {
    const m = matchSpeakers(["Priya", "Marcus Webb"], { a: "Priya Sharma", b: "Marcus" });
    expect(m.get("Priya")).toEqual({ pids: ["a"], how: "prefix" });
    expect(m.get("Marcus Webb")).toEqual({ pids: ["b"], how: "prefix" });
  });

  it("leaves a speaker unmatched when no participant fits", () => {
    const m = matchSpeakers(["SPEAKER_00", "Unknown"], { a: "Priya" });
    expect(m.size).toBe(0);
  });

  it("collision: a label that fits two different people is ambiguous, not guessed", () => {
    const m = matchSpeakers(["Sam"], { a: "Sam Lee", b: "Sam Wu" });
    expect(m.has("Sam")).toBe(false);
    expect(m.ambiguous.has("Sam")).toBe(true);
  });

  it("collision: two labels cannot both claim the same participant by prefix", () => {
    const m = matchSpeakers(["Sam", "Samuel"], { a: "Samuel Jones" });
    expect(m.has("Sam")).toBe(false);
    expect(m.ambiguous.has("Sam")).toBe(true);
  });

  it("an exact match keeps its participant even when another label is a prefix of it", () => {
    const m = matchSpeakers(["Sam", "Samuel"], { a: "Sam", b: "Samuel" });
    expect(m.get("Sam")).toEqual({ pids: ["a"], how: "exact" });
    expect(m.get("Samuel")).toEqual({ pids: ["b"], how: "exact" });
  });

  it("very short names never match by prefix", () => {
    const m = matchSpeakers(["Al"], { a: "Alexander" });
    expect(m.has("Al")).toBe(false);
  });

  it("empty names never match anything", () => {
    const m = matchSpeakers(["!!!", ""], { a: "", b: "???" });
    expect(m.size).toBe(0);
  });

  it("the same person under two participant ids is combined", () => {
    const m = matchSpeakers(["Priya"], { a: "Priya", b: "priya" });
    expect(m.get("Priya").pids).toEqual(["a", "b"]);
  });

  it("is safe with missing or odd names", () => {
    expect(matchSpeakers(["Priya"], undefined).size).toBe(0);
    expect(matchSpeakers(["Priya"], [1, 2]).size).toBe(0);
    expect(matchSpeakers([], { a: "Priya" }).size).toBe(0);
  });
});

describe("label vocabularies", () => {
  it.each([["happy", "happy"], ["sad", "sadness"], ["angry", "anger"], ["fearful", "fear"], ["neutral/calm", "neutral"], ["Disgust", "disgust"]])("maps live %s to %s", (raw, out) => {
    expect(liveLabel(raw)).toBe(out);
  });
  it("rejects labels it does not know", () => {
    expect(liveLabel("ecstatic")).toBeNull();
    expect(liveLabel(undefined)).toBeNull();
  });
});

describe("clock alignment", () => {
  it("an anchor never overrides missing data", () => {
    expect(resolveAlignment({}, ANCHOR)).toEqual({ ok: false, reason: STATUS.NO_LIVE_DATA });
  });
  it("uses an explicit anchor", () => {
    expect(resolveAlignment({ p: [{ ts: ANCHOR }] }, ANCHOR)).toEqual({ ok: true, anchorMs: ANCHOR, kind: "anchor" });
  });
  it("treats small timestamps as milliseconds from the start", () => {
    expect(resolveAlignment({ p: [{ ts: 1500 }, { ts: 9000 }] }, undefined)).toEqual({ ok: true, anchorMs: 0, kind: "relative" });
  });
  it("does not guess when timestamps are absolute and there is no anchor", () => {
    expect(resolveAlignment({ p: [{ ts: ANCHOR + 5000 }] }, undefined)).toEqual({ ok: false, reason: STATUS.NO_ANCHOR });
  });
  it("reports no data when there are no usable timestamps", () => {
    expect(resolveAlignment({}, undefined).reason).toBe(STATUS.NO_LIVE_DATA);
    expect(resolveAlignment({ p: [{ ts: "x" }, null] }, undefined).reason).toBe(STATUS.NO_LIVE_DATA);
    expect(resolveAlignment(undefined, undefined).reason).toBe(STATUS.NO_LIVE_DATA);
  });
});

describe("statuses", () => {
  it("empty transcript", () => {
    expect(detectDiscrepancies([], live({}))).toMatchObject({ status: STATUS.NO_SEGMENTS, discrepancies: [] });
    expect(detectDiscrepancies(undefined, live({}))).toMatchObject({ status: STATUS.NO_SEGMENTS });
  });
  it("no live data", () => {
    expect(detectDiscrepancies(SEGS, undefined).status).toBe(STATUS.NO_LIVE_DATA);
    expect(detectDiscrepancies(SEGS, live({})).status).toBe(STATUS.NO_LIVE_DATA);
  });
  it("an anchor with no readings at all is still no live data", () => {
    expect(detectDiscrepancies(SEGS, live({ p1: [] })).status).toBe(STATUS.NO_LIVE_DATA);
  });
  it("absolute timestamps without an anchor give nothing, and say why", () => {
    const r = detectDiscrepancies(SEGS, { emotionData: { p1: readings("angry", 0.9, 10, 14) }, emotionNames: { p1: "Priya" } });
    expect(r.status).toBe(STATUS.NO_ANCHOR);
    expect(r.discrepancies).toEqual([]);
  });
  it("no speaker matches any participant", () => {
    const r = detectDiscrepancies(SEGS, live({ p9: readings("angry", 0.9, 10, 14) }, { p9: "Someone Else" }));
    expect(r.status).toBe(STATUS.NO_MATCH);
    expect(r.stats.unmatched).toBe(2);
  });
});

describe("time windows", () => {
  const run = (data) => detectDiscrepancies(SEGS, live(data));

  it("flags a clear mismatch inside the segment window", () => {
    const r = run({ p1: readings("angry", 0.9, 10, 14) });
    expect(r.status).toBe(STATUS.OK);
    expect(r.discrepancies).toHaveLength(1);
  });
  it("ignores readings outside the window", () => {
    expect(run({ p1: [...readings("angry", 0.9, 0, 9.5), ...readings("angry", 0.9, 14.5, 30)] }).discrepancies).toEqual([]);
  });
  it("includes readings exactly on the window edges", () => {
    const edge = [10, 11, 12, 14].map((s) => ({ label: "angry", score: 0.9, ts: ANCHOR + s * 1000, modality: "face", anomaly: false }));
    expect(run({ p1: edge }).discrepancies).toHaveLength(1);
  });
  it("an empty window produces nothing", () => {
    const r = run({ p1: readings("angry", 0.9, 40, 50) });
    expect(r.discrepancies).toEqual([]);
    expect(r.stats.windows).toBe(0);
  });
  it("readings of another participant are not used for this speaker", () => {
    expect(run({ p2: readings("angry", 0.9, 10, 14) }).discrepancies).toEqual([]);
  });
  it("works with timestamps relative to the start when no anchor is given", () => {
    const rel = readings("angry", 0.9, 10, 14).map((r) => ({ ...r, ts: r.ts - ANCHOR }));
    const r = detectDiscrepancies(SEGS, { emotionData: { p1: rel }, emotionNames: { p1: "Priya" } });
    expect(r.discrepancies).toHaveLength(1);
  });
});

describe("thresholds: start strict", () => {
  const flagged = (data, segs = SEGS, over) => detectDiscrepancies(segs, live(data), over).discrepancies;

  it("clear opposite mismatch is flagged with the cautious shape", () => {
    const [d] = flagged({ p1: readings("angry", 0.85, 10, 14) });
    expect(d).toMatchObject({ participant: "Priya", at_sec: 10, said: SAID, nlp_emotion: "joy", live_emotion: "anger", modality: "face" });
    expect(d.note).toMatch(/mismatch between signals, not a conclusion/);
  });
  it("works in the other direction (negative speech, positive live)", () => {
    const segs = [seg("Priya", "This is a really frustrating delay for us", 10, 14, "anger")];
    expect(flagged({ p1: readings("happy", 0.9, 10, 14) }, segs)).toHaveLength(1);
  });
  it("mild difference is not flagged: neutral speech against negative live", () => {
    const segs = [seg("Priya", SAID, 10, 14, "neutral")];
    expect(flagged({ p1: readings("angry", 0.95, 10, 14) }, segs)).toEqual([]);
  });
  it("neutral live is never a mismatch", () => {
    expect(flagged({ p1: readings("neutral", 0.95, 10, 14) })).toEqual([]);
  });
  it("two negative emotions are not a mismatch", () => {
    const segs = [seg("Priya", "This is a really frustrating delay for us", 10, 14, "anger")];
    expect(flagged({ p1: readings("sad", 0.9, 10, 14) }, segs)).toEqual([]);
  });
  it("surprise on either side never counts", () => {
    expect(flagged({ p1: readings("angry", 0.9, 10, 14) }, [seg("Priya", SAID, 10, 14, "surprise")])).toEqual([]);
  });
  it("agreement is not flagged", () => {
    expect(flagged({ p1: readings("happy", 0.9, 10, 14) })).toEqual([]);
  });
  it("low-confidence readings are ignored", () => {
    expect(flagged({ p1: readings("angry", 0.5, 10, 14, 8) })).toEqual([]);
  });
  it("anomaly-flagged readings are ignored", () => {
    expect(flagged({ p1: readings("angry", 0.95, 10, 14, 8, { anomaly: true }) })).toEqual([]);
  });
  it("too few readings is not enough", () => {
    expect(flagged({ p1: readings("angry", 0.9, 10, 14, 2) })).toEqual([]);
    expect(flagged({ p1: readings("angry", 0.9, 10, 14, 3) })).toHaveLength(1);
  });
  it("a mixed window with no clear winner is not flagged", () => {
    expect(flagged({ p1: [...readings("angry", 0.9, 10, 12, 3), ...readings("happy", 0.9, 12, 14, 3)] })).toEqual([]);
  });
  it("many unusable readings in the window cancel a few confident ones", () => {
    expect(flagged({ p1: [...readings("angry", 0.9, 10, 14, 3), ...readings("neutral", 0.2, 10, 14, 6)] })).toEqual([]);
  });
  it("unknown labels and out-of-range scores are dropped, not trusted", () => {
    const junk = [...readings("ecstatic", 0.9, 10, 14, 6), ...readings("angry", 1.5, 10, 14, 6), ...readings("angry", -1, 10, 14, 6), ...readings("angry", NaN, 10, 14, 6)];
    expect(flagged({ p1: junk })).toEqual([]);
  });
  it("short or very brief segments are skipped", () => {
    expect(flagged({ p1: readings("angry", 0.9, 10, 14) }, [seg("Priya", "Sounds good", 10, 14, "joy")])).toEqual([]);
    expect(flagged({ p1: readings("angry", 0.9, 10, 10.5) }, [seg("Priya", SAID, 10, 10.5, "joy")])).toEqual([]);
  });
  it("thresholds can be tightened by the caller", () => {
    expect(flagged({ p1: readings("angry", 0.7, 10, 14) }, SEGS, { minLiveConfidence: 0.8 })).toEqual([]);
  });
  it("uses the fixed defaults", () => {
    expect(THRESHOLDS).toMatchObject({ minLiveConfidence: 0.6, minReadings: 3, maxDiscrepancies: 10 });
    expect(Object.isFrozen(THRESHOLDS)).toBe(true);
  });
});

describe("dominantLive", () => {
  const r = (label, score, modality = "face") => ({ label, score, ts: 0, modality });
  it("returns the winning label with count, share, mean score and modality", () => {
    const d = dominantLive([r("anger", 0.8), r("anger", 0.9), r("anger", 0.7), r("fear", 0.65)]);
    expect(d.label).toBe("anger");
    expect(d.count).toBe(4);
    expect(d.modality).toBe("face");
    expect(d.share).toBeGreaterThan(0.7);
    expect(d.meanScore).toBeCloseTo(0.8, 5);
  });
  it("is null for empty input", () => {
    expect(dominantLive([])).toBeNull();
  });
  it("breaks exact ties the same way every time", () => {
    const a = dominantLive([r("anger", 0.8), r("fear", 0.8), r("anger", 0.8), r("fear", 0.8)], { ...THRESHOLDS, minDominantShare: 0.5 });
    const b = dominantLive([r("fear", 0.8), r("anger", 0.8), r("fear", 0.8), r("anger", 0.8)], { ...THRESHOLDS, minDominantShare: 0.5 });
    expect(a.label).toBe(b.label);
  });
  it("modality is omitted when readings carry none", () => {
    expect(dominantLive([r("anger", 0.8, null), r("anger", 0.8, null), r("anger", 0.8, null)]).modality).toBeNull();
  });
});

describe("repeats, caps and speaker summaries", () => {
  it("the same mismatch repeating within 20 seconds counts once", () => {
    const segs = [seg("Priya", SAID, 10, 14, "joy"), seg("Priya", `${SAID} again`, 16, 20, "joy"), seg("Priya", `${SAID} later`, 60, 64, "joy")];
    const data = { p1: [...readings("angry", 0.8, 10, 14), ...readings("angry", 0.95, 16, 20), ...readings("angry", 0.9, 60, 64)] };
    const r = detectDiscrepancies(segs, live(data));
    expect(r.discrepancies.map((d) => d.at_sec)).toEqual([16, 60]); // the stronger of the first two is kept
  });
  it("caps the number reported and keeps them in time order", () => {
    const segs = Array.from({ length: 15 }, (_, i) => seg("Priya", `${SAID} number ${i}`, 100 * i, 100 * i + 4, "joy"));
    const data = { p1: segs.flatMap((s, i) => readings("angry", 0.7 + i * 0.01, s.start, s.end)) };
    const out = detectDiscrepancies(segs, live(data)).discrepancies;
    expect(out).toHaveLength(THRESHOLDS.maxDiscrepancies);
    expect(out.map((d) => d.at_sec)).toEqual([...out.map((d) => d.at_sec)].sort((a, b) => a - b));
    expect(out.map((d) => d.at_sec)).not.toContain(0); // the weakest were dropped
  });
  it("shortens a long quote on a word boundary", () => {
    const long = "word ".repeat(60).trim();
    const segs = [seg("Priya", long, 10, 14, "joy")];
    const [d] = detectDiscrepancies(segs, live({ p1: readings("angry", 0.9, 10, 14) })).discrepancies;
    expect(d.said.length).toBeLessThanOrEqual(THRESHOLDS.maxQuoteChars + 1);
    expect(d.said.endsWith("…")).toBe(true);
    expect(d.said).not.toMatch(/\bwor…$/);
  });
  it("reports each speaker's live dominant emotion", () => {
    const r = detectDiscrepancies(SEGS, live({ p1: readings("angry", 0.9, 10, 14), p2: readings("happy", 0.9, 15, 20) }));
    expect(r.speakerLive).toEqual({ Priya: "anger", Marcus: "happy" });
  });
});

describe("determinism and safety", () => {
  const data = () => ({ p1: [...readings("angry", 0.9, 10, 14), ...readings("fearful", 0.7, 10, 14, 2)] });

  it("same input, same output, whatever the order of readings", () => {
    const a = detectDiscrepancies(SEGS, live(data()));
    const shuffled = data();
    shuffled.p1.reverse();
    const b = detectDiscrepancies(SEGS, live(shuffled));
    expect(b).toEqual(a);
    expect(detectDiscrepancies(SEGS, live(data()))).toEqual(a);
  });
  it("does not modify its input", () => {
    const frozen = JSON.parse(JSON.stringify({ segs: SEGS, live: live(data()) }));
    const deepFreeze = (o) => { Object.values(o).forEach((v) => typeof v === "object" && v && deepFreeze(v)); return Object.freeze(o); };
    deepFreeze(frozen);
    expect(() => detectDiscrepancies(frozen.segs, frozen.live)).not.toThrow();
  });
  it("tolerates garbage in the live records", () => {
    const messy = { p1: [null, 5, "x", {}, { label: "angry" }, { label: "angry", score: 0.9 }, ...readings("angry", 0.9, 10, 14)], p2: "nope", p3: null };
    expect(() => detectDiscrepancies(SEGS, live(messy))).not.toThrow();
    expect(detectDiscrepancies(SEGS, live(messy)).discrepancies).toHaveLength(1);
  });
  it("stats are counts only and carry no text", () => {
    const r = detectDiscrepancies([seg("Priya", "ZEBRA-CANARY said this loudly", 10, 14, "joy")], live({ p1: readings("angry", 0.9, 10, 14) }, { p1: "Priya" }));
    expect(Object.values(r.stats).every((v) => typeof v === "number")).toBe(true);
    expect(JSON.stringify(r.stats)).not.toMatch(/ZEBRA/);
  });
  it("handles a long meeting with many readings quickly", () => {
    const segs = Array.from({ length: 2000 }, (_, i) => seg("Priya", `${SAID} ${i}`, i * 5, i * 5 + 4, i % 2 ? "joy" : "neutral"));
    const big = { p1: Array.from({ length: 40000 }, (_, i) => ({ label: "angry", score: 0.9, ts: ANCHOR + i * 250, modality: "face", anomaly: false })) };
    const t0 = Date.now();
    detectDiscrepancies(segs, live(big));
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("output contract with the summary panel", () => {
  const transcript = [...SEGS, seg("Priya", "Honestly I am fine with whatever you decide", 30, 35, "joy")];
  const data = { p1: [...readings("angry", 0.9, 10, 14), ...readings("angry", 0.8, 30, 35)], p2: readings("happy", 0.9, 15, 20) };

  it("discrepancies pass the same shape checks the panel relies on", () => {
    const merged = applyLiveSignals(computeInsights(transcript), detectDiscrepancies(transcript, live(data)));
    expect(merged.discrepancies.length).toBeGreaterThan(0);
    expect(checkPanelShape({ summary: "x", insights: merged })).toEqual({ ok: true, problems: [] });
  });
  it("every field fits the server's length limits", () => {
    const { discrepancies } = detectDiscrepancies(transcript, live(data));
    for (const d of discrepancies) {
      expect(d.participant.length).toBeLessThanOrEqual(120);
      expect(d.said.length).toBeLessThanOrEqual(600);
      expect(d.note.length).toBeLessThanOrEqual(600);
      expect(d.nlp_emotion.length).toBeLessThanOrEqual(40);
      expect(d.live_emotion.length).toBeLessThanOrEqual(40);
      expect(Number.isFinite(d.at_sec)).toBe(true);
    }
  });
  it("wording never claims what a person feels", () => {
    const { discrepancies } = detectDiscrepancies(transcript, live(data));
    for (const d of discrepancies) {
      // "felt" appears only inside the negation "not a conclusion about how the person felt".
      expect(d.note).not.toMatch(/\b(feels|really|lying|hiding|upset|afraid|angry|frustrated)\b/i);
      expect(d.note).toMatch(/not a conclusion about how the person felt/);
      expect(d.note).toMatch(/signals/);
    }
  });
  it("applyLiveSignals fills discrepancies and live_dominant_emotion without touching its input", () => {
    const base = computeInsights(transcript);
    const snapshot = JSON.stringify(base);
    const merged = applyLiveSignals(base, detectDiscrepancies(transcript, live(data)));
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(merged.speaker_stats.Priya.live_dominant_emotion).toBeTruthy();
    expect(merged.speaker_stats.Priya.turns).toBe(base.speaker_stats.Priya.turns);
    expect(merged.total_words).toBe(base.total_words);
  });
  it("applyLiveSignals leaves insights alone when nothing usable was found", () => {
    const base = computeInsights(transcript);
    expect(applyLiveSignals(base, { status: STATUS.NO_ANCHOR, discrepancies: [], speakerLive: {} })).toEqual(base);
    expect(applyLiveSignals(base, null)).toEqual(base);
    expect(applyLiveSignals(undefined, null)).toEqual({});
  });
});
