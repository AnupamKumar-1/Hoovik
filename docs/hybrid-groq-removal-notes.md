# Groq removal, step 1: summaries

Scope of this step: the AI **summary** no longer has any Groq path. Firebase AI Logic is the only way Hoovik makes a summary. RAG answers ("Ask this meeting") still use Groq and are replaced in step 2; `GROQ_API_KEY` stays in `backend/.env.example` until then.

Status labels: **tested in sandbox** means an automated test covers it. **Needs Chrome / running app** means it has not been exercised in a real browser or against a real server.

## What changed
- **Backend.** `POST /api/v1/transcripts/:id/summary` is gone, with `generateAiSummaryService`, the Groq prompt builder, the Groq key and URL, the 2-per-2-hours Groq limiter (`AI_SUMMARY_RATE_LIMIT_*`) and the Groq-specific confidential refusal message. `PATCH /transcripts/:id/summary` (save a browser-made summary) and `PATCH /transcripts/:id/privacy` are unchanged. A request to the removed route now gets 404. *Tested in sandbox.*
- **Viewer.** The "Generate AI Summary" button, the Groq tab pill, the Groq spinner and the "Cloud deep analysis (Groq)" button are gone. The summary tab has one way to make a summary: the Firebase AI Logic flow (privacy selector, consent dialog, receipt, badge). *Tested in sandbox.*
- **No fallback.** If the Firebase variables are missing, the tab says "AI summaries are not set up on this deployment." and offers no button. Nothing is sent anywhere. Summaries already saved with a meeting still show. *Tested in sandbox.*
- **Older summaries.** A summary saved before provenance was recorded shows the badge "Earlier summary (source not recorded)". The badge no longer names a provider because the stored record does not say which one produced it.
- **Network witness.** `api.groq.com` and `api.openai.com` stay in the AI host list on purpose: a request to either would still be counted as an AI request and flagged in the receipt. Hoovik makes no such request.

## What did not change
- Saving a finished summary, the confidential rules for RAG, the privacy toggle, evidence links, discrepancy cards and the demo page behave as before.
- Confidential meetings: the hybrid service already refuses every cloud-capable mode for them, so the only way to summarise one is "Local only", exactly as before.

## Behaviour differences to know about
| Before | Now |
|---|---|
| Summary made by a Groq model on the server, in any browser | Made in the browser. In Chrome with built-in AI it runs on the device. Elsewhere, or when the device model is missing, the default policy ("Local, ask before cloud") asks before sending a redacted transcript to Google Gemini; "Cloud" sends without asking. |
| Discrepancies found by the Groq model from live emotion data | Found by local rules (Part 8) from the same live readings kept in this browser. Nothing is sent to a model. Same limit as before: the readings only exist in the browser that was in the meeting. |
| Server limit of 2 summaries per 2 hours per user | No server limit on making summaries (the server is not involved). Saving is limited to `CLIENT_SUMMARY_RATE_LIMIT_MAX` per hour (default 30). Cloud usage is bounded by Firebase quotas and App Check, which must be configured on the Firebase project. |
| Summary text quality from `llama-3.1-8b-instant` | Different models (on-device Gemma or `gemini-3.5-flash-lite`). Quality has not been compared here; Part 11 measures it. |

## Manual checks (Chrome and a running app)
1. Build without Firebase variables, open a meeting's AI Summary tab: the not-set-up notice, no button, no network request when the tab opens (DevTools Network).
2. With Firebase variables, "Local only" on a Chrome profile with the model: summary badge says it ran on this device, one `PATCH .../summary` is the only call to the app's server.
3. Same meeting in Safari or Firefox, default policy: the consent dialog appears; approving gives a summary labelled as cloud; declining sends nothing.
4. `POST /api/v1/transcripts/<id>/summary` with curl returns 404.
5. Open a meeting that has an old summary: it shows with the "Earlier summary" badge, and its decisions and action items sections are absent.
6. Search the Network tab for `groq.com` during all of the above: nothing.

## Next: step 2, RAG answers
`ragQueryService` still sends the retrieved passages to Groq and streams the answer back. Firebase AI Logic runs in the browser, so the answer step has to move there: the server keeps embedding, retrieval and the confidential check and returns the passages; the browser asks the model, under the same policy, consent and receipt rules; the finished turn is saved to the chat session. `GROQ_API_KEY` is then removed everywhere.
