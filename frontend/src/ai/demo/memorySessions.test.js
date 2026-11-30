import { describe, it, expect } from "vitest";
import { createMemorySessionStore } from "./memorySessions.js";
import { SESSION_LIMITS } from "../services/ragSessions.js";

const user = (content) => ({ role: "user", content });
const bot = (content, extra = {}) => ({ role: "assistant", content, ...extra });

describe("createMemorySessionStore", () => {
  it("starts empty and keeps messages in order", async () => {
    const s = createMemorySessionStore();
    expect(await s.load("a")).toEqual([]);
    await s.append("a", [user("Q1"), bot("A1")]);
    await s.append("a", [user("Q2"), bot("A2")]);
    expect((await s.load("a")).map((m) => m.content)).toEqual(["Q1", "A1", "Q2", "A2"]);
  });

  it("keeps each transcript's chat separate", async () => {
    const s = createMemorySessionStore();
    await s.append("a", [user("for a")]);
    await s.append("b", [user("for b")]);
    expect((await s.load("a")).map((m) => m.content)).toEqual(["for a"]);
    expect((await s.load("b")).map((m) => m.content)).toEqual(["for b"]);
  });

  it("removes one chat, or all of them", async () => {
    const s = createMemorySessionStore();
    await s.append("a", [user("x")]);
    await s.append("b", [user("y")]);
    await s.remove("a");
    expect(await s.load("a")).toEqual([]);
    expect(await s.load("b")).toHaveLength(1);
    await s.clearAll();
    expect(await s.load("b")).toEqual([]);
  });

  it("rebuilds messages through the whitelist", async () => {
    const s = createMemorySessionStore();
    await s.append("a", [bot("A", { found: true, secret: "no", quotes: [{ text: "q", evidence: { status: "verified", start: 1, end: 2, speaker: "P" } }] })]);
    const [m] = await s.load("a");
    expect(m.secret).toBeUndefined();
    expect(m.quotes[0].text).toBe("q");
  });

  it("returns copies, so a caller cannot change the stored chat", async () => {
    const s = createMemorySessionStore();
    await s.append("a", [user("x")]);
    (await s.load("a"))[0].content = "changed";
    expect((await s.load("a"))[0].content).toBe("x");
  });

  it("keeps only the newest messages", async () => {
    const s = createMemorySessionStore({ limits: { ...SESSION_LIMITS, maxMessages: 3 } });
    await s.append("a", [user("1"), bot("2"), user("3"), bot("4")]);
    expect((await s.load("a")).map((m) => m.content)).toEqual(["2", "3", "4"]);
  });

  it("refuses a bad id and a bad message", async () => {
    const s = createMemorySessionStore();
    await expect(s.load("")).rejects.toMatchObject({ code: "INVALID_ID" });
    await expect(s.append("a", [{ role: "system", content: "x" }])).rejects.toMatchObject({ code: "INVALID_MESSAGE" });
  });

  it("makes no network request and touches no storage", async () => {
    const calls = [];
    const fetchSpy = (...a) => calls.push(a);
    const orig = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      const s = createMemorySessionStore();
      await s.append("a", [user("x")]);
      await s.load("a");
      expect(calls).toEqual([]);
      expect(localStorage.length).toBe(0);
    } finally {
      globalThis.fetch = orig;
    }
  });
});
