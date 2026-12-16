// Local diarization returns anonymous time spans, not identities. Preserve all word metadata.
export function assignSpeakers(words, segments, durationFrames) {
  if (
    !Array.isArray(segments) ||
    segments.length > 1200 ||
    segments.some(
      (s) =>
        !s ||
        !Number.isInteger(s.speaker) ||
        s.speaker < 0 ||
        s.speaker > 7 ||
        !Number.isInteger(s.startFrame) ||
        !Number.isInteger(s.endFrame) ||
        s.startFrame < 0 ||
        s.endFrame <= s.startFrame ||
        s.endFrame > durationFrames,
    )
  )
    throw Error('Invalid speaker segments');
  return words.map((w) => {
    const counts = new Map();
    for (const seg of segments) {
      const overlap = Math.max(
        0,
        Math.min(w.endFrame, seg.endFrame) - Math.max(w.startFrame, seg.startFrame),
      );
      if (overlap) counts.set(seg.speaker, (counts.get(seg.speaker) || 0) + overlap);
    }
    const [best, second] = [...counts].sort((a, b) => b[1] - a[1]),
      length = w.endFrame - w.startFrame;
    const result = { ...w };
    delete result.speaker;
    if (best && best[1] >= length * 0.45 && (!second || best[1] - second[1] >= length * 0.2))
      result.speaker = best[0];
    return result;
  });
}
