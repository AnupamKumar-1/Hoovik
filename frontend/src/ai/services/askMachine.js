// "Ask this meeting" state machine as a pure reducer, so every transition is testable without React.
//
// idle -> running (searching -> initialising -> selecting -> generating) -> idle
//                             \-> consent-required | unsupported | too-long | failed
// A finished answer goes back to idle (the answer itself lives in the chat history). Late events
// (progress or a result arriving after a reset or in the wrong state) are ignored.

export const ASK_STATES = Object.freeze({
  IDLE: "idle",
  RUNNING: "running",
  CONSENT_REQUIRED: "consent-required",
  UNSUPPORTED: "unsupported",
  TOO_LONG: "too-long",
  FAILED: "failed",
});

export const ASK_STAGES = Object.freeze({ SEARCHING: "searching", INITIALISING: "initialising", SELECTING: "selecting", GENERATING: "generating" });

export const initialAskState = Object.freeze({
  status: ASK_STATES.IDLE,
  stage: null, // while running: one of ASK_STAGES
  progress: null, // 0..1 while the on-device model downloads, otherwise null
  question: null, // the question being answered (kept while consent is awaited, so it can be sent after approval)
  error: null, // { code, message }
  consent: null, // { reason } while consent is required
  receipt: null, // privacy receipt of the last run (any outcome), when one was produced
  result: null, // the last finished answer { answer, sources, meta, issues }
});

const clamp01 = (n) => Math.min(1, Math.max(0, n));

export function askReducer(state, action) {
  switch (action.type) {
    case "RUN_STARTED":
      return { ...initialAskState, status: ASK_STATES.RUNNING, stage: ASK_STAGES.SEARCHING, question: action.question ?? null };
    case "STAGE":
      if (state.status !== ASK_STATES.RUNNING || !Object.values(ASK_STAGES).includes(action.stage)) return state;
      return { ...state, stage: action.stage, progress: action.stage === ASK_STAGES.INITIALISING ? state.progress : null };
    case "INIT_PROGRESS":
      if (state.status !== ASK_STATES.RUNNING || typeof action.value !== "number" || !Number.isFinite(action.value)) return state;
      return { ...state, progress: clamp01(action.value) };
    case "RESULT": {
      if (state.status !== ASK_STATES.RUNNING) return state;
      const r = action.result || {};
      const base = { ...initialAskState, question: state.question, receipt: r.receipt ?? null };
      switch (r.status) {
        case "done":
          return { ...base, status: ASK_STATES.IDLE, question: null, result: { answer: r.answer, sources: r.sources ?? [], meta: r.meta ?? null, issues: r.issues ?? [] } };
        case "consent-required":
          return { ...base, status: ASK_STATES.CONSENT_REQUIRED, consent: { reason: r.reason ?? "local-unavailable" }, error: r.error ?? null };
        case "unsupported":
          return { ...base, status: ASK_STATES.UNSUPPORTED, error: r.error ?? null };
        case "too-long":
          return { ...base, status: ASK_STATES.TOO_LONG, error: r.error ?? null };
        default:
          return { ...base, status: ASK_STATES.FAILED, error: r.error ?? { code: "UNKNOWN", message: "Something went wrong while answering." } };
      }
    }
    case "DECLINE_CLOUD":
      return state.status === ASK_STATES.CONSENT_REQUIRED ? { ...initialAskState } : state;
    case "RESET":
      return { ...initialAskState };
    default:
      return state;
  }
}
