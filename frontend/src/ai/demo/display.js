// Display helper for the demo page.
// Pasted text has no emotion readings (the parser marks segments "none"), so mood and emotion cards
// would be invented numbers. This removes them from the analysis before it is shown. Everything else
// is left exactly as the service produced it.

export function withoutEmotion(analysis) {
  if (!analysis || typeof analysis !== "object" || !analysis.insights || typeof analysis.insights !== "object") return analysis;
  const { dominant_emotion, emotion_distribution, emotional_moments, speaker_stats, ...rest } = analysis.insights;
  const stats = {};
  for (const [name, s] of Object.entries(speaker_stats ?? {})) {
    const { dominant_emotion: _drop, ...keep } = s ?? {};
    stats[name] = keep;
  }
  return { ...analysis, insights: { ...rest, speaker_stats: stats, emotion_distribution: {}, emotional_moments: [] } };
}
