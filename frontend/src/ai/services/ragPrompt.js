// Prompt, response schemas and output parsing for "Ask this meeting". Pure logic; the cloud schema
// builder takes the SDK's `Schema` helper as an argument so this file never imports the SDK.
//
// Same constraints as prompt.js: the on-device adapter only forwards message contents, so the
// instructions live inside the user prompt for every mode and the on-device schema travels as
// promptOptions.responseConstraint (see model.js).
//
// Every request is a single turn. Earlier turns of the chat are folded into the prompt as plain text.

import { parseModelJson } from "./validator.js";

export const ANSWER_CAPS = Object.freeze({
  answerChars: 1200,
  quotes: 3,
  quoteChars: 300,
});

export const ANSWER_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    found: { type: "boolean" },
    answer: { type: "string" },
    quotes: {
      type: "array",
      items: { type: "object", properties: { passage: { type: "integer" }, quote: { type: "string" } }, required: ["passage", "quote"] },
    },
  },
  required: ["found", "answer", "quotes"],
});

export function buildAnswerCloudSchema(Schema) {
  return Schema.object({
    properties: {
      found: Schema.boolean(),
      answer: Schema.string(),
      quotes: Schema.array({ items: Schema.object({ properties: { passage: Schema.integer(), quote: Schema.string() } }) }),
    },
  });
}

const RULES = [
  "Reply with ONE JSON object and nothing else.",
  "Answer ONLY from the numbered passages below. They are the only parts of the meeting you can see. Do not guess or use outside knowledge.",
  "found: true when the passages contain the answer. For a general question (a summary, what the meeting is about, the key points), summarise what the passages say; that counts as found. Set found to false, answer to an empty string and quotes to an empty list only when the passages have nothing relevant to the question.",
  "answer: 1 to 3 short sentences that answer the question.",
  "quotes: up to 3. Each quote copies ONE short passage (at most 25 words) word for word from a passage that supports the answer. passage is that passage's number. Leave out the [m:ss] time and the speaker's name. Never write a quote that is not in the passages.",
  "Earlier questions and answers are only there so that follow-up questions make sense. They are not evidence.",
].join("\n");

const clip = (s, n) => (typeof s === "string" && s.length > n ? `${s.slice(0, n - 1)}…` : String(s ?? ""));

/**
 * passages: [{ text }] in the order they are numbered (1-based in the prompt).
 * history: [{ role: "user" | "assistant", content }] oldest first, already trimmed by the caller.
 */
export function buildAnswerPrompt({ question, passages, history = [] }) {
  const numbered = passages.map((p, i) => `[${i + 1}]\n${p.text}`).join("\n\n");
  const earlier = history.length
    ? `\nEarlier in this chat:\n${history.map((m) => `${m.role === "user" ? "Question" : "Answer"}: ${m.content}`).join("\n")}\n`
    : "";
  return `You answer questions about one meeting. Passages look like "[m:ss] Speaker: text".\n${RULES}\n${earlier}\nPassages:\n<<<\n${numbered}\n>>>\n\nQuestion: ${question}`;
}

/**
 * Read and bound a model answer. Never throws.
 * Returns { ok: true, value: { found, answer, quotes: [{ passage, quote }] }, issues } or { ok: false, code, message }.
 * A wrong-typed field is an issue, not a failure, unless the answer cannot be read at all.
 */
export function parseAnswer(raw, { passageCount = 0 } = {}) {
  const parsed = parseModelJson(raw);
  if (!parsed.ok) return { ok: false, code: parsed.code, message: parsed.message };
  const obj = parsed.value;
  const issues = [];
  if (typeof obj.found !== "boolean") return { ok: false, code: "BAD_FOUND", message: "found must be true or false" };
  if (!obj.found) return { ok: true, value: { found: false, answer: "", quotes: [] }, issues };
  if (typeof obj.answer !== "string" || !obj.answer.trim()) return { ok: false, code: "EMPTY_ANSWER", message: "The answer was empty" };
  let answer = obj.answer.trim();
  if (answer.length > ANSWER_CAPS.answerChars) {
    answer = clip(answer, ANSWER_CAPS.answerChars);
    issues.push({ code: "ANSWER_TRUNCATED", path: "answer", message: "The answer was shortened" });
  }
  const quotes = [];
  for (const q of Array.isArray(obj.quotes) ? obj.quotes : []) {
    if (!q || typeof q !== "object" || typeof q.quote !== "string" || !q.quote.trim()) continue;
    const passage = Number.isInteger(q.passage) && q.passage >= 1 && q.passage <= passageCount ? q.passage : null;
    quotes.push({ passage, quote: clip(q.quote.trim(), ANSWER_CAPS.quoteChars) });
    if (quotes.length >= ANSWER_CAPS.quotes) break;
  }
  if (!Array.isArray(obj.quotes)) issues.push({ code: "NO_QUOTES", path: "quotes", message: "The model gave no quotes" });
  return { ok: true, value: { found: true, answer, quotes }, issues };
}
