# Part 10a notes: summary UI in the transcript viewer

Scope of this step: the hybrid summary flow inside the existing transcript viewer. The public demo page, sample picker, metrics table and CSV export are the next step (10b).

## What changed
- `TranscriptViewer.jsx`: surgical edits only. New sections render inside the existing summary tab; the transcript tab is untouched.
- `home.jsx`: a `onPrivacyChanged` handler keeps the list and the open viewer in step with the server.
- New components, one per file: `HybridSummaryPane` (the flow), `PrivacySelector`, `ConsentDialog` (hosts `RedactionPreview`), `ModelProgress`, `ConfidentialToggle`, `ProvenanceBadge`, `DecisionsCard`, `ActionItemsCard`.
- New helpers: `ai/services/policyChoice.js` (which policy is preselected or allowed), `ai/services/summaryApi.js` (save a summary, change privacy; same auth headers as the Groq request).
- `styles/hybrid-ui.css`, prefix `hu-`.

## Behaviour
| Situation | What the person sees |
|---|---|
| No `VITE_FIREBASE_*` variables | _Superseded by `hybrid-groq-removal-notes.md`._ The tab says AI summaries are not set up on this deployment. Summaries already saved still show. There is no Groq or other fallback. |
| Firebase configured | Confidential toggle, policy selector and "Generate summary". (The "Cloud deep analysis (Groq)" button this row used to mention was removed; see `hybrid-groq-removal-notes.md`.) |
| Default policy | "Local, ask before cloud". A transcript scored high-sensitivity preselects "Local only" unless the person has already picked a policy. |
| Confidential meeting | Only "Local only" can be chosen. Groq is disabled with a reason. |
| Local unavailable under ask-before-cloud | Consent dialog with the redaction preview. Focus starts on "Keep on this device". "Send this once" runs a separate cloud call. If no redacted preview can be built, no send action is offered. |
| Finished summary | Shown at once with a source badge, then saved with `PATCH /transcripts/:id/summary`. A failed save never hides the summary and says it is not saved. |
| Older saved summary | Renders as before, with the badge "Earlier summary (source not recorded)". |

## Not in this step
- Evidence quotes are shown when present, but there is no click-to-jump yet: the evidence matcher (Part 7) is not on this branch.
- Discrepancy cards already render from `insights.discrepancies`; nothing local fills them until Part 8.
- The "enable on-device AI" hint names `chrome://flags/#gemma4-for-built-in-ai` as recorded in `hybrid-part1-findings.md`. Check the wording against the Chrome you demo on.

## Known limits
- Privacy setting comes from the transcript record. A stale cached list that predates the `privacy` field is read as "standard"; the server still enforces confidential for Groq and RAG.
- Progress shows a percentage only when the browser reports one (Part 1 saw none). Otherwise it says it is getting ready.

## Manual checks (Chrome)
1. Local only on a profile without the model: failure message and hint, receipt shows no AI requests.
2. Ask before cloud on the same profile: dialog, read the preview, decline (nothing sent), then approve (summary labelled cloud).
3. Confidential on, then Groq and the cloud policies are off; the summary still saves.
4. Tab through the consent dialog; Escape declines and leaves the viewer open.
5. Narrow window (about 400px): selector and dialog remain usable.

---

# Part 10b notes: public demo page

Scope of this step: a page anyone can open at `/demo` without signing in, with a sample picker, a paste box, the same summary flow as the transcript viewer, a live metrics table with CSV export, and a note on turning on the on-device model. Race view and benchmark are Part 11.

## What changed
- `pages/Demo.jsx`, route `/demo` in `App.jsx`, outside the login guard. A "Live demo" link on the landing page.
- `components/TranscriptSource.jsx` (sample picker and paste box), `components/MetricsTable.jsx` (live table, Download CSV, Clear).
- `ai/demo/samples.js` (the synthetic golden transcripts, text and timings only), `ai/demo/pasteParser.js` (pasted text to segments), `ai/demo/display.js` (hides emotion fields for pasted text), `ai/demo/metricsCsv.js`.
- `styles/demo.css`, prefix `dm-`.
- `TranscriptViewer.jsx`: `SummaryPanel` is now exported so the demo shows the exact same summary; the speaker card hides its emotion label when a speaker has none.
- `HybridSummaryPane.jsx`: optional `onBusyChange` (the demo locks the picker while a run is in progress or waiting for consent) and optional `storedOnServer={false}`. Defaults keep the viewer unchanged.
- `ConfidentialToggle.jsx`: with `storedOnServer={false}` the description says the demo does not save the transcript or summary, instead of saying it is stored on Hoovik's server.
- `AuthContext.jsx`: a rejected (stale) login token no longer redirects a visitor away from `/demo`. Before this, anyone with an expired token in their browser was sent to `/auth` from the public page (reproduced by a test first). Protected pages behave as before.

## Behaviour
| Situation | What the person sees |
|---|---|
| No `VITE_FIREBASE_*` variables | A notice that analysis is not set up on this deployment. Samples, the transcript preview and the metrics table still work. No run controls. |
| Firebase configured | The same selector, confidential switch, consent dialog, receipt and badge as the viewer, with the same default policy. |
| Sample chosen or text pasted | The summary and the pane reset; nothing from the previous transcript survives. |
| Run in progress, or consent dialog open | Samples, the paste box and its button are disabled. |
| Pasted text | Segments are marked as having no emotion data. Mood, emotion breakdown, notable moments and per-speaker emotion are not shown, because nothing measured them. Text with no `Name:` labels is attributed to "Speaker" and the page says so. |
| Confidential switch | Local to the page; locks the policy to "Local only". Nothing is sent to a server. |
| Summary finished | Shown on the page only. Nothing is saved. |
| Run metrics | One row per run in this tab, from the metrics-only telemetry store. Download CSV writes the same rows. |

## Paste format
One turn per line as `Name: text`. An optional leading `[mm:ss]`, `mm:ss` or `h:mm:ss` timestamp is used for timing only when every turn has one and they never go backwards; otherwise timing is estimated from word count. A line without a name continues the previous turn. A blank line ends a turn. Limit: 120,000 characters.

## Tests
All automated, no Chrome needed: parser, samples, display helper and CSV (including a transcript canary that must not appear in the file and spreadsheet formula defusing), the table, the picker and paste box, the page in each state, and the route (loads without a token, stale-token case, protected routes still guarded, landing link both ways). Coverage thresholds for every new file are in `vitest.config.js`.

## Known limits
- Telemetry rows do not say which sample or paste a run used, only its size, so compare runs by input characters. Adding a label means widening the telemetry whitelist; not done.
- The mood chip and emotion cards for the **samples** come from the labels written into the synthetic transcripts. They are not model output.
- With a token present, the app's own auth provider still asks the server who you are when any page loads, `/demo` included. The demo adds no request of its own.
- The static host must serve `index.html` for `/demo`, the same way it does for `/home`. Check this on the deployed build (Part 12).
- Not checked in a real browser from this environment. See the list below.

## Manual checks (Chrome, then a non-Chrome browser)
1. Open `/demo` in a private window with no login: page loads, no redirect to `/auth`.
2. Sign in once in a normal window, let the token expire or edit it to junk in local storage, reload `/demo`: you stay on the page.
3. Founders sync, "Local only", on a profile with the model: summary badge says it ran on this device; receipt shows no AI requests; one row appears in the table with a time and "Stayed on device".
4. Same sample, "Local, ask before cloud", on a profile without the model: consent dialog with the redaction preview; decline sends nothing; approve labels the result as cloud.
5. "Contract call with personal details": "Local only" is preselected and says why; open the preview and look for anything sensitive that slipped through.
6. "Very long meeting": the too-long state, and under "ask before cloud" the consent dialog.
7. Paste three lines with names, then paste text with no names: speakers and the note are right, and no mood appears.
8. Run two or three times, Download CSV, open it: columns match the table, no transcript text anywhere in the file.
9. During a run, try to change sample or paste: both are locked.
10. Narrow window (about 400px) and keyboard only: table scrolls sideways inside its own box, every control reachable, focus visible.
11. Safari or Firefox: with Firebase configured, "Local only" explains that on-device analysis is not available; nothing is sent.
