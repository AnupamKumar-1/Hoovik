import { describe, it, expect } from "vitest";
import { parseTranscript, PASTE_LIMITS, PASTE_ERRORS } from "./pasteParser.js";

const ok = (text, opts) => {
  const r = parseTranscript(text, opts);
  expect(r.ok).toBe(true);
  return r;
};

describe("parseTranscript: rejects", () => {
  it.each([[""], ["   \n\n  "], [undefined], [null], [42], [{}]])("%j", (input) => {
    const r = parseTranscript(input);
    expect(r.ok).toBe(false);
    expect([PASTE_ERRORS.EMPTY, PASTE_ERRORS.NOT_TEXT]).toContain(r.code);
    expect(r.message.length).toBeGreaterThan(5);
  });

  it("text over the limit", () => {
    const r = parseTranscript("a".repeat(PASTE_LIMITS.maxChars + 1));
    expect(r).toMatchObject({ ok: false, code: PASTE_ERRORS.TOO_LARGE });
  });

  it("text exactly at the limit is accepted", () => {
    expect(parseTranscript("a".repeat(PASTE_LIMITS.maxChars)).ok).toBe(true);
  });

  it("a custom limit is honoured", () => {
    expect(parseTranscript("abcdef", { maxChars: 5 }).code).toBe(PASTE_ERRORS.TOO_LARGE);
  });
});

describe("parseTranscript: labelled turns", () => {
  it("reads Name: text lines into segments in the transcript shape", () => {
    const r = ok("Priya: Let's ship on Friday.\nMarcus: I will fix the crash.");
    expect(r.labelled).toBe(true);
    expect(r.speakers).toEqual(["Priya", "Marcus"]);
    expect(r.segments).toHaveLength(2);
    expect(r.segments[0]).toEqual({ start: 0, end: expect.any(Number), speaker: "Priya", text: "Let's ship on Friday.", emotion: "none", emoji: "" });
    expect(r.segments[1].start).toBeGreaterThan(r.segments[0].end);
  });

  it("joins continuation lines to the previous turn", () => {
    const r = ok("Priya: First part\nsecond part\nMarcus: Reply");
    expect(r.segments[0].text).toBe("First part second part");
  });

  it("a blank line ends a turn, so the next unlabelled text is a new one", () => {
    const r = ok("Priya: One.\n\nstray words after a gap\nMarcus: Two.");
    expect(r.segments.map((s) => s.speaker)).toEqual(["Priya", "Speaker", "Marcus"]);
  });

  it("handles Windows and old Mac line endings", () => {
    expect(ok("A: one\r\nB: two").segments).toHaveLength(2);
    expect(ok("A: one\rB: two").segments).toHaveLength(2);
  });

  it("keeps colons inside the spoken text", () => {
    const r = ok("Priya: The plan is simple: ship Friday.");
    expect(r.segments[0]).toMatchObject({ speaker: "Priya", text: "The plan is simple: ship Friday." });
  });

  it("does not treat a long sentence before a colon as a speaker", () => {
    const r = ok("This is clearly a whole sentence and not a name: it continues here.");
    expect(r.labelled).toBe(false);
    expect(r.segments[0].speaker).toBe("Speaker");
  });

  it("does not treat a question before a colon as a speaker", () => {
    expect(ok("Is that right?: yes").labelled).toBe(false);
  });

  it("ignores a label with nothing after it", () => {
    const r = ok("Priya:\nMarcus: Hello");
    expect(r.speakers).toEqual(["Speaker", "Marcus"]);
  });

  it("a leading unlabelled line becomes a turn by Speaker", () => {
    const r = ok("Intro words\nPriya: Hi");
    expect(r.speakers).toEqual(["Speaker", "Priya"]);
  });
});

describe("parseTranscript: unlabelled text", () => {
  it("splits at blank lines and attributes everything to Speaker", () => {
    const r = ok("First paragraph here.\n\nSecond paragraph here.");
    expect(r.labelled).toBe(false);
    expect(r.speakers).toEqual(["Speaker"]);
    expect(r.segments.map((s) => s.text)).toEqual(["First paragraph here.", "Second paragraph here."]);
  });

  it("a single block is one turn", () => {
    expect(ok("just some words\nover two lines").segments).toHaveLength(1);
  });
});

describe("parseTranscript: timing", () => {
  it("uses timestamps when every turn has one", () => {
    const r = ok("[00:05] Priya: Hello there.\n[00:20] Marcus: Hi.\n[1:00:00] Priya: Bye.");
    expect(r.segments.map((s) => s.start)).toEqual([5, 20, 3600]);
    expect(r.segments[0].end).toBe(20);
    expect(r.segments[1].end).toBe(3600);
    expect(r.segments[2].end).toBeGreaterThan(3600);
  });

  it("accepts bare and parenthesised timestamps", () => {
    expect(ok("00:05 A: one\n(00:09) B: two").segments.map((s) => s.start)).toEqual([5, 9]);
  });

  it("falls back to estimated timing when only some turns have a timestamp", () => {
    const r = ok("[00:05] A: one two three\nB: four five six");
    expect(r.segments[0].start).toBe(0);
    expect(r.segments[1].start).toBeGreaterThan(0);
  });

  it("falls back to estimated timing when timestamps go backwards", () => {
    const r = ok("[00:30] A: one\n[00:10] B: two");
    expect(r.segments[0].start).toBe(0);
  });

  it("estimated timing is deterministic and never goes backwards", () => {
    const text = "A: a b c d e f g h\nB: i j\nA: k l m n o p q r s t u v";
    expect(ok(text).segments).toEqual(ok(text).segments);
    const s = ok(text).segments;
    for (let i = 1; i < s.length; i++) expect(s[i].start).toBeGreaterThanOrEqual(s[i - 1].end);
  });
});

describe("parseTranscript: counts", () => {
  it("reports the character count of the text it kept", () => {
    expect(ok("A: abc\nB: de").charCount).toBe(5);
  });
});
