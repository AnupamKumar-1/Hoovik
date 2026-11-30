// On-device "Ask this meeting". Answers one question about one meeting under a privacy policy and
// reports where inference really ran. Same rules as hybrid.js, applied to a single-turn question.
//
//  - Passage selection is done by the model, not by an embedding index. The transcript is split into
//    passages in the browser (buildRagChunks), the model is shown a short numbered excerpt of each and names
//    the ones worth reading (ragSelectPrompt.js), and only those passages, in full, go into the answer step
//    (ragPrompt.js). A meeting whose excerpt list does not fit one request is selected from in batches.
//    There is no server, no Groq, no Nomic and no embedding model anywhere in this path.
//  - Every mode passes policy.assertModeAllowed before a model is created or called. A confidential
//    meeting never reaches a cloud-capable mode, whatever the policy or consent.
//  - Ask-before-cloud runs on the device only. Cloud runs only as a separate call with phase "cloud"
//    and cloudConsent true, which the caller must set from an explicit user action.
//  - Any mode that can reach the cloud sends REDACTED text: the question, the earlier turns and every
//    passage are redacted locally with one redactor, and the placeholders are put back in the answer on
//    this device. In a cloud run the selection step therefore sends a redacted excerpt of EVERY passage, and
//    the answer step the redacted full text of the ones picked. Local runs never redact. Redaction is best
//    effort, not anonymisation.
//  - The source in the result comes from the SDK response of every call (selection and answer), never from the
//    requested mode, and is audited against the policy after the selection step, before the answer step.
//  - The answer is "found" only when the model says so AND at least one quote it gave is found in the
//    transcript the person sees (evidence.js, as for decisions and action items). An answer whose
//    quotes cannot be found is withheld ("not found in this meeting") unless requireEvidence is false.
//    A small meeting that fits one request on the device is read whole, with no selection step. When the model
//    selects nothing (small models often do for broad questions such as "summary"), a spread of the meeting is
//    read instead and the answer step decides; the grounded-quote check below is what guards against invention.
//  - The network witness observes the outbound requests made during the run, including the first
//    download of the on-device model, and its receipt goes on the result. A measurement, not a guarantee.
//  - The chat is kept in ragSessions.js (IndexedDB, this browser only). A failed save never changes the answer.
// Nothing here logs transcript text; telemetry accepts metrics only.

import { MODES, POLICIES, SOURCES, assertModeAllowed, auditSource, canReachCloud, combineSources, modeFor } from "./policy.js";
import { ERROR_CODES, USER_MESSAGES, classifyError } from "./errors.js";
import { deviceQueue } from "./queue.js";
import { telemetry as defaultTelemetry } from "./telemetry.js";
import { getModel as defaultGetModel, TASKS } from "./model.js";
import { buildReceipt, createWitness } from "./witness.js";
import { createRedactor, safeRedactionSummary, REDACTION_NOTE } from "./redact.js";
import { assessSensitivity, SENSITIVITY_NOTE } from "./sensitivity.js";
import { buildEvidenceIndex, matchQuote, MATCH, EVIDENCE_STATUS } from "./evidence.js";
import { buildAnswerPrompt, parseAnswer, ANSWER_CAPS } from "./ragPrompt.js";
import { buildRagChunks } from "./ragChunks.js";
import { buildSelectPrompt, parseSelection, SELECT_CAPS } from "./ragSelectPrompt.js";
import { createSessionStore } from "./ragSessions.js";
import { RESULT_STATUS } from "./hybrid.js";

// Limits are judgements, not measurements; tune them on the golden transcripts with the real on-device model
// (docs/hybrid-rag-step3-notes.md). chunkChars is the size of one passage, the unit the model selects.
// selectChars is the budget for one selection request's excerpt list; a longer list is split into batches
// (at most maxBatches, then the run is too long). finalK is the most passages read in full to answer, and
// contextChars the budget for them. readAllChars: an on-device meeting whose passages total at most this many
// characters is read whole and the selection step is skipped (0 = never; cloud-capable modes never skip it, so
// the consent preview stays an exact description of what leaves the device). Context budgets mirror hybrid.js LIMITS.
export const RAG_LIMITS = Object.freeze({
  chunkChars: 900,
  finalK: 5,
  maxQuestionChars: 500,
  historyMessages: 6,
  historyMessageChars: 600,
  onDevice: Object.freeze({ contextChars: 12000, selectChars: 12000, maxBatches: 6, readAllChars: 6000 }),
  cloud: Object.freeze({ contextChars: 40000, selectChars: 40000, maxBatches: 4, readAllChars: 0 }),
  maxShrinkSteps: 2,
});

// Shown with the redaction preview: the preview lists the excerpts of the first request, and the second request's
// content depends on what the model picks.
export const RAG_SELECTION_NOTE = "The lines above are the short excerpts the model reads first to choose passages. The full text of the passages it picks is then sent too, redacted the same way.";

export const NOT_FOUND_TEXT = "Not found in this meeting.";
export const NOT_FOUND_REASONS = Object.freeze({ WEAK_RETRIEVAL: "weak-retrieval", MODEL_FOUND_NOTHING: "model-found-nothing", UNVERIFIED: "unverified" });

const mayUseDevice = (mode) => mode === MODES.ONLY_ON_DEVICE || mode === MODES.PREFER_ON_DEVICE;
const finiteOrNull = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const sec = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n * 10) / 10) : 0);

/**
 * Redact everything a cloud request would carry. One redactor, so a person gets the same placeholder
 * in the question, the earlier turns and every passage. The speakers of the meeting are always
 * redacted as names. Returns { redactor, question, history, passages } and holds the mapping in
 * memory only: do not store it, log it or send it anywhere. Also what a consent preview should show.
 */
export function redactForCloud({ question, history = [], passages, speakers = [], redaction = {} }) {
  const redactor = createRedactor({ names: [...(redaction.names ?? []), ...speakers], terms: redaction.terms ?? [] });
  // Passages first: speaker labels and names appear there, so later text reuses the same placeholders.
  const outPassages = passages.map((p) => ({ ...p, text: redactor.redactText(p.text) }));
  return {
    redactor,
    question: redactor.redactText(question),
    history: history.map((m) => ({ ...m, content: redactor.redactText(m.content) })),
    passages: outPassages,
  };
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Pack passage positions into batches whose excerpt lists fit `selectChars`. A batch always holds at least one
 * passage. Positions stay in meeting order, so batches are consecutive stretches of the meeting.
 */
export function batchForSelection(passages, { selectChars, snippetChars = SELECT_CAPS.snippetChars }) {
  const batches = [];
  let cur = [];
  let used = 0;
  passages.forEach((p, i) => {
    const cost = Math.min(p.text.length, snippetChars) + 8; // the excerpt plus its "[n] " marker and newline
    if (cur.length > 0 && used + cost > selectChars) {
      batches.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(i);
    used += cost;
  });
  if (cur.length > 0) batches.push(cur);
  return batches;
}

/**
 * Up to `k` passage positions spread evenly over `count` passages, first and last included, in the order they
 * are listed (the first listed is treated as the most likely). Used when the model names nothing, so a broad
 * question still gets a look at the whole meeting instead of an automatic "not found".
 */
export function spreadPositions(count, k) {
  if (!(count > 0) || !(k > 0)) return [];
  if (count <= k) return Array.from({ length: count }, (_, i) => i);
  const out = [];
  for (let i = 0; i < k; i++) {
    const pos = k === 1 ? 0 : Math.round((i * (count - 1)) / (k - 1));
    if (!out.includes(pos)) out.push(pos);
  }
  return out;
}

/**
 * Passages in the order the model reads them (meeting order, summary passages last), within a character budget.
 * `ranked` is best first, as the model named them. Keeps at most `maxPassages`, dropping the least likely first,
 * and always keeps the best one. Each kept passage carries its `rank` (1 = most likely).
 */
export function selectPassages(ranked, { contextChars, maxPassages = Number.POSITIVE_INFINITY }) {
  const kept = [];
  let used = 0;
  ranked.forEach((p, i) => {
    if (typeof p?.text !== "string" || !p.text.trim() || kept.length >= maxPassages) return;
    if (kept.length > 0 && used + p.text.length > contextChars) return;
    kept.push({ ...p, rank: i + 1 });
    used += p.text.length;
  });
  const time = (r) => (typeof r.startSec === "number" ? r.startSec : Number.POSITIVE_INFINITY);
  return kept.sort((a, b) => time(a) - time(b) || a.index - b.index);
}

export function createRagHybridService({
  getModel = defaultGetModel,
  telemetry = defaultTelemetry,
  now = () => Date.now(),
  isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false,
  queue = deviceQueue,
  limits = RAG_LIMITS,
  witness = createWitness(),
  sessions = null,
  requireEvidence = true,
} = {}) {
  let busy = false;
  let sessionStore = sessions;
  const getSessions = () => (sessionStore ??= createSessionStore());

  /** Earlier turns of this chat as plain text, bounded. `history` overrides the stored chat. Never throws. */
  async function recentTurns(history, transcriptId, persist) {
    let turns = history;
    if (!Array.isArray(turns)) {
      try {
        turns = persist ? await getSessions().load(transcriptId) : [];
      } catch {
        turns = []; // history is a convenience; a read failure must not stop the question
      }
    }
    return turns
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
      .slice(-limits.historyMessages)
      .map((m) => ({ role: m.role, content: clip(m.content.trim(), limits.historyMessageChars) }));
  }

  async function runOnce({ transcriptId, question, segments, extras, policy, phase, cloudConsent, redaction, confidential, history, persist, signal, onEvent }) {
    const startedAt = now();
    const requestId = telemetry.newRequestId();
    const stats = { calls: 0, outputChars: 0, inputChars: 0, chunkCount: 0 };
    let mode = null;
    let source = null;
    let observation = null;
    let receipt = null;

    const sealReceipt = (status) => {
      if (receipt) return receipt;
      if (!observation) return null;
      const win = observation;
      observation = null;
      try {
        receipt = buildReceipt({ observation: win.stop(), policy, mode, source, status });
      } catch {
        receipt = null; // a measurement failure must not change the outcome
      }
      return receipt;
    };

    const emit = (e) => {
      try {
        onEvent?.(e);
      } catch {
        /* a failing listener must not affect the run */
      }
    };

    const finish = (base) => {
      const rc = sealReceipt(base.status);
      const result = rc ? { ...base, receipt: rc } : base;
      const ok = result.status === RESULT_STATUS.DONE;
      telemetry.recordRun({
        requestId,
        startedAt,
        latencyMs: now() - startedAt,
        task: "rag",
        policy,
        mode,
        phase,
        source: ok ? result.meta.source : source,
        status: result.status,
        success: ok,
        fallback: ok && result.meta.source === SOURCES.CLOUD && policy !== POLICIES.CLOUD_ONLY,
        errorCode: ok ? undefined : result.error?.code,
        verdict: rc?.verdict,
        aiRequests: rc?.requests.ai,
        externalRequests: rc ? rc.requests.total - rc.requests.sameOrigin : undefined,
        ...stats,
      });
      return result;
    };

    const terminal = (code) => {
      const error = { code, message: USER_MESSAGES[code] ?? USER_MESSAGES.UNKNOWN };
      // A confidential meeting is never offered the cloud, so there is nothing to ask consent for.
      const askLocal = policy === POLICIES.ASK_BEFORE_CLOUD && phase === "local" && !confidential;
      if (code === ERROR_CODES.CONSENT_REQUIRED || (askLocal && (code === ERROR_CODES.LOCAL_UNAVAILABLE || code === ERROR_CODES.TOO_LONG))) {
        return finish({ status: RESULT_STATUS.CONSENT_REQUIRED, error, reason: code === ERROR_CODES.TOO_LONG ? "too-long" : "local-unavailable" });
      }
      if (code === ERROR_CODES.LOCAL_UNAVAILABLE || code === ERROR_CODES.NOT_CONFIGURED) return finish({ status: RESULT_STATUS.UNSUPPORTED, error });
      if (code === ERROR_CODES.TOO_LONG) return finish({ status: RESULT_STATUS.TOO_LONG, error });
      return finish({ status: RESULT_STATUS.FAILED, error });
    };
    const classify = (e) => classifyError(e, { online: isOnline() });

    // Chat turn kept for the next question. Never throws.
    const saveTurn = async (answerText, extra) => {
      if (!persist) return null;
      try {
        const t = now();
        await getSessions().append(transcriptId, [
          { role: "user", content: question, createdAt: t },
          { role: "assistant", content: answerText, createdAt: t + 1, ...extra },
        ]);
        return null;
      } catch {
        return { code: "SESSION_SAVE_FAILED", path: "", message: "This answer could not be saved to the chat history on this device" };
      }
    };

    try {
      // 0. Input checks. Nothing is observed, retrieved or sent for a bad question.
      if (typeof question !== "string" || !question.trim()) return terminal(ERROR_CODES.EMPTY_QUESTION);
      if (question.trim().length > limits.maxQuestionChars) return terminal(ERROR_CODES.QUESTION_TOO_LONG);
      question = question.trim();

      // 1. Policy gate. The only place a mode is chosen and approved.
      try {
        mode = modeFor(policy, phase);
        assertModeAllowed(policy, mode, { cloudConsent });
      } catch (e) {
        return terminal(classify(e).code);
      }
      // 1b. Confidential meetings: no cloud-capable mode, whatever the policy or consent.
      if (confidential && canReachCloud(mode)) return terminal(ERROR_CODES.CONFIDENTIAL_BLOCKED);
      if (mode === MODES.ONLY_IN_CLOUD && !isOnline()) return terminal(ERROR_CODES.OFFLINE);

      // The witness window opens after the policy gate and before anything can make a request: the
      // search model download, then the model call.
      try {
        observation = witness.start();
      } catch {
        observation = null;
      }

      // 2. Split the transcript into passages, on this device. Nothing is embedded, indexed or stored.
      emit({ type: "stage", stage: "searching" });
      let passages;
      try {
        passages = buildRagChunks(segments, { maxChunkChars: limits.chunkChars, extras });
      } catch (e) {
        return terminal(classify(e).code);
      }
      stats.chunkCount = passages.length;
      const lim = mode === MODES.ONLY_IN_CLOUD ? limits.cloud : limits.onDevice;
      // A small meeting on the device is read whole: nothing is left out, one generation instead of two.
      const readAll = !canReachCloud(mode) && lim.readAllChars > 0 && passages.reduce((n, p) => n + p.text.length, 0) <= lim.readAllChars;
      const batches = readAll ? [] : batchForSelection(passages, { selectChars: lim.selectChars });
      if (batches.length > lim.maxBatches) return terminal(ERROR_CODES.TOO_LONG);

      const issues = [];
      let selection = readAll ? "read-all" : "model"; // how the passages were chosen: model | read-all | spread
      const sourcesOf = (list, cited = new Set()) =>
        list.map((p, i) => ({
          index: p.index,
          startSec: finiteOrNull(p.startSec),
          endSec: finiteOrNull(p.endSec),
          speakers: p.speakers ?? [],
          sourceIndexes: p.sourceIndexes ?? [],
          chunkType: p.chunkType,
          rank: finiteOrNull(p.rank),
          cited: cited.has(i + 1),
        }));

      // The model has run by the time any of these is returned, so the source is the one it reported.
      const notFound = async (reason, { sources = [], evidence = null } = {}) => {
        const saveIssue = await saveTurn(NOT_FOUND_TEXT, { found: false, provenance: { source, policy, mode } });
        if (saveIssue) issues.push(saveIssue);
        return finish({
          status: RESULT_STATUS.DONE,
          answer: { found: false, text: NOT_FOUND_TEXT, reason, quotes: [], grounded: false },
          sources,
          issues,
          meta: { source, mode, policy, phase, requestId, retrieved: passages.length, used: sources.length, modelCalled: true, evidence, selection },
        });
      };

      // 3. Earlier turns of this chat, as plain text. Local only until the redaction step below.
      const recent = await recentTurns(history, transcriptId, persist);

      // 4. Redact (only when this mode can reach the cloud), then build the prompts. Every passage is redacted
      //    because the selection step shows the model an excerpt of each one.
      let redactor = null;
      let modelQuestion = question;
      let modelHistory = recent;
      let modelPassages = passages;
      let redactionSummary = null;
      if (canReachCloud(mode)) {
        try {
          const speakers = [...new Set(passages.flatMap((p) => p.speakers ?? []))];
          const r = redactForCloud({ question, history: recent, passages, speakers, redaction });
          redactor = r.redactor;
          modelQuestion = r.question;
          modelHistory = r.history;
          modelPassages = r.passages;
          redactionSummary = safeRedactionSummary(redactor.summary());
          stats.redacted = true;
          stats.redactedItems = redactionSummary.total;
        } catch {
          return terminal(ERROR_CODES.INVALID_INPUT); // if redaction fails nothing may be sent
        }
      }

      // 5. Models and on-device initialisation (must run inside the user's click). The selection step and the
      //    answer step each have their own model because the SDK fixes the response schema when a model is
      //    created; both are initialised here, up front, so the second generation never waits on a download.
      if (signal?.aborted) return terminal(ERROR_CODES.ABORTED);
      emit({ type: "stage", stage: "initialising" });
      const models = {};
      for (const task of readAll ? [TASKS.RAG] : [TASKS.SELECT, TASKS.RAG]) {
        const got = await getModel(mode, { task });
        if (got.status === "not-configured") return terminal(ERROR_CODES.NOT_CONFIGURED);
        if (got.status === "error") return terminal(classify(got.error).code);
        models[task] = got.model;
      }
      if (mayUseDevice(mode)) {
        for (const model of new Set(Object.values(models))) {
          if (typeof model.initializeDeviceModel !== "function") continue;
          try {
            await queue.enqueue(() => model.initializeDeviceModel((value) => emit({ type: "init-progress", value })));
          } catch (e) {
            return terminal(classify(e).code);
          }
        }
      }

      // 6. Generate: single-turn requests, one at a time. An interrupted on-device session is retried once.
      const reported = [];
      const callOnce = (model, prompt) =>
        queue.enqueue(async () => {
          const res = await model.generateContent(prompt);
          const response = res?.response;
          const text = response.text();
          reported.push(response.inferenceSource);
          stats.calls += 1;
          stats.outputChars += typeof text === "string" ? text.length : 0;
          return text;
        });
      const callModel = async (model, prompt) => {
        try {
          return await callOnce(model, prompt);
        } catch (e) {
          if (classify(e).code !== ERROR_CODES.SESSION_DESTROYED) throw e;
          return callOnce(model, prompt);
        }
      };
      // Where did it really run? Taken from every response so far; audited against the policy.
      const auditSoFar = () => {
        source = combineSources(reported);
        return auditSource(policy, source, { cloudConsent });
      };

      // 6a. Selection. One request per batch of excerpts (usually one). A batch the model rejects as too large is
      //     split in half; a batch whose answer cannot be read is skipped and flagged, like a failed chunk.
      //     A meeting that is read whole has no selection step.
      let ranked = [];
      if (readAll) {
        ranked = passages.map((_, i) => i);
      } else {
        emit({ type: "stage", stage: "selecting" });
        const picks = batches.map(() => []); // per original batch, passage positions, most likely first
        const work = batches.map((items, group) => ({ items, group, depth: 0 }));
        let readable = 0;
        for (let w = 0; w < work.length; w++) {
          if (signal?.aborted) return terminal(ERROR_CODES.ABORTED);
          const { items, group, depth } = work[w];
          const prompt = buildSelectPrompt({ question: modelQuestion, passages: items.map((i) => modelPassages[i]), history: modelHistory });
          stats.inputChars += prompt.length;
          let rawSelection;
          try {
            rawSelection = await callModel(models[TASKS.SELECT], prompt);
          } catch (e) {
            const c = classify(e);
            if (c.code === ERROR_CODES.TOO_LONG && items.length > 1 && depth < limits.maxShrinkSteps) {
              const mid = Math.ceil(items.length / 2);
              work.splice(w + 1, 0, { items: items.slice(0, mid), group, depth: depth + 1 }, { items: items.slice(mid), group, depth: depth + 1 });
              continue;
            }
            source = combineSources(reported);
            return terminal(c.code);
          }
          const parsedSelection = parseSelection(rawSelection, { passageCount: items.length });
          if (!parsedSelection.ok) {
            issues.push({ code: "SELECTION_FAILED", path: "", message: "The model's choice of passages for part of the meeting could not be read" });
            continue;
          }
          readable += 1;
          issues.push(...parsedSelection.issues);
          picks[group].push(...parsedSelection.value.passages.map((n) => items[n - 1]));
        }
        const selectionAudit = auditSoFar();
        if (!selectionAudit.ok) return finish({ status: RESULT_STATUS.FAILED, error: { code: selectionAudit.code, message: selectionAudit.reason } });
        if (readable === 0) return terminal(ERROR_CODES.MALFORMED_OUTPUT);

        // Merge the batches best first (the best of each, then the second best of each, and so on).
        for (let r = 0; ; r++) {
          const round = picks.filter((list) => r < list.length).map((list) => list[r]);
          if (round.length === 0) break;
          ranked.push(...round);
        }
        // A model that names nothing has not shown that the meeting lacks the answer, only that it could not tell
        // where it is (typical for "summary" or "what is this about"). Read a spread of the meeting and let the
        // answer step, which must quote the transcript, decide.
        if (ranked.length === 0) {
          ranked = spreadPositions(passages.length, limits.finalK);
          selection = "spread";
          issues.push({ code: "SELECTION_EMPTY", path: "", message: "The model chose no passages, so a spread of the meeting was read instead" });
        }
      }
      const selected = selectPassages(ranked.map((pos) => ({ ...passages[pos], pos })), { contextChars: lim.contextChars, maxPassages: readAll ? passages.length : limits.finalK });
      if (selected.length === 0) return notFound(NOT_FOUND_REASONS.WEAK_RETRIEVAL);

      // 6b. Answer, from the full text of the selected passages only. Too long -> retry with fewer (least likely first).
      let used = selected.map((_, i) => i); // positions in `selected`, in reading order
      let raw;
      emit({ type: "stage", stage: "generating" });
      for (let shrink = 0; ; shrink++) {
        if (signal?.aborted) return terminal(ERROR_CODES.ABORTED);
        const prompt = buildAnswerPrompt({ question: modelQuestion, passages: used.map((i) => modelPassages[selected[i].pos]), history: modelHistory });
        stats.inputChars += prompt.length;
        try {
          raw = await callModel(models[TASKS.RAG], prompt);
          break;
        } catch (e) {
          const c = classify(e);
          if (c.code === ERROR_CODES.TOO_LONG && shrink < limits.maxShrinkSteps && used.length > 1) {
            const drop = [...used].sort((a, b) => selected[b].rank - selected[a].rank).slice(0, Math.ceil(used.length / 2));
            used = used.filter((i) => !drop.includes(i));
            continue;
          }
          source = combineSources(reported);
          return terminal(c.code);
        }
      }
      const usedPassages = used.map((i) => selected[i]);
      stats.chunkCount = usedPassages.length;

      // 7. Audit again now that the answer call has reported its source too.
      const audit = auditSoFar();
      if (!audit.ok) return finish({ status: RESULT_STATUS.FAILED, error: { code: audit.code, message: audit.reason } });

      // 8. Read the answer.
      const parsed = parseAnswer(raw, { passageCount: usedPassages.length });
      if (!parsed.ok) return terminal(ERROR_CODES.MALFORMED_OUTPUT);
      issues.push(...parsed.issues);
      if (!parsed.value.found) {
        return notFound(NOT_FOUND_REASONS.MODEL_FOUND_NOTHING, { sources: sourcesOf(usedPassages) });
      }

      // 9. Put placeholders back (on this device), then check each quote against the transcript the person sees.
      const restored = redactor ? redactor.restoreDeep(parsed.value) : parsed.value;
      let index;
      try {
        index = buildEvidenceIndex(segments);
      } catch {
        index = null;
      }
      const quotes = [];
      const cited = new Set();
      let unverified = 0;
      for (const q of restored.quotes) {
        const near = q.passage ? finiteOrNull(usedPassages[q.passage - 1]?.startSec) : null;
        const m = index ? matchQuote(index, q.quote, { near: near ?? undefined }) : null;
        if (!m) {
          unverified += 1;
          issues.push({ code: "QUOTE_UNVERIFIED", path: "", message: "A quote could not be found in the transcript" });
          continue;
        }
        if (q.passage) cited.add(q.passage);
        quotes.push({
          text: m.match === MATCH.FUZZY ? clip(m.text, ANSWER_CAPS.quoteChars) : q.quote,
          evidence: { status: EVIDENCE_STATUS.VERIFIED, match: m.match, segment: m.sourceIndex, span: m.span, start: sec(m.start), end: sec(m.end), speaker: m.speaker.slice(0, 120) },
        });
      }
      const evidence = { total: restored.quotes.length, verified: quotes.length, unverified };
      const sourceList = sourcesOf(usedPassages, cited);
      if (quotes.length === 0 && requireEvidence) {
        issues.push({ code: "ANSWER_UNGROUNDED", path: "", message: "The answer was withheld because none of its quotes could be found in the transcript" });
        return notFound(NOT_FOUND_REASONS.UNVERIFIED, { sources: sourceList, evidence });
      }

      const grounded = quotes.length > 0;
      const saveIssue = await saveTurn(restored.answer, {
        found: true,
        quotes: quotes.map(({ text, evidence: e }) => ({ text, evidence: e })),
        sources: sourceList.filter((s) => s.cited || cited.size === 0),
        provenance: { source: audit.source, policy, mode },
      });
      if (saveIssue) issues.push(saveIssue);
      return finish({
        status: RESULT_STATUS.DONE,
        answer: { found: true, text: restored.answer, quotes, grounded },
        sources: sourceList,
        issues,
        meta: { source: audit.source, mode, policy, phase, requestId, retrieved: passages.length, used: usedPassages.length, modelCalled: true, evidence, redaction: redactionSummary, selection },
      });
    } catch (e) {
      return terminal(classify(e).code);
    }
  }

  /**
   * transcriptId: the id the chat is stored under. segments: the transcript as the person sees it.
   * extras: optional extra passages to choose from (for example the saved summary text).
   * `privacy` is the transcript's privacy setting; anything other than an explicit "standard" (or nothing) is
   * treated as confidential, as in hybrid.js. `history` overrides the stored chat (an array of { role, content }).
   * `persist: false` skips reading and writing the chat.
   */
  async function ask({ transcriptId, question, segments, extras, policy, phase = "local", cloudConsent = false, redaction, privacy, confidential: confidentialFlag, history, persist = true, signal, onEvent } = {}) {
    const confidential = confidentialFlag === true || (privacy !== undefined && privacy !== null && privacy !== "standard");
    if (busy) return { status: RESULT_STATUS.FAILED, error: { code: ERROR_CODES.BUSY, message: USER_MESSAGES.BUSY } };
    busy = true;
    try {
      return await runOnce({ transcriptId, question, segments, extras, policy, phase, cloudConsent, redaction, confidential, history, persist, signal, onEvent });
    } finally {
      busy = false;
    }
  }

  /**
   * What a cloud run of this question would send, for the consent dialog. Nothing is sent and no model is called.
   * The first request of a cloud run carries the question, the earlier turns and a short excerpt of EVERY passage
   * (what the rows show, labelled with the passage numbers the model will see); the second carries the full text of
   * the passages the model picks, redacted the same way, which cannot be known before it chooses (the note says so).
   * Returns the shape RedactionPreview reads ({ rows, changedRows, summary, sensitivity, note, sensitivityNote }) or
   * null if it cannot be built, in which case the caller must offer no way to send. The result holds the original
   * text: keep it in memory only.
   */
  async function previewCloud({ transcriptId, question, segments, extras, redaction, history, persist = true } = {}) {
    try {
      if (typeof question !== "string" || !question.trim() || question.trim().length > limits.maxQuestionChars) return null;
      const q = question.trim();
      const passages = buildRagChunks(segments, { maxChunkChars: limits.chunkChars, extras });
      const recent = await recentTurns(history, transcriptId, persist);
      const speakers = [...new Set(passages.flatMap((p) => p.speakers ?? []))];
      const r = redactForCloud({ question: q, history: recent, passages, speakers, redaction });
      const rows = [];
      const add = (start, oSpeaker, oText, rSpeaker, rText) =>
        rows.push({ index: rows.length, start, original: { speaker: oSpeaker, text: oText }, redacted: { speaker: rSpeaker, text: rText }, changed: oSpeaker !== rSpeaker || oText !== rText });
      add(0, "Question", q, "Question", r.question);
      recent.forEach((m, i) => add(0, m.role === "user" ? "Earlier question" : "Earlier answer", m.content, m.role === "user" ? "Earlier question" : "Earlier answer", r.history[i].content));
      // Only the passage text goes into the prompt (speaker labels are part of it), cut to the excerpt length the selection step uses.
      passages.forEach((p, i) => add(sec(p.startSec), `Passage ${i + 1}`, clip(p.text, SELECT_CAPS.snippetChars), `Passage ${i + 1}`, clip(r.passages[i].text, SELECT_CAPS.snippetChars)));
      return {
        rows,
        changedRows: rows.filter((x) => x.changed).length,
        summary: safeRedactionSummary(r.redactor.summary()),
        sensitivity: assessSensitivity(passages.map((p) => ({ speaker: (p.speakers ?? [])[0] ?? "Speaker", start: sec(p.startSec), end: sec(p.endSec), text: p.text }))),
        note: `${REDACTION_NOTE} ${RAG_SELECTION_NOTE}`,
        sensitivityNote: SENSITIVITY_NOTE,
      };
    } catch {
      return null;
    }
  }

  return {
    ask,
    previewCloud,
    isBusy: () => busy,
    history: (transcriptId) => getSessions().load(transcriptId),
    clearHistory: (transcriptId) => getSessions().remove(transcriptId),
  };
}

let singleton = null;
export function getRagHybridService() {
  if (!singleton) singleton = createRagHybridService();
  return singleton;
}
