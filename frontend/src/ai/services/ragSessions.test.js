import { describe, it, expect, beforeEach } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { createSessionStore, sanitizeMessage, SessionStoreError, SESSION_ERRORS, SESSION_LIMITS, SESSION_DB_NAME, SESSION_STORE } from "./ragSessions.js";

let factory;
let clock;
const make = (extra = {}) => createSessionStore({ indexedDB: factory, now: () => clock, ...extra });
const user = (content, extra = {}) => ({ role: "user", content, ...extra });
const assistant = (content, extra = {}) => ({ role: "assistant", content, ...extra });

beforeEach(() => {
  factory = new IDBFactory();
  clock = 1_000_000;
});

describe("sanitizeMessage", () => {
  it("rejects a message without a valid role or text", () => {
    for (const m of [null, 5, {}, { role: "system", content: "x" }, { role: "user" }, { role: "user", content: "   " }, { role: "user", content: 7 }]) {
      expect(() => sanitizeMessage(m)).toThrow(SessionStoreError);
    }
    try { sanitizeMessage({}); } catch (e) { expect(e.code).toBe(SESSION_ERRORS.INVALID_MESSAGE); }
  });
  it("keeps only whitelisted fields and caps text", () => {
    const m = sanitizeMessage({ id: "ok-1", role: "user", content: "x".repeat(5000), password: "nope", createdAt: 5 });
    expect(Object.keys(m).sort()).toEqual(["content", "createdAt", "id", "role"]);
    expect(m.content.length).toBe(SESSION_LIMITS.maxContentChars);
    expect(m.createdAt).toBe(5);
  });
  it("generates an id when the given one is not a short identifier", () => {
    expect(sanitizeMessage({ role: "user", content: "a", id: "has spaces" }).id).toMatch(/^m-/);
    expect(sanitizeMessage({ role: "user", content: "a" }, { now: 10 }).createdAt).toBe(10);
  });
  it("keeps answer details for assistant messages, bounded", () => {
    const m = sanitizeMessage({
      role: "assistant",
      content: "Ben sends it.",
      found: true,
      extra: "dropped",
      quotes: [
        { text: "I will send the invoice", evidence: { status: "verified", match: "exact", segment: 3, start: 12.3456, end: 15, speaker: "Ben", junk: 1 } },
        { text: "unchecked", evidence: { status: "weird" } },
        { text: "" },
        null,
        { text: "c" }, { text: "d" },
      ],
      sources: [{ startSec: 1, endSec: 9, score: 0.51234, speakers: ["Ben", 4], sourceIndexes: [1, "x", 2], leaked: "no" }, null, "bad"],
      provenance: { source: "on-device", policy: "local-only", mode: "only_on_device", more: "no" },
    });
    expect(m.found).toBe(true);
    expect(m.quotes).toHaveLength(SESSION_LIMITS.maxQuotes);
    expect(m.quotes[0].evidence).toEqual({ status: "verified", match: "exact", segment: 3, start: 12.346, end: 15, speaker: "Ben" });
    expect(m.quotes[1].evidence).toEqual({ status: "unverified" });
    expect(m.sources).toEqual([{ startSec: 1, endSec: 9, score: 0.512, speakers: ["Ben"], sourceIndexes: [1, 2] }]);
    expect(m.provenance).toEqual({ source: "on-device", policy: "local-only", mode: "only_on_device" });
    expect(JSON.stringify(m)).not.toMatch(/dropped|leaked|junk|more/);
  });
  it("user messages carry no answer details; unknown provenance values become null", () => {
    const u = sanitizeMessage({ role: "user", content: "q", quotes: [{ text: "x" }], provenance: { source: "on-device" } });
    expect(u.quotes).toBeUndefined();
    expect(u.provenance).toBeUndefined();
    const a = sanitizeMessage({ role: "assistant", content: "a", provenance: { source: "not a source!", policy: 3 }, quotes: "no", sources: 5 });
    expect(a.provenance).toEqual({ source: null, policy: null, mode: null });
    expect(a.quotes).toEqual([]);
    expect(a.sources).toEqual([]);
  });
});

describe("createSessionStore", () => {
  it("needs IndexedDB: reports unavailable without it", async () => {
    const s = createSessionStore({ indexedDB: null });
    expect(s.available()).toBe(false);
    await expect(s.load("t1")).rejects.toMatchObject({ code: SESSION_ERRORS.UNAVAILABLE });
  });

  it("reads an empty chat for a new transcript", async () => {
    expect(await make().load("t1")).toEqual([]);
  });

  it("appends in order and reads back", async () => {
    const s = make();
    await s.append("t1", [user("first?"), assistant("yes", { found: true })]);
    clock += 1000;
    const stored = await s.append("t1", user("second?"));
    expect(stored.map((m) => m.content)).toEqual(["first?", "yes", "second?"]);
    expect((await s.load("t1")).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("keeps chats of different transcripts apart", async () => {
    const s = make();
    await s.append("t1", user("a"));
    await s.append("t2", user("b"));
    expect((await s.load("t1")).map((m) => m.content)).toEqual(["a"]);
    expect((await s.load("t2")).map((m) => m.content)).toEqual(["b"]);
  });

  it("keeps only the newest maxMessages", async () => {
    const s = make({ limits: { ...SESSION_LIMITS, maxMessages: 3 } });
    for (let i = 1; i <= 5; i++) await s.append("t1", user(`q${i}`));
    expect((await s.load("t1")).map((m) => m.content)).toEqual(["q3", "q4", "q5"]);
  });

  it("an invalid message appends nothing, even alongside valid ones", async () => {
    const s = make();
    await s.append("t1", user("kept"));
    await expect(s.append("t1", [user("ok"), { role: "user" }])).rejects.toMatchObject({ code: SESSION_ERRORS.INVALID_MESSAGE });
    expect((await s.load("t1")).map((m) => m.content)).toEqual(["kept"]);
  });

  it("rejects a bad transcript id", async () => {
    const s = make();
    for (const id of ["", "   ", null, 5, "x".repeat(201)]) {
      await expect(s.load(id)).rejects.toMatchObject({ code: SESSION_ERRORS.INVALID_ID });
      await expect(s.append(id, user("a"))).rejects.toMatchObject({ code: SESSION_ERRORS.INVALID_ID });
      await expect(s.remove(id)).rejects.toMatchObject({ code: SESSION_ERRORS.INVALID_ID });
    }
  });

  it("a chat expires 24 hours after its last message and then reads as empty", async () => {
    const s = make();
    await s.append("t1", user("old"));
    clock += SESSION_LIMITS.maxAgeMs - 1;
    expect(await s.load("t1")).toHaveLength(1);
    clock += 2;
    expect(await s.load("t1")).toEqual([]);
    // and it was deleted, so a new message starts a fresh chat
    expect((await s.append("t1", user("new"))).map((m) => m.content)).toEqual(["new"]);
  });

  it("appending to an expired chat starts a fresh one", async () => {
    const s = make();
    await s.append("t1", user("old"));
    clock += SESSION_LIMITS.maxAgeMs + 5;
    expect((await s.append("t1", user("new"))).map((m) => m.content)).toEqual(["new"]);
  });

  it("remove and clearAll delete chats", async () => {
    const s = make();
    await s.append("t1", user("a"));
    await s.append("t2", user("b"));
    await s.remove("t1");
    expect(await s.load("t1")).toEqual([]);
    expect(await s.load("t2")).toHaveLength(1);
    await s.clearAll();
    expect(await s.load("t2")).toEqual([]);
  });

  it("prune removes only expired chats", async () => {
    const s = make();
    await s.append("old", user("a"));
    clock += SESSION_LIMITS.maxAgeMs + 1;
    await s.append("fresh", user("b"));
    expect(await s.prune()).toBe(1);
    expect(await s.load("fresh")).toHaveLength(1);
    expect(await s.prune()).toBe(0);
  });

  it("skips a damaged stored message instead of failing the whole chat", async () => {
    const s = make();
    await s.append("t1", user("good"));
    // write a damaged record directly
    const raw = await new Promise((res, rej) => { const r = factory.open(SESSION_DB_NAME, 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => {
      const tx = raw.transaction(SESSION_STORE, "readwrite");
      tx.objectStore(SESSION_STORE).put({ transcriptId: "t1", updatedAt: clock, messages: [{ role: "user", content: "good" }, { nope: true }, null] });
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    raw.close();
    expect((await s.load("t1")).map((m) => m.content)).toEqual(["good"]);
  });

  it("a record without messages reads as empty", async () => {
    const s = make();
    const raw = await new Promise((res, rej) => { const r = factory.open(SESSION_DB_NAME, 1); r.onupgradeneeded = () => r.result.createObjectStore(SESSION_STORE, { keyPath: "transcriptId" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res) => { const tx = raw.transaction(SESSION_STORE, "readwrite"); tx.objectStore(SESSION_STORE).put({ transcriptId: "t9", updatedAt: clock }); tx.oncomplete = res; });
    raw.close();
    expect(await s.load("t9")).toEqual([]);
  });

  it("reports a storage failure as STORAGE_FAILED", async () => {
    const broken = { open: () => { const r = {}; setTimeout(() => r.onerror?.(), 0); r.error = new Error("denied"); return r; } };
    const s = createSessionStore({ indexedDB: broken });
    await expect(s.load("t1")).rejects.toMatchObject({ code: SESSION_ERRORS.STORAGE_FAILED });
    await expect(s.append("t1", user("a"))).rejects.toMatchObject({ code: SESSION_ERRORS.STORAGE_FAILED });
  });

  it("a blocked upgrade is a storage failure", async () => {
    const blocked = { open: () => { const r = {}; setTimeout(() => r.onblocked?.(), 0); return r; } };
    await expect(createSessionStore({ indexedDB: blocked }).load("t1")).rejects.toMatchObject({ code: SESSION_ERRORS.STORAGE_FAILED });
  });

  it("makes no network request", async () => {
    const f = globalThis.fetch;
    let called = 0;
    globalThis.fetch = () => { called++; return Promise.reject(new Error("no")); };
    try {
      const s = make();
      await s.append("t1", user("a"));
      await s.load("t1");
      await s.prune();
      expect(called).toBe(0);
    } finally {
      globalThis.fetch = f;
    }
  });

  it("close is safe to call repeatedly, and the store reopens after it", async () => {
    const s = make();
    await s.close();
    await s.append("t1", user("a"));
    await s.close();
    await s.close();
    expect(await s.load("t1")).toHaveLength(1);
  });
});
