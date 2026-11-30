// Calls to Hoovik's own server for the hybrid summary flow: save a summary made on this device or in
// Firebase AI Logic, and change a transcript's privacy setting. Neither call sends transcript text anywhere
// but the app's own server (the summary is the model's output, already restored locally).
//
// Never throws: every function resolves to { ok: true, ... } or { ok: false, message, status? }.

const serverBase = () => import.meta.env?.VITE_SERVER_URL || "http://localhost:8000";

const FALLBACK = {
  save: "The summary could not be saved.",
  privacy: "The privacy setting could not be changed.",
};
const UNREACHABLE = "Could not reach the server.";

/** Credentials for the app's own server: the login token and/or this browser's host secret. */
export function buildAuthHeaders(transcript, storage = globalThis.localStorage) {
  const headers = { "Content-Type": "application/json" };
  try {
    const token = storage?.getItem("token");
    if (token) headers.Authorization = `Bearer ${token}`;
    const code = typeof transcript?.meetingCode === "string" ? transcript.meetingCode.toUpperCase() : "";
    const raw = code ? storage?.getItem(`host:${code}`) : null;
    const secret = raw ? JSON.parse(raw)?.hostSecret : null;
    if (secret) headers["x-host-secret"] = secret;
  } catch {
    /* unreadable storage: send what we have */
  }
  return headers;
}

const idOf = (t) => t?._id || t?.meetingCode || null;

async function patch(url, headers, body, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(url, { method: "PATCH", headers, body: JSON.stringify(body) });
  } catch {
    return { ok: false, message: UNREACHABLE };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  return { ok: res.ok && data?.success !== false, status: res.status, data };
}

/** PATCH /transcripts/:id/summary. Resolves to { ok, transcript } or { ok: false, message }. */
export async function saveClientSummary({ transcript, aiSummary, fetchImpl = globalThis.fetch, storage, baseUrl = serverBase() } = {}) {
  const id = idOf(transcript);
  if (!id || !aiSummary) return { ok: false, message: FALLBACK.save };
  const r = await patch(`${baseUrl}/api/v1/transcripts/${encodeURIComponent(id)}/summary`, buildAuthHeaders(transcript, storage), { aiSummary }, fetchImpl);
  if (!r.ok) return { ok: false, status: r.status, message: r.message ?? r.data?.message ?? FALLBACK.save };
  return { ok: true, transcript: r.data?.transcript ?? null };
}

/** PATCH /transcripts/:id/privacy. Resolves to { ok, privacy } or { ok: false, message }. */
export async function setTranscriptPrivacy({ transcript, privacy, fetchImpl = globalThis.fetch, storage, baseUrl = serverBase() } = {}) {
  const id = idOf(transcript);
  if (!id || (privacy !== "standard" && privacy !== "confidential")) return { ok: false, message: FALLBACK.privacy };
  const r = await patch(`${baseUrl}/api/v1/transcripts/${encodeURIComponent(id)}/privacy`, buildAuthHeaders(transcript, storage), { privacy }, fetchImpl);
  if (!r.ok) return { ok: false, status: r.status, message: r.message ?? r.data?.message ?? FALLBACK.privacy };
  return { ok: true, privacy: r.data?.privacy === "confidential" ? "confidential" : "standard" };
}
