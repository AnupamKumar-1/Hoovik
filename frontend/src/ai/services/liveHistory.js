// Live emotion history for a whole meeting (Part 8b). Pure apart from the storage object the caller hands in.
//
// The on-screen emotion overlay keeps only the last 20 readings per person, which is a few seconds. That is
// enough to draw a badge and useless for comparing against what was said ten minutes ago. This module keeps a
// bounded, down-sampled history for the whole meeting beside it, and works out which instant is "time zero" for
// each person's recording so the two clocks can be lined up later (discrepancy.js).
//
// Everything stays in this browser. Nothing here is sent anywhere.

export const HISTORY_LIMITS = Object.freeze({
  minGapMs: 1000, // at most one kept reading per person per second (the stream runs at several per second)
  maxPerParticipant: 3600, // one hour at one per second; the oldest are dropped past this
  maxParticipants: 50,
});

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Down-samples readings as they arrive. Within each one-second slot the strongest usable reading wins, so a
 * confident reading is not lost to a weaker one that happened to arrive first. An anomaly-flagged reading
 * never replaces a clean one.
 */
export function createLiveHistory(options = {}) {
  const { minGapMs, maxPerParticipant, maxParticipants } = { ...HISTORY_LIMITS, ...options };
  const byPid = new Map(); // pid -> { readings: [], slotStart: number }

  function record(participantId, reading) {
    const pid = typeof participantId === "string" ? participantId : participantId == null ? "" : String(participantId);
    if (!pid || !isObj(reading)) return false;
    if (typeof reading.label !== "string" || !reading.label.trim()) return false;
    if (!finite(reading.ts) || !finite(reading.score)) return false;

    const next = {
      label: reading.label.trim().toLowerCase(),
      score: Math.round(reading.score * 100) / 100,
      ts: Math.round(reading.ts),
      modality: typeof reading.modality === "string" && reading.modality.trim() ? reading.modality.trim().toLowerCase().slice(0, 40) : null,
      anomaly: Boolean(reading.anomaly),
    };

    let entry = byPid.get(pid);
    if (!entry) {
      if (byPid.size >= maxParticipants) return false;
      entry = { readings: [], slotStart: -Infinity };
      byPid.set(pid, entry);
    }
    const { readings } = entry;
    const last = readings[readings.length - 1];

    if (last && next.ts < last.ts) return false; // out of order: ignore rather than reorder

    if (last && next.ts - entry.slotStart < minGapMs) {
      const better = (!next.anomaly && last.anomaly) || (next.anomaly === last.anomaly && next.score > last.score);
      if (!better) return false;
      readings[readings.length - 1] = next;
      return true;
    }

    readings.push(next);
    entry.slotStart = next.ts;
    if (readings.length > maxPerParticipant) readings.splice(0, readings.length - maxPerParticipant);
    return true;
  }

  /** Plain copy: { participantId: [{ label, score, ts, modality, anomaly }] }. People with no readings are left out. */
  function snapshot() {
    const out = {};
    for (const [pid, { readings }] of byPid) if (readings.length) out[pid] = readings.map((r) => ({ ...r }));
    return out;
  }

  function size() {
    let n = 0;
    for (const { readings } of byPid.values()) n += readings.length;
    return n;
  }

  function clear() {
    byPid.clear();
  }

  return { record, snapshot, size, clear };
}

/**
 * When did each person's recording start? Transcript time zero for that person's speech is that instant.
 * Keys match the live emotion keys (the user id when there is one, otherwise the stream id), and the stream id
 * as well when it differs. A recorder with no usable start time is left out: nothing is guessed.
 * @param recorders     { [streamId]: { startedAtMs } }
 * @param participants  [{ id, meta: { userId } }]
 * @returns { [key]: epochMs }
 */
export function collectAnchors(recorders, participants = []) {
  const out = {};
  if (!isObj(recorders)) return out;
  const userIdOf = new Map();
  for (const p of Array.isArray(participants) ? participants : []) {
    const userId = p?.meta?.userId;
    if (p?.id && userId) userIdOf.set(String(p.id), String(userId));
  }
  for (const [id, rec] of Object.entries(recorders)) {
    const t = rec?.startedAtMs;
    if (!finite(t) || t <= 0) continue;
    const t0 = Math.round(t);
    out[userIdOf.get(id) ?? id] = t0;
    if (userIdOf.has(id)) out[id] = t0;
  }
  return out;
}

function thin(history) {
  const out = {};
  for (const [pid, readings] of Object.entries(history)) {
    const kept = readings.filter((_, i) => i % 2 === 0);
    if (kept.length) out[pid] = kept;
  }
  return out;
}

/**
 * Saves the history and the anchors under `emotionsHistory:<CODE>` and `emotionsAnchors:<CODE>`.
 * localStorage is small and shared, so a full store is handled: the history is thinned (every second reading)
 * and retried a few times before giving up. It never throws and never touches `emotions:<CODE>`, which the
 * existing cloud summary reads and sends.
 * @returns { historySaved, anchorsSaved, thinned }
 */
export function persistLiveHistory(storage, meetingCode, { history, anchors } = {}) {
  const result = { historySaved: false, anchorsSaved: false, thinned: 0 };
  const code = String(meetingCode ?? "").trim().toUpperCase();
  if (!code || !storage || typeof storage.setItem !== "function") return result;

  if (isObj(anchors) && Object.keys(anchors).length > 0) {
    try {
      storage.setItem(`emotionsAnchors:${code}`, JSON.stringify(anchors));
      result.anchorsSaved = true;
    } catch {
      // anchors stay unsaved; the summary then reports nothing rather than guessing
    }
  }

  let current = isObj(history) ? history : {};
  for (let attempt = 0; attempt <= 3; attempt++) {
    if (Object.keys(current).length === 0) break;
    try {
      storage.setItem(`emotionsHistory:${code}`, JSON.stringify(current));
      result.historySaved = true;
      return result;
    } catch {
      current = thin(current);
      result.thinned += 1;
    }
  }
  return result;
}
