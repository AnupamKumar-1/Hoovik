import { describe, it, expect, beforeEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { createRagHybridService, RAG_LIMITS, RAG_SELECTION_NOTE } from "./ragHybrid.js";
import { buildSelectPrompt } from "./ragSelectPrompt.js";
import { createSessionStore } from "./ragSessions.js";

const T = (speaker, start, text) => ({ speaker, start, end: start + 8, text, emotion: "neutral", emoji: "😐" });
const meeting = [
  T("Priya", 0, "The marketing budget for the spring campaign is approved at forty thousand dollars."),
  T("Marcus", 12, "The server migration to the new cloud region is scheduled for the twelfth of March."),
  T("Elena", 25, "Legal says the privacy policy needs a paragraph about data export, contact legal@example.com."),
];
let svc;
let getModel;
let sessions;

beforeEach(() => {
  const factory = new IDBFactory();
  sessions = createSessionStore({ indexedDB: factory });
  getModel = vi.fn();
  svc = createRagHybridService({ getModel, sessions, isOnline: () => true, limits: { ...RAG_LIMITS, chunkChars: 150 } });
});

const base = { transcriptId: "t1", segments: meeting };

describe("previewCloud", () => {
  it("shows the redacted question and passages without calling any model", async () => {
    const p = await svc.previewCloud({ ...base, question: "Who should I contact about the privacy policy export?" });
    expect(getModel).not.toHaveBeenCalled();
    expect(p.rows[0]).toMatchObject({ original: { speaker: "Question" } });
    const email = p.rows.find((r) => r.original.text.includes("legal@example.com"));
    expect(email.redacted.text).not.toContain("legal@example.com");
    expect(email.changed).toBe(true);
    expect(p.changedRows).toBeGreaterThan(0);
    expect(p.summary.total).toBeGreaterThan(0);
    expect(p.note).toContain(RAG_SELECTION_NOTE);
  });

  it("lists every passage, because the selection step shows the model an excerpt of each one", async () => {
    const p = await svc.previewCloud({ ...base, question: "Anything?" });
    const passageRows = p.rows.filter((r) => /^Passage \d+$/.test(r.original.speaker));
    expect(passageRows.length).toBeGreaterThanOrEqual(3);
    expect(passageRows.map((r) => r.original.speaker)).toEqual(passageRows.map((_, i) => `Passage ${i + 1}`));
  });

  it("shows exactly the excerpts, cut the way the selection prompt cuts them", async () => {
    const long = [{ speaker: "Priya", start: 0, end: 8, text: `Budget talk. ${"Filler sentence that pads this out. ".repeat(10)}END-OF-PASSAGE.` }];
    const wide = createRagHybridService({ getModel, sessions, isOnline: () => true }); // default passage size, so one long passage
    const p = await wide.previewCloud({ transcriptId: "t2", segments: long, question: "Budget?" });
    const row = p.rows.find((r) => r.original.speaker === "Passage 1");
    expect(row.original.text.endsWith("…")).toBe(true);
    expect(row.original.text).not.toContain("END-OF-PASSAGE");
    const prompt = buildSelectPrompt({ question: "Budget?", passages: [{ text: row.original.text }] });
    expect(prompt).toContain(`[1] ${row.original.text}`);
  });

  it("redacts speaker names in the passage text it would send, and shows no speaker column of its own", async () => {
    const p = await svc.previewCloud({ ...base, question: "What is the marketing budget for the spring campaign?" });
    const row = p.rows.find((r) => r.original.text.includes("forty thousand"));
    expect(row.original.text).toContain("Priya");
    expect(row.redacted.text).not.toContain("Priya");
    expect(row.original.speaker).toBe(row.redacted.speaker); // the label is generic: "Passage N"
    expect(row.original.speaker).toMatch(/^Passage \d+$/);
  });

  it("includes earlier chat turns, redacted, because they would be sent too", async () => {
    const p = await svc.previewCloud({ ...base, question: "And the migration date?", history: [{ role: "user", content: "Email me at someone@example.org about the budget" }] });
    const row = p.rows.find((r) => r.original.speaker === "Earlier question");
    expect(row.redacted.text).not.toContain("someone@example.org");
  });

  it("returns null for a bad question, a bad transcript or a failure, and never throws", async () => {
    expect(await svc.previewCloud({ ...base, question: "   " })).toBeNull();
    expect(await svc.previewCloud({ ...base, question: "x".repeat(501) })).toBeNull();
    expect(await svc.previewCloud({ transcriptId: "t1", segments: [], question: "Hello?" })).toBeNull();
    expect(await svc.previewCloud({})).toBeNull();
  });

  it("does not write to the chat history", async () => {
    await svc.previewCloud({ ...base, question: "What is the marketing budget?" });
    expect(await sessions.load("t1")).toEqual([]);
  });
});
