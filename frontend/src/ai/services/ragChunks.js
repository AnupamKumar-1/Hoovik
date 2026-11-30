// Passages for "Ask this meeting".
//
// Splits a transcript on the same boundaries the summary pipeline uses (prepare.js: speaker turns,
// then sentences for oversized turns). The model picks which passages to read (ragSelectPrompt.js) and
// answers from them (ragPrompt.js); nothing here embeds, scores, indexes or stores anything, and nothing
// here makes a network request.

import { prepareTranscript } from "./prepare.js";

export const RAG_DEFAULTS = Object.freeze({
  maxChunkChars: 900, // one passage; small enough that a short excerpt of it is still a fair summary of it
});

function splitPlain(text, max) {
  const words = text.split(/\s+/).filter(Boolean);
  const out = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= max) cur += ` ${w}`;
    else { out.push(cur); cur = w; }
    while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Chunk a transcript into passages. `input` is a segment array or a plain string, exactly what
 * prepareTranscript accepts. `extras` are optional extra passages (for example the saved summary)
 * returned as chunkType "summary" with no time range.
 *
 * Each chunk: { index, text, startSec, endSec, speakers, sourceIndexes, chunkType }.
 * `sourceIndexes` are positions in the segment array the caller passed in, so an answer can point
 * back at the transcript line the person sees. A turn that had to be split carries the whole turn's
 * indexes, which is coarse but never wrong.
 *
 * Throws TranscriptError (EMPTY_TRANSCRIPT, INVALID_INPUT, INVALID_LIMIT) like prepareTranscript.
 */
export function buildRagChunks(input, { maxChunkChars = RAG_DEFAULTS.maxChunkChars, extras = [] } = {}) {
  const prepared = prepareTranscript(input, { maxChunkChars });
  const chunks = prepared.chunks.map((c, i) => {
    const speakers = [];
    const sources = new Set();
    for (const t of c.turnIndexes) {
      const turn = prepared.turns[t];
      if (!speakers.includes(turn.speaker)) speakers.push(turn.speaker);
      for (const si of turn.segmentIndexes) sources.add(prepared.segments[si].sourceIndex);
    }
    return {
      index: i,
      text: c.text,
      startSec: c.startSec,
      endSec: c.endSec,
      speakers,
      sourceIndexes: [...sources].sort((a, b) => a - b),
      chunkType: "transcript",
    };
  });
  for (const extra of Array.isArray(extras) ? extras : []) {
    const text = typeof extra === "string" ? extra : extra?.text;
    if (typeof text !== "string" || !text.trim()) continue;
    for (const piece of splitPlain(text.trim(), maxChunkChars)) {
      chunks.push({ index: chunks.length, text: piece, startSec: null, endSec: null, speakers: [], sourceIndexes: [], chunkType: "summary" });
    }
  }
  return chunks;
}
