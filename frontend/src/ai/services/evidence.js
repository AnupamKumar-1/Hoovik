// Evidence for decisions and action items. Pure and deterministic.
//
// The model is asked for a short quote per item. Code then checks that the quote really is in the
// transcript, and records where. Three tiers, tried in order:
//   exact      the quote is a verbatim passage of the transcript (whitespace aside);
//   normalised the same words, ignoring case, punctuation and apostrophes;
//   fuzzy      almost the same words in the same order (a swapped or dropped word), accepted only when
//              enough of the quote and of its content words is found.
// A quote may run across several consecutive segments of one speaker (a turn that was split in the
// transcript), never across two speakers.
//
// What "verified" means: the quote exists in the transcript, at this time, said by this speaker. It does not
// prove that the passage supports the item (a model can quote a real line that is beside the point), and the
// fuzzy tier is a similarity score, not proof. Items without a quote that can be found are kept and marked
// unverified, and the unchecked text is dropped so it is never shown as if it were from the meeting.
//
// Segment positions are reported as `sourceIndex`: the position in the array the person's transcript view
// was given. Nothing here stores or logs transcript text.

import { normalizeSegments } from "./prepare.js";
import { CAPS } from "./validator.js";

export const MATCH = Object.freeze({ EXACT: "exact", NORMALISED: "normalised", FUZZY: "fuzzy" });
export const EVIDENCE_STATUS = Object.freeze({ VERIFIED: "verified", UNVERIFIED: "unverified" });

export const EVIDENCE_LIMITS = Object.freeze({
  maxSpanSegments: 6, // longest run of consecutive segments one quote may cover
  fuzzyMinTokens: 6, // a shorter quote is too easy to match by chance
  fuzzyMinContentTokens: 3,
  fuzzyOrderRatio: 0.8, // share of quote words found in order (longest common subsequence)
  fuzzyContentRatio: 0.75, // share of the quote's content words found at all
  fuzzyMaxSpan: 3,
  speakerChars: 120,
});

const MATCHES = new Set(Object.values(MATCH));

const STOP = new Set(("a an and are as at be been but by can could did do does for from get had has have he her him his i if in into is it its just let lets me my no not of on or our out over please she so some than that the their them then there these they this to up us was we were what when which who will with would you your still also now very shall need needs should").split(" "));

const collapse = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const normText = (s) => String(s ?? "").toLowerCase().replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokensOf = (s) => (s ? s.split(" ") : []);
const isContent = (t) => t.length >= 3 && !STOP.has(t);
const isWordChar = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

// Models sometimes copy the line prefix ("[1:02] Marcus: ...") or wrap the quote in quotation marks or ellipses.
const LINE_PREFIX = /^\[[^\]\n]{1,12}\]\s*[^:\n]{1,60}:\s+/;
const EDGE_NOISE = /^[\s"'“”‘’`]+|[\s"'“”‘’`]+$/g;
const EDGE_ELLIPSIS = /^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/g;

/** The part of a model-supplied quote that should be searched for. */
export function cleanQuote(quote) {
  if (typeof quote !== "string") return "";
  let q = collapse(quote);
  q = q.replace(LINE_PREFIX, "");
  q = q.replace(EDGE_NOISE, "").replace(EDGE_ELLIPSIS, "").replace(EDGE_NOISE, "");
  return collapse(q);
}

function findAll(stream, needle) {
  const hits = [];
  if (!needle) return hits;
  let from = 0;
  for (;;) {
    const at = stream.indexOf(needle, from);
    if (at < 0) return hits;
    const to = at + needle.length;
    if (!isWordChar(stream[at - 1]) && !isWordChar(stream[to])) hits.push({ from: at, to });
    from = at + 1;
  }
}

function buildStream(entries, textOf) {
  const starts = [];
  let text = "";
  entries.forEach((e, k) => {
    const t = textOf(e);
    starts.push(text.length);
    text += k === entries.length - 1 ? t : `${t} `;
  });
  return { text, starts };
}

// Index (in `entries`) of the entry that contains character offset `at`.
function entryAt(starts, at) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Index over a transcript. `segments` is the transcript as the person sees it (any shape the transcript
 * service produces); it is normalised the same way the model input is, and every entry keeps the
 * `sourceIndex` it had in `segments`.
 */
export function buildEvidenceIndex(segments) {
  const given = typeof segments === "string" ? [{ speaker: "Unknown", start: 0, end: 0, text: segments }] : segments;
  const entries = normalizeSegments(given).map((s, i) => ({
    i,
    sourceIndex: s.sourceIndex,
    start: s.start,
    end: s.end,
    speaker: s.speaker,
    text: s.text,
    norm: normText(s.text),
  }));
  const normEntries = entries.filter((e) => e.norm);
  return {
    entries,
    normEntries,
    raw: buildStream(entries, (e) => e.text),
    normalised: buildStream(normEntries, (e) => e.norm),
  };
}

function candidateFrom(list, a, b, match) {
  const first = list[a];
  const last = list[b];
  const run = list.slice(a, b + 1);
  if (run.some((e) => e.speaker !== first.speaker)) return null;
  if (run.length > EVIDENCE_LIMITS.maxSpanSegments) return null;
  return {
    match,
    segment: first.i,
    sourceIndex: first.sourceIndex,
    span: run.length,
    start: first.start,
    end: Math.max(first.end, last.end),
    speaker: first.speaker,
    text: run.map((e) => e.text).join(" "),
  };
}

function streamCandidates(list, stream, needle, match) {
  const out = [];
  for (const h of findAll(stream.text, needle)) {
    const c = candidateFrom(list, entryAt(stream.starts, h.from), entryAt(stream.starts, Math.max(h.from, h.to - 1)), match);
    if (c) out.push(c);
  }
  return out;
}

// Length of the longest common subsequence of two token lists.
function lcs(a, b) {
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
}

function fuzzyCandidates(index, quoteNorm) {
  const L = EVIDENCE_LIMITS;
  const q = tokensOf(quoteNorm);
  const content = [...new Set(q.filter(isContent))];
  if (q.length < L.fuzzyMinTokens || content.length < L.fuzzyMinContentTokens) return [];
  const list = index.normEntries;
  const out = [];
  for (let a = 0; a < list.length; a++) {
    let tokens = [];
    for (let b = a; b < list.length && b < a + L.fuzzyMaxSpan; b++) {
      if (list[b].speaker !== list[a].speaker) break;
      tokens = tokens.concat(tokensOf(list[b].norm));
      const present = new Set(tokens);
      const contentHit = content.filter((t) => present.has(t)).length / content.length;
      if (contentHit < L.fuzzyContentRatio) continue;
      const order = lcs(q, tokens) / q.length;
      if (order < L.fuzzyOrderRatio) continue;
      const c = candidateFrom(list, a, b, MATCH.FUZZY);
      if (c) out.push({ ...c, score: order });
    }
  }
  return out;
}

function choose(candidates, { near, speaker }) {
  const hasNear = typeof near === "number" && Number.isFinite(near);
  const wantSpeaker = typeof speaker === "string" ? normText(speaker) : "";
  const key = (c) => [
    typeof c.score === "number" ? -c.score : 0,
    hasNear ? Math.abs(c.start - near) : 0,
    wantSpeaker && normText(c.speaker) === wantSpeaker ? 0 : 1,
    c.span,
    c.start,
    c.segment,
  ];
  return [...candidates].sort((x, y) => {
    const kx = key(x);
    const ky = key(y);
    for (let i = 0; i < kx.length; i++) if (kx[i] !== ky[i]) return kx[i] - ky[i];
    return 0;
  })[0];
}

/**
 * Find a quote in the transcript. Returns null when it cannot be verified, otherwise
 *   { match, segment, sourceIndex, span, start, end, speaker, text }
 * `segment` is the position in the normalised transcript, `sourceIndex` the position in the array the index
 * was built from, `span` the number of consecutive segments the quote covers, `text` the transcript's own
 * words for that span. When the quote occurs more than once, the occurrence nearest `near` (seconds) wins,
 * then one said by `speaker`, then the earliest.
 */
export function matchQuote(index, quote, { near, speaker } = {}) {
  const cleaned = cleanQuote(quote);
  if (!cleaned || !index?.entries?.length) return null;
  const exact = streamCandidates(index.entries, index.raw, cleaned, MATCH.EXACT);
  if (exact.length) return choose(exact, { near, speaker });
  const quoteNorm = normText(cleaned);
  if (!quoteNorm) return null;
  const normalised = streamCandidates(index.normEntries, index.normalised, quoteNorm, MATCH.NORMALISED);
  if (normalised.length) return choose(normalised, { near, speaker });
  const fuzzy = fuzzyCandidates(index, quoteNorm);
  return fuzzy.length ? choose(fuzzy, { near, speaker }) : null;
}

// Where in the meeting an item is about: the start of the segment that shares the most content words with
// the item's own text. Used only to choose between repeated occurrences of the same quote.
function anchorTime(index, itemText) {
  const want = new Set(tokensOf(normText(itemText)).filter(isContent));
  if (want.size < 2) return undefined;
  let best = null;
  let bestN = 1;
  for (const e of index.normEntries) {
    const n = tokensOf(e.norm).filter((t) => want.has(t)).length;
    if (n > bestN) {
      best = e;
      bestN = n;
    }
  }
  return best ? best.start : undefined;
}

const finiteSec = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n * 10) / 10) : 0);

function capQuote(text) {
  const t = collapse(text);
  if (t.length <= CAPS.quoteChars) return t;
  const cut = t.slice(0, CAPS.quoteChars - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > CAPS.quoteChars / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

function evidenceFor(item, textOf, index, speaker) {
  const quote = typeof item.quote === "string" ? item.quote : "";
  const m = quote ? matchQuote(index, quote, { near: anchorTime(index, textOf(item)), speaker }) : null;
  const { quote: _dropped, ...rest } = item;
  if (!m) return { item: { ...rest, evidence: { status: EVIDENCE_STATUS.UNVERIFIED } }, verified: false };
  return {
    item: {
      ...rest,
      // The model's wording stands when it is the transcript's wording; a near match shows the transcript's own line.
      quote: m.match === MATCH.FUZZY ? capQuote(m.text) : item.quote,
      evidence: {
        status: EVIDENCE_STATUS.VERIFIED,
        match: m.match,
        segment: m.sourceIndex,
        span: m.span,
        start: finiteSec(m.start),
        end: finiteSec(m.end),
        speaker: m.speaker.slice(0, EVIDENCE_LIMITS.speakerChars),
      },
    },
    verified: true,
  };
}

/**
 * Check every decision's and action item's quote against the transcript.
 * value: a validated summary ({ decisions, action_items, ... }). segments: the transcript as shown to the person.
 * Returns { value, stats } without changing `value`. Run it on text that already has any redaction placeholders put back.
 */
export function attachEvidence(value, segments) {
  const index = buildEvidenceIndex(segments);
  const stats = { total: 0, verified: 0, unverified: 0, byMatch: { exact: 0, normalised: 0, fuzzy: 0 } };
  const count = (r) => {
    stats.total += 1;
    if (r.verified) {
      stats.verified += 1;
      stats.byMatch[r.item.evidence.match] += 1;
    } else stats.unverified += 1;
    return r.item;
  };
  const decisions = (Array.isArray(value?.decisions) ? value.decisions : []).map((d) => count(evidenceFor(d, (x) => x.text, index)));
  const actionItems = (Array.isArray(value?.action_items) ? value.action_items : []).map((a) => count(evidenceFor(a, (x) => x.task, index, a.owner)));
  return { value: { ...value, decisions, action_items: actionItems }, stats };
}

/** Is this a well-formed evidence block (what attachEvidence produces and what is stored)? */
export function isEvidence(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  if (e.status === EVIDENCE_STATUS.UNVERIFIED) return true;
  const num = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  return (
    e.status === EVIDENCE_STATUS.VERIFIED &&
    MATCHES.has(e.match) &&
    Number.isInteger(e.segment) && e.segment >= 0 &&
    Number.isInteger(e.span) && e.span >= 1 && e.span <= EVIDENCE_LIMITS.maxSpanSegments &&
    num(e.start) && num(e.end) && e.end >= e.start &&
    typeof e.speaker === "string" && e.speaker.length <= EVIDENCE_LIMITS.speakerChars
  );
}

/**
 * Counts for a stored analysis: of the items that carry an evidence block, how many are verified. Summaries
 * made before evidence existed have no blocks and give zeros, so they are never counted as unverified.
 */
export function summariseEvidence(analysis) {
  const items = [...(Array.isArray(analysis?.decisions) ? analysis.decisions : []), ...(Array.isArray(analysis?.action_items) ? analysis.action_items : [])];
  const checked = items.filter((i) => isEvidence(i?.evidence));
  const verified = checked.filter((i) => i.evidence.status === EVIDENCE_STATUS.VERIFIED).length;
  return { total: checked.length, verified, unverified: checked.length - verified };
}
