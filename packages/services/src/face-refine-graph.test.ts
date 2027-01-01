import { readFileSync } from 'node:fs';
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
  type FaceGraph,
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
    expect(graph['147']).toEqual({
      class_type: 'BlockSparseAttention',
      inputs: {
        selection: 'sol-attn',
        'selection.tau': 1.3,
        start_percent: 0.2,
        end_percent: 1,
        dense_blocks: '',
        min_tokens: 12288,
        extra_tokens: 256,
        sink_conditioning: 'exact_kv_and_rows',
        verbose: false,
        model: ['30', 0],
      },
    });
    expect(graph['192']?.inputs.audio).toBeUndefined();
    expect(graph['192']?.inputs.crf).toBe(0);
    expect(Object.values(graph).some((node) => /SelfLift|SageAttention/.test(node.class_type))).toBe(false);
  });
  it('uses the approved external SAM2 mask for both latent guidance and stitching', () => {
    const graph = buildFaceRefineGraph({
      ...input,
      options: { ...FACE_DEFAULTS, replacementMaskVideo: 'sam2-mask.mp4' },
    });
    expect(graph['266']?.class_type).toBe('VHS_LoadVideoPath');
    expect(graph['266']?.inputs.video).toBe('sam2-mask.mp4');
    expect(graph['267']?.class_type).toBe('ImageToMask');
    expect(graph['240']?.inputs.masks).toEqual(['267', 0]);
    expect(graph['191']?.inputs.masks).toEqual(['267', 0]);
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
    expect(planFaceChunks(243, [], FACE_DEFAULTS, 1664, 928)).toEqual([
      { start: 0, count: 243, contextStart: 0, contextCount: 243 },
    ]);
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
    expect(
      planFaceChunks(120, [], { ...FACE_DEFAULTS, mode: 'both' }, 1664, 928).every(
        (chunk) => h3PaddedFrames(chunk.contextCount!) <= 56,
      ),
    ).toBe(true);
  });
  it('explicit single pass rejects oversized input and ignores editorial cuts', () => {
    const options = { ...FACE_DEFAULTS, strategy: 'single' as const };
    expect(planFaceChunks(192, [60], options, 1664, 928)).toHaveLength(1);
    expect(() => planFaceChunks(244, [], options, 1664, 928)).toThrow('Single pass exceeds');
  });
  it('splits only the failed core and reduces actual padded memory demand', () => {
    const chunk = { start: 100, count: 100, contextStart: 88, contextCount: 124 };
    const result = splitFaceChunkForOom(chunk, FACE_DEFAULTS)!;
    expect(result.map((part) => [part.start, part.count])).toEqual([
      [100, 50],
      [150, 50],
    ]);
    expect(
      result.every(
        (part) =>
          part.contextStart !== undefined &&
          part.contextCount !== undefined &&
          part.contextStart >= 88 &&
          part.contextStart + part.contextCount <= 212 &&
          h3PaddedFrames(part.contextCount) < h3PaddedFrames(124),
      ),
    ).toBe(true);
    expect(splitFaceChunkForOom({ start: 0, count: 5 }, FACE_DEFAULTS)).toBeNull();
    expect(isGpuMemoryError('CUDA out of memory. Tried to allocate 1 GiB')).toBe(true);
    expect(isGpuMemoryError('Missing model')).toBe(false);
  });
  it('allows dense attention and opt-in identity-aware tracking', () => {
    const graph = buildFaceRefineGraph({
      video: 'source.mp4',
      reference: 'ref.png',
      prefix: 'test',
      seed: 3,
      options: {
        ...FACE_DEFAULTS,
        blockSparseAttention: false,
        explicitIdentityReference: true,
        absentShots: 'by_identity',
      },
    });
    expect(graph['147']).toBeUndefined();
    expect(graph['121']?.inputs.model).toEqual(['30', 0]);
    expect(graph['163']?.inputs.identity_reference).toEqual(['259', 0]);
    expect(graph['163']?.inputs.absent_shots).toBe('by_identity');
  });
});

it('matches the extracted machine-tested refinement branch except explicit standalone I/O and runtime seeds', () => {
  const expected = JSON.parse(
    readFileSync(new URL('./fixtures/h3-fixed-3-refinement.json', import.meta.url), 'utf8'),
  ) as FaceGraph;
  expected['163']!.inputs.images = ['260', 0];
  expected['191']!.inputs.base_images = ['260', 0];
  expected['250']!.inputs.audio = ['260', 2];
  expected['257']!.inputs.image = 'identity.png';
  expected['165']!.inputs.noise_seed = 7;
  expected['187']!.inputs.seed = 7;
  expected['192']!.inputs.filename_prefix = 'face-test';
  expected['192']!.inputs.crf = 0;
  expected['192']!.inputs.save_metadata = false;
  delete expected['192']!.inputs.audio;
  expected['260'] = {
    class_type: 'VHS_LoadVideo',
    inputs: {
      video: 'source.mp4',
      force_rate: 0,
      custom_width: 0,
      custom_height: 0,
      frame_load_cap: 0,
      skip_first_frames: 0,
      select_every_nth: 1,
      format: 'None',
    },
  };
  expect(
    buildFaceRefineGraph({
      video: 'source.mp4',
      reference: 'identity.png',
      prefix: 'face-test',
      seed: 7,
      options: FACE_DEFAULTS,
    }),
  ).toEqual(expected);
});
