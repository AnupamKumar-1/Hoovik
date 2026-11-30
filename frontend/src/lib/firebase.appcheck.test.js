import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const initializeApp = vi.fn(() => ({ name: "app" }));
const getApps = vi.fn(() => []);
const getApp = vi.fn(() => ({ name: "existing" }));
const getAI = vi.fn(() => ({ name: "ai" }));
const initializeAppCheck = vi.fn();
class GoogleAIBackend {}
class ReCaptchaEnterpriseProvider { constructor(k) { this.kind = "enterprise"; this.key = k; } }
class ReCaptchaV3Provider { constructor(k) { this.kind = "v3"; this.key = k; } }

vi.mock("firebase/app", () => ({ initializeApp, getApps, getApp }));
vi.mock("firebase/ai", () => ({ getAI, GoogleAIBackend }));
vi.mock("firebase/app-check", () => ({ initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider }));

const BASE = { VITE_FIREBASE_API_KEY: "k", VITE_FIREBASE_PROJECT_ID: "p", VITE_FIREBASE_APP_ID: "a" };
let mod;

beforeEach(async () => {
  vi.clearAllMocks();
  getApps.mockReturnValue([]);
  delete globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN;
  mod = await import("./firebase.js");
  mod.resetFirebaseForTests();
});
afterEach(() => vi.restoreAllMocks());

describe("readAppCheckConfig", () => {
  it("is none with nothing set", () => {
    expect(mod.readAppCheckConfig({}, "demo.example.com").mode).toBe("none");
  });
  it("uses reCAPTCHA when a site key is set and defaults to the enterprise provider", () => {
    expect(mod.readAppCheckConfig({ VITE_FIREBASE_APPCHECK_SITE_KEY: " site " }, "demo.example.com")).toEqual({ mode: "recaptcha", provider: "enterprise", siteKey: "site" });
  });
  it("can use the v3 provider", () => {
    expect(mod.readAppCheckConfig({ VITE_FIREBASE_APPCHECK_SITE_KEY: "s", VITE_FIREBASE_APPCHECK_PROVIDER: "V3" }, "x.com").provider).toBe("v3");
  });
  it("honours a debug token only on localhost", () => {
    const env = { VITE_FIREBASE_APPCHECK_DEBUG: "abc-123", VITE_FIREBASE_APPCHECK_SITE_KEY: "s" };
    expect(mod.readAppCheckConfig(env, "localhost")).toMatchObject({ mode: "debug", debugToken: "abc-123" });
    expect(mod.readAppCheckConfig(env, "127.0.0.1").mode).toBe("debug");
  });
  it("ignores a debug token on a public host and falls back to the site key", () => {
    const env = { VITE_FIREBASE_APPCHECK_DEBUG: "abc-123", VITE_FIREBASE_APPCHECK_SITE_KEY: "s" };
    expect(mod.readAppCheckConfig(env, "hoovik.onrender.com").mode).toBe("recaptcha");
    expect(mod.readAppCheckConfig({ VITE_FIREBASE_APPCHECK_DEBUG: "abc" }, "hoovik.onrender.com").mode).toBe("none");
  });
  it('"true" asks the SDK to generate a token', () => {
    expect(mod.readAppCheckConfig({ VITE_FIREBASE_APPCHECK_DEBUG: "true" }, "localhost").debugToken).toBe(true);
  });
  it("tolerates a missing env and host", () => {
    expect(mod.readAppCheckConfig(undefined, undefined).mode).toBe("none");
  });
});

describe("getFirebaseAI with App Check", () => {
  it("initialises App Check with reCAPTCHA before creating the AI instance", async () => {
    const order = [];
    initializeAppCheck.mockImplementation(() => order.push("appcheck"));
    getAI.mockImplementation(() => { order.push("ai"); return { name: "ai" }; });
    const r = await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_SITE_KEY: "site" }, "demo.example.com");
    expect(r).toMatchObject({ status: "ready", appCheck: "recaptcha" });
    expect(order).toEqual(["appcheck", "ai"]);
    const opts = initializeAppCheck.mock.calls[0][1];
    expect(opts.provider).toMatchObject({ kind: "enterprise", key: "site" });
    expect(opts.isTokenAutoRefreshEnabled).toBe(true);
    expect(globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
  });

  it("uses the v3 provider when asked", async () => {
    await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_SITE_KEY: "s", VITE_FIREBASE_APPCHECK_PROVIDER: "v3" }, "x.com");
    expect(initializeAppCheck.mock.calls[0][1].provider.kind).toBe("v3");
  });

  it("debug mode on localhost sets the SDK debug global and reports debug", async () => {
    const r = await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_DEBUG: "true" }, "localhost");
    expect(r.appCheck).toBe("debug");
    expect(globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN).toBe(true);
    expect(initializeAppCheck).toHaveBeenCalledTimes(1);
  });

  it("debug token on a public host is not used: no global is set", async () => {
    const r = await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_DEBUG: "secret-token" }, "hoovik.onrender.com");
    expect(r.appCheck).toBe("none");
    expect(globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
    expect(initializeAppCheck).not.toHaveBeenCalled();
  });

  it("without App Check config it still works, warns once and reports none", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await mod.getFirebaseAI(BASE, "demo.example.com");
    expect(r).toMatchObject({ status: "ready", appCheck: "none" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(initializeAppCheck).not.toHaveBeenCalled();
    await mod.getFirebaseAI(BASE, "demo.example.com");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("treats an already-initialised App Check as success", async () => {
    initializeAppCheck.mockImplementation(() => { throw Object.assign(new Error("x"), { code: "appCheck/already-initialized" }); });
    expect((await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_SITE_KEY: "s" }, "x.com")).status).toBe("ready");
  });

  it("any other App Check error becomes status error, never a throw, and can be retried", async () => {
    initializeAppCheck.mockImplementationOnce(() => { throw new Error("bad key"); });
    const first = await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_SITE_KEY: "s" }, "x.com");
    expect(first.status).toBe("error");
    expect((await mod.getFirebaseAI({ ...BASE, VITE_FIREBASE_APPCHECK_SITE_KEY: "s" }, "x.com")).status).toBe("ready");
  });

  it("the not-configured result is unchanged", async () => {
    expect(await mod.getFirebaseAI({}, "localhost")).toEqual({ status: "not-configured", ai: null });
  });
});
