import { describe, expect, it } from 'vitest';
import { ltxFaceTarget } from './ltx-face-source';
import { selectLtxPlaybackOutput } from './comfy';
describe('LTX refinement handoff', () => {
  const gpu = (id: string, label: string, vram: number) => ({
    id,
    label,
    enabled: true,
    reportedVramGb: vram,
    expectedVramGb: vram,
  });
  it('routes to the 3090, never the 3060 or an ambiguous GPU', () => {
    const a = gpu('a', 'RTX 3090', 24),
      b = gpu('b', 'RTX 3060', 12);
    expect(ltxFaceTarget([b, a])?.id).toBe('a');
    expect(ltxFaceTarget([b])).toBeNull();
    expect(ltxFaceTarget([a, { ...a, id: 'duplicate' }])).toBeNull();
    expect(ltxFaceTarget([{ ...a, enabled: false }, b])).toBeNull();
  });
  it('selects final audio output rather than the original before upscale', () => {
    const original = { node: '400', filename: 'original.mp4', subfolder: '', type: 'output' };
    const final = { node: '610', filename: 'final-audio.mp4', subfolder: '', type: 'output' };
    expect(selectLtxPlaybackOutput([original, final])).toEqual(final);
    expect(selectLtxPlaybackOutput([original])).toEqual(original);
    expect(selectLtxPlaybackOutput([])).toBeUndefined();
  });
});
