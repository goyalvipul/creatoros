import { describe, expect, it } from 'vitest';
import { buildFaceRefineGraph, FACE_DEFAULTS, faceChunks, faceOutputSize, h3PaddedFrames } from './face-refine-graph';

describe('standalone face refinement', () => {
  const input = { video: 'source.mp4', reference: 'identity.png', prefix: 'face-test', seed: 7, options: FACE_DEFAULTS };
  it('uses uploaded frames and reference rather than generating a new video', () => {
    const graph = buildFaceRefineGraph(input);
    expect(graph['163']?.inputs.images).toEqual(['260', 0]);
    expect(graph['191']?.inputs.base_images).toEqual(['260', 0]);
    expect(graph['257']?.inputs.image).toBe('identity.png');
    expect(graph['175']?.inputs.denoise).toBe(0.35);
    expect(graph['191']?.inputs.blend).toBe(0.85);
    expect(graph['192']?.inputs.audio).toBeUndefined();
    expect(graph['192']?.inputs.crf).toBe(0);
    expect(Object.values(graph).some((node) => /SelfLift|SageAttention|SparseAttention/.test(node.class_type))).toBe(false);
  });
  it('bypasses face model and identity for upscale only', () => {
    const graph = buildFaceRefineGraph({ ...input, reference: null, options: { ...FACE_DEFAULTS, mode: 'upscale' } });
    expect(graph['163']).toBeUndefined();
    expect(graph['261']?.inputs.upscale).toBe(2);
    expect(graph['192']?.inputs.images).toEqual(['261', 0]);
  });
  it('keeps VOSR optional for face crops and applies full-frame upscale after stitch', () => {
    const graph = buildFaceRefineGraph({ ...input, options: { ...FACE_DEFAULTS, mode: 'both', vosr: false } });
    expect(graph['187']).toBeUndefined();
    expect(graph['191']?.inputs.refined_crops).toEqual(['183', 0]);
    expect(graph['261']?.inputs.image).toEqual(['191', 0]);
    expect(faceOutputSize(1664, 928, FACE_DEFAULTS)).toEqual({ width: 1664, height: 928 });
    expect(faceOutputSize(1664, 928, { ...FACE_DEFAULTS, mode: 'both' })).toEqual({ width: 2496, height: 1392 });
  });
  it('preserves exact frame coverage and pads H3 chunks without losing the original count', () => {
    const chunks = faceChunks(400, 192, [100, 350]);
    expect(chunks).toEqual([{ start: 0, count: 100 }, { start: 100, count: 192 }, { start: 292, count: 58 }, { start: 350, count: 50 }]);
    expect(h3PaddedFrames(192)).toBe(192);
    expect(h3PaddedFrames(193)).toBe(209);
  });
});
