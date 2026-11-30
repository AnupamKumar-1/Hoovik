import { describe, it, expect } from "vitest";
import { withoutEmotion } from "./display.js";

const analysis = {
  summary: "S",
  decisions: [{ text: "d" }],
  insights: {
    dominant_emotion: "neutral",
    emotion_distribution: { none: 100 },
    emotional_moments: [{ emotion: "joy", text: "x", start: 1 }],
    speaker_stats: { Priya: { turns: 2, word_count: 10, dominant_emotion: "none" } },
    total_words: 10,
    top_topics: ["launch"],
  },
  provenance: { source: "on-device" },
};

describe("withoutEmotion", () => {
  it("removes every emotion field and keeps everything else", () => {
    const out = withoutEmotion(analysis);
    expect(out.insights.dominant_emotion).toBeUndefined();
    expect(out.insights.emotion_distribution).toEqual({});
    expect(out.insights.emotional_moments).toEqual([]);
    expect(out.insights.speaker_stats.Priya).toEqual({ turns: 2, word_count: 10 });
    expect(out.insights.total_words).toBe(10);
    expect(out.insights.top_topics).toEqual(["launch"]);
    expect(out.summary).toBe("S");
    expect(out.decisions).toEqual([{ text: "d" }]);
    expect(out.provenance).toEqual({ source: "on-device" });
  });

  it("does not change its input", () => {
    const before = JSON.stringify(analysis);
    withoutEmotion(analysis);
    expect(JSON.stringify(analysis)).toBe(before);
  });

  it("copes with missing speaker stats and odd entries", () => {
    expect(withoutEmotion({ insights: {} }).insights.speaker_stats).toEqual({});
    expect(withoutEmotion({ insights: { speaker_stats: { A: null } } }).insights.speaker_stats).toEqual({ A: {} });
  });

  it.each([[null], [undefined], ["x"], [{}], [{ insights: null }]])("returns %j unchanged", (v) => {
    expect(withoutEmotion(v)).toBe(v);
  });
});
