import { describe, it, expect } from "vitest";
import { resolveEvidenceTarget } from "./evidenceJump.js";
import { attachEvidence } from "./evidence.js";
import { shortMeeting } from "../golden/index.js";

const segs = shortMeeting.segments;

// Real evidence, built the way a finished summary builds it.
const evidenceFor = (quote, segments = segs) => attachEvidence({ decisions: [{ text: "x y z", quote }], action_items: [] }, segments).value.decisions[0].evidence;

const verified = (over = {}) => {
  const e = { status: "verified", match: "exact", segment: 0, span: 1, start: 0, speaker: "A", ...over };
  return { end: e.start + 1, ...e };
};
const seg = (speaker, start, text) => ({ speaker, start, end: start + 1, text });

describe("resolveEvidenceTarget", () => {
  it("points at the line a real evidence block was matched on", () => {
    const ev = evidenceFor("I will fix the onboarding crash by Wednesday");
    expect(ev.status).toBe("verified");
    const t = resolveEvidenceTarget(ev, segs);
    expect(t).toEqual({ first: 9, last: 9, start: ev.start, speaker: "Marcus" });
    expect(segs[t.first].text).toContain("onboarding crash by Wednesday");
  });

  it("covers every segment of a quote that runs across two turns of one speaker", () => {
    const ev = evidenceFor("draft the pricing page copy by Friday. One more thing from the calls");
    expect(ev.span).toBe(2);
    expect(resolveEvidenceTarget(ev, segs)).toMatchObject({ first: 10, last: 11 });
  });

  it("counts only segments that have text, as the matcher does", () => {
    const list = [seg("Ana", 0, "hello there my good friend"), seg("Ana", 1, "   "), seg("Ana", 2, "how are you doing today")];
    const ev = evidenceFor("hello there my good friend how are you doing today", list);
    expect(ev).toMatchObject({ status: "verified", span: 2, segment: 0 });
    expect(resolveEvidenceTarget(ev, list)).toMatchObject({ first: 0, last: 2 });
  });

  it("stops at a change of speaker", () => {
    const list = [seg("A", 0, "one"), seg("B", 1, "two")];
    expect(resolveEvidenceTarget(verified({ span: 3 }), list)).toMatchObject({ first: 0, last: 0 });
  });

  it("never runs past the end of the transcript", () => {
    expect(resolveEvidenceTarget(verified({ span: 6 }), [seg("A", 0, "only line")])).toMatchObject({ first: 0, last: 0 });
  });

  it("matches the speaker without regard to case or spacing", () => {
    expect(resolveEvidenceTarget(verified({ speaker: "ana  lopez" }), [seg(" Ana Lopez ", 0, "hi")])).toMatchObject({ first: 0 });
  });

  it("matches a long speaker label by its stored prefix", () => {
    const long = "S".repeat(130);
    const ev = verified({ speaker: long.slice(0, 120) });
    expect(resolveEvidenceTarget(ev, [seg(long, 0, "hi")])).toMatchObject({ first: 0 });
  });

  it("finds the line again when the transcript has changed since the summary was saved", () => {
    const shifted = [seg("Zed", 0, "intro"), seg("Zed", 0.2, "more intro"), seg("A", 5, "the line"), seg("B", 6, "reply")];
    expect(resolveEvidenceTarget(verified({ segment: 0, start: 5 }), shifted)).toMatchObject({ first: 2, last: 2 });
  });

  it("finds it again when the stored position is past the end", () => {
    expect(resolveEvidenceTarget(verified({ segment: 40, start: 5 }), [seg("A", 5, "the line")])).toMatchObject({ first: 0 });
  });

  it("offers nothing when the line is gone", () => {
    expect(resolveEvidenceTarget(verified({ segment: 1, start: 5 }), [seg("A", 99, "other"), seg("B", 5, "someone else")])).toBeNull();
  });

  it("trusts the stored position when the segment has no usable start, but does not search by time", () => {
    expect(resolveEvidenceTarget(verified({ segment: 0, start: 5 }), [{ speaker: "A", text: "no times here" }])).toMatchObject({ first: 0 });
    expect(resolveEvidenceTarget(verified({ segment: 3, start: 5 }), [{ speaker: "A", text: "no times here" }])).toBeNull();
  });

  it("treats a blank speaker as Unknown on both sides", () => {
    expect(resolveEvidenceTarget(verified({ speaker: "Unknown" }), [{ speaker: "", start: 0, text: "hi" }])).toMatchObject({ first: 0 });
  });

  it("is null for unverified, malformed and missing evidence", () => {
    const list = [seg("A", 0, "hi")];
    for (const ev of [{ status: "unverified" }, null, undefined, "x", [], {}, verified({ segment: -1 }), verified({ span: 0 }), verified({ match: "guess" }), { ...verified(), speaker: 5 }]) {
      expect(resolveEvidenceTarget(ev, list)).toBeNull();
    }
  });

  it("is null without a usable transcript", () => {
    for (const list of [undefined, null, [], "text", {}]) expect(resolveEvidenceTarget(verified(), list)).toBeNull();
  });

  it("ignores empty and non-object entries", () => {
    const list = [null, 7, { speaker: "A", start: 0, text: "   " }, seg("A", 0, "real line")];
    expect(resolveEvidenceTarget(verified({ segment: 3, span: 2 }), list)).toMatchObject({ first: 3, last: 3 });
    expect(resolveEvidenceTarget(verified({ segment: 0 }), list)).toMatchObject({ first: 3 });
  });

  it("does not change its inputs", () => {
    const ev = Object.freeze(verified());
    const list = Object.freeze([Object.freeze(seg("A", 0, "hi"))]);
    expect(() => resolveEvidenceTarget(ev, list)).not.toThrow();
  });
});
