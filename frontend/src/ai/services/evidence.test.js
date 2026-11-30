import { describe, it, expect } from "vitest";
import {
  EVIDENCE_LIMITS, EVIDENCE_STATUS, MATCH, attachEvidence, buildEvidenceIndex, cleanQuote, isEvidence, matchQuote, summariseEvidence,
} from "./evidence.js";
import { CAPS } from "./validator.js";
import { buildSegments } from "../golden/builder.js";
import { shortMeeting, unstatedMeeting, giantTurnMeeting, longMeeting, mediumMeeting, piiMeeting, GOLDEN } from "../golden/index.js";

const seg = (speaker, text, start, end = start + 2) => ({ speaker, text, start, end, emotion: "neutral", emoji: "" });
const idx = (segments) => buildEvidenceIndex(segments);
const short = idx(shortMeeting.segments);

describe("cleanQuote", () => {
  it("removes a copied line prefix, surrounding quotation marks and edge ellipses", () => {
    expect(cleanQuote('[1:02] Marcus: "I will fix it"')).toBe("I will fix it");
    expect(cleanQuote("“I will fix it”")).toBe("I will fix it");
    expect(cleanQuote("... I will fix it ...")).toBe("I will fix it");
    expect(cleanQuote("…I will fix it…")).toBe("I will fix it");
    expect(cleanQuote("  I   will\nfix it ")).toBe("I will fix it");
  });
  it("leaves a colon inside ordinary text alone and copes with non-strings", () => {
    expect(cleanQuote("Note: ship it")).toBe("Note: ship it");
    for (const v of [undefined, null, 5, {}, []]) expect(cleanQuote(v)).toBe("");
  });
});

describe("matchQuote: tiers", () => {
  it("exact: a verbatim passage, found inside a longer segment", () => {
    const m = matchQuote(short, "I will fix the onboarding crash by Wednesday");
    expect(m).toMatchObject({ match: MATCH.EXACT, speaker: "Marcus", span: 1 });
    expect(m.text).toContain("I will fix the onboarding crash by Wednesday");
    expect(shortMeeting.segments[m.sourceIndex].text).toBe(m.text);
    expect(m.start).toBe(shortMeeting.segments[m.sourceIndex].start);
  });

  it("every labelled quote in every golden transcript verifies, and never needs the fuzzy tier", () => {
    for (const g of GOLDEN) {
      const index = idx(g.segments);
      for (const item of [...g.expected.decisions, ...g.expected.actionItems]) {
        const m = matchQuote(index, item.quote);
        expect(m, `${g.id}: ${item.quote}`).not.toBeNull();
        expect(m.match, `${g.id}: ${item.quote}`).not.toBe(MATCH.FUZZY);
      }
    }
  });

  it("normalised: differing case, punctuation and apostrophes", () => {
    const m = matchQuote(short, "LET'S SHIP THE BETA ON THE FIFTH OF DECEMBER, IF THE CRASH IS FIXED!");
    expect(m).toMatchObject({ match: MATCH.NORMALISED, speaker: "Priya" });
    const i = idx([seg("Ana", "We don't ship on Fridays.", 0)]);
    expect(matchQuote(i, "we dont ship on fridays")).toMatchObject({ match: MATCH.NORMALISED });
    expect(matchQuote(i, "We don’t ship on Fridays")).toMatchObject({ match: MATCH.NORMALISED });
  });

  it("exact beats normalised when both exist", () => {
    const i = idx([seg("Ana", "ship it now", 0), seg("Ben", "Ship it now.", 5)]);
    expect(matchQuote(i, "ship it now")).toMatchObject({ match: MATCH.EXACT, speaker: "Ana" });
  });

  it("fuzzy: a swapped or dropped word still finds the line, and reports the transcript's own text", () => {
    const m = matchQuote(short, "I will fix the onboarding crash before Wednesday");
    expect(m).toMatchObject({ match: MATCH.FUZZY, speaker: "Marcus" });
    expect(m.text).toBe("I will fix the onboarding crash by Wednesday.");
    expect(matchQuote(short, "I'll fix the onboarding crash by Wednesday")).toMatchObject({ match: MATCH.FUZZY, speaker: "Marcus" });
    expect(matchQuote(short, "I will draft the pricing page copy by Friday")).toMatchObject({ match: MATCH.EXACT });
  });

  it("an invented quote is rejected, including one made of common words and one that borrows a few real words", () => {
    for (const q of [
      "We will migrate the entire database to a different cloud provider next quarter",
      "I think that we should do it and then we can get this done",
      "Priya said the crash was fixed and shipped to everyone",
      "the onboarding crash was caused by the payment gateway timeout",
    ]) expect(matchQuote(short, q), q).toBeNull();
  });

  it("a short, vague quote is not accepted by similarity", () => {
    const i = idx([seg("Ana", "Yes that works for me.", 0)]);
    expect(matchQuote(i, "yes that works for us")).toBeNull();
    expect(matchQuote(i, "Yes that works for me")).toMatchObject({ match: MATCH.EXACT });
  });

  it("copes with a copied line prefix", () => {
    expect(matchQuote(short, "[0:41] Marcus: I will fix the onboarding crash by Wednesday")).toMatchObject({ match: MATCH.EXACT });
  });

  it("returns null for empty, non-string or unusable input, and for an empty transcript", () => {
    for (const q of ["", "   ", undefined, null, 7, "...", "?!"]) expect(matchQuote(short, q)).toBeNull();
    expect(matchQuote(idx([]), "anything at all")).toBeNull();
    expect(matchQuote(null, "anything at all")).toBeNull();
    expect(matchQuote(idx([seg("Ana", "???", 0), seg("Ana", "real words here", 3)]), "real words here")).toMatchObject({ match: MATCH.EXACT, segment: 1 });
  });

  it("does not match inside a longer word", () => {
    const i = idx([seg("Ana", "The scrapped plan was bad", 0)]);
    expect(matchQuote(i, "rapped plan")).toBeNull();
    expect(matchQuote(i, "scrapped plan")).toMatchObject({ match: MATCH.EXACT });
  });
});

describe("matchQuote: quotes that span segments", () => {
  const split = idx([
    seg("Priya", "Okay. Here is the plan.", 0, 3),
    seg("Marcus", "First we freeze the release branch.", 4, 7),
    seg("Marcus", "Then we run the full regression suite.", 7.5, 11),
    seg("Dev", "Sounds right.", 12, 13),
  ]);

  it("a quote over two consecutive segments of one speaker is verified once, with the span", () => {
    const m = matchQuote(split, "we freeze the release branch. Then we run the full regression suite");
    expect(m).toMatchObject({ match: MATCH.EXACT, speaker: "Marcus", span: 2, start: 4, end: 11 });
    const n = matchQuote(split, "WE FREEZE THE RELEASE BRANCH then we run the full regression suite");
    expect(n).toMatchObject({ match: MATCH.NORMALISED, span: 2 });
    const f = matchQuote(split, "we freeze the release branch then we run the whole regression suite");
    expect(f).toMatchObject({ match: MATCH.FUZZY, span: 2 });
  });

  it("a quote joining two different speakers is not accepted", () => {
    expect(matchQuote(split, "Here is the plan. First we freeze the release branch")).toBeNull();
  });

  it("a run longer than the span limit is not accepted", () => {
    const many = idx(Array.from({ length: EVIDENCE_LIMITS.maxSpanSegments + 2 }, (_, k) => seg("Ana", `part number ${k} of the plan.`, k * 3)));
    const words = Array.from({ length: EVIDENCE_LIMITS.maxSpanSegments + 2 }, (_, k) => `part number ${k} of the plan.`).join(" ");
    expect(matchQuote(many, words)).toBeNull();
  });
});

describe("matchQuote: repeated phrases", () => {
  const repeated = idx([
    seg("Ana", "Sounds good, let us go.", 10),
    seg("Ben", "Other topic entirely.", 20),
    seg("Ana", "Sounds good, let us go.", 100),
    seg("Ben", "Sounds good, let us go.", 200),
  ]);

  it("picks the occurrence closest in time to the hint", () => {
    expect(matchQuote(repeated, "Sounds good, let us go.", { near: 95 })).toMatchObject({ start: 100 });
    expect(matchQuote(repeated, "Sounds good, let us go.", { near: 12 })).toMatchObject({ start: 10 });
    expect(matchQuote(repeated, "Sounds good, let us go.", { near: 1000 })).toMatchObject({ start: 200 });
  });

  it("without a time hint prefers the named speaker, then the earliest", () => {
    expect(matchQuote(repeated, "Sounds good, let us go.", { speaker: "ben" })).toMatchObject({ start: 200, speaker: "Ben" });
    expect(matchQuote(repeated, "Sounds good, let us go.")).toMatchObject({ start: 10 });
    expect(matchQuote(repeated, "Sounds good, let us go.", { near: Number.NaN, speaker: 5 })).toMatchObject({ start: 10 });
  });

  it("prefers the tighter match when two fuzzy windows score the same", () => {
    const i = idx([seg("Ana", "We will review the budget on Monday morning.", 0), seg("Ana", "Then lunch.", 3)]);
    expect(matchQuote(i, "we will review the budget on Monday afternoon")).toMatchObject({ match: MATCH.FUZZY, span: 1 });
  });
});

describe("buildEvidenceIndex", () => {
  it("keeps the position each segment had in the array it was given, even when some are dropped or reordered", () => {
    const raw = [seg("Ana", "later words go here", 50), seg("Ana", "   ", 51), null, seg("Ben", "earlier words go here", 5), seg("Ben", "earlier words go here", 5)];
    const index = buildEvidenceIndex(raw);
    expect(index.entries.map((e) => [e.speaker, e.sourceIndex])).toEqual([["Ben", 3], ["Ana", 0]]);
    expect(matchQuote(index, "later words go here")).toMatchObject({ sourceIndex: 0, segment: 1 });
    expect(matchQuote(index, "earlier words go here")).toMatchObject({ sourceIndex: 3, segment: 0 });
  });

  it("accepts a plain string and bad input", () => {
    expect(matchQuote(buildEvidenceIndex("We agreed to ship on Friday."), "agreed to ship on Friday")).toMatchObject({ match: MATCH.EXACT });
    expect(buildEvidenceIndex(undefined).entries).toEqual([]);
  });

  it("works on a transcript with one enormous turn", () => {
    const index = buildEvidenceIndex(giantTurnMeeting.segments);
    const m = matchQuote(index, "Marcus will redline the exit clause by Monday");
    expect(m).toMatchObject({ match: MATCH.EXACT, speaker: "Priya" });
  });
});

describe("attachEvidence", () => {
  const value = () => ({
    summary: "s",
    key_points: ["k"],
    decisions: [{ text: "Beta stays free until January", quote: "the beta stays free until the first of January" }, { text: "Invented", quote: "we will move to the moon next week" }, { text: "No quote" }],
    action_items: [
      { task: "Fix the onboarding crash", owner: "Marcus", deadline: "Wednesday", ownerGrounding: "anchored", quote: "I will fix the onboarding crash by Wednesday" },
      { task: "Draft pricing page copy", owner: "Elena", deadline: "Friday", quote: "Elena will draft the pricing page by Friday" },
      { task: "Update the roadmap", owner: null, deadline: null, quote: "totally made up sentence about roadmaps and budgets" },
    ],
  });

  it("verified items carry where and when; unverified items lose the unchecked quote", () => {
    const { value: out, stats } = attachEvidence(value(), shortMeeting.segments);
    const [d0, d1, d2] = out.decisions;
    expect(d0.evidence).toMatchObject({ status: "verified", match: "exact", speaker: "Priya" });
    expect(d0.quote).toBe("the beta stays free until the first of January");
    expect(d1.evidence).toEqual({ status: "unverified" });
    expect(d1).not.toHaveProperty("quote");
    expect(d2.evidence).toEqual({ status: "unverified" });
    const [a0, a1, a2] = out.action_items;
    expect(a0).toMatchObject({ task: "Fix the onboarding crash", owner: "Marcus", deadline: "Wednesday", ownerGrounding: "anchored" });
    expect(a0.evidence).toMatchObject({ status: "verified", match: "exact", speaker: "Marcus" });
    expect(a1.evidence).toMatchObject({ status: "verified", match: "fuzzy", speaker: "Elena" });
    expect(a1.quote).toBe("And I will draft the pricing page copy by Friday.");
    expect(a2.evidence).toEqual({ status: "unverified" });
    expect(a2).not.toHaveProperty("quote");
    expect(stats).toEqual({ total: 6, verified: 3, unverified: 3, byMatch: { exact: 2, normalised: 0, fuzzy: 1 } });
    for (const item of [...out.decisions, ...out.action_items]) expect(isEvidence(item.evidence)).toBe(true);
  });

  it("evidence points at the segment in the transcript the person sees (sourceIndex), and its time", () => {
    const { value: out } = attachEvidence(value(), shortMeeting.segments);
    const e = out.action_items[0].evidence;
    expect(shortMeeting.segments[e.segment].text).toContain("I will fix the onboarding crash");
    expect(e.start).toBe(Math.round(shortMeeting.segments[e.segment].start * 10) / 10);
  });

  it("a fuzzy match shows the transcript's own line, capped", () => {
    const v = { decisions: [], action_items: [{ task: "Fix the crash", owner: null, deadline: null, quote: "I will fix the onboarding crash before Wednesday" }] };
    const { value: out, stats } = attachEvidence(v, shortMeeting.segments);
    expect(out.action_items[0].evidence.match).toBe("fuzzy");
    expect(out.action_items[0].quote).toBe("I will fix the onboarding crash by Wednesday.");
    expect(stats.byMatch.fuzzy).toBe(1);

    const long = "alpha ".repeat(120).trim();
    const segs = [seg("Ana", `${long} beta gamma delta epsilon`, 0)];
    const r = attachEvidence({ decisions: [{ text: "x", quote: `${long} beta gamma delta epsilom` }], action_items: [] }, segs);
    expect(r.value.decisions[0].evidence.match).toBe("fuzzy");
    expect(r.value.decisions[0].quote.length).toBeLessThanOrEqual(CAPS.quoteChars);
    expect(r.value.decisions[0].quote.endsWith("…")).toBe(true);
  });

  it("does not change its input, and tolerates missing lists and non-string quotes", () => {
    const v = value();
    const copy = JSON.parse(JSON.stringify(v));
    attachEvidence(v, shortMeeting.segments);
    expect(v).toEqual(copy);
    const r = attachEvidence({ summary: "s", decisions: [{ text: "a", quote: 42 }] }, shortMeeting.segments);
    expect(r.value.action_items).toEqual([]);
    expect(r.value.decisions[0].evidence.status).toBe("unverified");
    expect(attachEvidence(null, shortMeeting.segments).stats.total).toBe(0);
  });

  it("repeated phrases resolve to the occurrence about the item", () => {
    const segs = [
      seg("Ana", "I will send the invoice by Friday.", 10),
      seg("Ben", "Unrelated chat about lunch.", 20),
      seg("Ana", "Now the contract review. I will send the invoice by Friday.", 100),
    ];
    const v = { decisions: [], action_items: [{ task: "Send the contract review invoice", owner: "Ana", deadline: "Friday", quote: "I will send the invoice by Friday" }] };
    expect(attachEvidence(v, segs).value.action_items[0].evidence.start).toBe(100);
  });

  it("an owner who did not say the line does not pull the match to the wrong occurrence", () => {
    const segs = [seg("Ana", "Agreed, let us proceed.", 5), seg("Ben", "Agreed, let us proceed.", 50)];
    const v = { decisions: [], action_items: [{ task: "Proceed", owner: "Ben", deadline: null, quote: "Agreed, let us proceed." }] };
    expect(attachEvidence(v, segs).value.action_items[0].evidence.speaker).toBe("Ben");
  });

  it("works on transcripts with unusual timing values", () => {
    const segs = [{ speaker: "Ana", text: "We ship on Friday for sure.", start: Number.NaN, end: Infinity }];
    const r = attachEvidence({ decisions: [{ text: "ship friday", quote: "We ship on Friday for sure" }], action_items: [] }, segs);
    expect(isEvidence(r.value.decisions[0].evidence)).toBe(true);
  });
});

describe("isEvidence", () => {
  const good = { status: "verified", match: "exact", segment: 3, span: 1, start: 1.5, end: 4, speaker: "Ana" };
  it("accepts what attachEvidence produces", () => {
    expect(isEvidence(good)).toBe(true);
    expect(isEvidence({ status: "unverified" })).toBe(true);
  });
  it("rejects the wrong types, ranges and shapes", () => {
    for (const bad of [
      null, undefined, "verified", [], 5,
      { ...good, status: "maybe" }, { ...good, match: "psychic" }, { ...good, segment: -1 }, { ...good, segment: 1.5 },
      { ...good, span: 0 }, { ...good, span: EVIDENCE_LIMITS.maxSpanSegments + 1 }, { ...good, start: -1 }, { ...good, start: "1" },
      { ...good, end: 0.5 }, { ...good, speaker: 7 }, { ...good, speaker: "x".repeat(EVIDENCE_LIMITS.speakerChars + 1) }, { status: "verified" },
    ]) expect(isEvidence(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("summariseEvidence", () => {
  it("counts verified and unverified items that carry evidence", () => {
    const { value } = attachEvidence({
      decisions: [{ text: "a", quote: "Elena will draft the pricing page by Friday" }],
      action_items: [{ task: "b", owner: null, deadline: null, quote: "nothing like this in the meeting at all" }],
    }, shortMeeting.segments);
    expect(summariseEvidence(value)).toEqual({ total: 2, verified: 1, unverified: 1 });
  });
  it("gives zeros for old summaries and bad input, never counting them as unverified", () => {
    expect(summariseEvidence({ decisions: [{ text: "old" }], action_items: [{ task: "old", owner: null, deadline: null }] })).toEqual({ total: 0, verified: 0, unverified: 0 });
    for (const v of [undefined, null, {}, "x", { decisions: "no" }]) expect(summariseEvidence(v)).toEqual({ total: 0, verified: 0, unverified: 0 });
    expect(summariseEvidence({ decisions: [{ text: "a", evidence: { status: "verified" } }] })).toEqual({ total: 0, verified: 0, unverified: 0 });
  });
});

describe("determinism and scale", () => {
  it("same input, same output", () => {
    const run = () => matchQuote(idx(mediumMeeting.segments), mediumMeeting.expected.actionItems[0].quote);
    expect(run()).toEqual(run());
  });
  it("labelled quotes of the medium, long and PII transcripts all resolve to a segment that really holds them", () => {
    for (const g of [mediumMeeting, longMeeting, piiMeeting]) {
      const index = idx(g.segments);
      for (const item of [...g.expected.decisions, ...g.expected.actionItems]) {
        const m = matchQuote(index, item.quote);
        expect(m, `${g.id}: ${item.quote}`).not.toBeNull();
        expect(g.segments[m.sourceIndex].text.toLowerCase()).toContain(item.quote.toLowerCase().slice(0, 12));
      }
    }
  });
  it("the unstated-owners transcript still verifies the quotes it has", () => {
    const index = idx(unstatedMeeting.segments);
    for (const item of [...unstatedMeeting.expected.decisions, ...unstatedMeeting.expected.actionItems]) expect(matchQuote(index, item.quote)).not.toBeNull();
  });
  it("a long transcript with an unmatched quote finishes quickly", () => {
    const segs = buildSegments(Array.from({ length: 1500 }, (_, k) => [k % 2 ? "Ana" : "Ben", `Item ${k} about the roadmap budget review and staffing plan for the quarter.`]));
    const t0 = Date.now();
    expect(matchQuote(idx(segs), "we should rewrite the whole billing system from scratch this year")).toBeNull();
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe("evidence status constants", () => {
  it("are the strings the stored format uses", () => {
    expect(EVIDENCE_STATUS).toEqual({ VERIFIED: "verified", UNVERIFIED: "unverified" });
    expect(Object.values(MATCH)).toEqual(["exact", "normalised", "fuzzy"]);
  });
});
