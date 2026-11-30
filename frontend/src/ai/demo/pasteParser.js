// Turns text pasted into the demo page into transcript segments. Pure logic, no network, nothing stored.
//
// Accepted shapes (mix freely):
//   "Priya: Let's ship on Friday."
//   "[00:12] Priya: Let's ship on Friday."     (optional mm:ss or h:mm:ss timestamp)
// A line without a speaker continues the previous turn. Text with no speaker labels at all is split into
// turns at blank lines and attributed to "Speaker". Pasted text carries no emotion readings, so every
// segment is marked unreadable ("none"), and the page does not show mood for it.

export const PASTE_LIMITS = Object.freeze({ maxChars: 120000, maxSpeakerChars: 40, maxSpeakerWords: 4 });
export const PASTE_ERRORS = Object.freeze({ EMPTY: "EMPTY", TOO_LARGE: "TOO_LARGE", NOT_TEXT: "NOT_TEXT" });

const WORDS_PER_SEC = 2.5;
const GAP_SEC = 0.6;
const LABELLED = /^\s*(?:[[(]?(\d{1,2}(?::\d{2}){1,2})[\])]?\s+)?([^\s:][^:]*?)\s*:\s*(.*)$/;

const MESSAGES = {
  EMPTY: "Paste some transcript text first.",
  TOO_LARGE: "That is too much text for the demo. Paste a shorter transcript.",
  NOT_TEXT: "Paste transcript text.",
};
const fail = (code) => ({ ok: false, code, message: MESSAGES[code] });

const wordCount = (s) => s.split(/\s+/).filter(Boolean).length;
const looksLikeSpeaker = (s) => s.length <= PASTE_LIMITS.maxSpeakerChars && wordCount(s) <= PASTE_LIMITS.maxSpeakerWords && !/[?!]/.test(s);

function toSeconds(stamp) {
  const parts = stamp.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function parseTurns(lines) {
  const turns = [];
  let anyLabel = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (turns.length) turns[turns.length - 1].open = false;
      continue;
    }
    const m = LABELLED.exec(line);
    if (m && looksLikeSpeaker(m[2]) && m[3].trim()) {
      anyLabel = true;
      turns.push({ ts: m[1] ? toSeconds(m[1]) : null, speaker: m[2].trim(), text: m[3].trim(), open: true });
      continue;
    }
    const prev = turns[turns.length - 1];
    if (prev && prev.open) prev.text = `${prev.text} ${line}`;
    else turns.push({ ts: null, speaker: "Speaker", text: line, open: true });
  }
  return { turns, anyLabel };
}

/** Returns { ok: true, segments, speakers, charCount, labelled } or { ok: false, code, message }. */
export function parseTranscript(input, { maxChars = PASTE_LIMITS.maxChars } = {}) {
  if (typeof input !== "string") return fail(PASTE_ERRORS.NOT_TEXT);
  if (!input.trim()) return fail(PASTE_ERRORS.EMPTY);
  if (input.length > maxChars) return fail(PASTE_ERRORS.TOO_LARGE);

  const { turns, anyLabel } = parseTurns(input.replace(/\r\n?/g, "\n").split("\n"));
  if (!turns.length) return fail(PASTE_ERRORS.EMPTY);

  // Unlabelled text: a blank line ends a turn (handled above), and every turn is "Speaker".
  const stamped = turns.every((t) => t.ts !== null) && turns.every((t, i) => i === 0 || t.ts >= turns[i - 1].ts);
  let clock = 0;
  const segments = turns.map((t, i) => {
    const dur = Math.max(1, Math.round((wordCount(t.text) / WORDS_PER_SEC) * 10) / 10);
    const start = stamped ? t.ts : Math.round(clock * 10) / 10;
    const nextStart = stamped && i + 1 < turns.length ? turns[i + 1].ts : null;
    const end = nextStart !== null ? Math.max(start, nextStart) : Math.round((start + dur) * 10) / 10;
    clock += dur + GAP_SEC;
    return { start, end, speaker: t.speaker, text: t.text, emotion: "none", emoji: "" };
  });

  return {
    ok: true,
    segments,
    speakers: [...new Set(segments.map((s) => s.speaker))],
    charCount: segments.reduce((n, s) => n + s.text.length, 0),
    labelled: anyLabel,
  };
}
