import { describe, expect, it } from 'vitest';
import { editClipRange, pointerFrameDelta } from './ugc-timeline-gesture';

describe('timeline clip gestures', () => {
  const clip = { startFrame: 30, endFrame: 90 };
  it('moves without changing duration and clamps to both project boundaries', () => {
    expect(editClipRange(clip, 'move', 15, 120)).toEqual({ startFrame: 45, endFrame: 105 });
    expect(editClipRange(clip, 'move', -99, 120)).toEqual({ startFrame: 0, endFrame: 60 });
    expect(editClipRange(clip, 'move', 99, 120)).toEqual({ startFrame: 60, endFrame: 120 });
  });
  it('resizes both edges without shifting the opposite edge', () => {
    expect(editClipRange(clip, 'start', -15, 120)).toEqual({ startFrame: 15, endFrame: 90 });
    expect(editClipRange(clip, 'start', 15, 120)).toEqual({ startFrame: 45, endFrame: 90 });
    expect(editClipRange(clip, 'end', 15, 120)).toEqual({ startFrame: 30, endFrame: 105 });
    expect(editClipRange(clip, 'end', -15, 120)).toEqual({ startFrame: 30, endFrame: 75 });
  });
  it('cannot cross edges or leave the project', () => {
    expect(editClipRange(clip, 'start', 500, 120)).toEqual({ startFrame: 89, endFrame: 90 });
    expect(editClipRange(clip, 'end', -500, 120)).toEqual({ startFrame: 30, endFrame: 31 });
    expect(editClipRange(clip, 'start', -500, 120).startFrame).toBe(0);
    expect(editClipRange(clip, 'end', 500, 120).endFrame).toBe(120);
  });
  it('converts pixels to frames using the full rendered track, not the clip width', () => {
    expect(pointerFrameDelta(120, 480, 120)).toBe(30);
    expect(pointerFrameDelta(-2, 480, 120)).toBeCloseTo(0);
    expect(pointerFrameDelta(10, 0, 120)).toBe(0);
  });
});
