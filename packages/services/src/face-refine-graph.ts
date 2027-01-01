/** Extracted from the supplied H3 masked face-refinement API graph; no video-generation branch. */
export type FaceMode = 'face' | 'both' | 'upscale';
export type FaceStrategy = 'auto' | 'single' | 'chunk';
export const FACE_GRAPH_VERSION = 'h3-fixed-3-refinement-v2';
export interface FaceOptions {
  mode: FaceMode;
  denoise: number;
  blend: number;
  crop: number;
  vosr: boolean;
  scale: number;
  crf: number;
  blockSparseAttention?: boolean;
  undetectedFrames?: 'fade_out' | 'skip';
  explicitIdentityReference?: boolean;
  absentShots?: 'off' | 'by_identity';
  strategy?: FaceStrategy;
  singlePassFrames?: number;
  overlapFrames?: number;
  retryOnOom?: boolean;
  /** Optional per-frame SAM2 mask video. When present it replaces detector masks in H3FaceStitch. */
  replacementMaskVideo?: string;
}
export const FACE_DEFAULTS: FaceOptions = {
  mode: 'face',
  denoise: 0.5,
  blend: 1,
  crop: 768,
  vosr: true,
  scale: 1.5,
  crf: 16,
  blockSparseAttention: true,
  undetectedFrames: 'fade_out',
  explicitIdentityReference: false,
  absentShots: 'off',
  strategy: 'auto',
  singlePassFrames: 243,
  overlapFrames: 12,
  retryOnOom: true,
};
export type FaceGraph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export function faceOutputSize(width: number, height: number, options: FaceOptions) {
  const scale = options.mode === 'face' ? 1 : options.scale;
  return { width: Math.round((width * scale) / 2) * 2, height: Math.round((height * scale) / 2) * 2 };
}
export function h3PaddedFrames(frames: number) {
  return Math.max(5, 5 + Math.ceil((frames - 5) / 17) * 17);
}
export function faceChunks(frames: number, maxFrames: number, cuts: number[] = []) {
  const boundaries = [...new Set([0, ...cuts.filter((n) => n > 0 && n < frames), frames])].sort(
    (a, b) => a - b,
  );
  const chunks: { start: number; count: number }[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const end = boundaries[i]!;
    for (let start = boundaries[i - 1]!; start < end; start += maxFrames)
      chunks.push({ start, count: Math.min(maxFrames, end - start) });
  }
  return chunks;
}
export type ContextChunk = { start: number; count: number; contextStart?: number; contextCount?: number };
export function faceContextChunks(frames: number, maxFrames: number, cuts: number[], overlap = 12) {
  const bounds = [...new Set([0, ...cuts.filter((n) => n > 0 && n < frames), frames])].sort((a, b) => a - b);
  return faceChunks(frames, maxFrames, cuts).map((chunk) => {
    const left = bounds.filter((n) => n <= chunk.start).at(-1) ?? 0;
    const right = bounds.find((n) => n > chunk.start) ?? frames;
    const contextStart = Math.max(left, chunk.start - overlap);
    const contextEnd = Math.min(right, chunk.start + chunk.count + overlap);
    return { ...chunk, contextStart, contextCount: contextEnd - contextStart };
  });
}

/** Budget is in decoded frames at the H3 processing cadence (24 FPS), not source seconds. */
export function faceFrameBudget(options: FaceOptions, width: number, height: number) {
  const requested = options.singlePassFrames ?? 243;
  const referencePixels = 1664 * 928;
  if (options.mode === 'face')
    return Math.max(
      5,
      Math.min(requested, Math.floor(243 * Math.min(1, referencePixels / (width * height)))),
    );
  // Full-frame VOSR2 is substantially more memory intensive; initial limits are conservative.
  return Math.max(5, Math.min(requested, Math.floor(56 * Math.min(1, referencePixels / (width * height)))));
}

export function planFaceChunks(
  frames: number,
  cuts: number[],
  options: FaceOptions,
  width: number,
  height: number,
) {
  const budget = faceFrameBudget(options, width, height);
  const strategy = options.strategy ?? 'auto';
  const overlap = options.mode === 'upscale' ? 0 : (options.overlapFrames ?? 12);
  const maxInput = (count: number) => (options.mode === 'upscale' ? count : h3PaddedFrames(count));
  if (strategy === 'single') {
    if (maxInput(frames) > budget)
      throw new Error('Single pass exceeds the initial frame budget for this mode. Choose Adaptive.');
    return [{ start: 0, count: frames, contextStart: 0, contextCount: frames }];
  }
  const bounds = [...new Set([0, ...cuts.filter((n) => n > 0 && n < frames), frames])].sort((a, b) => a - b);
  const chunks: ContextChunk[] = [];
  for (let i = 1; i < bounds.length; i++) {
    const start = bounds[i - 1]!;
    const count = bounds[i]! - start;
    const forced = strategy === 'chunk' ? Math.min(budget, options.mode === 'face' ? 168 : 32) : budget;
    if (maxInput(count) <= forced) {
      chunks.push({ start, count, contextStart: start, contextCount: count });
      continue;
    }
    // H3 pads to 5 mod 17; budget must cover both context and padding.
    const alignedBudget = options.mode === 'upscale' ? forced : 5 + Math.floor((forced - 5) / 17) * 17;
    const context = Math.min(overlap, Math.max(0, Math.floor((alignedBudget - 5) / 4)));
    const core = Math.max(1, alignedBudget - 2 * context);
    for (const part of faceContextChunks(count, core, [], context)) {
      chunks.push({
        start: start + part.start,
        count: part.count,
        contextStart: start + part.contextStart!,
        contextCount: part.contextCount,
      });
    }
  }
  return chunks;
}

export function isGpuMemoryError(message: string | undefined) {
  return /(?:CUDA out of memory|CUDA error: out of memory|torch\.OutOfMemoryError|allocation on device|HIP out of memory)/i.test(
    message ?? '',
  );
}

/** Split only the failing core; preserve completed indices and never expand across its original context. */
export function splitFaceChunkForOom(chunk: ContextChunk, options: FaceOptions): ContextChunk[] | null {
  if (chunk.count < 12) return null;
  const left = chunk.contextStart ?? chunk.start;
  const right = left + (chunk.contextCount ?? chunk.count);
  const first = Math.floor(chunk.count / 2);
  const overlap =
    options.mode === 'upscale' || first < 5
      ? 0
      : Math.min(options.overlapFrames ?? 12, Math.floor(first / 4));
  const parts = [
    { start: chunk.start, count: first },
    { start: chunk.start + first, count: chunk.count - first },
  ].map((part) => {
    const contextStart = Math.max(left, part.start - overlap);
    return {
      ...part,
      contextStart,
      contextCount: Math.min(right, part.start + part.count + overlap) - contextStart,
    };
  });
  const padded = (n: number) => (options.mode === 'upscale' ? n : h3PaddedFrames(n));
  if (parts.some((part) => padded(part.contextCount) >= padded(chunk.contextCount ?? chunk.count)))
    return null;
  return parts;
}

export function isNoFaceError(node: string | undefined, message: string | undefined) {
  return (
    String(node) === '163' &&
    /^(?:No face detected in any frame\.|Every shot is marked as not containing the subject,)/i.test(
      message ?? '',
    )
  );
}

export function buildFaceRefineGraph(input: {
  video: string;
  reference: string | null;
  prefix: string;
  seed: number;
  options: FaceOptions;
}): FaceGraph {
  const { options: o } = input;
  const graph: FaceGraph = {};
  const add = (id: string, class_type: string, inputs: Record<string, unknown>) => {
    graph[id] = { class_type, inputs };
  };
  const link = (id: string, output = 0) => [id, output];
  add('260', 'VHS_LoadVideo', {
    video: input.video,
    force_rate: 0,
    custom_width: 0,
    custom_height: 0,
    frame_load_cap: 0,
    skip_first_frames: 0,
    select_every_nth: 1,
    format: 'None',
  });
  let frames = link('260');
  const vosr = (id: string, image: unknown, scale: number) => {
    add('188', 'VOSR2ModelLoader', { model: 'VOSR2', dtype: 'default' });
    add(id, 'VOSR2Upscale', {
      model: link('188'),
      image,
      upscale: scale,
      seed: input.seed,
      color_alignment: 'wavelet',
      tile_size: 512,
      tile_overlap: 32,
      vae_tile_size: 1024,
      vae_tile_overlap: 32,
    });
    return link(id);
  };
  if (o.mode !== 'upscale') {
    if (!input.reference) throw new Error('Face refinement requires an identity reference.');
    add('3', 'VAELoader', { vae_name: 'minimax_h3_video_vae_int8_convrot.safetensors' });
    add('4', 'VAELoader', { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' });
    add('15', 'CLIPLoader', {
      clip_name: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
      type: 'minimax',
      device: 'default',
    });
    add('30', 'UNETLoader', {
      unet_name: 'Minimax-h3_Singularity_ref2va_v1.3_int8.safetensors',
      weight_dtype: 'default',
    });
    // Omitted flags identify persisted v1 jobs; preserve their existing graph on retry.
    if (o.blockSparseAttention === true) {
      add('147', 'BlockSparseAttention', {
        selection: 'sol-attn',
        'selection.tau': 1.3,
        start_percent: 0.2,
        end_percent: 1,
        dense_blocks: '',
        min_tokens: 12288,
        extra_tokens: 256,
        sink_conditioning: 'exact_kv_and_rows',
        verbose: false,
        model: link('30'),
      });
    }
    add('121', 'LoraLoaderModelOnly', {
      lora_name: 'pika_h3_flex_turbo_8step_hd_ref2va.safetensors',
      strength_model: 1,
      model: link(o.blockSparseAttention === true ? '147' : '30'),
    });
    add('257', 'LoadImage', { image: input.reference });
    add('258', 'ResizeImageMaskNode', {
      resize_type: 'scale total pixels',
      'resize_type.megapixels': 2,
      scale_method: 'area',
      input: link('257'),
    });
    add('259', 'ResizeImageMaskNode', {
      resize_type: 'scale to multiple',
      'resize_type.multiple': 32,
      scale_method: 'area',
      input: link('258'),
    });
    add('163', 'H3FaceTrackCrop', {
      detector: 'face_yolov8n.pt',
      confidence: 0.35,
      crop_factor: 2.5,
      canvas_width: o.crop,
      canvas_height: o.crop,
      canvas_mode: 'manual',
      smooth_window: 21,
      size_smooth_window: 51,
      smooth_method: 'gaussian',
      size_mode: 'per_frame',
      identity_track: true,
      ...(o.explicitIdentityReference !== false ? { identity_reference: link('259') } : {}),
      identity_threshold: 0.28,
      select: 'largest_face',
      fallback_detector: 'none',
      fallback_head_frac: 0.5,
      select_index: 0,
      identity_model: 'insightface',
      cut_detection: 'none',
      cut_threshold: 3,
      absent_shots: o.explicitIdentityReference === false ? 'off' : (o.absentShots ?? 'by_identity'),
      X: 0,
      Y: 0,
      frame_index: 0,
      images: frames,
    });
    add('164', 'MiniMaxH3ReferenceToVideo', {
      prompt: '',
      width: link('163', 4),
      height: link('163', 5),
      length: link('163', 6),
      ref_image_size: 'match',
      clip: link('15'),
      vae: link('3'),
      audio_vae: link('4'),
      'ref_images.ref_image_0': link('259'),
    });
    add('233', 'CheckpointLoaderSimple', { ckpt_name: 'sam3.1_multiplex_fp16.safetensors' });
    add('234', 'CLIPTextEncode', { text: 'face', clip: link('233', 1) });
    add('235', 'SAM3_VideoTrack', {
      detection_threshold: 0.5,
      max_objects: 1,
      detect_interval: 1,
      images: link('163'),
      model: link('233'),
      conditioning: link('234'),
    });
    add('236', 'SAM3_TrackToMask', { object_indices: '0', track_data: link('235') });
    let replacementMask = link('236');
    if (o.replacementMaskVideo) {
      add('266', 'VHS_LoadVideoPath', {
        video: o.replacementMaskVideo,
        force_rate: 24,
        custom_width: 0,
        custom_height: 0,
        frame_load_cap: 0,
        skip_first_frames: 0,
        select_every_nth: 1,
        format: 'None',
      });
      add('267', 'ImageToMask', { channel: 'red', image: link('266') });
      replacementMask = link('267');
    }
    add('240', 'MVEx_MaskCleanup', {
      threshold: 0.3,
      method: 'shrink_grow',
      'method.shrink': 12,
      'method.min_frames': 4,
      edge_grow: 16,
      masks: replacementMask,
    });
    add('241', 'MVEx_MaskToLatentSpace', {
      compression: 'auto',
      spatial_method: 'max',
      temporal_method: 'max',
      grow_spatial: 36,
      grow_temporal: 1,
      grow_temp_mode: 'both',
      masks: link('240'),
      vae: link('3'),
    });
    add('244', 'VAEEncode', { pixels: link('163'), vae: link('3') });
    add('242', 'SetLatentNoiseMask', { samples: link('244'), mask: link('241') });
    add('250', 'VAEEncodeAudio', { audio: link('260', 2), vae: link('4') });
    add('251', 'SolidMask', { value: 0, width: 32, height: 32 });
    add('252', 'SetLatentNoiseMask', { samples: link('250'), mask: link('251') });
    add('247', 'LTXVConcatAVLatent', { video_latent: link('242'), audio_latent: link('252') });
    add('254', 'DifferentialDiffusion', { strength: 1, model: link('121') });
    add('165', 'RandomNoise', { noise_seed: input.seed });
    add('171', 'BasicGuider', { model: link('254'), conditioning: link('164') });
    add('172', 'KSamplerSelect', { sampler_name: 'euler' });
    add('175', 'BasicScheduler', { scheduler: 'beta', steps: 8, denoise: o.denoise, model: link('121') });
    add('174', 'SamplerCustomAdvanced', {
      noise: link('165'),
      guider: link('171'),
      sampler: link('172'),
      sigmas: link('175'),
      latent_image: link('247'),
    });
    add('183', 'VAEDecode', { samples: link('174'), vae: link('3') });
    const crops = o.vosr ? vosr('187', link('183'), 1) : link('183');
    add('191', 'H3FaceStitch', {
      paste_region: 'face_only',
      mask_dilation: 24,
      feather: 24,
      colour_match: 1,
      blend: o.blend,
      undetected_frames: o.undetectedFrames ?? 'skip',
      feather_scales_with_crop: false,
      base_images: frames,
      refined_crops: crops,
      transform: link('163', 1),
      masks: replacementMask,
    });
    frames = link('191');
  }
  if (o.mode !== 'face') frames = vosr('261', frames, 2);
  // Chunks are encoded losslessly and silently; source audio is remuxed once after joining.
  add('192', 'VHS_VideoCombine', {
    frame_rate: 24,
    loop_count: 0,
    filename_prefix: input.prefix,
    format: 'video/h264-mp4',
    pix_fmt: 'yuv420p',
    crf: 0,
    save_metadata: false,
    trim_to_audio: false,
    pingpong: false,
    save_output: true,
    images: frames,
  });
  return graph;
}

type NodeInfo = { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } };
export function faceDependencyIssues(graph: FaceGraph, info: Record<string, NodeInfo>) {
  const issues = new Set<string>();
  for (const node of Object.values(graph)) {
    const schema = info[node.class_type];
    if (!schema) {
      issues.add('Missing node: ' + node.class_type);
      continue;
    }
    const inputs = { ...schema.input?.required, ...schema.input?.optional };
    if (node.class_type === 'H3FaceTrackCrop' && node.inputs.identity_reference && !inputs.identity_reference)
      issues.add('H3FaceTrackCrop: update to a version supporting identity_reference.');
    for (const key of [
      'unet_name',
      'vae_name',
      'clip_name',
      'lora_name',
      'ckpt_name',
      'detector',
      'model',
      'selection',
      'undetected_frames',
      'absent_shots',
    ]) {
      const value = node.inputs[key];
      if (typeof value !== 'string') continue;
      const spec = inputs[key];
      const choices = Array.isArray(spec) && Array.isArray(spec[0]) ? spec[0] : null;
      if (choices && !choices.includes(value)) issues.add(node.class_type + ': missing ' + value);
    }
  }
  return [...issues];
}
