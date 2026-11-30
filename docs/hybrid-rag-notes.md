# On-device RAG, step 3: wiring the UI and retiring the backend RAG stack

> **Superseded in part.** Where this note says the meeting is indexed with a small embedding model and retrieved by cosine and MMR, passages are now chosen by the model; see [`hybrid-rag-step3-notes.md`](hybrid-rag-step3-notes.md). The backend removal and clean-up commands here are still accurate.

Scope of this step: "Ask your transcripts" (the panel on the home page) now answers on the device through the step 2 service. The server RAG stack is deleted. After this step Hoovik's server calls no AI provider at all: there is no `GROQ_API_KEY` and no `NOMIC_API_KEY` anywhere in the app.

Status labels: **tested in sandbox** means an automated test covers it. **Needs Chrome** means it has not been run in a real browser or against a real server.

## What changed
- **Panel.** `components/AskMeetingPanel.jsx` replaces the old `RagPanel` in `pages/home.jsx`. Meeting picker as before. New: a collapsible "Where answers are made" policy selector (same `PrivacySelector` and `policyChoice` rules as summaries, default "Local, ask before cloud", a highly sensitive meeting preselects "Local only"), progress text for searching, indexing, model download and writing, verified quotes with speaker and time under each answer, a "Made on this device" / "Made in the cloud" badge, and the privacy receipt of the last answer. *Tested in sandbox.*
- **Hook.** `hooks/useAskMeeting.js` (state machine in `ai/services/askMachine.js`) replaces `hooks/useRag.js`. `approveCloud()` is the only way `cloudConsent` becomes `true`, and only while consent is being asked for; a second ask while one runs is ignored; switching meetings drops late results. *Tested in sandbox.*
- **Consent preview.** `ragHybrid.previewCloud()` retrieves locally (no model call) and returns the redacted question, earlier turns and passages next to the originals, in the shape `RedactionPreview` already shows. The consent dialog (`ConsentDialog`, now with optional `title` and `reasons` props, defaults unchanged) says "Send this question to the cloud?" and offers "Send this once". If the preview cannot be built, only "Keep on this device" is offered. *Tested in sandbox.*
- **Backend removed.** `routes/rag.routes.js`, `controllers/rag.controller.js`, `services/rag.service.js` (including the BullMQ worker and the Nomic and Groq calls), `models/ragChunk.model.js`, `models/ragSession.model.js`, their unit tests, the `/api/v1/rag` mount in `app.js`, the `bullmq` dependency, `GROQ_API_KEY` and `NOMIC_API_KEY` in `.env.example`, and the `RAG_*` settings in the docs. A request to any `/api/v1/rag/*` path now gets the generic `404`. `tests/unit/noServerAi.test.js` and `ai/services/noServerRag.test.js` fail if any of this comes back. *Tested in sandbox.*
- **Docs.** `README.md`, `docs/backend.md`, `docs/CONTRIBUTING.md` and `docs/hybrid-privacy-model.md` no longer describe the Nomic, Groq, BullMQ pipeline. Older notes (`hybrid-part4-notes.md`, `hybrid-part10-notes.md`) are historical records and were left as written.

## How a question runs now
1. Click "Ask". The hook calls `getRagHybridService().ask(...)` with the meeting's own `metadata.segments`, the policy and the meeting's privacy setting.
2. The service (step 2) checks the policy, indexes the meeting in this browser the first time (small embedding model, vectors in IndexedDB), retrieves the best passages (cosine, then MMR), and answers with Firebase AI Logic. Every quote is checked against the transcript before it is shown.
3. "Local, ask before cloud": the device runs first. If it cannot, the dialog appears with the redacted preview. Approving runs one cloud request; declining sends nothing.
4. The question and answer are saved to this browser's chat history (IndexedDB, 24 hours after the last message), and the panel reloads the chat from there.

No request in this path goes to the Hoovik server. The first question in a browser downloads the search model (about 23 MB) and, if Chrome needs it, the on-device model. The privacy receipt covers both.

## Decision point: confidential meetings (please confirm or change)
Before, a confidential meeting could not be asked about at all, because indexing sent transcript text to Nomic and Groq. That reason is gone: with the policy gate, a confidential meeting never reaches a cloud-capable mode, so its questions can only run on the device. I did **not** assume you want this, but the step 2 service already allowed it, so the panel allows it too, and the selector shows only "Local only" for such a meeting.

To keep the old behaviour, set `ALLOW_CONFIDENTIAL_ASK = false` at the top of `components/AskMeetingPanel.jsx`. The panel then shows "Ask-this-meeting is turned off for confidential meetings" and offers no input. Note that the confidential rule is now enforced in the browser; the server stores the flag but no longer refuses anything, because it has nothing left to refuse.

## What behaves differently
| Before | Now |
|---|---|
| Passages and question sent to Nomic (embeddings) and Groq (answer) from the server | Search and chat stay in the browser; the answer comes from the on-device model, or from Gemini with approval and after redaction |
| Chat history in MongoDB (`RagSession`), per user, shared across devices | IndexedDB in this browser only. A chat made on one device is not on another. Clearing site data removes it |
| Index built on the server, shared across devices | Built in each browser the first time you ask (a few seconds to a minute; the model download is once per browser) |
| Streaming answer | The answer appears when it is complete |
| Answers could not be checked | Every shown quote is verified against the transcript; an answer with no verifiable quote is withheld as "Not found in this meeting." |
| Saved summary text was searched too | **Not yet.** The panel does not pass the summary as extra passages. `ask()` supports it (`extras`); say if you want it, knowing that answers resting only on summary text are withheld because they cannot be quoted |
| Server rate limits (20 questions per hour) | No server limit. Cloud use is bounded by Firebase quotas and App Check |

## Old data on the server (not deleted automatically)
The server no longer reads or writes these, but they still hold transcript text and embeddings. Delete them yourself once you are sure you do not need them:
- MongoDB: `db.ragchunks.drop()` and `db.ragsessions.drop()` (the collections behind the two removed models). If you created an Atlas vector search index named `vector_index` on `ragchunks`, it goes with the collection.
- Redis: keys starting with `rag:` (cached embeddings, index status and checksums, rate-limit counters). They expire on their own; to remove them now, scan for `rag:*` and delete.
- BullMQ queue `transcriptIndexing`: keys starting with `bull:transcriptIndexing:`.

## Not covered by sandbox tests (needs Chrome)
- The real embedding model and the real on-device model answering real questions on real meetings, and how often quotes are copied exactly. `minTopScore` (0.2) and `minPassageScore` (0.1) are still untuned (step 2 notes).
- The panel in a real browser: layout of the new controls, the details/selector, the dialog focus behaviour, scrolling.
- The first-run experience: model download progress, and what a person without Chrome built-in AI sees.
- The receipt against the Network tab for a question (local, cloud-approved, offline).
- The full regression smoke (join, WebRTC, Socket.IO, emotion overlay, transcript, summary, history).

## Manual checks (Chrome, Firebase configured)
1. Home, "Ask your transcripts", pick a meeting, ask a question with "Local only". Network tab: no request to the Hoovik server for the answer, no request to a generative-AI host; the first question shows the search model download once. Receipt says it stayed on this device.
2. Ask a second question: no model download. Reload the page, reopen the meeting: the chat is still there.
3. Ask something the meeting never covered: "Not found in this meeting."
4. In a profile without the on-device model, default policy: the dialog appears with the redacted preview; "Keep on this device" sends nothing; "Send this once" gives a cloud answer labelled as cloud, and the receipt agrees with the Network tab.
5. Confidential meeting: only "Local only" can be chosen, and no cloud dialog can appear.
6. `curl -i <server>/api/v1/rag/<id>/index` returns 404.
7. Search the Network tab for `nomic` and `groq` during all of the above: nothing.
8. Ask ten questions of varying difficulty and record wrong, invented or wrongly withheld answers. That rate is the go/no-go number from Part 9 of the plan.
