import { describe, expect, it } from 'vitest';
import {
  buildFaceRefineGraph,
  FACE_DEFAULTS,
  faceChunks,
  faceOutputSize,
  h3PaddedFrames,
  faceContextChunks,
  isNoFaceError,
  faceDependencyIssues,
  planFaceChunks,
  isGpuMemoryError,
  splitFaceChunkForOom,
} from './face-refine-graph';

describe('standalone face refinement', () => {
  const input = {
    video: 'source.mp4',
    reference: 'identity.png',
    prefix: 'face-test',
    seed: 7,
    options: FACE_DEFAULTS,
  };
  it('uses uploaded frames and reference rather than generating a new video', () => {
    const graph = buildFaceRefineGraph(input);
    expect(graph['163']?.inputs.images).toEqual(['260', 0]);
    expect(graph['163']?.inputs.identity_reference).toBeUndefined();
    expect(graph['163']?.inputs.absent_shots).toBe('off');
    expect(graph['191']?.inputs.base_images).toEqual(['260', 0]);
    expect(graph['257']?.inputs.image).toBe('identity.png');
    expect(graph['175']?.inputs.denoise).toBe(0.5);
    expect(graph['191']?.inputs.blend).toBe(1);
    expect(graph['191']?.inputs.undetected_frames).toBe('fade_out');
    expect(graph['121']?.inputs.model).toEqual(['147', 0]);
    expect(graph['147']).toEqual({ class_type: 'BlockSparseAttention', inputs: { selection: 'sol-attn', 'selection.tau': 1.3, start_percent: 0.2, end_percent: 1, dense_blocks: '', min_tokens: 12288, extra_tokens: 256, sink_conditioning: 'exact_kv_and_rows', verbose: false, model: ['30', 0] } });
    expect(graph['192']?.inputs.audio).toBeUndefined();
    expect(graph['192']?.inputs.crf).toBe(0);
    expect(
      Object.values(graph).some((node) => /SelfLift|SageAttention/.test(node.class_type)),
    ).toBe(false);
  });
  it('bypasses face model and identity for upscale only', () => {
    const graph = buildFaceRefineGraph({
      ...input,
      reference: null,
      options: { ...FACE_DEFAULTS, mode: 'upscale' },
    });
    expect(graph['163']).toBeUndefined();
    expect(graph['261']?.inputs.upscale).toBe(2);
    expect(graph['192']?.inputs.images).toEqual(['261', 0]);
  });
  it('keeps VOSR optional for face crops and applies full-frame upscale after stitch', () => {
    const graph = buildFaceRefineGraph({
      ...input,
      options: { ...FACE_DEFAULTS, mode: 'both', vosr: false },
    });
    expect(graph['187']).toBeUndefined();
    expect(graph['191']?.inputs.refined_crops).toEqual(['183', 0]);
    expect(graph['261']?.inputs.image).toEqual(['191', 0]);
    expect(faceOutputSize(1664, 928, FACE_DEFAULTS)).toEqual({ width: 1664, height: 928 });
    expect(faceOutputSize(1664, 928, { ...FACE_DEFAULTS, mode: 'both' })).toEqual({
      width: 2496,
      height: 1392,
    });
  });
  it('preserves exact frame coverage and pads H3 chunks without losing the original count', () => {
    const chunks = faceChunks(400, 192, [100, 350]);
    expect(chunks).toEqual([
      { start: 0, count: 100 },
      { start: 100, count: 192 },
      { start: 292, count: 58 },
      { start: 350, count: 50 },
    ]);
    expect(h3PaddedFrames(192)).toBe(192);
    expect(h3PaddedFrames(193)).toBe(209);
  });
});

describe('refinement safeguards', () => {
  it('uses context only within a shot and retains each source frame exactly once', () => {
    expect(faceContextChunks(300, 100, [150], 12)).toEqual([
      { start: 0, count: 100, contextStart: 0, contextCount: 112 },
      { start: 100, count: 50, contextStart: 88, contextCount: 62 },
      { start: 150, count: 100, contextStart: 150, contextCount: 112 },
      { start: 250, count: 50, contextStart: 238, contextCount: 62 },
    ]);
  });
  it('bypasses only a confirmed tracker no-face error', () => {
    expect(isNoFaceError('163', 'No face detected in any frame. Lower confidence.')).toBe(true);
    expect(isNoFaceError('163', 'CUDA out of memory')).toBe(false);
    expect(isNoFaceError('174', 'No face detected in any frame.')).toBe(false);
  });
  it('reports absent nodes and missing advertised weights', () => {
    expect(
      faceDependencyIssues(
        {
          a: { class_type: 'UNETLoader', inputs: { unet_name: 'wanted.safetensors' } },
          b: { class_type: 'H3FaceTrackCrop', inputs: {} },
        },
        { UNETLoader: { input: { required: { unet_name: [['other.safetensors']] } } } },
      ),
    ).toEqual(['UNETLoader: missing wanted.safetensors', 'Missing node: H3FaceTrackCrop']);
  });
});

describe('adaptive face processing', () => {
  it('retains a 243-frame tested-length shot in one pass', () => {
    expect(planFaceChunks(243, [], FACE_DEFAULTS, 1664, 928)).toEqual([{ start: 0, count: 243, contextStart: 0, contextCount: 243 }]);
    expect(planFaceChunks(192, [], FACE_DEFAULTS, 1664, 928)).toHaveLength(1);
  });
  it('splits at real cuts without processing context across them', () => {
    const plan = planFaceChunks(600, [192, 435], FACE_DEFAULTS, 1664, 928);
    expect(plan.map((chunk) => chunk.count)).toEqual([192, 243, 165]);
    expect(plan.map((chunk) => chunk.contextStart)).toEqual([0, 192, 435]);
  });
  it('keeps padded context within the budget', () => {
    const plan = planFaceChunks(720, [], { ...FACE_DEFAULTS, overlapFrames: 24 }, 1664, 928);
    expect(plan.reduce((n, chunk) => n + chunk.count, 0)).toBe(720);
    expect(plan.every((chunk) => h3PaddedFrames(chunk.contextCount!) <= 243)).toBe(true);
    expect(planFaceChunks(120, [], { ...FACE_DEFAULTS, mode: 'both' }, 1664, 928).every((chunk) => h3PaddedFrames(chunk.contextCount!) <= 56)).toBe(true);
  });
  it('explicit single pass rejects oversized input and ignores editorial cuts', () => {
    const options = { ...FACE_DEFAULTS, strategy: 'single' as const };
    expect(planFaceChunks(192, [60], options, 1664, 928)).toHaveLength(1);
    expect(() => planFaceChunks(244, [], options, 1664, 928)).toThrow('Single pass exceeds');
  });
  it('splits only the failed core and reduces actual padded memory demand', () => {
    const chunk = { start: 100, count: 100, contextStart: 88, contextCount: 124 };
    const result = splitFaceChunkForOom(chunk, FACE_DEFAULTS)!;
    expect(result.map((part) => [part.start, part.count])).toEqual([[100, 50], [150, 50]]);
    expect(result.every((part) => part.contextStart >= 88 && part.contextStart + part.contextCount <= 212 && h3PaddedFrames(part.contextCount) < h3PaddedFrames(124))).toBe(true);
    expect(splitFaceChunkForOom({ start: 0, count: 5 }, FACE_DEFAULTS)).toBeNull();
    expect(isGpuMemoryError('CUDA out of memory. Tried to allocate 1 GiB')).toBe(true);
    expect(isGpuMemoryError('Missing model')).toBe(false);
  });
  it('allows dense attention and opt-in identity-aware tracking', () => {
    const graph = buildFaceRefineGraph({ video: 'source.mp4', reference: 'ref.png', prefix: 'test', seed: 3, options: { ...FACE_DEFAULTS, blockSparseAttention: false, explicitIdentityReference: true, absentShots: 'by_identity' } });
    expect(graph['147']).toBeUndefined();
    expect(graph['121']?.inputs.model).toEqual(['30', 0]);
    expect(graph['163']?.inputs.identity_reference).toEqual(['259', 0]);
    expect(graph['163']?.inputs.absent_shots).toBe('by_identity');
  });
});
