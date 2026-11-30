// Reads the live emotion records that Hoovik saves in this browser when a hosted meeting ends:
//   emotionsHistory:<CODE> { participantId: [...] } the whole meeting, down-sampled (Part 8b). Preferred when present.
//   emotions:<CODE>        { participantId: [{ label, score, ts, modality, anomaly }] } the last few seconds only
//   emotionNames:<CODE>    { participantId: displayName }
//   emotionsAnchors:<CODE> { participantId: epoch ms } when each person's recording started (Part 8b)
//   emotionsAnchor:<CODE>  epoch milliseconds of transcript time zero for everyone (optional; see discrepancy.js)
// Everything stays in this browser. A missing, unreadable or malformed entry gives `null`, never a throw.

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function readJson(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function loadLiveSignals(meetingCode, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  const code = String(meetingCode ?? "").trim().toUpperCase();
  if (!code || !storage) return null;
  const history = readJson(storage, `emotionsHistory:${code}`);
  const snapshot = readJson(storage, `emotions:${code}`);
  const emotionData = history && Object.keys(history).length > 0 ? history : snapshot;
  if (!emotionData || Object.keys(emotionData).length === 0) return null;
  const emotionNames = readJson(storage, `emotionNames:${code}`) ?? {};
  let anchorMs;
  try {
    const raw = Number(storage.getItem(`emotionsAnchor:${code}`));
    if (Number.isFinite(raw) && raw > 0) anchorMs = raw;
  } catch {
    // no anchor
  }
  const rawAnchors = readJson(storage, `emotionsAnchors:${code}`);
  const anchors = {};
  for (const [pid, ms] of Object.entries(rawAnchors ?? {})) if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) anchors[pid] = ms;
  return {
    emotionData,
    emotionNames,
    ...(anchorMs !== undefined ? { anchorMs } : {}),
    ...(Object.keys(anchors).length > 0 ? { anchors } : {}),
  };
}
