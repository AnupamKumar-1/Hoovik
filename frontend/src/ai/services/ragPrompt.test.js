import { describe, it, expect } from "vitest";
import { ANSWER_SCHEMA, ANSWER_CAPS, buildAnswerCloudSchema, buildAnswerPrompt, parseAnswer } from "./ragPrompt.js";

const Schema = {
  boolean: () => ({ t: "boolean" }),
  integer: () => ({ t: "integer" }),
  string: () => ({ t: "string" }),
  array: (o) => ({ t: "array", ...o }),
  object: (o) => ({ t: "object", ...o }),
};

describe("schemas", () => {
  it("the on-device schema requires every field", () => {
    expect(ANSWER_SCHEMA.required).toEqual(["found", "answer", "quotes"]);
    expect(ANSWER_SCHEMA.properties.quotes.items.required).toEqual(["passage", "quote"]);
  });
  it("the cloud schema has the same fields", () => {
    const s = buildAnswerCloudSchema(Schema);
    expect(Object.keys(s.properties)).toEqual(["found", "answer", "quotes"]);
    expect(s.properties.found.t).toBe("boolean");
    expect(s.properties.quotes.items.properties.passage.t).toBe("integer");
  });
});

describe("buildAnswerPrompt", () => {
  const passages = [{ text: "[0:05] Ana: Budget is approved." }, { text: "[1:10] Ben: I will send the invoice." }];
  it("numbers the passages from 1 and ends with the question", () => {
    const p = buildAnswerPrompt({ question: "Who sends the invoice?", passages });
    expect(p).toContain("[1]\n[0:05] Ana: Budget is approved.");
    expect(p).toContain("[2]\n[1:10] Ben: I will send the invoice.");
    expect(p.trim().endsWith("Question: Who sends the invoice?")).toBe(true);
  });
  it("tells the model to answer only from the passages and to say not found", () => {
    const p = buildAnswerPrompt({ question: "q", passages });
    expect(p).toMatch(/ONLY from the numbered passages/);
    expect(p).toMatch(/found to false/);
    expect(p).toMatch(/not evidence/);
  });
  it("includes earlier turns only when there are some", () => {
    expect(buildAnswerPrompt({ question: "q", passages })).not.toContain("Earlier in this chat");
    const p = buildAnswerPrompt({ question: "q2", passages, history: [{ role: "user", content: "first?" }, { role: "assistant", content: "yes" }] });
    expect(p).toContain("Earlier in this chat:\nQuestion: first?\nAnswer: yes");
  });
});

describe("parseAnswer", () => {
  const ok = (o, n = 2) => parseAnswer(JSON.stringify(o), { passageCount: n });

  it("reads a good answer", () => {
    const r = ok({ found: true, answer: "Ben sends it.", quotes: [{ passage: 2, quote: "I will send the invoice." }] });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ found: true, answer: "Ben sends it.", quotes: [{ passage: 2, quote: "I will send the invoice." }] });
    expect(r.issues).toEqual([]);
  });
  it("reads fenced output and output with surrounding prose", () => {
    expect(parseAnswer('```json\n{"found":false,"answer":"","quotes":[]}\n```').ok).toBe(true);
    expect(parseAnswer('Sure! {"found":false,"answer":"","quotes":[]} Hope that helps').value.found).toBe(false);
  });
  it("found false drops any answer text and quotes", () => {
    const r = ok({ found: false, answer: "I think maybe", quotes: [{ passage: 1, quote: "x" }] });
    expect(r.value).toEqual({ found: false, answer: "", quotes: [] });
  });
  it("rejects not-JSON, truncated, empty and wrong-typed output", () => {
    for (const raw of ["", "plain words", '{"found": true, "answer": "cut off', null, 42]) expect(parseAnswer(raw).ok).toBe(false);
    expect(ok({ answer: "x", quotes: [] }).code).toBe("BAD_FOUND");
    expect(ok({ found: "yes", answer: "x", quotes: [] }).code).toBe("BAD_FOUND");
    expect(ok({ found: true, answer: "   ", quotes: [] }).code).toBe("EMPTY_ANSWER");
    expect(ok({ found: true, answer: 5, quotes: [] }).code).toBe("EMPTY_ANSWER");
  });
  it("caps the answer and flags it", () => {
    const r = ok({ found: true, answer: "a".repeat(ANSWER_CAPS.answerChars + 50), quotes: [] });
    expect(r.value.answer.length).toBe(ANSWER_CAPS.answerChars);
    expect(r.issues.map((i) => i.code)).toContain("ANSWER_TRUNCATED");
  });
  it("keeps at most 3 quotes, caps their length and skips malformed ones", () => {
    const r = ok({
      found: true,
      answer: "x",
      quotes: [null, { passage: 1 }, { passage: 1, quote: "   " }, { passage: 1, quote: "q".repeat(500) }, { passage: 2, quote: "b" }, { passage: 1, quote: "c" }, { passage: 1, quote: "d" }],
    });
    expect(r.value.quotes.map((q) => q.quote.length)).toEqual([ANSWER_CAPS.quoteChars, 1, 1]);
  });
  it("a passage number outside the prompt becomes null", () => {
    const r = ok({ found: true, answer: "x", quotes: [{ passage: 9, quote: "a" }, { passage: 0, quote: "b" }, { passage: 1.5, quote: "c" }] }, 2);
    expect(r.value.quotes.map((q) => q.passage)).toEqual([null, null, null]);
  });
  it("a missing quotes field is an issue, not a failure", () => {
    const r = ok({ found: true, answer: "x" });
    expect(r.ok).toBe(true);
    expect(r.value.quotes).toEqual([]);
    expect(r.issues.map((i) => i.code)).toContain("NO_QUOTES");
  });
});
