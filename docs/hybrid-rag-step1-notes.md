# On-device RAG, step 1: embeddings and a local vector store

> **Superseded in part.** The embedding model, the IndexedDB vector store, cosine and MMR ranking, the `VITE_RAG_EMBED_MODEL_*` settings and the `fakeEmbedder` test helper described below were removed. Passages are now chosen by the model; see [`hybrid-rag-step3-notes.md`](hybrid-rag-step3-notes.md). Chunking (`buildRagChunks`) survives as `ragChunks.js`.

Scope of this step: pure logic and storage. Nothing in the app calls these modules yet, so runtime behaviour is unchanged. There is no Firebase, no Groq, no Nomic and no server call in this step. Step 2 adds the answer service on Firebase AI Logic; step 3 wires the UI and removes the backend RAG stack.

Status labels: **tested in sandbox** means an automated test covers it. **Needs Chrome** means it has not been run in a real browser.

## What was added
- `frontend/src/ai/services/embedding.js`. Lazily loads `@huggingface/transformers` and runs `Xenova/all-MiniLM-L6-v2` (8-bit quantised, 384 dimensions, about 23 MB) through ONNX Runtime Web on WASM. Vectors are mean-pooled and unit length. Calls are strictly serialised with the existing `queue.js`. Failures are classified (`UNSUPPORTED`, `LOAD_FAILED`, `EMBED_FAILED`, `BAD_OUTPUT`, `BAD_INPUT`, `ABORTED`) and a failed load can be retried. Download progress is reported as one aggregated fraction. *Tested in sandbox with a fake pipeline.*
- `frontend/src/ai/services/vectorStore.js`. Chunks with `prepareTranscript` (speaker turns, then sentences for oversized turns), embeds the chunks, and stores one record per transcript in IndexedDB (`hoovik-rag-vectors`, store `indexes`). Retrieval is cosine similarity, then MMR. *Tested in sandbox against `fake-indexeddb`.*
- `frontend/src/ai/services/testing/fakeEmbedder.js`. A deterministic hashed bag-of-words embedder so retrieval tests need no model.
- Optional env: `VITE_RAG_EMBED_MODEL_ID`, `VITE_RAG_EMBED_MODEL_HOST`.
- New dependencies: `@huggingface/transformers` (runtime) and `fake-indexeddb` (dev).

## Ported from the server
| Server (`rag.service.js`) | Now (`vectorStore.js`) |
|---|---|
| `cosineSim` | `cosineSimilarity` |
| `mmrRerank` (lambda 0.6, k 5) | `mmrRerank`, same defaults and same early return when the input already fits in k |
| `$vectorSearch` with `limit = max(2k, 10)` | `rankBySimilarity` top `max(2k, 10)`, then MMR |
| Segment chunks of 600 tokens with 100 overlap | `prepare.js` chunks of 900 characters, no overlap |
| Summary chunks (`chunkType: "summary"`) | `extras` option, stored as `chunkType: "summary"` |
| Redis checksum for "already indexed" | content fingerprint (text, model id and chunk size), re-index is a no-op when unchanged |

Chunks carry `speakers`, `startSec`, `endSec` and `sourceIndexes` (positions in the segment array the caller passed in), so step 2 can verify quotes and link answers back to transcript lines.

## Behaviour to know about
- **No overlap between chunks.** The server used overlapping windows; `prepare.js` never repeats text. MMR and returning five passages cover most of the gap, but retrieval quality has not been compared with the old pipeline. Step 2 should measure it on the golden transcripts with the real model.
- **A split turn carries the whole turn's `sourceIndexes`.** Coarse, never wrong.
- **Changing the model invalidates indexes.** `status()` reports `stale` and `query()` throws `STALE_INDEX` until `index()` is run again.
- **Failed or cancelled indexing keeps the old index.** The record is written with a single `put` after every vector exists.
- **A score floor exists but is off by default** (`minScore: null`). Step 2 decides the "not found in this meeting" threshold after measuring it.
- **Storage.** About 1.5 KB per chunk (384 floats). A 1-hour meeting is a few hundred chunks. If the browser refuses to store it (private mode, quota) the error is `STORAGE_FAILED`.

## Network, honestly
After the first load there is no network request to embed text. The first load fetches model files, and the browser caches them with the Cache API. By default they come from the Hugging Face Hub; set `VITE_RAG_EMBED_MODEL_HOST` to serve them yourself. No transcript text is part of that download. The network witness measures requests made by the page, so this download can show up as an "other" request in a receipt window if one is open.

The production build bundles the ONNX runtime's WASM file (about 27 MB, 6.8 MB gzipped) as a static asset and the library as a separate lazy chunk (about 580 KB). Neither is requested until something calls `embed()`. The main bundle is not affected.

## Not covered here
- The real model in a real browser: load time, embedding speed, WASM memory, cache behaviour offline. *Needs Chrome.*
- Retrieval quality with the real model on the golden transcripts. The sandbox tests use the fake embedder, so they prove the ranking and storage rules, not the model's judgement.
- `defaultLoadLibrary` (a plain dynamic import) is excluded from coverage. It is only checked by a production build.

## Manual checks (Chrome)
1. In DevTools, run `const m = await import("/src/ai/services/embedding.js")` on the dev server, then `await m.getEmbedder().embed(["hello"])`. Expect a 384-length `Float32Array`; the Network tab shows the model files once.
2. Reload and run it again with the Network tab set to Offline. Expect the same result with no failed requests.
3. Application tab, IndexedDB: after step 2 lands you will see `hoovik-rag-vectors`.
