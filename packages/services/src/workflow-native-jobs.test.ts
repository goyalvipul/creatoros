import { describe, expect, it } from 'vitest';
import { narrationVideoDuration } from './workflow-native-jobs';
describe('Narration-driven video timing', () => {
  it('rounds up measured speech, preserving all words and the existing 3–30s video bounds', () => {
    expect(narrationVideoDuration(12.35, 10, 'NARRATION')).toBe(13);
    expect(narrationVideoDuration(12, 10, 'NARRATION')).toBe(12);
    expect(narrationVideoDuration(1.2, 10, 'NARRATION')).toBe(3);
    expect(narrationVideoDuration(29.99, 12, 'NARRATION')).toBe(30);
    expect(() => narrationVideoDuration(30.01, 12, 'NARRATION')).toThrow(/no speech was cut/);
    expect(() => narrationVideoDuration(0, 12, 'NARRATION')).toThrow(/measure/);
    expect(() => narrationVideoDuration(NaN, 12, 'NARRATION')).toThrow(/measure/);
  });
  it('retains legacy fixed timing and rejects speech that cannot fit', () => {
    expect(narrationVideoDuration(8.1, 12)).toBe(12);
    expect(() => narrationVideoDuration(12.1, 12, 'FIXED')).toThrow(/no speech was cut/);
  });
});
