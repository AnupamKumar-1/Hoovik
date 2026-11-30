# On-device RAG, Gemini-only passage selection: the embedding stack is gone

This file is the write-up for the passage-selection pivot. It supersedes `hybrid-rag-step1-notes.md` and `hybrid-rag-step2-notes.md` wherever they describe embeddings, the vector store, cosine ranking, MMR, retrieval score floors or the search-model download. (`hybrid-rag-notes.md` carries an older "step 3" label for the UI wiring; that is a different piece of work and is still accurate about the backend removal.)

## What changed

"Ask this meeting" used to find passages with a small embedding model (`@huggingface/transformers`, MiniLM on WASM), a vector store in IndexedDB, cosine ranking and MMR. It now asks the same Firebase AI Logic model that writes the answer to choose the passages.

Per question, on this device:

1. `ragChunks.js` splits the transcript into passages (speaker turns, then sentences for oversized turns). No embedding, no index, no storage.
2. If the mode can reach the cloud, the question, the earlier turns and every passage are redacted first.
3. **Selection call.** The model sees a numbered list of short excerpts (160 characters per passage) and returns the numbers worth reading (`ragSelectPrompt.js`). A list too long for one request is split into batches (`batchForSelection`), each batch is one call, and the picks are merged best first.
4. The picked passages, in full, are trimmed to the context budget (`selectPassages`, at most 5 passages).
5. **Answer call.** The existing answer prompt, parser, quote check against the transcript, and privacy receipt, unchanged.

If the model picks nothing, the answer call is skipped and the result is "Not found in this meeting" with reason `weak-retrieval`, as a score-floor miss was before.

## Removed

- `embedding.js`, `embedding.test.js`, `testing/fakeEmbedder.js`.
- Everything in `vectorStore.js` except chunking, which moved to `ragChunks.js` (`buildRagChunks`, `RAG_DEFAULTS.maxChunkChars`). `vectorStore.test.js` became `ragChunks.test.js` with the chunking tests only.
- The `@huggingface/transformers` dependency and its lockfile entries (about 25 packages, including the ONNX runtime). `fake-indexeddb` stays: the chat history in `ragSessions.js` still uses IndexedDB.
- `VITE_RAG_EMBED_MODEL_ID` and `VITE_RAG_EMBED_MODEL_HOST` from `frontend/.env.example`. Nothing reads them.
- The "indexing" stage and index progress in `askMachine.js`, `useAskMeeting.js` and `AskMeetingPanel.jsx`.
- The error codes `SEARCH_UNAVAILABLE` and `STORAGE_FAILED` and the classification of `EmbeddingError` and `VectorStoreError` in `errors.js`.
- Coverage thresholds for the two deleted modules; `ragChunks.js` has one.

`noServerRag.test.js` now also fails if any app file loads an embedding library or the removed modules, if the removed files come back, if `package.json` lists an embedding dependency, or if app code calls a Groq host (`witness.js` keeps the Groq host in its list of known AI hosts so a stray request would be flagged on a receipt; that is the only allowed mention).

## Trade-offs

| | Embedding retrieval (before) | Model selection (now) |
|---|---|---|
| Extra infrastructure | Embedding model (about 23 MB download), WASM runtime, IndexedDB index per meeting | None |
| First-run download | Search model plus the on-device LLM | The on-device LLM only |
| Confidential meetings | Worked, on the device | Work, on the device; nothing new leaves it |
| Cost per question | One embedding of the question, one generation | Two generations, more for very long meetings |
| What decides relevance | Vector similarity, deterministic | The small local model's judgement |
| Failure mode | A weak score floor refuses valid questions or passes weak passages | The model skips the right passage, or returns a list that cannot be read |
| Testing | Needed a fake embedder that only approximated the real one | Mock the two model calls; the selection prompt and parser are pure functions with unit tests |

Correctness now rides on the small model's selection quality. That is the main risk and it is not measured yet.

## Privacy and the receipt

- Local-only runs never redact and send nothing.
- In a cloud-capable mode the selection call sends a redacted excerpt of every passage, so more of the meeting leaves the device than the old flow sent (top passages only). The consent preview lists those excerpts, labelled with the passage numbers the model sees, and says that the full text of the passages it picks goes in a second request, redacted the same way.
- A confidential meeting still never reaches a cloud-capable mode.
- The source of each call is read from the SDK response and audited against the policy after the selection call, before the answer call.
- The receipt no longer lists a model host for the search model download, because there is no search model.

## Behaviour to know about

- **Two model objects.** The SDK fixes the response schema when a model is created, so selection and answer each have their own model (`TASKS.SELECT`, `TASKS.RAG` in `model.js`). Both are created and initialised inside the user's click. Whether the second on-device initialisation is cheap once Chrome has the model is not measured.
- **Unreadable selection.** If one batch's reply cannot be read, that batch is skipped and a `SELECTION_FAILED` issue is recorded. If no batch can be read, the run fails with `MALFORMED_OUTPUT`.
- **Long meetings.** The excerpt list of a meeting is split by character budget (on-device 12,000, cloud 40,000 characters per request, at most 6 and 4 batches). A batch the model rejects as too large is halved up to twice. Past the batch limit the run reports too long. These budgets are estimates, not measurements.
- **Small meetings are read whole (fix after first Chrome test).** In the first browser test every question, including "summary" and "what's the meeting about", came back "Not found in this meeting". Cause: the selection prompt told the model to pick a snippet only if its own text bore on the question, and an empty pick ended the run before the answer step. A small on-device model returns an empty list for broad questions. Now, when the run cannot reach the cloud and the whole meeting is at most `RAG_LIMITS.onDevice.readAllChars` (6,000 characters), the selection step is skipped and every passage goes to the answer step: one generation, one model. Cloud-capable modes never skip it, so the consent preview still describes exactly what is sent.
- **An empty selection is no longer "not found".** If the model names nothing, up to `finalK` passages spread evenly across the meeting (first and last included) are read and the answer step decides. The answer is still withheld unless a quote from it is found in the transcript, so this widens what the model sees without loosening grounding. This supersedes the earlier rule that an empty selection ends the run with `weak-retrieval`; that reason now appears only if there is nothing to read. Result `meta.selection` is `model`, `read-all` or `spread`, and an empty selection records a `SELECTION_EMPTY` issue.
- **Prompts.** The selection prompt now asks for recall ("when unsure, include it"; broad questions select from across the meeting). The answer prompt says that summarising the passages for a general question counts as found.
- **Old browsers.** A browser that ran the earlier build still has an IndexedDB database named `hoovik-rag-vectors`. Nothing reads or writes it now. Remove it from the DevTools console with `indexedDB.deleteDatabase("hoovik-rag-vectors")`. The chat history database `hoovik-rag-sessions` is unchanged.

## Tuning knobs

`RAG_LIMITS` in `ragHybrid.js`: `chunkChars` (900), `finalK` (5), `onDevice` and `cloud` `selectChars`, `maxBatches` and `readAllChars` (6,000 on device, 0 in the cloud), `maxShrinkSteps`. `SELECT_CAPS` in `ragSelectPrompt.js`: `snippetChars` (160) and `maxIndices` (12). All are judgements. Tune them on the golden transcripts with the real on-device model.

## Not covered by sandbox tests (needs Chrome)

- How often the real on-device model picks the right passages for real questions on the golden transcripts, and how often it returns a selection that cannot be read.
- Latency of two generations per question on the on-device model, and of a multi-batch selection on a long meeting.
- Whether the on-device model respects the selection schema (`responseConstraint`) as reliably as it does the answer schema.
- The receipt against the Network tab for a local question, an approved cloud question and an offline question.

## Verify by hand

1. Ask a question whose answer is in one passage of a short meeting. Expect an answer with a verified quote, and in the Network tab no request to an embedding or model host other than the Firebase AI endpoints (cloud runs) or none (local runs).
2. Ask something that is not in the meeting. Expect "Not found in this meeting".
3. Ask a follow-up that only makes sense with the previous answer ("and the deadline?"). Expect the right passage to be chosen.
4. Use a very long meeting and note how long the "Choosing the passages that matter…" stage lasts; it covers every selection batch.
5. Application tab, IndexedDB: only `hoovik-rag-sessions` is written.
