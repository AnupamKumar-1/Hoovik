// Sample transcripts for the public demo page. They are the synthetic golden transcripts, so nothing
// here is real meeting data. Only text and timings are exposed; the hand-labelled expectations stay in
// the test data and never reach the page.

import { shortMeeting, mediumMeeting, longMeeting, piiMeeting, unstatedMeeting, giantTurnMeeting } from "../golden/index.js";

const chars = (segments) => segments.reduce((n, s) => n + s.text.length, 0);

const DEFS = [
  { source: shortMeeting, label: "Founders sync", tag: "Quick start", tone: "good", blurb: "Short meeting with clear decisions and owners. A good first run." },
  { source: mediumMeeting, label: "Agenda meeting (12 topics)", tag: "Analysed in parts", tone: "info", blurb: "Long enough to be analysed in parts." },
  { source: piiMeeting, label: "Contract call with personal details", tag: "Redaction preview", tone: "warn", blurb: "Contains emails, phone numbers and IDs, so you can see the redaction preview before anything is sent." },
  { source: unstatedMeeting, label: "Vague follow-ups", tag: "Owners not stated", tone: "info", blurb: "Nobody is given a task. Owners and deadlines should read “not stated”." },
  { source: giantTurnMeeting, label: "One very long turn", tag: "Long turn", tone: "info", blurb: "A single speaker talks for a long time." },
  { source: longMeeting, label: "Very long meeting (40 topics)", tag: "Too long for the device", tone: "warn", blurb: "Too long for the on-device model. Shows the “too long” state." },
];

export const SAMPLES = Object.freeze(
  DEFS.map(({ source, label, blurb, tag, tone }) =>
    Object.freeze({ id: source.id, label, blurb, tag, tone, segments: source.segments, charCount: chars(source.segments) })
  )
);

export const sampleById = (id) => SAMPLES.find((s) => s.id === id) ?? null;
export const DEFAULT_SAMPLE_ID = shortMeeting.id;
