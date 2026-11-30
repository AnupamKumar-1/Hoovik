import { describe, it, expect } from "vitest";
import { SELECT_SCHEMA, SELECT_CAPS, buildSelectCloudSchema, buildSelectPrompt, parseSelection } from "./ragSelectPrompt.js";
import { buildRagChunks } from "./ragChunks.js";
import { shortMeeting, longMeeting } from "../golden/index.js";

const Schema = {
  integer: () => ({ t: "integer" }),
  array: (o) => ({ t: "array", ...o }),
  object: (o) => ({ t: "object", ...o }),
};

describe("schemas", () => {
  it("the on-device schema requires passages", () => {
    expect(SELECT_SCHEMA.required).toEqual(["passages"]);
    expect(SELECT_SCHEMA.properties.passages.items).toEqual({ type: "integer" });
  });
  it("the cloud schema has the same field", () => {
    const s = buildSelectCloudSchema(Schema);
    expect(Object.keys(s.properties)).toEqual(["passages"]);
    expect(s.properties.passages.items.t).toBe("integer");
  });
});

describe("buildSelectPrompt", () => {
  const passages = [{ text: "[0:05] Ana: Budget is approved for the new hires this quarter." }, { text: "[1:10] Ben: I will send the invoice tomorrow morning." }];

  it("numbers every snippet from 1 and ends with the question", () => {
    const p = buildSelectPrompt({ question: "Who sends the invoice?", passages });
    expect(p).toContain("[1] [0:05] Ana: Budget is approved for the new hires this quarter.");
    expect(p).toContain("[2] [1:10] Ben: I will send the invoice tomorrow morning.");
    expect(p.trim().endsWith("Question: Who sends the invoice?")).toBe(true);
  });

  it("truncates each snippet to snippetChars and flags the cut with an ellipsis", () => {
    const long = [{ text: "[0:00] Ana: " + "word ".repeat(100) }];
    const p = buildSelectPrompt({ question: "q", passages: long, snippetChars: 40 });
    const line = p.split("\n").find((l) => l.startsWith("[1]"));
    expect(line.length).toBeLessThanOrEqual("[1] ".length + 40);
    expect(line.endsWith("…")).toBe(true);
  });

  it("does not truncate a snippet that already fits", () => {
    const p = buildSelectPrompt({ question: "q", passages });
    expect(p).not.toContain("…");
  });

  it("tells the model it is selecting, not answering, and that history is not evidence", () => {
    const p = buildSelectPrompt({ question: "q", passages });
    expect(p).toMatch(/not answering the question yet/);
    expect(p).toMatch(/When unsure, include the snippet/);
    expect(p).toMatch(/general \(a summary, what the meeting is about/);
    expect(p).toMatch(/empty list only when no snippet/);
    expect(p).toMatch(/never select a snippet because of them/);
  });

  it("includes earlier turns only when there are some", () => {
    expect(buildSelectPrompt({ question: "q", passages })).not.toContain("Earlier in this chat");
    const p = buildSelectPrompt({ question: "q2", passages, history: [{ role: "user", content: "first?" }, { role: "assistant", content: "yes" }] });
    expect(p).toContain("Earlier in this chat:\nQuestion: first?\nAnswer: yes");
  });

  it("builds a sane prompt from real chunked transcripts", () => {
    const { chunks } = buildRagChunksFor(shortMeeting);
    const p = buildSelectPrompt({ question: "What did they decide?", passages: chunks });
    expect(p).toContain(`[${chunks.length}]`);
    expect(p).not.toContain(`[${chunks.length + 1}]`);
  });

  it("stays well-formed for a long transcript with many passages", () => {
    const { chunks } = buildRagChunksFor(longMeeting);
    expect(chunks.length).toBeGreaterThan(5);
    const p = buildSelectPrompt({ question: "Any blockers?", passages: chunks });
    chunks.forEach((_, i) => expect(p).toContain(`[${i + 1}]`));
  });
});

function buildRagChunksFor(meeting) {
  return { chunks: buildRagChunks(meeting.segments) };
}

describe("parseSelection", () => {
  const ok = (o, n = 5) => parseSelection(JSON.stringify(o), { passageCount: n });

  it("reads a good selection", () => {
    const r = ok({ passages: [3, 1] });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ passages: [3, 1] });
    expect(r.issues).toEqual([]);
  });

  it("reads fenced output and output with surrounding prose", () => {
    expect(parseSelection('```json\n{"passages":[]}\n```').ok).toBe(true);
    expect(parseSelection("Sure! {\"passages\":[2]} Hope that helps", { passageCount: 5 }).value.passages).toEqual([2]);
  });

  it("an empty list means nothing relevant, and is not an error", () => {
    const r = ok({ passages: [] });
    expect(r.ok).toBe(true);
    expect(r.value.passages).toEqual([]);
  });

  it("rejects not-JSON, truncated, empty and wrong-typed output", () => {
    for (const raw of ["", "plain words", '{"passages": [1, 2', null, 42]) expect(parseSelection(raw).ok).toBe(false);
  });

  it("requires passages to be an array", () => {
    expect(ok({}).code).toBe("BAD_PASSAGES");
    expect(ok({ passages: "1,2,3" }).code).toBe("BAD_PASSAGES");
    expect(ok({ passages: 1 }).code).toBe("BAD_PASSAGES");
  });

  it("silently drops out-of-range and non-integer entries, without an issue", () => {
    const r = ok({ passages: [0, 6, 1.5, "2", null, 2] }, 5);
    expect(r.value.passages).toEqual([2]);
    expect(r.issues).toEqual([]);
  });

  it("dedupes while keeping first-seen order", () => {
    const r = ok({ passages: [2, 4, 2, 1, 4] }, 5);
    expect(r.value.passages).toEqual([2, 4, 1]);
  });

  it("caps a long selection and flags the cap", () => {
    const many = Array.from({ length: 20 }, (_, i) => i + 1);
    const r = parseSelection(JSON.stringify({ passages: many }), { passageCount: 20, maxIndices: 5 });
    expect(r.value.passages).toEqual([1, 2, 3, 4, 5]);
    expect(r.issues.map((i) => i.code)).toContain("TOO_MANY_PASSAGES");
  });

  it("does not flag the cap when the list was already short", () => {
    const r = parseSelection(JSON.stringify({ passages: [1, 2] }), { passageCount: 5, maxIndices: 5 });
    expect(r.issues).toEqual([]);
  });

  it("defaults maxIndices to SELECT_CAPS.maxIndices", () => {
    const many = Array.from({ length: SELECT_CAPS.maxIndices + 5 }, (_, i) => i + 1);
    const r = parseSelection(JSON.stringify({ passages: many }), { passageCount: many.length });
    expect(r.value.passages).toHaveLength(SELECT_CAPS.maxIndices);
  });
});
