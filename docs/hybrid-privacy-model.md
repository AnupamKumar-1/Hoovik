# Privacy model

_Status: validation rules (Part 2), server-side confidential enforcement (Part 4, see `hybrid-part4-notes.md`) and the network witness / privacy receipt (Part 5, see `hybrid-part5-notes.md`) are written here. Redaction is not built yet and is not claimed._

## What grounding in the validator does and does not do
- An action-item owner is kept only if the name is a speaker, or appears as a whole word in the transcript. Generic words (team, someone, everyone, TBD, N/A...) are never accepted as owners.
- A deadline is kept only if its wording appears in the transcript.
- Ungrounded values become `null` and the item is kept; an issue code is recorded.

## Known limitations
- **Presence is not ownership.** Presence alone accepts a real speaker who does not own the task. When the transcript turns are supplied, each kept owner is also labelled `anchored` (a turn matching the task is spoken by them in first person, addresses or assigns them, or names them and they reply next) or `present` (the name exists but no turn about the task ties it to them); `strictOwners` drops `present`-only owners. A bare mention does not anchor. This is a token-overlap heuristic, and overall extraction accuracy is still measured in the benchmark, not enforced here.
- **Groups named in the transcript pass.** "Finance team" is kept if the transcript says it, even when the speaker was unsure.
- Substring grounding is crude and will occasionally drop a valid owner or deadline. That failure direction is deliberate for a privacy-first product.
- Deadlines are matched as written; "2026-12-02" is dropped if the transcript only says "Wednesday".

## Confidential transcripts (server-enforced)
- The server has no AI provider path any more (no Groq, no Nomic): summaries and Ask-this-meeting run in the browser. A transcript marked `confidential` is never offered a cloud run there: the policy gate refuses every cloud-capable mode for it, whatever the policy or consent. Summaries and questions about it run on the device only. This is enforced in the browser; the server stores the flag and the summary the browser saved.
- The transcript text is still stored on Hoovik's server. Confidential means no third-party AI provider, not no storage.
- Ask-this-meeting keeps its chat in this browser's IndexedDB and builds no search index. Data indexed on the server by the old pipeline (`ragchunks`, `ragsessions`, Redis `rag:*`) is not deleted automatically: see `docs/hybrid-rag-notes.md` for the clean-up commands.

## Privacy receipt (network witness)
- While a summary is generated, the page counts the outbound requests it makes and groups them by destination: this app, Firebase and App Check housekeeping, generative-AI services, other. The result is stored with the summary as `provenance.receipt` and shown under it.
- It is a **measurement taken inside the page, not a guarantee.** It cannot see requests made by the browser itself (for example Chrome downloading the on-device model), browser extensions, WebSocket connections or anything outside the page. The UI says so next to every receipt.
- Only host names and counts are kept: no URLs, query strings, request bodies, transcript text or speaker names.
- A local run with zero observed requests to AI services is reported as stayed on this device. Any AI request during a run that was expected to be local is reported as a failed check. A cloud result with no observed AI request is reported as inconclusive, never as local.
- The server stores the receipt as sent by the client and cannot verify it.

## Redaction before cloud calls
- Any run that can reach the cloud sends redacted text: emails, links, money amounts, phone numbers, ids and long numbers, speaker names and runs of two or more capitalised words become placeholders. The model sees only placeholders; they are restored in the result on this device, from a mapping that lives in memory for one run.
- Local-only runs are never redacted because nothing leaves the device. If redaction fails, the run is refused rather than sent unredacted.
- **Best effort, not anonymisation.** A lone name that is not a speaker, amounts written in words and indirectly identifying facts are not caught. See `hybrid-part6-notes.md`.
- A rule-based sensitivity estimate (low, medium, high) preselects local-only for high-sensitivity transcripts and warns before cloud is offered. It is a heuristic and can be wrong in both directions.
- Only counts of redacted items are stored (`provenance.redaction`).
