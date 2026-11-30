# Part 8 notes: local emotion-versus-speech discrepancies (8a logic and wiring, 8b capture)

Scope of 8a: the rules that compare the emotion read from what was said with the live emotion readings captured in the browser, the wiring that fills `insights.discrepancies` and each speaker's `live_dominant_emotion` for a hybrid summary, and tests. No model is involved and nothing leaves the device. What the capture side saves (8b) is **not** changed here; see "Known gap" below.

## What changed
- `ai/services/discrepancy.js` (new, pure): `detectDiscrepancies`, `applyLiveSignals`, `matchSpeakers`, `resolveAlignment`, `dominantLive`, `THRESHOLDS`, `STATUS`.
- `ai/services/liveSignals.js` (new): `loadLiveSignals(meetingCode)` reads `emotions:<CODE>`, `emotionNames:<CODE>` and, when present, `emotionsAnchor:<CODE>` from this browser. Returns `null` for anything missing or malformed; never throws.
- `ai/services/hybrid.js`: `summarize({ live })`. After the summary is validated and the transcript is restored, the live readings are compared on this device. A failure here leaves the summary intact and adds the issue code `LIVE_SIGNALS_FAILED`.
- `hooks/useHybridSummary.js`, `components/HybridSummaryPane.jsx`, `pages/TranscriptViewer.jsx`: `live` is passed through. The public demo page passes nothing, so it is unchanged.
- Output goes into the existing `insights.discrepancies` shape (`participant, at_sec, said, nlp_emotion, live_emotion, modality?, note`), so the summary panel, the home page and the server whitelist work without edits. Checked against the real server sanitizer.

## The rules
A moment is reported only when all of these hold, because a false alarm costs more trust than a miss:

| Rule | Default |
|---|---|
| Speaker matched to a participant by name, exact first, then prefix. A label that fits two people, or two labels that fit one person, stay unmatched | prefix needs 3+ letters |
| Segment has enough text and time | 4+ words, 1+ second |
| Speech emotion is clearly positive or clearly negative | neutral and surprise never count |
| Live emotion is the opposite direction (positive against negative) | negative against another negative never counts |
| Live readings inside the segment window, anomaly-flagged ones dropped | window is the segment's own start to end |
| Enough confident readings | 3+ readings at 0.6+ |
| One live emotion clearly wins | 60%+ of the confident weight |
| Confident readings are most of what was captured | 50%+ |
| Repeats of the same mismatch within 20 seconds count once | strongest kept |
| Cap per meeting | 10, shown in time order |

Neutral speech against a negative face is deliberately **not** reported: it is the most common false alarm.

## Wording
The note says that two automated signals differ and that this is not a conclusion about how the person felt. The card text in the panel is unchanged ("speech read as X but live capture showed Y").

## Clocks
Live readings are stamped with `Date.now()`. Transcript time is seconds from the start of the recording. They only line up if the caller says which instant is transcript time zero (`anchorMs`).
- With `anchorMs`: used.
- Without it and with small timestamps (under 1e11): treated as milliseconds from the start.
- Without it and with epoch timestamps: **nothing is reported** and the result status is `no-anchor`. The code does not guess.

## Privacy
- Live readings and participant names are never put in a prompt, never redacted or sent, and not stored in the receipt or provenance (tests scan the prompts of a local and a cloud run for a canary).
- Discrepancy text is taken from the original transcript on this device, after placeholders are restored.
- `stats` returned by the detector are counts only.

## 8b: what the capture side now saves (host browser, when the host ends the meeting)
The three gaps found in 8a are handled on the capture side. Nothing leaves the browser and the cloud summary's inputs are unchanged.

| Key in localStorage | Content | Written by |
|---|---|---|
| `emotionsHistory:<CODE>` | whole-meeting live readings, one per person per second, at most 3,600 per person (one hour), at most 50 people | `useEmotionSocket` collects, `endMeeting` saves |
| `emotionsAnchors:<CODE>` | `{ personKey: epochMs }`, when each person's recording started | `useRecording` stamps, `endMeeting` saves |
| `emotions:<CODE>`, `emotionNames:<CODE>` | unchanged (last 20 readings, names) | `endMeeting`, as before |

- **Why a separate key for the history.** `TranscriptViewer` posts `emotions:<CODE>` to the server for the Groq summary, and the Groq prompt builder is not touched. A whole-meeting history in that key would make that request much larger. `loadLiveSignals` prefers `emotionsHistory` and falls back to `emotions`.
- **Down-sampling.** The emotion stream runs at several readings per second. Within each one-second slot the strongest clean reading is kept, and an anomaly-flagged reading never replaces a clean one. Past the cap the oldest are dropped.
- **Kept after someone leaves.** The overlay state is emptied when a person leaves; the history is a separate store and is not.
- **One anchor per person, not one per meeting.** Each recorder starts when that person's audio does (remote people join later), and the transcript service sorts segments by each file's own seconds without shifting them. So a person's time zero is the start of that person's recording. `useRecording` stamps `startedAtMs` on the first start and keeps it across restarts of the same recorder. `collectAnchors` keys it the same way the live readings are keyed (user id when there is one, otherwise the stream id). `detectDiscrepancies` accepts `live.anchors`; a person without an anchor, and with no shared `anchorMs` to fall back on, is skipped.
- **Storage full.** `persistLiveHistory` thins the history (every second reading) and retries up to three times, then gives up quietly. Anchors are written first because they are small.

### Known limits of 8b
- If a recorder is stopped and its entry removed (for example the host's local recorder when transcription is switched off and on), the new recording gets a new start time and the earlier audio is no longer lined up. Not seen in tests; check in Chrome.
- A restart of the same recorder keeps the first start, but real time passes while no audio is recorded, so later moments in that person's file can sit slightly off. The strict thresholds make a misaligned window more likely to report nothing than to report something wrong.
- Meetings finished before this change have no history or anchors and still report `no-anchor`.
- The history and anchors are written only by the host's browser, only when the host ends the meeting. Closing the tab without ending the meeting writes nothing.
- The existing Groq prompt builder still compares epoch seconds with segment seconds (see 3 above). Not changed here.

## Also different from the Groq builder
- Names are compared with letters and digits from any script, accents removed. The old rule kept only `a-z0-9`, so a name written in Devanagari, for example, normalised to nothing.
- Ambiguous name matches are refused instead of taking the first hit.

## Tests
- `liveHistory.test.js`, `discrepancy.anchors.test.js`, `useEmotionSocket.history.test.jsx`, `useRecording.start.test.jsx` and additions to `liveSignals.test.js` (8b): down-sampling and bounds, anchors, quota handling, per-person alignment, the loader's preference order, history surviving the overlay limit, first-start stamping. Mutation-checked: ignoring per-person anchors, or not preserving the first start, each fails tests.
- `discrepancy.test.js`: name matching (exact, prefix, collisions, scripts), alignment, statuses, windows and edges, each threshold both ways, determinism under shuffled input, no input mutation, garbage tolerance, panel shape, server length limits, cautious wording, a 40,000-reading performance guard. Mutation-checked: removing the anomaly filter, the valence rule, the confidence floor or the ambiguity rule each fails tests.
- `liveSignals.test.js`, `hybrid.live.test.js`, `TranscriptViewer.live.test.jsx`, additions to `useHybridSummary.test.jsx`: loader, wiring, failure isolation, prompts free of live data, nothing sent by the viewer.

## Manual checks still owed (Chrome)
- Real meeting, two browsers (host plus one guest who joins a minute or two after the host). Both people talk for a few minutes, the guest deliberately smiling while saying something negative at least once. End the meeting as host, then in DevTools > Application > Local Storage check that `emotionsHistory:<CODE>` has readings spread across the whole meeting for each person (not just the last 20) and that `emotionsAnchors:<CODE>` has a different start time for each person, the guest's about as much later as they joined.
- Open the saved transcript, run the local summary, and review each flagged moment against the recording. Tune `THRESHOLDS` only after this.
- Check the size of `emotionsHistory:<CODE>` for a long meeting; note it in this file.
- Confirm the Groq deep analysis button still works and its request is no larger than before.
