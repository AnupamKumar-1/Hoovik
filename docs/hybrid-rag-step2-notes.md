# On-device RAG, step 2: the answer service

> **Superseded in part.** Retrieval (index, embed the question, cosine, MMR), the `minTopScore` and `minPassageScore` floors and the search-model download described below were replaced by a model-driven selection step; see [`hybrid-rag-step3-notes.md`](hybrid-rag-step3-notes.md). The policy gate, redaction, receipt, quote check and chat history described here are unchanged.

Scope of this step: the logic that answers one question about one meeting, on Firebase AI Logic, using step 1's local index. Nothing in the app calls it yet, so runtime behaviour is unchanged. There is no Groq, no Nomic and no server call in this path. Step 3 wires the UI and deletes the backend RAG stack.

Status labels: **tested in sandbox** means an automated test covers it. **Needs Chrome** means it has not been run in a real browser.

## What was added
- `ai/services/ragHybrid.js` — `createRagHybridService()` / `getRagHybridService()`. `ask({ transcriptId, question, segments, policy, phase, cloudConsent, privacy, ... })` returns the same result shapes as `hybrid.js` (`done`, `consent-required`, `unsupported`, `too-long`, `failed`). *Tested in sandbox with a mocked model, a fake embedder and `fake-indexeddb`.*
- `ai/services/ragPrompt.js` — the answer prompt, the response schemas (on-device JSON schema and the cloud `Schema`) and a tolerant parser. The model returns `{ found, answer, quotes: [{ passage, quote }] }`.
- `ai/services/ragSessions.js` — the chat history, in this browser's IndexedDB (`hoovik-rag-sessions`). Replaces the server's `RagSession`.
- `model.js` — `getModel(mode, { task })`. Task `"rag"` uses the answer schema; the default `"summary"` is unchanged. One model is cached per task and mode.
- `queue.js` — `deviceQueue`, one shared serial queue. `hybrid.js` and `ragHybrid.js` both use it, so a summary and a question can never overlap on-device calls (Part 1: overlapping calls destroy sessions).
- `errors.js` — new codes `SEARCH_UNAVAILABLE`, `STORAGE_FAILED`, `EMPTY_QUESTION`, `QUESTION_TOO_LONG`, `ABORTED`, and classification of step 1's `EmbeddingError` and `VectorStoreError`.
- `telemetry.js` — a `task` field (`"rag"`), an identifier like the others. Still metrics only.

## How one question runs
1. Check the question (not empty, at most 500 characters). Nothing is observed or retrieved for a bad one.
2. **Policy gate**, the same one as summaries. A confidential meeting never reaches a cloud-capable mode.
3. Open the network witness window.
4. **Retrieve on this device.** If this browser has no current index for the transcript, build it (step 1). Embed the question, take the best passages (cosine, then MMR).
5. If the best passage scores below `minTopScore`, answer "Not found in this meeting." **without calling a model.**
6. Add the last 6 chat turns (each clipped) as plain context.
7. If the mode can reach the cloud: redact the question, the turns and the passages with one redactor (`redactForCloud`, which a consent preview can reuse).
8. One single-turn request. If the input is too large, retry with fewer passages (lowest score dropped first, up to twice).
9. Read the source from the response and audit it against the policy. Put placeholders back on this device.
10. **Check every quote against the transcript the person sees** (`evidence.js`, as for decisions and action items). Unfindable quotes are dropped. If none can be found, the answer is withheld and the result is "not found" with reason `unverified`.
11. Save the question and answer to the local chat. A failed save adds an issue and never changes the answer.

Result: `{ status, answer: { found, text, quotes: [{ text, evidence }], grounded, reason? }, sources: [{ index, startSec, endSec, speakers, sourceIndexes, score, cited }], meta, issues, receipt }`. `sourceIndexes` and `evidence.segment` are positions in the segment array you passed in, so the UI can jump to a transcript line.

## Decisions taken here (please confirm or change)
| Decision | What I did | Why |
|---|---|---|
| Confidential meetings | Can be asked about, on the device only. Cloud modes stay blocked. | Nothing leaves the device, so the reason for the old block (Nomic and Groq) is gone. This is the bonus mentioned in the plan; change it by blocking in step 3's UI if you disagree. |
| Ungrounded answers | Withheld by default (`requireEvidence: true`). | "A confident wrong answer in a demo is worse than no feature." A small model may fail to copy quotes exactly, so some correct answers will be withheld. Pass `requireEvidence: false` to show them marked `grounded: false`. |
| Chat expiry | 24 hours after the last message, same as the server TTL. | Parity, and less data kept. Easy to change in `SESSION_LIMITS`. |
| Search model not loadable | An error (`SEARCH_UNAVAILABLE`), not a consent prompt. | Retrieval is always local, so sending the question to the cloud would not fix it. |
| Weak retrieval | "Not found", no model call, no consent needed. | Nothing was sent anywhere; this also saves a cloud call under "Cloud". |

## Things to know
- **`minTopScore` (0.2) and `minPassageScore` (0.1) are judgements, not measurements.** They were not tuned with the real embedder. Too high refuses valid questions; too low lets the model see weak passages. Tune them on the golden transcripts in Chrome before relying on them.
- **The receipt covers the search model download.** The first question in a browser fetches the embedding model (about 23 MB) inside the witness window, so `otherHosts` will list the model host once. It is not an AI endpoint, so the verdict stays "local verified". Later questions show no such request. No transcript text is part of that download.
- **A not-found answer from weak retrieval reports `source: "on-device"` and `modelCalled: false`.** Retrieval ran on the device and no model was involved. Under a cloud policy the receipt still says local, which is true.
- **Summary text.** Pass `extras: [summaryText]` to also search the saved summary. Its passages have no time range and no quotes can be verified against them, so an answer that rests only on them is withheld.
- **History is per browser.** A chat made in one browser is not in another, and clearing site data removes it.
- **Retrieval quality** versus the old server pipeline (no chunk overlap, 900-character chunks) has not been compared.

## Not covered here
- The real on-device model answering real questions, and how often it copies quotes correctly. *Needs Chrome.*
- The real embedder's scores on the golden transcripts (needed for the two thresholds above). *Needs Chrome.*
- Any UI. Step 3.

## Manual checks (Chrome, with Firebase configured)
In the dev server's console:
```js
const { getRagHybridService } = await import("/src/ai/services/ragHybrid.js");
const segs = [/* a transcript's segments */];
const r = await getRagHybridService().ask({ transcriptId: "try-1", question: "Who owns the onboarding fix?", segments: segs, policy: "local-only" });
console.log(r.status, r.answer, r.meta, r.receipt);
```
1. First call: the model files download once. `r.receipt.verdict` is `local-verified`; `r.meta.source` is `on-device`.
2. Second call: no model download in the Network tab, only the one local answer.
3. Ask something the meeting never covered: `r.answer.found` is false and `r.meta.modelCalled` is false.
4. Ask ten questions of varying difficulty and note wrong, invented or wrongly withheld answers. Record the rate; that is the go/no-go number from Part 9 of the plan.
5. In a profile without the on-device model, `policy: "ask-before-cloud"` returns `consent-required`; repeating with `phase: "cloud", cloudConsent: true` returns a cloud answer whose receipt says cloud.
6. Application tab, IndexedDB: `hoovik-rag-vectors` and `hoovik-rag-sessions`.

## Next: step 3
Point `useRag.js` and the Ask-this-meeting panel at `getRagHybridService()`, add the consent and redaction preview for the cloud phase, then delete the backend RAG routes, controller, service, models and queue worker, and remove `GROQ_API_KEY` and `NOMIC_API_KEY` from env and docs.
