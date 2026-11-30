import { describe, it, expect, vi } from "vitest";
import { buildAuthHeaders, saveClientSummary, setTranscriptPrivacy } from "./summaryApi.js";

const store = (o = {}) => ({ getItem: (k) => (k in o ? o[k] : null) });
const reply = (status, body) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
const T = { _id: "abc123", meetingCode: "ab12cd" };
const BASE = "http://srv";

describe("buildAuthHeaders", () => {
  it("sends the login token and this browser's host secret", () => {
    const h = buildAuthHeaders(T, store({ token: "tok", "host:AB12CD": JSON.stringify({ hostSecret: "s3" }) }));
    expect(h).toEqual({ "Content-Type": "application/json", Authorization: "Bearer tok", "x-host-secret": "s3" });
  });
  it("sends only what exists", () => {
    expect(buildAuthHeaders(T, store())).toEqual({ "Content-Type": "application/json" });
    expect(buildAuthHeaders(T, store({ token: "t" }))).toEqual({ "Content-Type": "application/json", Authorization: "Bearer t" });
  });
  it("survives unreadable storage", () => {
    expect(buildAuthHeaders(T, store({ token: "t", "host:AB12CD": "{not json" }))).toEqual({ "Content-Type": "application/json", Authorization: "Bearer t" });
    expect(buildAuthHeaders(T, { getItem() { throw new Error("blocked"); } })).toEqual({ "Content-Type": "application/json" });
  });
});

describe("saveClientSummary", () => {
  it("PATCHes the summary to the transcript's summary route", async () => {
    const fetchImpl = reply(200, { success: true, transcript: { _id: "abc123", privacy: "standard" } });
    const aiSummary = { summary: "s" };
    const r = await saveClientSummary({ transcript: T, aiSummary, fetchImpl, storage: store({ token: "t" }), baseUrl: BASE });
    expect(r).toEqual({ ok: true, transcript: { _id: "abc123", privacy: "standard" } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${BASE}/api/v1/transcripts/abc123/summary`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ aiSummary });
    expect(init.headers.Authorization).toBe("Bearer t");
  });
  it("falls back to the meeting code when there is no id", async () => {
    const fetchImpl = reply(200, { success: true });
    await saveClientSummary({ transcript: { meetingCode: "AB12CD" }, aiSummary: { summary: "s" }, fetchImpl, storage: store(), baseUrl: BASE });
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/api/v1/transcripts/AB12CD/summary`);
  });
  it("surfaces the server's message on refusal", async () => {
    const r = await saveClientSummary({ transcript: T, aiSummary: { summary: "s" }, fetchImpl: reply(429, { success: false, message: "Too many summary saves. Try again later." }), storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: false, status: 429, message: "Too many summary saves. Try again later." });
  });
  it("uses a fixed message when the server gives none", async () => {
    const r = await saveClientSummary({ transcript: T, aiSummary: { summary: "s" }, fetchImpl: vi.fn(async () => ({ ok: false, status: 500, json: async () => { throw new Error("html"); } })), storage: store(), baseUrl: BASE });
    expect(r).toMatchObject({ ok: false, message: "The summary could not be saved." });
  });
  it("reports an unreachable server without throwing", async () => {
    const r = await saveClientSummary({ transcript: T, aiSummary: { summary: "s" }, fetchImpl: vi.fn(async () => { throw new TypeError("Failed to fetch"); }), storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: false, message: "Could not reach the server." });
  });
  it("does not call the server without a transcript id or a summary", async () => {
    const fetchImpl = reply(200, {});
    expect((await saveClientSummary({ transcript: {}, aiSummary: { summary: "s" }, fetchImpl })).ok).toBe(false);
    expect((await saveClientSummary({ transcript: T, fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("setTranscriptPrivacy", () => {
  it("PATCHes the privacy route and returns the stored value", async () => {
    const fetchImpl = reply(200, { success: true, privacy: "confidential" });
    const r = await setTranscriptPrivacy({ transcript: T, privacy: "confidential", fetchImpl, storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: true, privacy: "confidential" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${BASE}/api/v1/transcripts/abc123/privacy`);
    expect(JSON.parse(init.body)).toEqual({ privacy: "confidential" });
  });
  it("rejects values other than standard and confidential before any request", async () => {
    const fetchImpl = reply(200, {});
    for (const privacy of ["public", "", undefined, null, 1]) {
      expect((await setTranscriptPrivacy({ transcript: T, privacy, fetchImpl })).ok).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("normalises an unexpected reply to standard", async () => {
    const r = await setTranscriptPrivacy({ transcript: T, privacy: "standard", fetchImpl: reply(200, { success: true, privacy: "weird" }), storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: true, privacy: "standard" });
  });
  it("surfaces the server's message for a non-owner", async () => {
    const r = await setTranscriptPrivacy({ transcript: T, privacy: "confidential", fetchImpl: reply(403, { success: false, message: "Not authorized" }), storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: false, status: 403, message: "Not authorized" });
  });
  it("treats success:false in a 200 as a failure", async () => {
    const r = await setTranscriptPrivacy({ transcript: T, privacy: "standard", fetchImpl: reply(200, { success: false, message: "nope" }), storage: store(), baseUrl: BASE });
    expect(r.ok).toBe(false);
  });
  it("reports an unreachable server", async () => {
    const r = await setTranscriptPrivacy({ transcript: T, privacy: "standard", fetchImpl: vi.fn(async () => { throw new Error("x"); }), storage: store(), baseUrl: BASE });
    expect(r).toEqual({ ok: false, message: "Could not reach the server." });
  });
});
