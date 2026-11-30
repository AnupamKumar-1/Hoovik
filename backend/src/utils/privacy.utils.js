// Transcript privacy setting. Pure helpers with no imports, so any service can use them
// (and tests that mock other modules are unaffected).
//
// "standard"     - the browser may offer a cloud run (Firebase AI Logic) after the person approves it.
// "confidential" - the browser never offers a cloud run for this transcript: summaries and questions run on
//                  the device only. The server has no AI provider path any more; it stores
//                  the transcript and the summary the browser saved, and keeps this flag for the browser to read.
//
// Documents created before this field existed have no `privacy` value and are treated as
// standard, which keeps their behaviour unchanged.

export const PRIVACY = Object.freeze({
    STANDARD: "standard",
    CONFIDENTIAL: "confidential",
});

export const PRIVACY_VALUES = Object.freeze(Object.values(PRIVACY));

export function isValidPrivacy(value) {
    return typeof value === "string" && PRIVACY_VALUES.includes(value);
}

/** Only an explicit "confidential" counts. Missing or unknown values behave as standard. */
export function isConfidential(doc) {
    return doc?.privacy === PRIVACY.CONFIDENTIAL;
}

/** Normalised value for API responses (lean documents bypass schema defaults). */
export function privacyOf(doc) {
    return isConfidential(doc) ? PRIVACY.CONFIDENTIAL : PRIVACY.STANDARD;
}

/** Returns a copy of the document with `privacy` always present. Null passes through. */
export function withPrivacy(doc) {
    if (!doc || typeof doc !== "object") return doc;
    return { ...doc, privacy: privacyOf(doc) };
}
