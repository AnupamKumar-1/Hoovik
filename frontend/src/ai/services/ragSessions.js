// Local chat history for "Ask this meeting". Replaces the server's RagSession collection.
//
// One record per transcript in this browser's IndexedDB. Nothing here makes a network request, and
// the history never leaves the device. It is per browser and per profile: another device or another
// browser starts with an empty chat, and clearing site data removes it.
//
// Like the server collection it replaces, a chat expires 24 hours after its last message (checked on
// read, and by prune()). Messages are rebuilt from a whitelist on the way in and on the way out, so a
// damaged or foreign record cannot put unexpected fields in front of the UI.

export const SESSION_DB_NAME = "hoovik-rag-sessions";
export const SESSION_DB_VERSION = 1;
export const SESSION_STORE = "sessions";

export const SESSION_LIMITS = Object.freeze({
  maxMessages: 100,
  maxContentChars: 2000,
  maxAgeMs: 24 * 60 * 60 * 1000, // same as the server's 24 h TTL
  maxQuotes: 3,
  maxSources: 5,
  maxSpeakers: 8,
  maxSourceIndexes: 20,
});

export const SESSION_ERRORS = Object.freeze({
  UNAVAILABLE: "UNAVAILABLE",
  INVALID_ID: "INVALID_ID",
  INVALID_MESSAGE: "INVALID_MESSAGE",
  STORAGE_FAILED: "STORAGE_FAILED",
});

export class SessionStoreError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "SessionStoreError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

const ROLES = new Set(["user", "assistant"]);
const IDENT = /^[A-Za-z0-9_.:-]{1,48}$/;
const validId = (id) => typeof id === "string" && id.trim().length > 0 && id.length <= 200;
const num = (n) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null);
const text = (s, max) => (typeof s === "string" ? s.slice(0, max) : "");
const ident = (s) => (typeof s === "string" && IDENT.test(s) ? s : null);

function cleanQuote(q, limits) {
  if (!q || typeof q !== "object" || typeof q.text !== "string" || !q.text.trim()) return null;
  const e = q.evidence;
  const evidence =
    e && typeof e === "object" && e.status === "verified"
      ? { status: "verified", match: ident(e.match), segment: Number.isInteger(e.segment) ? e.segment : null, start: num(e.start), end: num(e.end), speaker: text(e.speaker, 120) }
      : { status: "unverified" };
  return { text: text(q.text, 300), evidence };
}

function cleanSource(s, limits) {
  if (!s || typeof s !== "object") return null;
  return {
    startSec: num(s.startSec),
    endSec: num(s.endSec),
    score: num(s.score),
    speakers: (Array.isArray(s.speakers) ? s.speakers : []).filter((x) => typeof x === "string").slice(0, limits.maxSpeakers).map((x) => x.slice(0, 120)),
    sourceIndexes: (Array.isArray(s.sourceIndexes) ? s.sourceIndexes : []).filter(Number.isInteger).slice(0, limits.maxSourceIndexes),
  };
}

/**
 * Whitelist one message. Throws SessionStoreError INVALID_MESSAGE for a message with no role or text.
 * Returns { id, role, content, createdAt, found?, quotes?, sources?, provenance? }.
 */
export function sanitizeMessage(m, { limits = SESSION_LIMITS, now = Date.now() } = {}) {
  if (!m || typeof m !== "object" || !ROLES.has(m.role) || typeof m.content !== "string" || !m.content.trim()) {
    throw new SessionStoreError(SESSION_ERRORS.INVALID_MESSAGE, "A chat message needs a role and some text");
  }
  const out = {
    id: ident(m.id) || `m-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    role: m.role,
    content: text(m.content.trim(), limits.maxContentChars),
    createdAt: num(m.createdAt) ?? now,
  };
  if (m.role === "assistant") {
    if (typeof m.found === "boolean") out.found = m.found;
    out.quotes = (Array.isArray(m.quotes) ? m.quotes : []).map((q) => cleanQuote(q, limits)).filter(Boolean).slice(0, limits.maxQuotes);
    out.sources = (Array.isArray(m.sources) ? m.sources : []).map((s) => cleanSource(s, limits)).filter(Boolean).slice(0, limits.maxSources);
    const p = m.provenance;
    if (p && typeof p === "object") out.provenance = { source: ident(p.source), policy: ident(p.policy), mode: ident(p.mode) };
  }
  return out;
}

const promisify = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const txDone = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });

function openDb(factory, name) {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, SESSION_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE, { keyPath: "transcriptId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Database upgrade is blocked by another tab"));
  });
}

/**
 * @param {object} [deps]
 * @param {IDBFactory} [deps.indexedDB]
 */
export function createSessionStore({ indexedDB: factory = globalThis.indexedDB, dbName = SESSION_DB_NAME, now = () => Date.now(), limits = SESSION_LIMITS } = {}) {
  let dbPromise = null;

  const available = () => !!factory;

  function db() {
    if (!factory) return Promise.reject(new SessionStoreError(SESSION_ERRORS.UNAVAILABLE, "Local storage is not available in this browser"));
    if (!dbPromise) {
      dbPromise = openDb(factory, dbName).catch((e) => {
        dbPromise = null;
        throw new SessionStoreError(SESSION_ERRORS.STORAGE_FAILED, "Could not open local storage", e);
      });
    }
    return dbPromise;
  }

  const checkId = (id) => {
    if (!validId(id)) throw new SessionStoreError(SESSION_ERRORS.INVALID_ID, "A transcript id is required");
  };
  const expired = (rec) => !rec || typeof rec.updatedAt !== "number" || now() - rec.updatedAt > limits.maxAgeMs;

  // Rebuild stored messages through the whitelist; a message that no longer passes is skipped.
  function readable(rec) {
    const out = [];
    for (const m of Array.isArray(rec?.messages) ? rec.messages : []) {
      try {
        out.push(sanitizeMessage(m, { limits, now: now() }));
      } catch {
        /* skip a damaged message */
      }
    }
    return out;
  }

  async function wrap(fn, message) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SessionStoreError) throw e;
      throw new SessionStoreError(SESSION_ERRORS.STORAGE_FAILED, message, e);
    }
  }

  /** Messages for one transcript, oldest first. An expired chat is deleted and reads as empty. */
  async function load(transcriptId) {
    checkId(transcriptId);
    const d = await db();
    return wrap(async () => {
      const rec = await promisify(d.transaction(SESSION_STORE, "readonly").objectStore(SESSION_STORE).get(transcriptId));
      if (!rec) return [];
      if (expired(rec)) {
        await remove(transcriptId);
        return [];
      }
      return readable(rec);
    }, "Could not read the chat history");
  }

  /**
   * Add messages to the end of a transcript's chat and keep the newest `maxMessages`.
   * Read and write happen in one transaction, so two tabs cannot lose each other's messages.
   * Resolves to the stored messages.
   */
  async function append(transcriptId, messages) {
    checkId(transcriptId);
    const list = (Array.isArray(messages) ? messages : [messages]).map((m) => sanitizeMessage(m, { limits, now: now() }));
    const d = await db();
    return wrap(async () => {
      const tx = d.transaction(SESSION_STORE, "readwrite");
      const os = tx.objectStore(SESSION_STORE);
      let merged = [];
      const get = os.get(transcriptId);
      get.onsuccess = () => {
        const rec = get.result;
        const before = rec && !expired(rec) ? readable(rec) : [];
        merged = [...before, ...list].slice(-limits.maxMessages);
        os.put({ transcriptId, messages: merged, updatedAt: now() });
      };
      await txDone(tx);
      return merged;
    }, "Could not save the chat history (storage may be full)");
  }

  async function remove(transcriptId) {
    checkId(transcriptId);
    const d = await db();
    return wrap(async () => {
      const tx = d.transaction(SESSION_STORE, "readwrite");
      tx.objectStore(SESSION_STORE).delete(transcriptId);
      await txDone(tx);
    }, "Could not delete the chat history");
  }

  /** Delete every chat in this browser. */
  async function clearAll() {
    const d = await db();
    return wrap(async () => {
      const tx = d.transaction(SESSION_STORE, "readwrite");
      tx.objectStore(SESSION_STORE).clear();
      await txDone(tx);
    }, "Could not clear the chat history");
  }

  /** Delete chats that have expired. Resolves to how many were removed. */
  async function prune() {
    const d = await db();
    return wrap(async () => {
      const tx = d.transaction(SESSION_STORE, "readwrite");
      const os = tx.objectStore(SESSION_STORE);
      let removed = 0;
      const cursorReq = os.openCursor();
      cursorReq.onsuccess = () => {
        const cur = cursorReq.result;
        if (!cur) return;
        if (expired(cur.value)) {
          cur.delete();
          removed += 1;
        }
        cur.continue();
      };
      await txDone(tx);
      return removed;
    }, "Could not clean up old chats");
  }

  async function close() {
    if (!dbPromise) return;
    const d = await dbPromise.catch(() => null);
    d?.close();
    dbPromise = null;
  }

  return { available, load, append, remove, clearAll, prune, close };
}
