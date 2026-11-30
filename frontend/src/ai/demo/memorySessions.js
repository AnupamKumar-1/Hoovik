// In-memory chat store for the public demo page's "Ask this meeting".
//
// Same interface as createSessionStore (ragSessions.js) but nothing is written anywhere: no IndexedDB, no
// storage, no network. The chat lives in this tab and is gone when the page is closed or reloaded, which
// is what the demo promises. Messages go through the same whitelist as the persistent store, in and out.

import { SESSION_ERRORS, SESSION_LIMITS, SessionStoreError, sanitizeMessage } from "../services/ragSessions.js";

const validId = (id) => typeof id === "string" && id.trim().length > 0 && id.length <= 200;
const copy = (list) => JSON.parse(JSON.stringify(list));

export function createMemorySessionStore({ limits = SESSION_LIMITS, now = () => Date.now() } = {}) {
  const chats = new Map();

  const checkId = (id) => {
    if (!validId(id)) throw new SessionStoreError(SESSION_ERRORS.INVALID_ID, "A transcript id is required");
  };

  return {
    available: () => true,

    async load(transcriptId) {
      checkId(transcriptId);
      return copy(chats.get(transcriptId) ?? []);
    },

    async append(transcriptId, messages) {
      checkId(transcriptId);
      const list = (Array.isArray(messages) ? messages : [messages]).map((m) => sanitizeMessage(m, { limits, now: now() }));
      const merged = [...(chats.get(transcriptId) ?? []), ...list].slice(-limits.maxMessages);
      chats.set(transcriptId, merged);
      return copy(merged);
    },

    async remove(transcriptId) {
      checkId(transcriptId);
      chats.delete(transcriptId);
    },

    async clearAll() {
      chats.clear();
    },

    async prune() {
      return 0;
    },

    async close() {
      /* nothing to close */
    },
  };
}
