import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { getRagHybridService } from "../ai/services/ragHybrid.js";
import { ASK_STATES, askReducer, initialAskState } from "../ai/services/askMachine.js";

const UNKNOWN = { status: "failed", error: { code: "UNKNOWN", message: "Something went wrong while answering." } };

/**
 * React binding for the on-device "Ask this meeting" service. Retrieval, the answer and the chat history
 * all stay in this browser. There is no server call in this path.
 *
 *   transcriptId   the id the index and the chat are stored under; changing it resets everything
 *   messages       the saved chat for this meeting: [{ id, role, content, found?, quotes?, sources?, provenance? }]
 *   pending        the question being answered right now (not saved until it is answered), or null
 *   state          the machine state (see askMachine.js); state.result and state.receipt describe the last answer
 *   cloudPreview   while consent is required: what would leave the device (redacted rows, counts); null otherwise
 *   ask({ question, segments, policy, privacy, extras, redaction })   start (call from a click)
 *   approveCloud() the ONLY way cloudConsent becomes true; valid only while consent is required
 *   declineCloud() / retry() / clear()   clear() empties this meeting's saved chat
 *
 * `service` can be injected for tests; it defaults to the shared service.
 */
export function useAskMeeting(transcriptId, { service } = {}) {
  const [state, dispatch] = useReducer(askReducer, initialAskState);
  const [messages, setMessages] = useState([]);
  const [cloudPreview, setCloudPreview] = useState(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastArgs = useRef(null);
  const token = useRef(0);
  const running = useRef(false);
  const mounted = useRef(true);
  const svc = () => service ?? getRagHybridService();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A different meeting: drop everything about the previous one and load this one's saved chat.
  useEffect(() => {
    token.current += 1;
    running.current = false;
    lastArgs.current = null;
    dispatch({ type: "RESET" });
    setCloudPreview(null);
    setMessages([]);
    if (!transcriptId) return undefined;
    const mine = token.current;
    (async () => {
      try {
        const saved = await svc().history(transcriptId);
        if (mounted.current && mine === token.current) setMessages(Array.isArray(saved) ? saved : []);
      } catch {
        /* the chat is a convenience; a read failure must not block asking */
      }
    })();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptId, service]);

  const execute = useCallback(
    async (args) => {
      if (running.current) return undefined; // duplicate-click guard; the service refuses overlapping runs as well
      running.current = true;
      const mine = token.current;
      const live = () => mounted.current && mine === token.current;
      setCloudPreview(null);
      dispatch({ type: "RUN_STARTED", question: args.question });
      try {
        const result = await svc().ask({
          ...args,
          transcriptId,
          onEvent: (e) => {
            if (!live()) return;
            if (e.type === "init-progress") dispatch({ type: "INIT_PROGRESS", value: e.value });
            else if (e.type === "stage") dispatch({ type: "STAGE", stage: e.stage });
          },
        });
        if (!live()) return result;
        dispatch({ type: "RESULT", result });
        if (result.status === "done") {
          try {
            const saved = await svc().history(transcriptId);
            if (live()) setMessages(Array.isArray(saved) ? saved : []);
          } catch {
            /* keep what is on screen */
          }
        } else if (result.status === "consent-required") {
          const p = await svc().previewCloud?.({ ...args, transcriptId });
          if (live()) setCloudPreview(p ?? null);
        }
        return result;
      } catch {
        if (live()) dispatch({ type: "RESULT", result: UNKNOWN });
        return UNKNOWN;
      } finally {
        if (mine === token.current) running.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transcriptId, service]
  );

  const ask = useCallback(
    ({ question, segments, policy, privacy, extras, redaction }) => {
      lastArgs.current = { question, segments, policy, privacy, extras, redaction };
      return execute({ ...lastArgs.current, phase: "local", cloudConsent: false });
    },
    [execute]
  );

  const retry = useCallback(() => {
    if (!lastArgs.current) return undefined;
    return execute({ ...lastArgs.current, phase: "local", cloudConsent: false });
  }, [execute]);

  const approveCloud = useCallback(() => {
    if (stateRef.current.status !== ASK_STATES.CONSENT_REQUIRED || !lastArgs.current) return undefined;
    return execute({ ...lastArgs.current, phase: "cloud", cloudConsent: true });
  }, [execute]);

  const declineCloud = useCallback(() => {
    setCloudPreview(null);
    dispatch({ type: "DECLINE_CLOUD" });
  }, []);

  const clear = useCallback(async () => {
    if (!transcriptId) return;
    try {
      await svc().clearHistory(transcriptId);
    } catch {
      /* nothing to clear, or storage is unavailable */
    }
    if (mounted.current) setMessages([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptId, service]);

  const busy = state.status === ASK_STATES.RUNNING;
  const pending = busy || state.status === ASK_STATES.CONSENT_REQUIRED ? state.question : null;

  return { state, messages, pending, busy, cloudPreview, ask, retry, approveCloud, declineCloud, clear };
}
