/** Extracted from the supplied H3 masked face-refinement API graph; no video-generation branch. */
export type FaceMode = 'face' | 'both' | 'upscale';
export interface FaceOptions {
  mode: FaceMode;
  denoise: number;
  blend: number;
  crop: number;
  vosr: boolean;
  scale: number;
  crf: number;
}
export const FACE_DEFAULTS: FaceOptions = {
  mode: 'face',
  denoise: 0.35,
  blend: 0.85,
  crop: 768,
  vosr: true,
  scale: 1.5,
  crf: 16,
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
    add('121', 'LoraLoaderModelOnly', {
      lora_name: 'pika_h3_flex_turbo_8step_hd_ref2va.safetensors',
      strength_model: 1,
      model: link('30'),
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
      identity_reference: link('259'),
      identity_threshold: 0.28,
      select: 'largest_face',
      fallback_detector: 'none',
      fallback_head_frac: 0.5,
      select_index: 0,
      identity_model: 'insightface',
      cut_detection: 'none',
      cut_threshold: 3,
      absent_shots: 'by_identity',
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
    add('240', 'MVEx_MaskCleanup', {
      threshold: 0.3,
      method: 'shrink_grow',
      'method.shrink': 12,
      'method.min_frames': 4,
      edge_grow: 16,
      masks: link('236'),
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
      undetected_frames: 'skip',
      feather_scales_with_crop: false,
      base_images: frames,
      refined_crops: crops,
      transform: link('163', 1),
      masks: link('236'),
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
    if (node.class_type === 'H3FaceTrackCrop' && !inputs.identity_reference)
      issues.add('H3FaceTrackCrop: update to a version supporting identity_reference.');
    for (const key of ['unet_name', 'vae_name', 'clip_name', 'lora_name', 'ckpt_name', 'detector', 'model']) {
      const value = node.inputs[key];
      if (typeof value !== 'string') continue;
      const spec = inputs[key];
      const choices = Array.isArray(spec) && Array.isArray(spec[0]) ? spec[0] : null;
      if (choices && !choices.includes(value)) issues.add(node.class_type + ': missing ' + value);
    }
  }
  return [...issues];
}
