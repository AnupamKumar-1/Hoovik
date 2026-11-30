# Part 7 notes: evidence for decisions and action items (7a logic, 7b viewer)

Scope of 7a: the logic that checks each quote against the transcript and records where it was said, the prompt and schema change that asks for quotes, the wiring in the hybrid service, and the server-side whitelist so evidence survives a save. Click-to-jump, scroll, highlight and the keyboard and focus behaviour are Part 7b.

## What changed
- `ai/services/evidence.js` (new, pure): `buildEvidenceIndex`, `matchQuote`, `attachEvidence`, `isEvidence`, `summariseEvidence`.
- `ai/services/prompt.js`: the on-device and cloud schemas and the rules ask for a `quote` (nullable) on every decision and action item. New `carryQuotes` gives merged items the quote of the part they came from.
- `ai/services/hybrid.js`: after the placeholders are put back, every quote is checked against the transcript the person sees. `result.meta.evidence` holds counts only.
- `ai/services/prepare.js`: normalised segments carry `sourceIndex`, their position in the array that was passed in. Normalising twice gives the same answer, so redacted copies keep pointing at the original positions.
- `backend/src/utils/clientSummary.utils.js`: `evidence` is whitelisted on decisions and action items (see below). Without this the server would have stripped it on save.
- `vitest.config.js`: coverage threshold for `evidence.js`.

## How a quote is checked
Three tiers, tried in order, on a transcript normalised the same way the model input is:

| Tier | Accepts |
|---|---|
| `exact` | A verbatim passage (whitespace aside), inside one segment or across consecutive segments of one speaker |
| `normalised` | The same words ignoring case, punctuation and apostrophes |
| `fuzzy` | Almost the same words in the same order: at least 80% in order, at least 75% of the content words present, at least 6 words and 3 content words |

A quote that joins two speakers, or covers more than 6 segments, is not accepted. When the same quote occurs more than once, the occurrence nearest the part of the meeting the item is about wins (found from the item's own wording), then one said by the owner, then the tighter span, then the earliest. Models sometimes copy the `[m:ss] Name:` prefix or wrap the quote in quotation marks or ellipses; those are removed before searching.

## What is stored
Each decision and action item gets one `evidence` block:

- verified: `{ status: "verified", match, segment, span, start, end, speaker }`. `segment` is the position in the transcript the viewer was given (`sourceIndex`), `span` the number of segments covered, `start` and `end` seconds.
- unverified: `{ status: "unverified" }`. The model's quote is **removed**, so unchecked text is never shown as if it came from the meeting. The item, owner and deadline stay, and owners and deadlines are still grounded as before.

For a `fuzzy` match the stored `quote` is replaced by the transcript's own line (capped at 300 characters). For `exact` and `normalised` the model's wording is kept, because it is the transcript's wording.

The run records `QUOTE_UNVERIFIED` in `provenance.validationIssues` when any item could not be verified, and `EVIDENCE_FAILED` if the check itself failed (then the summary is delivered with no quotes at all). Old summaries have no `evidence` blocks and render exactly as before.

## Behaviour worth knowing
| Situation | What happens |
|---|---|
| Long meeting, several chunks | The merge prompt never contains quotes (they are transcript text). Merged items get the quote of the part they came from, matched on wording (at least half the words in common). Any quote the merge model wrote itself is ignored. |
| Cloud run with redaction | The model quotes redacted text. Placeholders are restored first, then the quote is checked against the original transcript. Restoring a short name ("Maria") gives the first spelling seen ("Maria Lopez"), so such a quote is usually a `fuzzy` match and shows the transcript's own line. |
| Model supplies its own `evidence` | Ignored. Evidence is built only by this code. |
| Server | Only the exact shape above is kept. A malformed block is dropped; the item is kept. No transcript text is stored in the block. |

## Known limits
- **Verified means "found in the transcript", not "proves the item".** A model can quote a real line that is beside the point, and the `fuzzy` tier is a similarity score. The 7b wording stays inside this.
- A very short quote can match by chance. Exact matches have no minimum length, so a two-word quote that really occurs will verify.
- Carrying a quote through a merge is a wording match. A reworded merged item can pick up a real quote from a similar item.
- Speaker labels are taken from the transcript as shown; a speaker who appears under two spellings is two speakers.
- The unverified rate is **not shown or exported anywhere yet**. `summariseEvidence(analysis)` computes it, and `result.meta.evidence` carries the counts for a run. Recording it per run for the benchmark is Part 11.
- No local-model measurement yet. Small models often paraphrase instead of quoting; see the manual check below.

## 7b: showing the line in the transcript

### What changed
- `ai/services/evidenceJump.js` (new, pure): `resolveEvidenceTarget(evidence, segments)` turns a stored evidence block into `{ first, last, start, speaker }`, positions in the transcript the viewer shows.
- `components/EvidenceLine.jsx` (new): the quote, the source line and the "Show in transcript" button under each decision and action item. Both cards use it.
- `pages/TranscriptViewer.jsx`: `SummaryPanel` takes optional `segments` and `onJumpToEvidence` and hands them to the cards. The viewer's handler clears the search and the speaker and emotion filters, switches to the Transcript tab, scrolls the line to the middle, highlights it for 2.5 seconds and moves keyboard focus onto it.
- `styles/`: the button's focus ring, the highlight, and `prefers-reduced-motion` (no smooth scroll, no fade).

### What the person sees
| Item | Shown |
|---|---|
| Verified (exact or normalised) | The quote, "Found in the transcript", the speaker, the time, and a "Show in transcript" button |
| Verified (fuzzy) | The transcript's own line, "Closest matching line", speaker, time, button |
| Unverified | "No matching line found in the transcript." No quote, no button |
| Old summary (no evidence block) | The quote exactly as before, nothing else |
| Public demo page | The source line as text; no button, because the demo has no transcript tab |

The wording claims only that the words occur in the transcript. It never says the line proves, confirms or supports the item.

### Behaviour worth knowing
- **The stored position is checked before it is used.** A summary can be opened against a transcript that has changed. The segment at the stored position must still have the stored speaker (case and spacing ignored, long labels matched by their stored prefix) and a start time within 1 second. If not, the transcript is searched for a line with that speaker and a start within 0.5 seconds. If none is found the button is not offered.
- **A quote over several turns** highlights every segment it covers: from the first, counting segments that have text, until `span` is reached or the speaker changes.
- **Only the group holding the line changes how it is drawn.** That group is rendered one line at a time (so each line can be found, focused and highlighted) and without the usual 800-character cut. Every other group, and the whole transcript when nothing was opened, renders exactly as before.
- **Focus:** the first highlighted line gets `tabindex="-1"` and focus, so a keyboard or screen-reader user lands on it. The highlight fades after 2.5 seconds; focus stays.
- **Same line twice:** clicking another item moves the highlight and scrolls again.

### Known limits
- Highlighting is by position and text, not by audio time; a transcript edited so that two lines swap places with the same speaker and nearly the same start time would resolve to the wrong one. Not expected for transcripts produced by the app.
- If the Transcript tab has not drawn the line by the time the effect runs (not seen in tests), nothing scrolls; the button can be used again.
- The jump is not available on the demo page by design.

### Tests (all automated, no Chrome needed)
- `evidenceJump.test.js`: real evidence from the golden transcript, quotes over two turns, empty segments between, speaker change, end of transcript, case and long labels, changed transcript, stored position past the end, line gone, no usable start times, malformed and unverified blocks, bad transcripts.
- `EvidenceLine.test.jsx`: each display state above, the button's label, keyboard use (Tab to it, Enter and Space), cards passing the jump through, no button without a handler.
- `TranscriptViewer.evidence.test.jsx`: through the real viewer: tab switch, scroll, highlight, focus, highlight timing, two-turn quotes, filters cleared, a second item, unverified and stale evidence, old summaries, the transcript unchanged when nothing was opened.

### Manual check (Chrome)
1. Open a saved meeting with a hybrid summary. Click "Show in transcript" on every decision and action item. Each should land on the line quoted, with a brief highlight.
2. Do it again with the keyboard only: Tab to a button, press Enter. Focus should be on the line in the transcript, with a visible ring.
3. Turn on "Reduce motion" in the operating system and repeat: no smooth scrolling.
4. Type a search and pick a speaker filter first, then jump: both clear.
5. Record how many items on real local output show a button against how many say "No matching line found". This is the verified rate the benchmark needs (Part 11).

## Tests
All automated, no Chrome needed:
- `evidence.test.js`: each tier, case and punctuation, apostrophes, a swapped word, invented quotes (including ones made of common words), short vague quotes, a copied line prefix, quotes spanning merged turns and the cases that must not (two speakers, too long), repeated phrases resolved by time and speaker, bad input, every labelled quote in every golden transcript, one enormous turn, and a 1,500-segment transcript.
- `hybrid.evidence.test.js` and `hybrid.evidenceFailure.test.js`: through the real service with a mocked SDK: evidence on a finished summary, an invented quote dropped, positions into the array as given (with empty and null segments), the model unable to supply evidence, the redaction round trip, merge carry-over and its fallbacks, and a failing check.
- `prompt.test.js`, `prepare.test.js`, `validator.test.js`: schemas and rules, `carryQuotes`, `sourceIndex`, quote typing and caps.
- Backend `clientSummary.utils.test.js`: the evidence whitelist, every malformed shape, caps, old summaries unchanged.

## Manual check (Chrome, on the machine used for the video)
1. Run the short, medium and long samples on the real on-device model. Open the summary and count the decisions and action items that show a quote (verified) and those that do not (unverified).
2. Record the counts per sample. If most local items are unverified, the model is paraphrasing; the fallback in the plan (a timestamp-range match, or finding the best-matching segment per item in code) is a decision to take after this measurement, not before.
3. Save a summary, reload the transcript, and check the quotes are still there (the server kept the evidence).
