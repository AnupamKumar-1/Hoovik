// Prompt, response schema and output parsing for the SELECTION step of "Ask this meeting":
// deciding which passages of the transcript are worth reading in full before answering, without an
// embedding model. Same shape as ragPrompt.js (which does the answering step) and the same
// constraints: the on-device adapter only forwards message contents, so the instructions live in
// the user prompt for every mode, and the on-device schema travels as promptOptions.responseConstraint
// (see model.js). The cloud schema builder takes the SDK's `Schema` helper as an argument so this
// file never imports the SDK.
//
// This is a single turn, like the answer step. Earlier turns of the chat are folded in as plain
// text only so a follow-up question ("and the deadline?") still makes sense when read against the
// snippet list — they are never themselves a reason to select a passage.

import { parseModelJson } from "./validator.js";

export const SELECT_CAPS = Object.freeze({
  snippetChars: 160, // enough to judge relevance from a truncated passage, not enough to answer from
  maxIndices: 12, // a generous upper bound; the caller narrows further by context budget
});

export const SELECT_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    passages: { type: "array", items: { type: "integer" } },
  },
  required: ["passages"],
});

export function buildSelectCloudSchema(Schema) {
  return Schema.object({
    properties: {
      passages: Schema.array({ items: Schema.integer() }),
    },
  });
}

const RULES = [
  "Reply with ONE JSON object and nothing else.",
  "Below is a numbered list of short snippets from one meeting. Each snippet is cut short on purpose: you are choosing which ones to read in full, not answering the question yet.",
  "passages: the number of every snippet that could help answer the question, most likely first. When unsure, include the snippet: missing a useful one is worse than including an extra one.",
  "If the question is general (a summary, what the meeting is about, the key points, the decisions), choose snippets from across the whole meeting, including the first and the last.",
  "Return an empty list only when no snippet has anything to do with the question.",
  "Earlier questions and answers are shown only so a follow-up question makes sense. They are not meeting content: never select a snippet because of them.",
].join("\n");

const clip = (s, n) => (typeof s === "string" && s.length > n ? `${s.slice(0, n - 1)}…` : String(s ?? ""));

/**
 * passages: [{ text }] in the order they are numbered (1-based in the prompt) — the same array
 * buildAnswerPrompt is given, so the indices this returns line up directly with it.
 * history: [{ role: "user" | "assistant", content }] oldest first, already trimmed by the caller.
 */
export function buildSelectPrompt({ question, passages, history = [], snippetChars = SELECT_CAPS.snippetChars }) {
  const numbered = passages.map((p, i) => `[${i + 1}] ${clip(p.text, snippetChars)}`).join("\n");
  const earlier = history.length
    ? `\nEarlier in this chat:\n${history.map((m) => `${m.role === "user" ? "Question" : "Answer"}: ${m.content}`).join("\n")}\n`
    : "";
  return `You are deciding which parts of one meeting to read in full in order to answer a question. Snippets look like "[m:ss] Speaker: text", truncated.\n${RULES}\n${earlier}\nSnippets:\n<<<\n${numbered}\n>>>\n\nQuestion: ${question}`;
}

/**
 * Read and bound a model selection. Never throws.
 * Returns { ok: true, value: { passages: number[] }, issues } or { ok: false, code, message }.
 * Out-of-range or non-integer entries are dropped silently (an invalid passage number carries no
 * information worth surfacing, unlike a quote, which is still kept with a nulled reference). Only
 * capping a longer list at maxIndices is reported, since that one does throw away real signal.
 */
export function parseSelection(raw, { passageCount = 0, maxIndices = SELECT_CAPS.maxIndices } = {}) {
  const parsed = parseModelJson(raw);
  if (!parsed.ok) return { ok: false, code: parsed.code, message: parsed.message };
  const obj = parsed.value;
  if (!Array.isArray(obj.passages)) return { ok: false, code: "BAD_PASSAGES", message: "passages must be a list of numbers" };

  const issues = [];
  const seen = new Set();
  const valid = [];
  for (const n of obj.passages) {
    if (!Number.isInteger(n) || n < 1 || n > passageCount) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    valid.push(n);
  }

  let passages = valid;
  if (valid.length > maxIndices) {
    passages = valid.slice(0, maxIndices);
    issues.push({ code: "TOO_MANY_PASSAGES", path: "passages", message: `Selection capped at ${maxIndices} passages` });
  }

  return { ok: true, value: { passages }, issues };
}
