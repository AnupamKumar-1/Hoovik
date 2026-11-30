import { describe, it, expect } from "vitest";
import { SAMPLES, sampleById, DEFAULT_SAMPLE_ID } from "./samples.js";
import { GOLDEN } from "../golden/index.js";
import { prepareTranscript } from "../services/prepare.js";

describe("demo samples", () => {
  it("offers every golden transcript exactly once, each with a label and a blurb", () => {
    expect(SAMPLES.map((s) => s.id).sort()).toEqual(GOLDEN.map((g) => g.id).sort());
    for (const s of SAMPLES) {
      expect(s.label.length).toBeGreaterThan(3);
      expect(s.blurb.length).toBeGreaterThan(10);
      expect(s.tag.length).toBeGreaterThan(3);
      expect(["good", "info", "warn"]).toContain(s.tone);
    }
  });

  it("exposes text and timings only: no hand-labelled expectations reach the page", () => {
    for (const s of SAMPLES) {
      expect(Object.keys(s).sort()).toEqual(["blurb", "charCount", "id", "label", "segments", "tag", "tone"]);
      expect(JSON.stringify(s)).not.toContain("piiCanaries");
    }
  });

  it("segments have the shape the transcript service produces and the service accepts them", () => {
    for (const s of SAMPLES) {
      for (const seg of s.segments) {
        expect(seg).toEqual(expect.objectContaining({ start: expect.any(Number), end: expect.any(Number), speaker: expect.any(String), text: expect.any(String) }));
      }
      expect(() => prepareTranscript(s.segments)).not.toThrow();
    }
  });

  it("charCount matches the text", () => {
    for (const s of SAMPLES) expect(s.charCount).toBe(s.segments.reduce((n, x) => n + x.text.length, 0));
  });

  it("looks a sample up by id, and the default exists", () => {
    expect(sampleById(DEFAULT_SAMPLE_ID)).not.toBeNull();
    expect(sampleById("nope")).toBeNull();
  });

  it("the sample list cannot be changed by the page", () => {
    expect(Object.isFrozen(SAMPLES)).toBe(true);
    expect(Object.isFrozen(SAMPLES[0])).toBe(true);
  });
});
