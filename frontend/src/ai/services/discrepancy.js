// Local emotion-versus-speech discrepancies (Part 8). Pure and deterministic: no model, no network, no storage.
//
// It compares two automated signals for the same person at the same moment:
//   1. the emotion the transcript service read from what was SAID (one label per segment), and
//   2. the live emotion readings captured in the browser while the segment was being spoken.
// When the two point in opposite directions (positive against negative) and the live readings are
// consistent and confident, the moment is reported as a mismatch between two signals. The wording never
// says what a person felt. False positives cost more trust than misses, so every rule below is strict.
//
// Output is shaped exactly as SummaryPanel reads `insights.discrepancies`:
//   { participant, at_sec, said, nlp_emotion, live_emotion, modality?, note }
//
// Live readings are { label, score, ts, modality, anomaly }, where `ts` is Date.now() in the browser.
// Transcript time is seconds from the start of the recording. The two clocks only line up if the caller
// says which instant is transcript time zero: one `anchorMs` for everyone, or `anchors` { participantId: ms }
// because each person's recording starts when that person's audio did (Part 8b). A person with no anchor
// is skipped. Without any anchor, absolute timestamps are NOT guessed at: the result says so and reports nothing.

import { normalizeSegments } from "./prepare.js";

export const THRESHOLDS = Object.freeze({
  minLiveConfidence: 0.6, // a reading below this score is not used
  minReadings: 3, // confident readings needed inside one segment
  minDominantShare: 0.6, // share of confident weight held by the winning live emotion
  minCoverage: 0.5, // confident readings as a share of all usable readings in the window
  minSegmentWords: 4,
  minSegmentSec: 1,
  clusterGapSec: 20, // repeats of the same mismatch this close together count once
  maxDiscrepancies: 10,
  maxQuoteChars: 120,
  minPrefixChars: 3,
});

export const STATUS = Object.freeze({
  OK: "ok",
  NO_SEGMENTS: "no-segments",
  NO_LIVE_DATA: "no-live-data",
  NO_ANCHOR: "no-anchor",
  NO_MATCH: "no-match",
});

// Timestamps at or above this are epoch milliseconds; below it they are milliseconds from the start.
const EPOCH_MS_FLOOR = 1e11;

// Live labels come from the emotion service, transcript labels from the transcript service. Both map to one
// display name that SummaryPanel knows how to colour.
const LIVE_LABELS = Object.freeze({
  happy: "happy",
  sad: "sadness",
  angry: "anger",
  fearful: "fear",
  disgust: "disgust",
  surprise: "surprise",
  neutral: "neutral",
  "neutral/calm": "neutral",
  calm: "neutral",
});
const TEXT_LABELS = Object.freeze({
  joy: "happy",
  happy: "happy",
  sadness: "sadness",
  sad: "sadness",
  anger: "anger",
  angry: "anger",
  fear: "fear",
  fearful: "fear",
  disgust: "disgust",
  surprise: "surprise",
  neutral: "neutral",
});
// Only clearly positive and clearly negative emotions take part. Neutral and surprise never count as a mismatch.
const VALENCE = Object.freeze({ happy: 1, sadness: -1, anger: -1, fear: -1, disgust: -1 });

const lower = (v) => String(v ?? "").trim().toLowerCase();
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Letters and digits only, any script, accents removed. Empty when nothing usable is left. */
export function normalizeName(name) {
  return String(name ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export const liveLabel = (raw) => LIVE_LABELS[lower(raw)] ?? null;
const textLabel = (raw) => TEXT_LABELS[lower(raw)] ?? null;

/**
 * Match transcript speaker labels to live participants by name: exact first, then prefix.
 * A label that fits more than one participant, or a participant that fits more than one label, is left
 * unmatched. Wrongly pinning readings on someone is worse than not matching.
 * @returns {Map<string, { pids: string[], how: "exact" | "prefix" }>}  plus `ambiguous: Set<string>` on the map
 */
export function matchSpeakers(speakers, emotionNames, { minPrefixChars = THRESHOLDS.minPrefixChars } = {}) {
  const people = isObj(emotionNames)
    ? Object.entries(emotionNames).map(([pid, name]) => ({ pid, norm: normalizeName(name) })).filter((p) => p.norm)
    : [];
  const out = new Map();
  const ambiguous = new Set();
  const labels = [...new Set(speakers)].map((speaker) => ({ speaker, norm: normalizeName(speaker) })).filter((l) => l.norm);

  const claimed = new Set();
  for (const l of labels) {
    const exact = people.filter((p) => p.norm === l.norm);
    if (exact.length) {
      out.set(l.speaker, { pids: exact.map((p) => p.pid).sort(), how: "exact" });
      exact.forEach((p) => claimed.add(p.pid));
    }
  }

  const prefix = new Map();
  for (const l of labels) {
    if (out.has(l.speaker) || l.norm.length < minPrefixChars) continue;
    const hits = people.filter((p) => !claimed.has(p.pid) && p.norm.length >= minPrefixChars && (p.norm.startsWith(l.norm) || l.norm.startsWith(p.norm)));
    if (hits.length) prefix.set(l.speaker, hits);
  }
  const claimsPerPid = new Map();
  for (const hits of prefix.values()) for (const p of new Set(hits.map((h) => h.pid))) claimsPerPid.set(p, (claimsPerPid.get(p) || 0) + 1);
  for (const [speaker, hits] of prefix) {
    const names = new Set(hits.map((h) => h.norm));
    if (names.size === 1 && hits.every((h) => claimsPerPid.get(h.pid) === 1)) {
      out.set(speaker, { pids: hits.map((h) => h.pid).sort(), how: "prefix" });
    } else {
      ambiguous.add(speaker);
    }
  }
  out.ambiguous = ambiguous;
  return out;
}

/** Anchors that are usable: finite and positive. Anything else is dropped, never repaired. */
function cleanAnchors(anchors) {
  const out = {};
  if (!isObj(anchors)) return out;
  for (const [pid, ms] of Object.entries(anchors)) if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) out[pid] = ms;
  return out;
}

/**
 * Which instant is transcript time zero? Never guesses for absolute timestamps.
 * Per-person `anchors` win over the single `anchorMs`, which then only covers people with no anchor of their own.
 */
export function resolveAlignment(emotionData, anchorMs, anchors) {
  let seen = 0;
  let absolute = false;
  for (const history of isObj(emotionData) ? Object.values(emotionData) : []) {
    if (!Array.isArray(history)) continue;
    for (const r of history) {
      if (!isObj(r) || typeof r.ts !== "number" || !Number.isFinite(r.ts)) continue;
      seen += 1;
      if (r.ts >= EPOCH_MS_FLOOR) absolute = true;
    }
  }
  if (seen === 0) return { ok: false, reason: STATUS.NO_LIVE_DATA };
  const perPerson = cleanAnchors(anchors);
  const hasShared = typeof anchorMs === "number" && Number.isFinite(anchorMs);
  if (Object.keys(perPerson).length > 0) return { ok: true, anchorMs: hasShared ? anchorMs : null, anchors: perPerson, kind: "anchors" };
  if (hasShared) return { ok: true, anchorMs, kind: "anchor" };
  if (absolute) return { ok: false, reason: STATUS.NO_ANCHOR };
  return { ok: true, anchorMs: 0, kind: "relative" };
}

/**
 * Usable readings of one participant, oldest first, with `ts` moved onto the transcript clock (ms from that
 * person's time zero). Drops anomalies, unknown labels and unusable numbers.
 */
function cleanTimeline(history, offsetMs = 0) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const r of history) {
    if (!isObj(r) || r.anomaly) continue;
    const label = liveLabel(r.label);
    const score = Number(r.score);
    if (!label || !Number.isFinite(score) || score < 0 || score > 1) continue;
    if (typeof r.ts !== "number" || !Number.isFinite(r.ts)) continue;
    const modality = typeof r.modality === "string" && r.modality.trim() ? lower(r.modality).slice(0, 40) : null;
    out.push({ label, score, ts: r.ts - offsetMs, modality });
  }
  return out.sort((a, b) => a.ts - b.ts || a.label.localeCompare(b.label));
}

function lowerBound(arr, ts) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].ts < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function readingsBetween(timeline, fromMs, toMs) {
  const out = [];
  for (let i = lowerBound(timeline, fromMs); i < timeline.length && timeline[i].ts <= toMs; i++) out.push(timeline[i]);
  return out;
}

/** Winning live emotion among confident readings, or null when the window is too thin or too mixed. */
export function dominantLive(readings, t = THRESHOLDS) {
  if (!readings.length) return null;
  const confident = readings.filter((r) => r.score >= t.minLiveConfidence);
  if (confident.length < t.minReadings) return null;
  if (confident.length / readings.length < t.minCoverage) return null;
  const weight = new Map();
  const count = new Map();
  for (const r of confident) {
    weight.set(r.label, (weight.get(r.label) || 0) + r.score);
    count.set(r.label, (count.get(r.label) || 0) + 1);
  }
  const total = [...weight.values()].reduce((a, b) => a + b, 0);
  const [label] = [...weight.entries()].sort((a, b) => b[1] - a[1] || count.get(b[0]) - count.get(a[0]) || a[0].localeCompare(b[0]))[0];
  const share = weight.get(label) / total;
  if (share < t.minDominantShare) return null;
  const mine = confident.filter((r) => r.label === label);
  const mods = new Map();
  for (const r of mine) if (r.modality) mods.set(r.modality, (mods.get(r.modality) || 0) + 1);
  const modality = [...mods.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  return { label, share, meanScore: mine.reduce((a, r) => a + r.score, 0) / mine.length, count: confident.length, modality };
}

function shortQuote(text, max) {
  const t = String(text).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

/**
 * @param segments  transcript segments { start, end, speaker, text, emotion }
 * @param live      { emotionData, emotionNames, anchorMs?, anchors? }  the live records for this meeting
 * @returns { status, discrepancies, speakerLive, alignment, stats }  stats are counts only, never text
 */
export function detectDiscrepancies(segments, live = {}, overrides = {}) {
  const t = { ...THRESHOLDS, ...overrides };
  const stats = { speakers: 0, matched: 0, ambiguous: 0, unmatched: 0, windows: 0, evaluated: 0, flagged: 0, readingsUsed: 0 };
  const result = (status, extra = {}) => ({ status, discrepancies: [], speakerLive: {}, alignment: null, stats, ...extra });

  const segs = normalizeSegments(segments);
  if (segs.length === 0) return result(STATUS.NO_SEGMENTS);

  const emotionData = isObj(live?.emotionData) ? live.emotionData : {};
  const alignment = resolveAlignment(emotionData, live?.anchorMs, live?.anchors);
  if (!alignment.ok) return result(alignment.reason);

  const speakers = [...new Set(segs.map((s) => s.speaker))];
  stats.speakers = speakers.length;
  const matches = matchSpeakers(speakers, live?.emotionNames, { minPrefixChars: t.minPrefixChars });
  stats.matched = [...matches.keys()].length;
  stats.ambiguous = matches.ambiguous.size;
  stats.unmatched = speakers.length - stats.matched;
  if (stats.matched === 0) return result(STATUS.NO_MATCH, { alignment, stats });

  // Each person's readings are moved onto the transcript clock using that person's own anchor. A person with no
  // anchor, and no shared one to fall back on, has no timeline at all (their readings are not guessed at).
  const offsetFor = (pid) => {
    if (alignment.kind === "anchors") return alignment.anchors[pid] ?? alignment.anchorMs;
    return alignment.anchorMs;
  };
  const timelines = {};
  for (const [pid, history] of Object.entries(emotionData)) {
    const offset = offsetFor(pid);
    timelines[pid] = typeof offset === "number" && Number.isFinite(offset) ? cleanTimeline(history, offset) : [];
  }
  const timelineFor = (pids) => pids.flatMap((p) => timelines[p] ?? []).sort((a, b) => a.ts - b.ts || a.label.localeCompare(b.label));
  const perSpeaker = new Map([...matches.entries()].map(([speaker, m]) => [speaker, timelineFor(m.pids)]));

  const candidates = [];
  const speakerReadings = new Map();
  for (const s of segs) {
    const timeline = perSpeaker.get(s.speaker);
    if (!timeline || timeline.length === 0) continue;
    if (s.end - s.start < t.minSegmentSec) continue;
    const readings = readingsBetween(timeline, s.start * 1000, s.end * 1000);
    if (readings.length === 0) continue;
    stats.windows += 1;
    stats.readingsUsed += readings.length;
    const confident = readings.filter((r) => r.score >= t.minLiveConfidence);
    if (!speakerReadings.has(s.speaker)) speakerReadings.set(s.speaker, []);
    speakerReadings.get(s.speaker).push(...confident);

    if (wordCount(s.text) < t.minSegmentWords) continue;
    const said = textLabel(s.emotion);
    if (!said || !VALENCE[said]) continue;
    stats.evaluated += 1;
    const dom = dominantLive(readings, t);
    if (!dom || !VALENCE[dom.label] || VALENCE[said] * VALENCE[dom.label] !== -1) continue;
    candidates.push({
      strength: dom.share * dom.meanScore,
      item: {
        participant: s.speaker,
        at_sec: Math.round(s.start),
        said: shortQuote(s.text, t.maxQuoteChars),
        nlp_emotion: lower(s.emotion),
        live_emotion: dom.label,
        ...(dom.modality ? { modality: dom.modality } : {}),
        note: `Based on ${dom.count} live readings at ${Math.round(dom.meanScore * 100)}% average confidence. Two automated signals differ here; this is a mismatch between signals, not a conclusion about how the person felt.`,
      },
    });
  }

  // The same mismatch repeating within a short span is one moment, not several.
  const kept = [];
  for (const c of candidates.sort((a, b) => a.item.at_sec - b.item.at_sec || a.item.participant.localeCompare(b.item.participant))) {
    const prev = [...kept].reverse().find((k) => k.item.participant === c.item.participant && k.item.nlp_emotion === c.item.nlp_emotion && k.item.live_emotion === c.item.live_emotion);
    if (prev && c.item.at_sec - prev.item.at_sec <= t.clusterGapSec) {
      if (c.strength > prev.strength) kept[kept.indexOf(prev)] = c;
      continue;
    }
    kept.push(c);
  }
  const discrepancies = [...kept]
    .sort((a, b) => b.strength - a.strength || a.item.at_sec - b.item.at_sec)
    .slice(0, t.maxDiscrepancies)
    .sort((a, b) => a.item.at_sec - b.item.at_sec || a.item.participant.localeCompare(b.item.participant))
    .map((c) => c.item);
  stats.flagged = discrepancies.length;

  const speakerLive = {};
  for (const [speaker, readings] of speakerReadings) {
    const dom = dominantLive(readings, t);
    if (dom) speakerLive[speaker] = dom.label;
  }

  return { status: STATUS.OK, discrepancies, speakerLive, alignment, stats };
}

/** New insights with discrepancies and each speaker's live dominant emotion filled in. Never mutates its input. */
export function applyLiveSignals(insights, result) {
  const base = isObj(insights) ? insights : {};
  if (!result || result.status !== STATUS.OK) return { ...base };
  const speaker_stats = {};
  for (const [name, s] of Object.entries(isObj(base.speaker_stats) ? base.speaker_stats : {})) {
    speaker_stats[name] = result.speakerLive?.[name] ? { ...s, live_dominant_emotion: result.speakerLive[name] } : { ...s };
  }
  return { ...base, speaker_stats, discrepancies: result.discrepancies.map((d) => ({ ...d })) };
}
