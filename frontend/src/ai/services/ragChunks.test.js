import { describe, it, expect } from "vitest";
import { buildRagChunks, RAG_DEFAULTS } from "./ragChunks.js";
import { shortMeeting, mediumMeeting, giantTurnMeeting } from "../golden/index.js";

const seg = (speaker, start, text) => ({ speaker, start, end: start + 5, text });

describe("buildRagChunks", () => {
  it("chunks on turn boundaries and never exceeds the limit", () => {
    const chunks = buildRagChunks(mediumMeeting.segments, { maxChunkChars: 600 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(600);
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
    expect(chunks.every((c) => c.chunkType === "transcript")).toBe(true);
  });

  it("carries speakers, time range and source indexes into the caller's segment array", () => {
    const segs = [seg("Ana", 0, "Budget is approved."), seg("Ben", 6, "Great, I will send the invoice."), seg("Ana", 12, "Thanks.")];
    const [c] = buildRagChunks(segs);
    expect(c.speakers).toEqual(["Ana", "Ben"]);
    expect(c.sourceIndexes).toEqual([0, 1, 2]);
    expect(c.startSec).toBe(0);
    expect(c.text).toContain("Ana: Budget is approved.");
  });

  it("keeps rejoined chunk text equal to what the summary pipeline would see", () => {
    const chunks = buildRagChunks(shortMeeting.segments, { maxChunkChars: 400 });
    const joined = chunks.map((c) => c.text).join("\n");
    for (const s of shortMeeting.segments) expect(joined).toContain(s.text.trim());
  });

  it("splits one enormous turn into several chunks", () => {
    const chunks = buildRagChunks(giantTurnMeeting.segments, { maxChunkChars: 900 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(Math.max(...chunks.map((c) => c.text.length))).toBeLessThanOrEqual(900);
  });

  it("accepts a plain string", () => {
    expect(buildRagChunks("Just one line of text that is long enough to count.")).toHaveLength(1);
  });

  it("appends extras as summary chunks without a time range, skipping blanks", () => {
    const chunks = buildRagChunks([seg("Ana", 0, "Hello there.")], { extras: ["Meeting Summary:\nShip on Friday.", "  ", { text: "Top Topics:\n- launch" }, 5, null] });
    const extra = chunks.filter((c) => c.chunkType === "summary");
    expect(extra).toHaveLength(2);
    expect(extra[0]).toMatchObject({ startSec: null, endSec: null, speakers: [], sourceIndexes: [] });
    expect(chunks.map((c) => c.index)).toEqual([0, 1, 2]);
  });

  it("splits a long extra on word boundaries and cuts a single oversize word", () => {
    const long = `${"word ".repeat(400)}${"x".repeat(2000)}`;
    const extra = buildRagChunks([seg("A", 0, "Hi.")], { maxChunkChars: 300, extras: [long] }).filter((c) => c.chunkType === "summary");
    expect(extra.length).toBeGreaterThan(5);
    for (const c of extra) expect(c.text.length).toBeLessThanOrEqual(300);
  });

  it("ignores a non-array extras value", () => {
    expect(buildRagChunks("A usable line of transcript text.", { extras: "nope" })).toHaveLength(1);
  });

  it("is deterministic", () => {
    expect(buildRagChunks(mediumMeeting.segments)).toEqual(buildRagChunks(mediumMeeting.segments));
  });

  it("throws the preparation errors unchanged", () => {
    expect(() => buildRagChunks([])).toThrow(expect.objectContaining({ code: "EMPTY_TRANSCRIPT" }));
    expect(() => buildRagChunks(42)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" }));
  });
});

describe("RAG_DEFAULTS", () => {
  it("is frozen and sets the passage size used when none is given", () => {
    expect(Object.isFrozen(RAG_DEFAULTS)).toBe(true);
    const big = [seg("A", 0, "word ".repeat(1000).trim())];
    const chunks = buildRagChunks(big);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.text.length <= RAG_DEFAULTS.maxChunkChars)).toBe(true);
  });
});
