import { describe, it, expect } from "vitest";
import { ASK_STATES, ASK_STAGES, askReducer, initialAskState } from "./askMachine.js";

const run = (q = "Who owns it?") => askReducer(initialAskState, { type: "RUN_STARTED", question: q });

describe("askReducer", () => {
  it("starts running at the searching stage and remembers the question", () => {
    expect(run()).toMatchObject({ status: ASK_STATES.RUNNING, stage: ASK_STAGES.SEARCHING, question: "Who owns it?" });
  });

  it("moves through stages and keeps download progress only while initialising", () => {
    let s = askReducer(run(), { type: "STAGE", stage: ASK_STAGES.INITIALISING });
    s = askReducer(s, { type: "INIT_PROGRESS", value: 0.4 });
    expect(s.progress).toBe(0.4);
    s = askReducer(s, { type: "STAGE", stage: ASK_STAGES.SELECTING });
    expect(s).toMatchObject({ stage: ASK_STAGES.SELECTING, progress: null });
    s = askReducer(s, { type: "STAGE", stage: ASK_STAGES.GENERATING });
    expect(s).toMatchObject({ stage: ASK_STAGES.GENERATING, progress: null });
  });

  it("clamps progress and ignores non-numbers and unknown stages", () => {
    let s = run();
    expect(askReducer(s, { type: "INIT_PROGRESS", value: 7 }).progress).toBe(1);
    expect(askReducer(s, { type: "INIT_PROGRESS", value: "x" })).toBe(s);
    expect(askReducer(s, { type: "STAGE", stage: "nope" })).toBe(s);
  });

  it("has no indexing stage: nothing is indexed any more, so that stage and its progress events are ignored", () => {
    expect(Object.values(ASK_STAGES)).toEqual(["searching", "initialising", "selecting", "generating"]);
    const s = run();
    expect(askReducer(s, { type: "STAGE", stage: "indexing" })).toBe(s);
    expect(askReducer(s, { type: "INDEX_PROGRESS", done: 3, total: 10 })).toBe(s);
    expect(s).not.toHaveProperty("indexProgress");
  });

  it("a finished answer returns to idle, keeps the result and receipt, and forgets the question", () => {
    const s = askReducer(run(), { type: "RESULT", result: { status: "done", answer: { found: true, text: "A" }, sources: [1], receipt: { verdict: "local-verified" } } });
    expect(s).toMatchObject({ status: ASK_STATES.IDLE, question: null, receipt: { verdict: "local-verified" } });
    expect(s.result.answer.text).toBe("A");
  });

  it.each([
    ["consent-required", ASK_STATES.CONSENT_REQUIRED],
    ["unsupported", ASK_STATES.UNSUPPORTED],
    ["too-long", ASK_STATES.TOO_LONG],
    ["failed", ASK_STATES.FAILED],
    ["something-else", ASK_STATES.FAILED],
  ])("result %s -> %s", (status, expected) => {
    const s = askReducer(run(), { type: "RESULT", result: { status, error: { code: "X", message: "m" }, reason: "too-long" } });
    expect(s.status).toBe(expected);
    expect(s.question).toBe("Who owns it?"); // kept so approval can send the same question
  });

  it("consent keeps the reason; declining resets to idle", () => {
    let s = askReducer(run(), { type: "RESULT", result: { status: "consent-required", reason: "too-long" } });
    expect(s.consent).toEqual({ reason: "too-long" });
    s = askReducer(s, { type: "DECLINE_CLOUD" });
    expect(s).toEqual(initialAskState);
  });

  it("late events outside a running state are ignored", () => {
    expect(askReducer(initialAskState, { type: "RESULT", result: { status: "done" } })).toBe(initialAskState);
    expect(askReducer(initialAskState, { type: "STAGE", stage: ASK_STAGES.GENERATING })).toBe(initialAskState);
    expect(askReducer(initialAskState, { type: "DECLINE_CLOUD" })).toBe(initialAskState);
  });

  it("reset returns to the initial state", () => {
    expect(askReducer(run(), { type: "RESET" })).toEqual(initialAskState);
  });

  it("a malformed failed result still produces a usable error", () => {
    expect(askReducer(run(), { type: "RESULT", result: { status: "failed" } }).error.code).toBe("UNKNOWN");
  });
});
