import { describe, it, expect, vi, beforeEach } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { createRagHybridService, getRagHybridService, redactForCloud, selectPassages, batchForSelection, spreadPositions, RAG_LIMITS, NOT_FOUND_TEXT, NOT_FOUND_REASONS } from "./ragHybrid.js";
import { RESULT_STATUS } from "./hybrid.js";
import { POLICIES, MODES } from "./policy.js";
import { ERROR_CODES } from "./errors.js";
import { TASKS } from "./model.js";
import { buildRagChunks } from "./ragChunks.js";
import { createSessionStore } from "./ragSessions.js";
import { clearRecords, getRecords, recordRun, newRequestId } from "./telemetry.js";

const named = (name, message) => Object.assign(new Error(message), { name });
const aiError = (code, message) => Object.assign(new Error(`AI: ${message} (ai/${code})`), { name: "FirebaseError", code });
const unavailable = () => aiError("api-not-enabled", "Local LanguageModel API not available in this environment.");
const tooLarge = () => named("QuotaExceededError", "The input is too large.");

const T = (speaker, start, text) => ({ speaker, start, end: start + 8, text, emotion: "neutral", emoji: "😐" });
const meeting = [
  T("Priya", 0, "The marketing budget for the spring campaign is approved at forty thousand dollars."),
  T("Marcus", 12, "The server migration to the new cloud region is scheduled for the twelfth of March."),
  T("Elena", 25, "We are opening two backend engineer roles and the recruiter is Sandra Okafor."),
  T("Dev", 40, "The security audit found three medium issues in the login flow before launch."),
  T("Priya", 55, "For the team offsite we picked Lisbon in June and the venue deposit is paid."),
  T("Elena", 70, "Legal says the privacy policy needs a paragraph about data export, contact legal@example.com."),
];
const CHUNK = 150; // about one turn per passage, so the model has something to choose between
const passagesOf = (m = meeting) => buildRagChunks(m, { maxChunkChars: CHUNK });
const where = (kw) => passagesOf().findIndex((p) => p.text.includes(kw)) + 1; // the number the model sees for the passage with `kw`

const reply = (text, source = "on_device") => ({ response: { text: () => text, inferenceSource: source } });
const answer = (over = {}) =>
  JSON.stringify({ found: true, answer: "The budget is forty thousand dollars.", quotes: [{ passage: 1, quote: "approved at forty thousand dollars" }], ...over });
const NOT_FOUND_JSON = JSON.stringify({ found: false, answer: "", quotes: [] });

// The selection step and the answer step are told apart by their prompts, exactly as a real model would be.
const isSelect = (prompt) => prompt.includes("deciding which parts of one meeting to read");
const listing = (prompt) => [...prompt.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }));
const pick = (...nums) => JSON.stringify({ passages: nums });
/** A selection that names every listed excerpt containing `kw`. */
const choose = (kw, source = "on_device") => (prompt) => reply(pick(...listing(prompt).filter((l) => l.text.toLowerCase().includes(kw.toLowerCase())).map((l) => l.n)), source);
const none = (source = "on_device") => () => reply(pick(), source);
const routed = (answerImpl, selectImpl) => (prompt, n) => (isSelect(prompt) ? selectImpl(prompt, n) : answerImpl(prompt, n));
const selectCalls = (model) => model.generateContent.mock.calls.map((c) => c[0]).filter(isSelect);
const answerCalls = (model) => model.generateContent.mock.calls.map((c) => c[0]).filter((p) => !isSelect(p));

function fakeModel(impl, { init } = {}) {
  let n = 0;
  return {
    initializeDeviceModel: vi.fn(init ?? (async (cb) => { cb?.(0.5); cb?.(1); })),
    generateContent: vi.fn(async (prompt) => impl(prompt, n++)),
  };
}

const OBS = (over = {}) => ({
  methods: { fetch: true, xhr: true, resourceTiming: true },
  durationMs: 50,
  startedAt: "2026-11-29T10:00:00.000Z",
  counts: { total: 0, sameOrigin: 0, firebase: 0, ai: 0, other: 0 },
  hosts: { firebase: [], ai: [], other: [] },
  ...over,
});
const AI_OBS = () => OBS({ counts: { total: 1, sameOrigin: 0, firebase: 0, ai: 1, other: 0 }, hosts: { firebase: [], ai: ["firebasevertexai.googleapis.com"], other: [] } });
const fakeWitness = (obs = OBS()) => {
  const stop = vi.fn(() => obs);
  const start = vi.fn(() => ({ stop }));
  return { start, stop };
};

// These tests exercise the selection step, so the read-everything shortcut for small meetings is off unless a test turns it on.
const SELECTING = { ...RAG_LIMITS.onDevice, readAllChars: 0 };
let sessions;
const ID = "t1";

function setup(models, extra = {}) {
  const getModel = vi.fn(async (mode) => (models[mode] ? { status: "ready", model: models[mode] } : { status: "not-configured" }));
  const telemetry = { recordRun: vi.fn(recordRun), newRequestId };
  const witness = extra.witness ?? fakeWitness();
  const { limits: limitOverrides, ...rest } = extra;
  const svc = createRagHybridService({ getModel, telemetry, isOnline: () => true, sessions, witness, limits: { ...RAG_LIMITS, chunkChars: CHUNK, onDevice: SELECTING, ...limitOverrides }, ...rest });
  return { svc, getModel, telemetry, witness };
}
const ask = (svc, o = {}) => svc.ask({ transcriptId: ID, question: "How much is the marketing budget?", segments: meeting, policy: POLICIES.LOCAL_ONLY, ...o });
// `answerImpl` is what the answer step gets back, `selectImpl` what the selection step gets back (default: the budget passage).
const local = (answerImpl = () => reply(answer()), selectImpl = choose("budget")) => fakeModel(routed(answerImpl, selectImpl));
const cloud = (answerImpl = () => reply(answer(), "in_cloud"), selectImpl = choose("budget", "in_cloud")) => fakeModel(routed(answerImpl, selectImpl));

beforeEach(() => {
  clearRecords();
  sessions = createSessionStore({ indexedDB: new IDBFactory() });
});

describe("fixture", () => {
  it("is split finely enough for the model to choose", () => {
    expect(passagesOf().length).toBeGreaterThanOrEqual(5);
  });
});

describe("policy enforcement before any model call", () => {
  it("local-only requests only the on-device mode, for the select and rag tasks, and reports on-device", async () => {
    const model = local();
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(getModel.mock.calls).toEqual([[MODES.ONLY_ON_DEVICE, { task: TASKS.SELECT }], [MODES.ONLY_ON_DEVICE, { task: TASKS.RAG }]]);
    expect(r.meta).toMatchObject({ source: "on-device", policy: POLICIES.LOCAL_ONLY, mode: MODES.ONLY_ON_DEVICE, modelCalled: true });
    expect(model.generateContent).toHaveBeenCalledTimes(2); // one selection, one answer
  });

  it("local-only refuses a cloud phase even with consent, without creating a model", async () => {
    const { svc, getModel } = setup({});
    const r = await ask(svc, { phase: "cloud", cloudConsent: true });
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe(ERROR_CODES.POLICY_VIOLATION);
    expect(getModel).not.toHaveBeenCalled();
  });

  it("an unknown policy or phase is refused without creating a model", async () => {
    const { svc, getModel } = setup({});
    expect((await ask(svc, { policy: "yolo" })).status).toBe(RESULT_STATUS.FAILED);
    expect((await ask(svc, { phase: "sideways" })).status).toBe(RESULT_STATUS.FAILED);
    expect(getModel).not.toHaveBeenCalled();
  });

  it("ask-before-cloud: a cloud phase without consent never reaches a model, and consent must be exactly true", async () => {
    const { svc, getModel } = setup({});
    for (const cloudConsent of [false, "yes", 1]) {
      const r = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD, phase: "cloud", cloudConsent });
      expect(r.status).toBe(RESULT_STATUS.CONSENT_REQUIRED);
    }
    expect(getModel).not.toHaveBeenCalled();
  });

  it("auto-fallback uses prefer_on_device", async () => {
    const { svc, getModel } = setup({ [MODES.PREFER_ON_DEVICE]: local() });
    const r = await ask(svc, { policy: POLICIES.AUTO_FALLBACK });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(getModel.mock.calls[0][0]).toBe(MODES.PREFER_ON_DEVICE);
  });

  it("the source in the result comes from the response, and a cloud answer under local-only is refused", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer(), "in_cloud")) });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe("CLOUD_UNDER_LOCAL_ONLY");
    expect(r.answer).toBeUndefined();
    expect((await sessions.load(ID))).toEqual([]);
  });

  it("a selection answered from the cloud under local-only is refused before the answer step is called", async () => {
    const model = local(undefined, choose("budget", "in_cloud"));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe("CLOUD_UNDER_LOCAL_ONLY");
    expect(answerCalls(model)).toEqual([]);
    expect(r.answer).toBeUndefined();
  });

  it("a response with no recognisable source is refused, whether it came from the selection or the answer step", async () => {
    const a = local(() => reply(answer(), null));
    const ra = await ask(setup({ [MODES.ONLY_ON_DEVICE]: a }).svc);
    expect(ra.status).toBe(RESULT_STATUS.FAILED);
    expect(ra.error.code).toBe("UNVERIFIABLE_SOURCE");
    const b = local(undefined, choose("budget", null));
    const rb = await ask(setup({ [MODES.ONLY_ON_DEVICE]: b }).svc);
    expect(rb.error.code).toBe("UNVERIFIABLE_SOURCE");
    expect(answerCalls(b)).toEqual([]);
  });
});

describe("ask-before-cloud flow", () => {
  const unavailableLocal = () => fakeModel(() => reply("unused"), { init: async () => { throw unavailable(); } });
  it("local unavailable -> consent required, cloud never touched; approval -> a cloud answer labelled cloud", async () => {
    const cl = cloud();
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: unavailableLocal(), [MODES.ONLY_IN_CLOUD]: cl });
    const first = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD });
    expect(first.status).toBe(RESULT_STATUS.CONSENT_REQUIRED);
    expect(first.reason).toBe("local-unavailable");
    expect(cl.generateContent).not.toHaveBeenCalled();
    expect(getModel.mock.calls.every((c) => c[0] === MODES.ONLY_ON_DEVICE)).toBe(true);

    const second = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD, phase: "cloud", cloudConsent: true });
    expect(second.status).toBe(RESULT_STATUS.DONE);
    expect(second.meta).toMatchObject({ source: "cloud", mode: MODES.ONLY_IN_CLOUD, phase: "cloud" });
    expect(cl.generateContent).toHaveBeenCalledTimes(2); // selection, then answer
  });

  it("a local run under ask-before-cloud never creates a cloud model", async () => {
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const r = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(getModel.mock.calls.every((c) => c[0] === MODES.ONLY_ON_DEVICE)).toBe(true);
  });

  it("only redacted text reaches the cloud model, in the selection request and in the answer request, and the answer shows the original names again", async () => {
    const cl = cloud(
      (prompt) => {
        const person = /recruiter is (<PERSON_\d+>)/.exec(prompt)?.[1];
        return reply(JSON.stringify({ found: true, answer: `${person} is the recruiter contact.`, quotes: [{ passage: 1, quote: `the recruiter is ${person}` }] }), "in_cloud");
      },
      choose("recruiter", "in_cloud")
    );
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cl });
    const r = await ask(svc, { policy: POLICIES.CLOUD_ONLY, question: "Who is the recruiter? Ask legal@example.com or Sandra Okafor." });
    const prompts = cl.generateContent.mock.calls.map((c) => c[0]);
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) {
      for (const secret of ["Sandra", "Okafor", "legal@example.com", "Elena", "Marcus", "Priya"]) expect(prompt).not.toContain(secret);
      expect(prompt).toMatch(/<PERSON_\d+>/);
    }
    expect(listing(prompts[0])).toHaveLength(passagesOf().length); // the selection step was shown an excerpt of every passage, redacted
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer.text).toContain("Sandra Okafor");
    expect(r.answer.text).not.toMatch(/<PERSON_/);
    expect(r.answer.quotes).toHaveLength(1);
    expect(r.answer.quotes[0].evidence.speaker).toBe("Elena");
    expect(r.meta.redaction.total).toBeGreaterThan(0);
    expect(JSON.stringify(r.meta.redaction)).not.toContain("Okafor");
  });

  it("the cloud call is refused while offline, before a model is created", async () => {
    const { svc, getModel } = setup({}, { isOnline: () => false });
    const r = await ask(svc, { policy: POLICIES.CLOUD_ONLY });
    expect(r.error.code).toBe(ERROR_CODES.OFFLINE);
    expect(getModel).not.toHaveBeenCalled();
  });

  it("a transcript that cannot be split into passages is an error, not a cloud offer", async () => {
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const r = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD, segments: [] });
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe(ERROR_CODES.EMPTY_TRANSCRIPT);
    expect(getModel).not.toHaveBeenCalled();
  });
});

describe("confidential meetings", () => {
  it("can be asked about on the device (nothing leaves it)", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    for (const o of [{ privacy: "confidential" }, { confidential: true }, { privacy: "weird" }]) {
      const r = await ask(svc, o);
      expect(r.status).toBe(RESULT_STATUS.DONE);
      expect(r.meta.source).toBe("on-device");
    }
  });
  it("never reach a cloud-capable mode, whatever the policy or consent", async () => {
    const { svc, getModel } = setup({});
    for (const [policy, phase] of [[POLICIES.CLOUD_ONLY, "local"], [POLICIES.AUTO_FALLBACK, "local"], [POLICIES.ASK_BEFORE_CLOUD, "cloud"]]) {
      const r = await ask(svc, { policy, phase, cloudConsent: true, privacy: "confidential" });
      expect(r.status).toBe(RESULT_STATUS.FAILED);
      expect(r.error.code).toBe(ERROR_CODES.CONFIDENTIAL_BLOCKED);
    }
    expect(getModel).not.toHaveBeenCalled();
  });
  it("an unavailable device model is unsupported, with no consent step", async () => {
    const dead = fakeModel(() => reply("x"), { init: async () => { throw unavailable(); } });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: dead });
    const r = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD, privacy: "confidential" });
    expect(r.status).toBe(RESULT_STATUS.UNSUPPORTED);
  });
  it("an explicit standard setting is treated as standard", async () => {
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cloud() });
    expect((await ask(svc, { policy: POLICIES.CLOUD_ONLY, privacy: "standard" })).status).toBe(RESULT_STATUS.DONE);
  });
});

describe("small meetings are read whole on the device", () => {
  const readAllSetup = (models, extra = {}) => setup(models, { limits: { onDevice: { ...RAG_LIMITS.onDevice, readAllChars: 6000 } }, ...extra });

  it("skips the selection step: one model, one generation, every passage in the answer prompt", async () => {
    const model = local(() => reply(answer()), () => { throw new Error("selection must not run"); });
    const { svc, getModel } = readAllSetup({ [MODES.ONLY_ON_DEVICE]: model });
    const events = [];
    const r = await ask(svc, { question: "summary", onEvent: (e) => events.push(e) });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer).toMatchObject({ found: true, grounded: true });
    expect(r.meta).toMatchObject({ selection: "read-all", used: passagesOf().length, source: "on-device" });
    expect(model.generateContent).toHaveBeenCalledTimes(1);
    expect(getModel.mock.calls.map((c) => c[1].task)).toEqual([TASKS.RAG]);
    const [prompt] = answerCalls(model);
    for (const kw of ["marketing budget", "server migration", "recruiter", "security audit", "offsite", "privacy policy"]) expect(prompt).toContain(kw);
    expect(events.filter((e) => e.type === "stage").map((e) => e.stage)).toEqual(["searching", "initialising", "generating"]);
    expect(r.receipt.verdict).toBe("local-verified");
  });

  it("a meeting longer than readAllChars still goes through the selection step", async () => {
    const model = local();
    const { svc } = readAllSetup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: { onDevice: { ...RAG_LIMITS.onDevice, readAllChars: 100 } } });
    const r = await ask(svc);
    expect(selectCalls(model)).toHaveLength(1);
    expect(r.meta.selection).toBe("model");
  });

  it("is never used by a mode that can reach the cloud, so the consent preview stays exact", async () => {
    const model = local();
    const { svc } = readAllSetup({ [MODES.PREFER_ON_DEVICE]: model });
    const r = await ask(svc, { policy: POLICIES.AUTO_FALLBACK });
    expect(selectCalls(model)).toHaveLength(1);
    expect(r.meta.selection).toBe("model");
  });

  it("a response that came from the cloud is still refused under local-only", async () => {
    const model = fakeModel(() => reply(answer(), "in_cloud"));
    const { svc } = readAllSetup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.answer).toBeUndefined();
  });

  it("when the answer step says the meeting does not contain it, that is the answer", async () => {
    const model = local(() => reply(NOT_FOUND_JSON));
    const { svc } = readAllSetup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc, { question: "What is the capital of Mongolia?" });
    expect(r.answer).toMatchObject({ found: false, reason: NOT_FOUND_REASONS.MODEL_FOUND_NOTHING });
    expect(r.meta.selection).toBe("read-all");
  });
});

describe("spreadPositions", () => {
  it("returns every position when there are few passages", () => {
    expect(spreadPositions(3, 5)).toEqual([0, 1, 2]);
    expect(spreadPositions(1, 5)).toEqual([0]);
  });
  it("spreads evenly and always includes the first and last passage", () => {
    expect(spreadPositions(6, 5)).toEqual([0, 1, 3, 4, 5]);
    const p = spreadPositions(100, 5);
    expect(p).toHaveLength(5);
    expect(p[0]).toBe(0);
    expect(p.at(-1)).toBe(99);
    expect(new Set(p).size).toBe(5);
  });
  it("handles k = 1 and nonsense", () => {
    expect(spreadPositions(10, 1)).toEqual([0]);
    expect(spreadPositions(0, 5)).toEqual([]);
    expect(spreadPositions(5, 0)).toEqual([]);
  });
});

describe("passage selection", () => {
  const labelled = [
    ["How much is the marketing budget for the spring campaign?", "marketing budget"],
    ["When is the server migration to the cloud region?", "server migration"],
    ["Who is the recruiter for the backend engineer roles?", "recruiter"],
    ["What did the security audit find in the login flow?", "security audit"],
    ["Where is the team offsite and is the venue deposit paid?", "offsite"],
    ["What does legal say about the privacy policy and data export?", "privacy policy"],
  ];
  it.each(labelled)("%s -> the passage the model names is the one read in full", async (question, snippet) => {
    const model = local(() => reply(NOT_FOUND_JSON), choose(snippet));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc, { question });
    const [prompt] = answerCalls(model);
    expect(prompt).toContain(snippet);
    for (const other of labelled.map((l) => l[1]).filter((x) => x !== snippet)) expect(prompt).not.toContain(other);
  });

  it("the selection request lists an excerpt of every passage, numbered from 1, with the question", async () => {
    const model = local();
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc, { question: "When is the server migration?" });
    const [prompt] = selectCalls(model);
    expect(listing(prompt).map((l) => l.n)).toEqual(passagesOf().map((_, i) => i + 1));
    expect(prompt).toContain("Question: When is the server migration?");
  });

  it("the model sees only a short excerpt of each passage when choosing, then the full passage it picked when answering", async () => {
    const tail = "TAIL-MARKER-ONLY-IN-THE-FULL-PASSAGE";
    const long = [T("Priya", 0, `The marketing budget is approved. ${"Filler words that pad the passage out. ".repeat(12)}${tail}.`)];
    const model = local(undefined, choose("budget"));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: { chunkChars: 900 } });
    await ask(svc, { segments: long });
    expect(selectCalls(model)[0]).toContain("…");
    expect(selectCalls(model)[0]).not.toContain(tail);
    expect(answerCalls(model)[0]).toContain(tail);
  });

  it("passages are read in the order the model ranked them only up to finalK, most likely first", async () => {
    const model = local(undefined, () => reply(pick(where("recruiter"), where("server migration"), where("offsite"))));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: { finalK: 1 } });
    await ask(svc, { question: "Who should I contact?" });
    const [prompt] = answerCalls(model);
    expect(prompt).toContain("recruiter");
    for (const other of ["marketing budget", "server migration", "offsite", "security audit"]) expect(prompt).not.toContain(other);
  });

  it("the passages it keeps are shown to the answer step in meeting order, whatever the ranking", async () => {
    const model = local(undefined, () => reply(pick(where("offsite"), where("marketing budget"))));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    const [prompt] = answerCalls(model);
    expect(prompt.indexOf("marketing budget")).toBeLessThan(prompt.indexOf("offsite"));
    expect(r.sources.map((s) => s.rank)).toEqual([2, 1]); // meeting order, with the model's rank on each
  });

  it("a model that selects nothing gets a spread of the meeting read instead, and the answer step decides", async () => {
    const model = local(() => reply(NOT_FOUND_JSON), none());
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc, { question: "What is the capital of Mongolia?" });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer).toMatchObject({ found: false, text: NOT_FOUND_TEXT, reason: NOT_FOUND_REASONS.MODEL_FOUND_NOTHING, quotes: [] });
    expect(r.meta).toMatchObject({ modelCalled: true, source: "on-device", used: 5, retrieved: passagesOf().length, selection: "spread" });
    expect(r.issues.map((i) => i.code)).toContain("SELECTION_EMPTY");
    expect(getModel).toHaveBeenCalled();
    expect(selectCalls(model)).toHaveLength(1);
    expect(answerCalls(model)).toHaveLength(1);
    const [prompt] = answerCalls(model);
    expect(prompt).toContain("marketing budget"); // the first passage
    expect(prompt).toContain("privacy policy"); // the last passage
    expect(r.receipt.verdict).toBe("local-verified");
  });

  it("a broad question the model cannot place still gets a grounded answer from the spread (\"summary\")", async () => {
    const model = local(() => reply(answer({ answer: "The meeting covers budget and planning.", quotes: [{ passage: 1, quote: "approved at forty thousand dollars" }] })), none());
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc, { question: "summary" });
    expect(r.answer).toMatchObject({ found: true, grounded: true });
    expect(r.answer.quotes[0].evidence.status).toBe("verified");
    expect(r.meta.selection).toBe("spread");
  });

  it("numbers outside the listing, repeats and non-numbers are ignored, so a nonsense selection is an empty one (a spread is read)", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(NOT_FOUND_JSON), () => reply(pick(99, 0, -1, 1.5))) });
    const r = await ask(svc);
    expect(r.answer).toMatchObject({ found: false, reason: NOT_FOUND_REASONS.MODEL_FOUND_NOTHING });
    expect(r.meta.selection).toBe("spread");
  });

  it("an empty selection under ask-before-cloud stays on the device and needs no consent", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(NOT_FOUND_JSON), none()) });
    const r = await ask(svc, { question: "What is the capital of Mongolia?", policy: POLICIES.ASK_BEFORE_CLOUD });
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer.found).toBe(false);
    expect(r.meta.source).toBe("on-device");
  });

  it("under cloud-only the selection itself runs in the cloud, so an empty selection is labelled cloud", async () => {
    const cl = cloud(() => reply(NOT_FOUND_JSON, "in_cloud"), none("in_cloud"));
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cl }, { witness: fakeWitness(AI_OBS()) });
    const r = await ask(svc, { question: "What is the capital of Mongolia?", policy: POLICIES.CLOUD_ONLY });
    expect(r.answer).toMatchObject({ found: false, reason: NOT_FOUND_REASONS.MODEL_FOUND_NOTHING });
    expect(r.meta.source).toBe("cloud");
    expect(r.receipt.verdict).toBe("cloud");
    expect(cl.generateContent).toHaveBeenCalledTimes(2);
    expect((await sessions.load(ID))[1].provenance.source).toBe("cloud");
  });

  it("a selection that cannot be read fails cleanly, before the answer step, and is not saved to the chat", async () => {
    for (const bad of ["not json at all", "{}", JSON.stringify({ passages: "1" })]) {
      const model = local(undefined, () => reply(bad));
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
      const r = await ask(svc);
      expect(r.status).toBe(RESULT_STATUS.FAILED);
      expect(r.error.code).toBe(ERROR_CODES.MALFORMED_OUTPUT);
      expect(model.generateContent).toHaveBeenCalledTimes(1);
    }
    expect(await sessions.load(ID)).toEqual([]);
  });

  it("extra passages (for example the saved summary) are listed too", async () => {
    const model = local(() => reply(NOT_FOUND_JSON), choose("zebra"));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc, { question: "Is the zebra project mentioned in the summary?", extras: ["Meeting Summary: the zebra project was postponed."] });
    expect(selectCalls(model)[0]).toContain("zebra project");
    expect(answerCalls(model)[0]).toContain("zebra project");
  });

  it("reports its stages in order and never indexes anything", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const events = [];
    await ask(svc, { onEvent: (e) => events.push(e) });
    const stages = events.filter((e) => e.type === "stage").map((e) => e.stage);
    expect(stages).toEqual(["searching", "initialising", "selecting", "generating"]);
    expect(events.some((e) => e.type === "init-progress")).toBe(true);
    expect(events.some((e) => e.type === "index-progress")).toBe(false);
  });

  it("each model is initialised once, up front, before anything is generated", async () => {
    const order = [];
    const model = fakeModel(routed(() => (order.push("generate"), reply(answer())), (p) => (order.push("generate"), choose("budget")(p))), { init: async () => { order.push("init"); } });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc);
    expect(order[0]).toBe("init");
    expect(order.lastIndexOf("init")).toBeLessThan(order.indexOf("generate"));
  });

  describe("a meeting whose excerpt list does not fit one request", () => {
    const perBatch = 3;
    const selectChars = perBatch * (Math.min(passagesOf()[0].text.length, 160) + 8) + 20; // room for about three excerpts
    const small = { onDevice: { contextChars: 12000, selectChars, maxBatches: 6 } };

    it("is selected from in batches, each numbered from 1, and the picks are merged best first", async () => {
      const model = local(undefined, () => reply(pick(1)));
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: small });
      const r = await ask(svc);
      const prompts = selectCalls(model);
      expect(prompts.length).toBeGreaterThan(1);
      for (const p of prompts) expect(listing(p).length).toBeLessThanOrEqual(perBatch + 1);
      const answerPrompt = answerCalls(model)[0];
      expect(answerPrompt).toContain("marketing budget"); // the first excerpt of the first batch
      expect(answerPrompt).toContain("security audit"); // the first excerpt of the second batch
      expect(r.status).toBe(RESULT_STATUS.DONE);
    });

    it("a batch the model cannot read is skipped and flagged while the others still count", async () => {
      let n = 0;
      const model = local(undefined, () => (n++ === 0 ? reply("garbage") : reply(pick(1))));
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: small });
      const r = await ask(svc);
      expect(r.status).toBe(RESULT_STATUS.DONE);
      expect(r.issues.map((i) => i.code)).toContain("SELECTION_FAILED");
      expect(answerCalls(model)[0]).toContain("security audit");
    });

    it("all batches unreadable fails cleanly", async () => {
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(undefined, () => reply("garbage")) }, { limits: small });
      const r = await ask(svc);
      expect(r.error.code).toBe(ERROR_CODES.MALFORMED_OUTPUT);
    });

    it("more batches than the limit allows is too long, before a model is created", async () => {
      const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: local() }, { limits: { onDevice: { ...small.onDevice, maxBatches: 1 } } });
      const r = await ask(svc);
      expect(r.status).toBe(RESULT_STATUS.TOO_LONG);
      const asked = await ask(svc, { policy: POLICIES.ASK_BEFORE_CLOUD });
      expect(asked.status).toBe(RESULT_STATUS.CONSENT_REQUIRED);
      expect(asked.reason).toBe("too-long");
      expect(getModel).not.toHaveBeenCalled();
    });
  });

  it("a selection request the model finds too large is split in half and retried", async () => {
    let n = 0;
    const model = local(undefined, (p) => {
      if (n++ === 0) throw tooLarge();
      return choose("budget")(p);
    });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const prompts = selectCalls(model);
    expect(prompts).toHaveLength(3); // the whole list, then each half
    expect(listing(prompts[1]).length + listing(prompts[2]).length).toBe(passagesOf().length);
  });

  it("a selection request that is always too large ends as too-long, never a crash", async () => {
    const model = local(undefined, () => { throw tooLarge(); });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.TOO_LONG);
    expect(model.generateContent.mock.calls.length).toBeLessThanOrEqual(1 + 2 + 4); // splits stop at maxShrinkSteps
  });
});

describe("answers and quote checking", () => {
  it("a found answer carries verified quotes with where they were said, and the passages it used", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const r = await ask(svc);
    expect(r.answer).toMatchObject({ found: true, text: "The budget is forty thousand dollars.", grounded: true });
    expect(r.answer.quotes).toHaveLength(1);
    expect(r.answer.quotes[0].text).toBe("approved at forty thousand dollars");
    expect(r.answer.quotes[0].evidence).toMatchObject({ status: "verified", match: "exact", segment: 0, start: 0, speaker: "Priya" });
    expect(r.sources.length).toBeGreaterThan(0);
    expect(r.sources.some((s) => s.cited)).toBe(true);
    expect(r.meta.evidence).toEqual({ total: 1, verified: 1, unverified: 0 });
  });

  it("a quote that differs only in case or punctuation is still found", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer({ quotes: [{ passage: 1, quote: "Approved at forty-thousand dollars!" }] }))) });
    const r = await ask(svc);
    expect(r.answer.quotes[0].evidence.match).toBe("normalised");
  });

  it("an invented quote is dropped and a real one is kept", async () => {
    const quotes = [{ passage: 1, quote: "the budget was cut to zero" }, { passage: 1, quote: "approved at forty thousand dollars" }];
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer({ quotes }))) });
    const r = await ask(svc);
    expect(r.answer.found).toBe(true);
    expect(r.answer.quotes).toHaveLength(1);
    expect(r.meta.evidence).toEqual({ total: 2, verified: 1, unverified: 1 });
    expect(r.issues.map((i) => i.code)).toContain("QUOTE_UNVERIFIED");
  });

  it("an answer none of whose quotes can be found is withheld", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer({ quotes: [{ passage: 1, quote: "nobody ever said this" }] }))) });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer).toMatchObject({ found: false, text: NOT_FOUND_TEXT, reason: NOT_FOUND_REASONS.UNVERIFIED });
    expect(JSON.stringify(r)).not.toContain("forty thousand dollars.");
    expect(r.issues.map((i) => i.code)).toContain("ANSWER_UNGROUNDED");
    expect(r.meta.modelCalled).toBe(true);
  });

  it("an answer with no quotes at all is withheld by default, and shown as ungrounded when evidence is not required", async () => {
    const noQuotes = () => reply(answer({ quotes: [] }));
    const strict = setup({ [MODES.ONLY_ON_DEVICE]: local(noQuotes) });
    expect((await ask(strict.svc)).answer.found).toBe(false);
    const lenient = setup({ [MODES.ONLY_ON_DEVICE]: local(noQuotes) }, { requireEvidence: false });
    const r = await ask(lenient.svc);
    expect(r.answer).toMatchObject({ found: true, grounded: false, quotes: [] });
  });

  it("when the model says it is not in the passages, the answer is not found", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(NOT_FOUND_JSON)) });
    const r = await ask(svc);
    expect(r.answer).toMatchObject({ found: false, reason: NOT_FOUND_REASONS.MODEL_FOUND_NOTHING });
    expect(r.meta.modelCalled).toBe(true);
    expect(r.sources.length).toBeGreaterThan(0);
  });

  it("malformed output fails cleanly and is not saved to the chat", async () => {
    for (const bad of ["not json at all", '{"found": true, "answer": "cut off', JSON.stringify({ answer: "x" }), JSON.stringify({ found: true, answer: "" })]) {
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(bad)) });
      const r = await ask(svc);
      expect(r.status).toBe(RESULT_STATUS.FAILED);
      expect(r.error.code).toBe(ERROR_CODES.MALFORMED_OUTPUT);
    }
    expect(await sessions.load(ID)).toEqual([]);
  });

  it("a quote copied with its [m:ss] prefix is still matched to the transcript line", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer({ quotes: [{ passage: 1, quote: "[0:00] Priya: approved at forty thousand dollars" }] }))) });
    const r = await ask(svc);
    expect(r.answer.quotes[0].evidence.segment).toBe(0);
  });

  it("a passage number outside the prompt does not stop a real quote from verifying", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(answer({ quotes: [{ passage: 99, quote: "approved at forty thousand dollars" }] }))) });
    const r = await ask(svc);
    expect(r.answer.quotes).toHaveLength(1);
    expect(r.sources.every((s) => !s.cited)).toBe(true);
  });
});

describe("too long, interrupted and failing model calls", () => {
  it("answer too large -> retried with fewer passages (least likely first), then answered", async () => {
    let a = 0;
    const model = local(
      () => {
        if (a++ === 0) throw tooLarge();
        return reply(answer());
      },
      () => reply(pick(where("marketing budget"), where("server migration"), where("recruiter"), where("security audit")))
    );
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    const [first, second] = answerCalls(model);
    const count = (p) => (p.match(/^\[\d+\]$/gm) || []).length;
    expect(count(first)).toBe(4);
    expect(count(second)).toBe(2);
    expect(second).toContain("marketing budget");
    expect(second).toContain("server migration");
    expect(second).not.toContain("security audit");
    expect(r.meta.used).toBe(2);
  });

  it("an answer that is always too large -> too-long (or consent-required under ask-before-cloud), never a crash", async () => {
    const make = () => local(() => { throw tooLarge(); });
    const ra = await ask(setup({ [MODES.ONLY_ON_DEVICE]: make() }).svc);
    expect(ra.status).toBe(RESULT_STATUS.TOO_LONG);
    const rb = await ask(setup({ [MODES.ONLY_ON_DEVICE]: make() }).svc, { policy: POLICIES.ASK_BEFORE_CLOUD });
    expect(rb.status).toBe(RESULT_STATUS.CONSENT_REQUIRED);
    expect(rb.reason).toBe("too-long");
  });

  it("an interrupted on-device session is retried once", async () => {
    let n = 0;
    const model = local(undefined, (p) => {
      if (n++ === 0) throw named("InvalidStateError", "The model execution session has been destroyed.");
      return choose("budget")(p);
    });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    expect((await ask(svc)).status).toBe(RESULT_STATUS.DONE);
    expect(model.generateContent).toHaveBeenCalledTimes(3); // selection, its retry, answer
  });

  it("an interruption that repeats fails", async () => {
    const model = fakeModel(() => { throw named("InvalidStateError", "The model execution session has been destroyed."); });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe(ERROR_CODES.SESSION_DESTROYED);
    expect(model.generateContent).toHaveBeenCalledTimes(2);
  });

  it("model not configured and model creation errors are reported", async () => {
    const a = setup({});
    expect((await ask(a.svc)).status).toBe(RESULT_STATUS.UNSUPPORTED);
    const getModel = vi.fn(async () => ({ status: "error", error: unavailable() }));
    const svc = createRagHybridService({ getModel, sessions, witness: fakeWitness(), telemetry: { recordRun, newRequestId } });
    expect((await ask(svc)).status).toBe(RESULT_STATUS.UNSUPPORTED);
  });

  it("an unexpected throw while generating is classified", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: fakeModel(() => { throw new Error("CANARY-RAW"); }) });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(JSON.stringify(r)).not.toContain("CANARY");
  });

  it("an unexpected throw in the answer step is classified too", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => { throw new Error("CANARY-RAW"); }) });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(JSON.stringify(r)).not.toContain("CANARY");
  });

  it("a request cancelled before anything is created stops there", async () => {
    const model = local();
    const ctrl = new AbortController();
    const { svc, getModel } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc, { signal: (ctrl.abort(), ctrl.signal) });
    expect(r.status).toBe(RESULT_STATUS.FAILED);
    expect(r.error.code).toBe(ERROR_CODES.ABORTED);
    expect(getModel).not.toHaveBeenCalled();
    expect(model.generateContent).not.toHaveBeenCalled();
  });

  it("a request cancelled during selection never reaches the answer step", async () => {
    const ctrl = new AbortController();
    const model = local(undefined, (p) => (ctrl.abort(), choose("budget")(p)));
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const r = await ask(svc, { signal: ctrl.signal });
    expect(r.error.code).toBe(ERROR_CODES.ABORTED);
    expect(answerCalls(model)).toEqual([]);
  });

  it("a request cancelled between selection batches skips the rest", async () => {
    const ctrl = new AbortController();
    const model = local(undefined, () => (ctrl.abort(), reply(pick(1))));
    const selectChars = 3 * (Math.min(passagesOf()[0].text.length, 160) + 8) + 20;
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model }, { limits: { onDevice: { contextChars: 12000, selectChars, maxBatches: 6 } } });
    const r = await ask(svc, { signal: ctrl.signal });
    expect(r.error.code).toBe(ERROR_CODES.ABORTED);
    expect(model.generateContent).toHaveBeenCalledTimes(1);
  });

  it("a device model that fails to initialise is classified", async () => {
    const dead = fakeModel(() => reply("x"), { init: async () => { throw new Error("boom"); } });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: dead });
    expect((await ask(svc)).status).toBe(RESULT_STATUS.FAILED);
  });

  it("a model without initializeDeviceModel (cloud) is simply called", async () => {
    const cl = { generateContent: vi.fn(async (p) => (isSelect(p) ? choose("budget", "in_cloud")(p) : reply(answer(), "in_cloud"))) };
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cl });
    expect((await ask(svc, { policy: POLICIES.CLOUD_ONLY })).meta.source).toBe("cloud");
  });
});

describe("input checks and the duplicate guard", () => {
  it("an empty, blank or non-text question is refused before anything runs", async () => {
    const { svc, getModel, witness } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    for (const question of ["", "   ", null, undefined, 5]) {
      const r = await ask(svc, { question });
      expect(r.status).toBe(RESULT_STATUS.FAILED);
      expect(r.error.code).toBe(ERROR_CODES.EMPTY_QUESTION);
    }
    expect(getModel).not.toHaveBeenCalled();
    expect(witness.start).not.toHaveBeenCalled();
  });

  it("a very long question is refused", async () => {
    const { svc } = setup({});
    const r = await ask(svc, { question: "a ".repeat(RAG_LIMITS.maxQuestionChars) });
    expect(r.error.code).toBe(ERROR_CODES.QUESTION_TOO_LONG);
  });

  it("ask() with no arguments does not throw", async () => {
    const { svc } = setup({});
    expect((await svc.ask()).status).toBe(RESULT_STATUS.FAILED);
  });

  it("a second question while the first is running is refused and the first is unaffected", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const model = local(async () => { await gate; return reply(answer()); });
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    const first = ask(svc);
    await vi.waitFor(() => expect(answerCalls(model)).toHaveLength(1)); // selection done, answer waiting
    expect(svc.isBusy()).toBe(true);
    const second = await ask(svc);
    expect(second.error.code).toBe(ERROR_CODES.BUSY);
    release();
    expect((await first).status).toBe(RESULT_STATUS.DONE);
    expect(svc.isBusy()).toBe(false);
    expect(model.generateContent).toHaveBeenCalledTimes(2);
  });

  it("a failing event listener does not affect the run", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const r = await ask(svc, { onEvent: () => { throw new Error("listener"); } });
    expect(r.status).toBe(RESULT_STATUS.DONE);
  });
});

describe("chat history", () => {
  it("a finished answer is saved with its quotes and provenance, and the question is saved too", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    await ask(svc);
    const chat = await sessions.load(ID);
    expect(chat.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(chat[0].content).toBe("How much is the marketing budget?");
    expect(chat[1]).toMatchObject({ content: "The budget is forty thousand dollars.", found: true, provenance: { source: "on-device", policy: "local-only", mode: "only_on_device" } });
    expect(chat[1].quotes[0].evidence.status).toBe("verified");
  });

  it("a not-found answer is saved as not found, with the on-device source", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply(NOT_FOUND_JSON), none()) });
    await ask(svc, { question: "What is the capital of Mongolia?" });
    const chat = await sessions.load(ID);
    expect(chat[1]).toMatchObject({ content: NOT_FOUND_TEXT, found: false, provenance: { source: "on-device" } });
  });

  it("failed questions are not saved", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => { throw new Error("x"); }) });
    await ask(svc);
    expect(await sessions.load(ID)).toEqual([]);
  });

  it("the next question carries the earlier turns as plain context", async () => {
    const model = local();
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc, { question: "How much is the marketing budget?" });
    await ask(svc, { question: "And when is the server migration?" });
    const [firstSelect, secondSelect] = selectCalls(model);
    const [firstAnswer, secondAnswer] = answerCalls(model);
    for (const second of [secondSelect, secondAnswer]) {
      expect(second).toContain("Earlier in this chat:");
      expect(second).toContain("Question: How much is the marketing budget?");
      expect(second).toContain("Answer: The budget is forty thousand dollars.");
    }
    for (const first of [firstSelect, firstAnswer]) expect(first).not.toContain("Earlier in this chat");
  });

  it("only the most recent turns are used, each clipped", async () => {
    await sessions.append(ID, Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn-${i} ${"x".repeat(1500)}` })));
    const model = local();
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc);
    for (const prompt of [selectCalls(model)[0], answerCalls(model)[0]]) {
      expect(prompt).not.toContain("turn-3 ");
      expect(prompt).toContain("turn-4 ");
      expect(prompt).toContain("turn-9 ");
      expect(prompt).not.toContain("x".repeat(RAG_LIMITS.historyMessageChars + 1));
    }
  });

  it("earlier turns are redacted before a cloud call", async () => {
    await sessions.append(ID, [{ role: "user", content: "Did Sandra Okafor confirm?" }, { role: "assistant", content: "Not found in this meeting." }]);
    const cl = cloud();
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cl });
    await ask(svc, { policy: POLICIES.CLOUD_ONLY });
    for (const prompt of cl.generateContent.mock.calls.map((c) => c[0])) {
      expect(prompt).toContain("Earlier in this chat");
      expect(prompt).not.toContain("Sandra");
    }
  });

  it("history can be supplied or switched off", async () => {
    await sessions.append(ID, [{ role: "user", content: "stored question" }, { role: "assistant", content: "stored answer" }]);
    const model = local();
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: model });
    await ask(svc, { history: [{ role: "user", content: "given question" }, { role: "system", content: "ignored" }, null] });
    expect(selectCalls(model)[0]).toContain("given question");
    expect(answerCalls(model)[0]).toContain("given question");
    expect(selectCalls(model)[0]).not.toContain("stored question");
    const saved = (await sessions.load(ID)).length;
    await ask(svc, { persist: false });
    expect(selectCalls(model)[1]).not.toContain("Earlier in this chat");
    expect(answerCalls(model)[1]).not.toContain("Earlier in this chat");
    expect(await sessions.load(ID)).toHaveLength(saved);
  });

  it("a chat that cannot be read or saved never stops or changes the answer", async () => {
    const broken = { load: vi.fn(async () => { throw new Error("read"); }), append: vi.fn(async () => { throw new Error("write"); }) };
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() }, { sessions: broken });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.answer.found).toBe(true);
    expect(r.issues.map((i) => i.code)).toContain("SESSION_SAVE_FAILED");
    const nfSvc = setup({ [MODES.ONLY_ON_DEVICE]: local(undefined, none()) }, { sessions: broken }).svc;
    const nf = await ask(nfSvc, { question: "What is the capital of Mongolia?" });
    expect(nf.issues.map((i) => i.code)).toContain("SESSION_SAVE_FAILED");
  });

  it("history() and clearHistory() go to the local store", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    await ask(svc);
    expect(await svc.history(ID)).toHaveLength(2);
    await svc.clearHistory(ID);
    expect(await svc.history(ID)).toEqual([]);
  });
});

describe("network witness and telemetry", () => {
  it("opens a window after the policy gate, closes it once, and puts the receipt on the result", async () => {
    const { svc, witness } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    const r = await ask(svc);
    expect(witness.start).toHaveBeenCalledTimes(1);
    expect(witness.stop).toHaveBeenCalledTimes(1);
    expect(r.receipt).toMatchObject({ verdict: "local-verified", policy: "local-only", mode: "only_on_device", source: "on-device", status: "done", requests: { ai: 0 } });
  });

  it("never opens a window when the policy gate refuses the run, and there is no receipt", async () => {
    const { svc, witness } = setup({});
    const r = await ask(svc, { policy: "nope" });
    expect(witness.start).not.toHaveBeenCalled();
    expect(r.receipt).toBeUndefined();
  });

  it("an AI request seen during a local run is a violation in the receipt, and the run is not changed by it", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() }, { witness: fakeWitness(AI_OBS()) });
    const r = await ask(svc);
    expect(r.status).toBe(RESULT_STATUS.DONE);
    expect(r.receipt.verdict).toBe("violation");
  });

  it("a cloud answer gets a cloud receipt", async () => {
    const { svc } = setup({ [MODES.ONLY_IN_CLOUD]: cloud() }, { witness: fakeWitness(AI_OBS()) });
    const r = await ask(svc, { policy: POLICIES.CLOUD_ONLY });
    expect(r.receipt.verdict).toBe("cloud");
  });

  it("a witness that throws, on start or stop, does not stop the run", async () => {
    const a = setup({ [MODES.ONLY_ON_DEVICE]: local() }, { witness: { start: () => { throw new Error("no"); } } });
    const ra = await ask(a.svc);
    expect(ra.status).toBe(RESULT_STATUS.DONE);
    expect(ra.receipt).toBeUndefined();
    const b = setup({ [MODES.ONLY_ON_DEVICE]: local() }, { witness: { start: () => ({ stop: () => { throw new Error("no"); } }) } });
    const rb = await ask(b.svc);
    expect(rb.status).toBe(RESULT_STATUS.DONE);
    expect(rb.receipt).toBeUndefined();
  });

  it("records metrics only: the rag task, counts and codes, never the question, the passages or names", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
    await ask(svc, { question: "How much is the CANARY-QUESTION marketing budget?" });
    const rec = getRecords().at(-1);
    expect(rec).toMatchObject({ task: "rag", policy: "local-only", mode: "only_on_device", phase: "local", source: "on-device", status: "done", success: true, calls: 2, verdict: "local-verified" });
    expect(rec.inputChars).toBeGreaterThan(0);
    expect(rec.chunkCount).toBeGreaterThan(0);
    const text = JSON.stringify(getRecords());
    for (const secret of ["CANARY", "Priya", "Marcus", "Sandra", "budget"]) expect(text).not.toContain(secret);
  });

  it("flags a cloud answer under a fallback policy as a fallback", async () => {
    const { svc } = setup({ [MODES.PREFER_ON_DEVICE]: cloud() });
    await ask(svc, { policy: POLICIES.AUTO_FALLBACK });
    expect(getRecords().at(-1)).toMatchObject({ fallback: true, source: "cloud" });
  });

  it("a failed run records its error code", async () => {
    const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local(() => reply("junk")) });
    await ask(svc);
    expect(getRecords().at(-1)).toMatchObject({ success: false, errorCode: ERROR_CODES.MALFORMED_OUTPUT });
  });

  it("makes no network request of its own", async () => {
    const f = globalThis.fetch;
    const spy = vi.fn(() => Promise.reject(new Error("no network")));
    globalThis.fetch = spy;
    try {
      const { svc } = setup({ [MODES.ONLY_ON_DEVICE]: local() });
      expect((await ask(svc)).status).toBe(RESULT_STATUS.DONE);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = f;
    }
  });
});

describe("redactForCloud", () => {
  it("gives one person one placeholder across the question, the earlier turns and the passages", () => {
    const r = redactForCloud({
      question: "What did Sandra Okafor say?",
      history: [{ role: "user", content: "Is Sandra Okafor the recruiter?" }],
      passages: [{ text: "[0:25] Elena: the recruiter is Sandra Okafor, mail legal@example.com" }],
      speakers: ["Elena"],
    });
    const ph = /<PERSON_\d+>/.exec(r.question)?.[0];
    expect(ph).toBeTruthy();
    expect(r.history[0].content).toContain(ph);
    expect(r.passages[0].text).toContain(ph);
    expect(r.passages[0].text).not.toMatch(/Elena|Sandra|legal@example.com/);
    expect(r.redactor.restoreText(r.question)).toContain("Sandra Okafor");
  });
  it("redacts extra names and terms the caller gives", () => {
    const r = redactForCloud({ question: "Is Project Falcon late?", passages: [{ text: "Falcon is late. Zed owns it." }], redaction: { names: ["Zed"], terms: ["Falcon"] } });
    expect(r.question).not.toContain("Falcon");
    expect(r.passages[0].text).not.toMatch(/Falcon|Zed/);
  });
  it("keeps passage fields other than the text", () => {
    const r = redactForCloud({ question: "q", passages: [{ text: "hello", startSec: 4, index: 2 }] });
    expect(r.passages[0]).toMatchObject({ startSec: 4, index: 2 });
  });
});

describe("selectPassages", () => {
  const r = (index, startSec, text = "x".repeat(10), chunkType = "transcript") => ({ index, startSec, text, chunkType });
  const opts = { contextChars: 1000 };
  it("returns passages in meeting order with summary passages last, each carrying the model's rank", () => {
    const out = selectPassages([r(2, 50), r(0, 5), r(9, null, "s", "summary"), r(1, 20)], opts);
    expect(out.map((p) => p.index)).toEqual([0, 1, 2, 9]);
    expect(out.map((p) => p.rank)).toEqual([2, 4, 1, 3]);
  });
  it("drops passages without text", () => {
    const out = selectPassages([r(0, 0, "   "), r(1, 1), { index: 3, startSec: 3 }, null], opts);
    expect(out.map((p) => p.index)).toEqual([1]);
  });
  it("keeps the most likely passages within the budget and always at least one", () => {
    const big = (i) => r(i, i, "y".repeat(600));
    expect(selectPassages([big(1), big(0), big(2)], opts).map((p) => p.index)).toEqual([1]);
    expect(selectPassages([big(0)], { contextChars: 10 })).toHaveLength(1);
    expect(selectPassages([], opts)).toEqual([]);
  });
  it("skips a passage that does not fit and still takes a smaller one ranked after it", () => {
    const out = selectPassages([r(0, 0, "a".repeat(600)), r(1, 1, "b".repeat(600)), r(2, 2, "c".repeat(100))], opts);
    expect(out.map((p) => p.index)).toEqual([0, 2]);
  });
  it("keeps at most maxPassages, the most likely first", () => {
    const out = selectPassages([r(3, 3), r(1, 1), r(2, 2)], { ...opts, maxPassages: 2 });
    expect(out.map((p) => p.index)).toEqual([1, 3]);
  });
  it("ties in time fall back to passage order", () => {
    expect(selectPassages([r(5, 1), r(4, 1)], opts).map((p) => p.index)).toEqual([4, 5]);
  });
});

describe("batchForSelection", () => {
  const p = (n) => ({ text: "x".repeat(n) });
  it("returns nothing for no passages and one batch when everything fits", () => {
    expect(batchForSelection([], { selectChars: 100 })).toEqual([]);
    expect(batchForSelection([p(10), p(10), p(10)], { selectChars: 1000 })).toEqual([[0, 1, 2]]);
  });
  it("starts a new batch when the next excerpt would not fit, keeping meeting order", () => {
    expect(batchForSelection([p(10), p(10), p(10), p(10), p(10)], { selectChars: 40 })).toEqual([[0, 1], [2, 3], [4]]);
  });
  it("counts an excerpt at its cut length, not the full passage", () => {
    expect(batchForSelection([p(5000), p(5000), p(5000)], { selectChars: 400, snippetChars: 100 })).toEqual([[0, 1, 2]]);
  });
  it("always puts at least one passage in a batch", () => {
    expect(batchForSelection([p(500), p(500)], { selectChars: 5, snippetChars: 500 })).toEqual([[0], [1]]);
  });
});

describe("module wiring", () => {
  it("getRagHybridService returns one shared service", () => {
    const a = getRagHybridService();
    expect(a).toBe(getRagHybridService());
    expect(typeof a.ask).toBe("function");
  });
});
