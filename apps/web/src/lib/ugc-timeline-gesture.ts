export type ClipRange = { startFrame: number; endFrame: number };
export type ClipGesture = 'move' | 'start' | 'end';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Frame-based edits use the initial range, not accumulated pointer deltas. */
export function editClipRange(
  range: ClipRange,
  mode: ClipGesture,
  delta: number,
  duration: number,
): ClipRange {
  const { startFrame, endFrame } = range;
  const frames = Math.round(delta);
  if (mode === 'start') return { startFrame: clamp(startFrame + frames, 0, endFrame - 1), endFrame };
  if (mode === 'end') return { startFrame, endFrame: clamp(endFrame + frames, startFrame + 1, duration) };
  const length = endFrame - startFrame;
  const start = clamp(startFrame + frames, 0, duration - length);
  return { startFrame: start, endFrame: start + length };
}

export function pointerFrameDelta(pixels: number, trackWidth: number, duration: number) {
  return trackWidth > 0 ? Math.round((pixels / trackWidth) * duration) : 0;
}
