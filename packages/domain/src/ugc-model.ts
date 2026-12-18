import { z } from 'zod';
import type { CreativeComposition } from './ugc-creative';
import {
  animationPlanSchema,
  animationClipSchema,
  requiredAnimationSlots,
  type AnimationClip,
} from './animation';
export const ugcImagePlanSchema = z
  .object({
    action: z.enum(['reuse', 'original', 'generate', 'cutout', 'composite']),
    prompt: z.string().max(6000).default(''),
    references: z.array(z.string().min(1).max(120)).max(8).default([]),
    aspect: z.enum(['9:16', '1:1', '16:9', '4:5', '3:2', '2:3']).default('9:16'),
    sources: z
      .array(z.url().refine((u) => u.startsWith('https://')))
      .max(8)
      .default([]),
    role: z.enum(['scene', 'environment', 'product', 'detail']).default('scene'),
  })
  .strict()
  .superRefine((p, c) => {
    if (new Set(p.references).size !== p.references.length)
      c.addIssue({ code: 'custom', message: 'Duplicate image dependency' });
    if (p.action === 'cutout' && p.references.length !== 1)
      c.addIssue({ code: 'custom', message: 'A cutout needs exactly one original source' });
  });
export const ugcImageProvenanceSchema = z
  .object({
    sourceUrl: z
      .url()
      .refine((u) => u.startsWith('https://'))
      .optional(),
    note: z.string().trim().min(1).max(1000),
    confirmed: z.boolean(),
  })
  .strict();
export type ImagePlan = z.infer<typeof ugcImagePlanSchema>;
export type ImageProvenance = z.infer<typeof ugcImageProvenanceSchema>;
export type Asset = {
  id: string;
  kind: string;
  path: string;
  fileId?: string;
  approved?: boolean;
  imagePlan?: ImagePlan;
  provenance?: ImageProvenance;
  versions?: string[];
};
// V3 director packs already contain prompts and dependencies in the source manifest.
export function legacyImagePlan(a: Record<string, unknown>): ImagePlan | undefined {
  const kind = String(a.kind ?? ''),
    path = String(a.path ?? ''),
    id = String(a.id ?? '');
  if (a.image_plan !== undefined) return ugcImagePlanSchema.parse(a.image_plan);
  const prompt = typeof a.image_prompt === 'string' ? a.image_prompt : '';
  const refs = Array.isArray(a.depends_on) ? a.depends_on : [];
  if (kind === 'creator_reference') return ugcImagePlanSchema.parse({ action: 'reuse' });
  if (kind === 'original_product_photo')
    return ugcImagePlanSchema.parse({
      action: 'original',
      prompt: typeof a.role === 'string' ? a.role : 'Use an authentic photo of the exact product variant.',
      sources: typeof a.source === 'string' && a.source.startsWith('https://') ? [a.source] : [],
      role: 'product',
      aspect: '1:1',
    });
  if (!prompt) return undefined;
  const cutout = kind === 'animation_product' && path.endsWith('_alpha.png');
  const composite =
    kind === 'animation_detail' &&
    refs.length === 2 &&
    /original product photograph|genuine product detail photo|preserve original/i.test(prompt);
  const environment = id === 'ENV' || kind === 'animation_background';
  const detail =
    kind === 'animation_detail' ||
    /hands[- ]only|hands preparing|hands opening|hands at|hands holding|hands applying|close.up of hands|close-up of Mehak.s hands/i.test(
      prompt,
    );
  return ugcImagePlanSchema.parse({
    action: cutout ? 'cutout' : composite ? 'composite' : 'generate',
    prompt,
    references: refs,
    role: environment ? 'environment' : cutout ? 'product' : detail ? 'detail' : 'scene',
    aspect: cutout ? '1:1' : '9:16',
  });
}
export function hydrateImagePlans(c: Campaign): Campaign {
  const registry = Array.isArray(c.source.asset_registry) ? c.source.asset_registry : [];
  const assets = c.assets.map((a) => {
    if (a.imagePlan) return a;
    const src = registry.find(
      (r: Record<string, unknown>) =>
        r && typeof r === 'object' && r.id === a.id && r.kind === a.kind && r.path === a.path,
    );
    const plan = src ? legacyImagePlan(src) : undefined;
    return plan ? { ...a, imagePlan: plan } : a;
  });
  validateImageDependencies(assets);
  return { ...c, assets };
}
export function imagePlanTarget(a: Asset) {
  return canonicalAnimationJson([a.imagePlan, a.fileId ?? null, a.approved ?? false, a.provenance ?? null]);
}
export function validateImageDependencies(assets: Asset[]) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const visited = new Set<string>(),
    stack = new Set<string>();
  function walk(a: Asset) {
    if (stack.has(a.id)) throw Error('Image dependency cycle: ' + a.id);
    if (visited.has(a.id)) return;
    stack.add(a.id);
    const p = a.imagePlan;
    if (p) {
      if (a.kind === 'creator_reference' && p.action !== 'reuse')
        throw Error('Canonical creator references must be reused');
      if (a.kind === 'original_product_photo' && p.action !== 'original')
        throw Error('Original product photos must not be generated');
      if (p.action === 'cutout' && byId.get(p.references[0]!)?.imagePlan?.action !== 'original')
        throw Error('Cutout requires a genuine original product photo');
      if (
        p.action === 'composite' &&
        (p.references.length !== 2 ||
          p.aspect !== '9:16' ||
          byId.get(p.references[0]!)?.imagePlan?.role !== 'environment' ||
          byId.get(p.references[1]!)?.imagePlan?.action !== 'original')
      )
        throw Error('Product composite needs a matching environment followed by one genuine original photo');
      for (const id of p.references) {
        const ref = byId.get(id);
        if (!ref) throw Error('Unknown image dependency: ' + id);
        walk(ref);
      }
    }
    stack.delete(a.id);
    visited.add(a.id);
  }
  assets.forEach(walk);
}
export function imageDependencies(c: Campaign, a: Asset) {
  return (a.imagePlan?.references ?? [])
    .map((id) => c.assets.find((x) => x.id === id))
    .filter((x): x is Asset => !!x);
}
export function imageDependencyReady(c: Campaign, a: Asset) {
  return imageDependencies(c, a).every((x) => !!x.fileId);
}
export function imageAssetSnapshot(c: Campaign, a: Asset) {
  return canonicalAnimationJson([
    a.fileId ?? null,
    a.approved ?? false,
    a.imagePlan,
    a.provenance ?? null,
    imageDependencies(c, a).map((x) => [x.id, x.fileId ?? null, x.approved ?? false, x.provenance ?? null]),
  ]);
}
export function mergeImagePlans(existing: Campaign, incoming: Campaign): Campaign {
  if (existing.id !== incoming.id || existing.product !== incoming.product)
    throw Error('Campaign identity mismatch');
  const plans = new Map(incoming.assets.map((a) => [a.id, a]));
  const assets = existing.assets.map((a) => {
    const p = plans.get(a.id);
    return p?.imagePlan && p.kind === a.kind && filename(p.path) === filename(a.path)
      ? { ...a, imagePlan: p.imagePlan }
      : a;
  });
  validateImageDependencies(assets);
  return { ...existing, assets };
}
export function replaceAssetFile(a: Asset, fileId: string): Asset {
  if (a.fileId === fileId) return { ...a, approved: true };
  return {
    ...a,
    fileId,
    approved: true,
    provenance: undefined,
    versions: [...new Set([...(a.versions ?? []), ...(a.fileId ? [a.fileId] : [])])]
      .filter((id) => id !== fileId)
      .slice(-20),
  };
}

export type Ref = { asset_id: string; role: string; target: string; order: number };
export type AudioSignal = {
  stream: boolean;
  peakDb: number | null;
  meanDb?: number | null;
  durationSec?: number | null;
  signal: boolean | null;
};
export type AudioDiagnostic = {
  status: string;
  error: string | null;
  workerId: string | null;
  audioName: string | null;
  audioFileId: string | null;
  uploadWorkerId: string | null;
  lockRequested: boolean | null;
  attached: boolean;
  output: AudioSignal | null;
  source: AudioSignal | null;
  dispatch?: {
    expectedName: string | null;
    expectedLock: boolean;
    inputs: { name: string | null; locked: boolean; startFrame: number; endFrame: number }[];
    matches: boolean;
  } | null;
  dispatchPromptId?: string | null;
  attachedVoiceJobId?: string | null;
  sourceIdentity?: string;
  sourceError?: string | null;
  inspectedAt?: string;
  savedPurpose?: AudioPurpose | null;
  comparison?: {
    correlation: number;
    offsetMs: number;
    sourceDurationSec: number;
    outputDurationSec: number;
  } | null;
};
export type AudioSource = 'native' | 'voice' | 'library';
export type AudioPurpose = 'dialogue' | 'narration' | 'music' | 'reference';
export type EditAudio = 'clip' | 'narration' | 'mix' | 'mute';
export type VoiceSelection = { workerId: string; profileId: string; profileRevision: string };
export type SpeechTakeRequest = {
  requestId: string;
  workerId: string;
  profileId: string;
  profileRevision: string;
  text: string;
  speed: number;
  jobId?: string;
};
export type Shot = {
  id: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  type: 'h3' | 'photo' | 'remotion';
  animation?: AnimationClip;
  animationJob?: string;
  animationRenderKey?: string;
  mode: 'dialogue' | 'vo' | 'nat';
  script: string;
  prompt: string;
  references: Ref[];
  firstFrame?: string;
  targetFrame?: string;
  photo?: string;
  effect?: string;
  audioFile?: string;
  binding?: 'ref' | 'i2v';
  voiceJob?: string;
  voiceRequest?: string;
  speechCandidate?: SpeechTakeRequest;
  previousVoiceJobs?: string[];
  voiceOverride?: VoiceSelection;
  voiceAdmission?: SpeechTakeRequest;
  job?: string;
  pending?: boolean;
  accepted?: boolean;
  previousJobs?: string[];
  audioSource?: AudioSource;
  audioLock?: boolean;
  audioPurpose?: AudioPurpose;
  audioLibraryId?: string;
  editAudio?: EditAudio;
  clipGain?: number;
  narrationGain?: number;
  audioDirty?: boolean;
  imageDirty?: boolean;
  diagnostic?: AudioDiagnostic;
  diagnosticJob?: string;
  audioReceipt?: { name: string; workerId: string; voiceJob: string };
};
export type SmartRange = { startFrame: number; endFrame: number };
export type SmartShot = {
  id: string;
  frames: number;
  startFrame: number;
  endFrame: number;
  protected: boolean;
  reason: string;
  activity: SmartRange[];
  speechActivity?: SmartRange[];
  speechDetector?: 'webrtc-vad' | 'energy-fallback' | 'not-speech';
  black: SmartRange[];
  freeze: SmartRange[];
  contactSheet?: string;
  narrationOffsetFrames: number;
  meanMotion: number;
};
export type SmartPlan = {
  version: 1;
  fps: 30;
  fingerprint: string;
  analysisExportId?: string;
  shots: SmartShot[];
  normalize: boolean;
  fade: boolean;
};
export type SmartReport = {
  durationSec: number;
  black: SmartRange[];
  freeze: SmartRange[];
  quiet: SmartRange[];
  integratedLufs: number | null;
  truePeakDb: number | null;
  warnings: string[];
  boundaryGaps?: { afterShot: string; beforeShot: string; seconds: number; protectedAction: boolean }[];
  originalDurationSec?: number;
  removedSec?: number;
  sourceExportId?: string;
  cuts?: { id: string; startFrame: number; endFrame: number; narrationOffsetFrames: number }[];
};
export type Campaign = {
  id: string;
  brand: string;
  product: string;
  creator: string;
  duration: number;
  assets: Asset[];
  shots: Shot[];
  source: Record<string, unknown>;
  projectId?: string;
  projectPending?: boolean;
  rightsConfirmed?: boolean;
  exportReviews?: Record<string, string[]>;
  smartPlan?: SmartPlan;
  creative?: CreativeComposition;
  creativeDrafts?: Record<string, CreativeComposition>;
  animationPlan?: AnimationClip[];
  captionDrafts?: Record<string, CreativeComposition>;
  captionSourceId?: string;
  smartReport?: SmartReport;
  videoWorker?: string;
  voiceWorker?: string;
  voiceId?: string;
  voiceRevision?: string;
  music?: string;
  roomtone?: string;
  sfx?: string;
  sfxAt?: number;
  review?: string[];
  musicGain?: number;
  roomtoneGain?: number;
  sfxGain?: number;
};
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Expected object');
  return v as Record<string, unknown>;
}
function str(v: unknown, label: string, max = 30000): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw Error('Invalid ' + label);
  return v.trim();
}
function num(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 600) throw Error('Invalid ' + label);
  return v;
}
function arr(v: unknown, label: string, max = 200): Record<string, unknown>[] {
  if (!Array.isArray(v) || v.length > max) throw Error('Invalid ' + label);
  return v.map(obj);
}
export const filename = (p: string) => p.split(/[\\/]/).pop() ?? p;
export function parseV2(raw: unknown): Campaign[] {
  const root = obj(raw);
  if (root.schema_version !== 'kemokem-ugc/2.0-proposed' && root.schema_version !== 'kemokem-ugc/2.0')
    throw Error('Expected Kemokem UGC V2 JSON');
  const campaigns = arr(root.campaigns, 'campaigns', 100);
  if (!campaigns.length) throw Error('No campaigns');
  const seen = new Set<string>();
  return campaigns.map((c) => {
    const id = str(c.id, 'campaign ID', 120);
    if (seen.has(id)) throw Error('Duplicate campaign ID');
    seen.add(id);
    if (c.aspectRatio !== '9:16') throw Error('V2 currently supports 9:16 only');
    const assets: Asset[] = arr(c.asset_registry, 'assets').map((a) => ({
      id: str(a.id, 'asset ID', 120),
      kind: str(a.kind, 'asset kind', 80),
      path: str(a.path, 'asset path', 500),
      ...(legacyImagePlan(a) ? { imagePlan: legacyImagePlan(a) } : {}),
    }));
    const assetIds = new Set(assets.map((a) => a.id));
    if (assetIds.size !== assets.length) throw Error('Duplicate asset ID');
    validateImageDependencies(assets);
    function asset(v: unknown) {
      const id = str(v, 'asset ID', 120);
      if (!assetIds.has(id)) throw Error('Unknown asset ' + id);
      return id;
    }
    const shared = arr(c.shared_references ?? [], 'shared references');
    const shots: Shot[] = [
      ...arr(c.segments, 'segments', 60).map((s) =>
        makeShot(s, s.type === 'remotion' ? 'remotion' : s.type === 'photo' ? 'photo' : 'h3'),
      ),
      ...arr(c.edit_inserts ?? [], 'edit inserts', 60).map((s) =>
        makeShot(s, s.type === 'remotion' ? 'remotion' : 'photo'),
      ),
    ];
    function makeShot(s: Record<string, unknown>, type: Shot['type']): Shot {
      const startSec = num(s.startSec, 'start'),
        endSec = num(s.endSec, 'end'),
        durationSec = endSec - startSec;
      if (
        durationSec < 1 ||
        durationSec > 10 ||
        (s.durationSec !== undefined && s.durationSec !== durationSec)
      )
        throw Error('Shot length must be 1–10 seconds and match its interval');
      const mode =
        s.audio_mode ??
        (type === 'remotion'
          ? typeof s.audio_script === 'string' && s.audio_script.trim()
            ? 'vo'
            : 'nat'
          : undefined);
      if (mode !== 'dialogue' && mode !== 'vo' && mode !== 'nat') throw Error('Unknown audio mode');
      if (type !== 'h3' && mode === 'dialogue') throw Error('Non-H3 scenes cannot have lip-synced dialogue');
      const references =
        type === 'h3'
          ? [...(s.inherit_shared === true ? shared : []), ...arr(s.references, 'references')]
              .map((r, i) => {
                const target = str(r.target, 'reference target', 80);
                if (
                  ![
                    'start_frame',
                    'model_reference',
                    'image_generation_only',
                    'qa_only',
                    'edit_source',
                  ].includes(target)
                )
                  throw Error('Unsupported reference role: ' + target);
                return {
                  asset_id: asset(r.asset_id),
                  role: str(r.role, 'role', 200),
                  target,
                  order: typeof r.order === 'number' ? r.order : i + 1,
                };
              })
              .sort((a, b) => a.order - b.order)
          : [];
      const firstFrame = type === 'h3' ? asset(s.first_frame_asset_id) : undefined;
      if (
        type === 'h3' &&
        (s.continuity !== 'shot' ||
          !references.some((r) => r.asset_id === firstFrame && r.target === 'start_frame'))
      )
        throw Error('V2 independent shots require an explicit starting reference and shot continuity');
      const animation = type === 'remotion' ? animationClipSchema.parse(s.animation) : undefined;
      if (
        animation &&
        (animation.mode !== 'replace' ||
          animation.config.aspect !== '9:16' ||
          animation.startFrame !== Math.round(startSec * 30) ||
          animation.endFrame !== Math.round(endSec * 30) ||
          requiredAnimationSlots(animation.config).some((i) => !assetIds.has(animation.assets[i]!)))
      )
        throw Error('Remotion scene requires a full-scene replacement animation with known assets');
      return {
        ...(animation ? { animation } : {}),
        id: str(s.id, 'shot ID', 120),
        type,
        startSec,
        endSec,
        durationSec,
        mode,
        script:
          mode === 'nat'
            ? ''
            : type === 'remotion' && (s.audio_script === undefined || s.audio_script === '')
              ? ''
              : str(s.audio_script, 'speech', 4000),
        prompt: type === 'h3' ? str(s.h3_prompt, 'H3 prompt') : '',
        references,
        firstFrame,
        targetFrame: s.target_frame_asset_id ? asset(s.target_frame_asset_id) : undefined,
        photo: type === 'photo' ? asset(s.asset_id) : undefined,
        effect: typeof s.effect === 'string' ? s.effect : undefined,
        audioFile: typeof s.audio_file === 'string' ? s.audio_file : undefined,
        binding: s.binding === 'i2v' || s.binding === 'ref' ? s.binding : undefined,
        audioSource:
          s.audio_source === 'native' || s.audio_source === 'voice' || s.audio_source === 'library'
            ? s.audio_source
            : undefined,
        audioLock: typeof s.audio_lock === 'boolean' ? s.audio_lock : undefined,
        audioPurpose:
          s.audio_purpose === 'dialogue' ||
          s.audio_purpose === 'narration' ||
          s.audio_purpose === 'music' ||
          s.audio_purpose === 'reference'
            ? s.audio_purpose
            : undefined,
        editAudio:
          s.edit_audio === 'clip' ||
          s.edit_audio === 'narration' ||
          s.edit_audio === 'mix' ||
          s.edit_audio === 'mute'
            ? s.edit_audio
            : undefined,
      };
    }
    shots.sort((a, b) => a.startSec - b.startSec);
    const duration = num(c.final_duration_sec, 'runtime');
    if (
      !shots.length ||
      new Set(shots.map((s) => s.id)).size !== shots.length ||
      shots.some((s, i) => s.startSec !== (i ? shots[i - 1]!.endSec : 0)) ||
      shots.at(-1)?.endSec !== duration
    )
      throw Error('Timeline has gaps, overlaps, duplicate IDs or incorrect runtime');
    const animationPlan =
      c.animation_plan === undefined ? undefined : animationPlanSchema.parse(c.animation_plan);
    if (
      animationPlan?.some(
        (a) =>
          a.endFrame > Math.round(duration * 30) ||
          requiredAnimationSlots(a.config).some((i) => !assetIds.has(a.assets[i]!)),
      )
    )
      throw Error('Animation plan has invalid timing or unknown asset IDs');
    return promotePhotoAnimations({
      ...(animationPlan ? { animationPlan } : {}),
      id,
      brand: str(c.brand, 'brand', 200),
      product: str(c.product, 'product', 200),
      creator: str(c.creator, 'creator', 200),
      duration,
      assets,
      shots,
      source: c,
    });
  });
}
export function matchAsset(a: Asset, files: { id: string; fileName: string }[]): string | undefined {
  const matches = files.filter((f) => f.fileName.toLowerCase() === filename(a.path).toLowerCase());
  return matches.length === 1 ? matches[0]!.id : undefined;
}
export function renderReferences(c: Campaign, s: Shot, identity?: string) {
  if (!s.binding) throw Error('Choose actual H3 binding: reference mode or one-image start-frame mode.');
  const refs = s.references.filter((r) => r.target === 'start_frame' || r.target === 'model_reference');
  const selected =
    s.binding === 'i2v'
      ? refs.filter((r) => r.target === 'start_frame' && r.asset_id === s.firstFrame)
      : refs;
  if (!selected.length || selected.length > 8 || (s.binding === 'i2v' && selected.length !== 1))
    throw Error('Unsupported H3 input count. Current API limit is eight; revise binding explicitly.');
  return selected.map((r) => {
    const a = c.assets.find((a) => a.id === r.asset_id);
    const fileId = a?.fileId || (a?.kind === 'creator_reference' ? identity : undefined);
    if (!fileId) throw Error('Add image ' + r.asset_id);
    return { fileId, role: r.role, target: r.target };
  });
}

/** Keep all planned model references by default. Never silently switch to a single image. */
export function defaultBinding(s: Shot): 'ref' | 'i2v' {
  return (
    s.binding ??
    (s.references.filter((r) => r.target === 'start_frame' || r.target === 'model_reference').length === 1
      ? 'i2v'
      : 'ref')
  );
}
export function audioRoute(s: Shot) {
  const source: AudioSource =
    s.type !== 'h3'
      ? 'native'
      : (s.audioSource ?? (s.mode === 'dialogue' || (s.mode === 'vo' && !s.job) ? 'voice' : 'native'));
  const lock = s.type === 'h3' && source !== 'native' && (s.audioLock ?? true);
  const purpose: AudioPurpose =
    s.audioPurpose ?? (s.mode === 'dialogue' ? 'dialogue' : s.mode === 'vo' ? 'narration' : 'reference');
  const edit: EditAudio =
    s.editAudio ??
    (s.mode === 'vo' && (s.type !== 'h3' || source === 'native')
      ? 'narration'
      : s.type !== 'h3'
        ? 'mute'
        : 'clip');
  return { source, lock, purpose, edit };
}
/** Normalize new UGC H3 submissions; old exports and render receipts stay intact.
 * Speech uses the approved recording; natural-only shots need a chosen audio bed.
 */
export function lockedH3Shot(s: Shot): Shot {
  if (s.type !== 'h3') return s;
  const before = audioRoute(s);
  const audioSource: AudioSource = before.source === 'library' || s.mode === 'nat' ? 'library' : 'voice';
  const editAudio: EditAudio = audioSource === 'voice' && before.edit === 'mix' ? 'clip' : before.edit;
  const changed = before.source !== audioSource || !before.lock;
  return {
    ...s,
    audioSource,
    audioLock: true,
    editAudio,
    ...(s.job && changed ? { audioDirty: true, accepted: false } : {}),
  };
}
export function needsVoice(s: Shot) {
  const a = audioRoute(s);
  return (s.type === 'h3' && a.source === 'voice') || a.edit === 'narration' || a.edit === 'mix';
}
export function routingError(s: Shot) {
  const a = audioRoute(s);
  if (s.type !== 'h3' && (a.edit === 'clip' || a.edit === 'mix'))
    return 'A non-H3 scene has no generated clip audio.';
  if (a.source === 'library' && !s.audioLibraryId) return 'Select one library audio file.';
  if (needsVoice(s) && !s.script.trim()) return 'Provide a VoiceStudio script.';
  if (a.source === 'voice' && a.edit === 'mix')
    return 'Mixing the same narration with H3-conditioned speech could duplicate it. Choose clip audio or narration replacement.';
  if (a.edit === 'mix' && (a.purpose === 'dialogue' || s.mode === 'dialogue'))
    return 'Do not mix narration over on-camera dialogue.';
  return null;
}
/** Evidence is scoped to the current take; a configured change needs a new take. */
export function dialogueVerified(s: Shot) {
  const a = audioRoute(s);
  if (s.audioDirty) return false;
  if (s.type !== 'h3') return true;
  const d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
  const mustCheck =
    !!s.audioSource || a.source !== 'native' || (a.purpose === 'dialogue' && a.edit !== 'mute');
  if (!mustCheck) return true;
  if (!s.job || !d || d.status !== 'SUCCEEDED') return false;
  if (d.dispatch?.matches === false || (s.audioSource && !d.dispatch)) return false;
  if (a.source === 'native')
    return (
      !d.attached &&
      d.lockRequested !== true &&
      !!d.output &&
      ((a.purpose === 'dialogue' ||
        (a.purpose === 'narration' && a.edit === 'clip') ||
        (a.purpose === 'music' && a.edit === 'clip')) &&
      a.edit !== 'mute'
        ? d.output.signal === true
        : true)
    );
  if (!d.attached || d.lockRequested !== a.lock || d.source?.signal !== true) return false;
  if (a.source === 'library' && d.audioFileId !== s.audioLibraryId) return false;
  if (a.source === 'voice' && s.audioReceipt && d.audioName !== s.audioReceipt.name) return false;
  if (a.source === 'voice' && d.attachedVoiceJobId && d.attachedVoiceJobId !== s.voiceJob) return false;
  return d.output?.signal === true;
}
export function shotName(s: Shot) {
  if (s.type === 'remotion') return s.animation?.config.name ?? 'Remotion animation';
  if (s.type === 'photo') return 'Product photo';
  const label = s.references.find((r) => r.target === 'start_frame')?.role;
  return label?.replace(/[_-]/g, ' ') || s.id;
}

export function speechFits(job: { status: string; durationMs?: number } | undefined, durationSec: number) {
  return (
    job?.status === 'SUCCEEDED' &&
    typeof job.durationMs === 'number' &&
    job.durationMs > 0 &&
    job.durationMs <= durationSec * 1000
  );
}
/** Switch only after a successful, duration-checked take has been selected by the user. */
export function selectSpeechTake(s: Shot, jobId: string): Partial<Shot> {
  if (s.voiceJob === jobId) return {};
  const previousVoiceJobs = [
    ...new Set([...(s.previousVoiceJobs ?? []), ...(s.voiceJob ? [s.voiceJob] : [])]),
  ].filter((id) => id !== jobId);
  const usesH3 = s.type === 'h3' && audioRoute(s).source === 'voice';
  const affectsEdit = ['narration', 'mix'].includes(audioRoute(s).edit);
  return {
    voiceJob: jobId,
    voiceRequest: s.speechCandidate?.jobId === jobId ? s.speechCandidate.requestId : undefined,
    previousVoiceJobs,
    speechCandidate: s.speechCandidate?.jobId === jobId ? undefined : s.speechCandidate,
    audioDirty: s.audioDirty || (!!s.job && usesH3),
    accepted: usesH3 || affectsEdit ? false : s.accepted,
  };
}

/** Prefer an explicit campaign choice, then a remembered enabled worker, then the
 * requested RTX 3090 default. Never silently reroute an explicitly selected worker. */
export function defaultH3Worker(
  explicit: string | undefined,
  remembered: string | undefined,
  workers: readonly { id: string; label: string; enabled: boolean }[],
): string | undefined {
  const enabled = workers.filter((w) => w.enabled);
  if (explicit) return enabled.find((w) => w.id === explicit)?.id;
  if (remembered && enabled.some((w) => w.id === remembered)) return remembered;
  const preferred = enabled.filter((w) => /\bRTX\s*3090\b/i.test(w.label));
  return preferred.length === 1 ? preferred[0]!.id : enabled.length === 1 ? enabled[0]!.id : undefined;
}
/** Only Mehak gets this fallback, and only an exact known voice revision. Creator
 * production defaults and per-campaign/per-shot overrides take precedence. */
export function mehakVoiceDefault(
  creator: string,
  workers: readonly {
    id: string;
    label: string;
    available: boolean;
    profiles: readonly { id: string; name: string; revision: string }[];
  }[],
): (VoiceSelection & { speed: number }) | undefined {
  if (!/^mehak(?:\s|$)/i.test(creator.trim())) return undefined;
  const matches = workers
    .filter((w) => w.available && /\bRTX\s*3060\b/i.test(w.label))
    .flatMap((w) =>
      w.profiles
        .filter((v) => v.name === 'mehak-sound' && v.revision.startsWith('fa5658dc'))
        .map((v) => ({ workerId: w.id, profileId: v.id, profileRevision: v.revision, speed: 1 })),
    );
  return matches.length === 1 ? matches[0] : undefined;
}

/** A shot override is an exact worker/profile/revision tuple, never a name match. */
export function resolveVoiceSelection(
  c: Campaign,
  s: Shot | undefined,
  defaults?: VoiceSelection,
): VoiceSelection | undefined {
  if (s?.voiceOverride) return s.voiceOverride;
  if (c.voiceWorker !== undefined || c.voiceId !== undefined || c.voiceRevision !== undefined) {
    const workerId = c.voiceWorker ?? defaults?.workerId,
      profileId = c.voiceId ?? defaults?.profileId,
      profileRevision = c.voiceRevision ?? defaults?.profileRevision;
    return workerId && profileId && profileRevision ? { workerId, profileId, profileRevision } : undefined;
  }
  return defaults;
}

/** Migration adds missing campaign IDs; the server always wins on an existing ID. */
export function mergeLocalUgcCampaigns(remote: Campaign[], local: Campaign[]): Campaign[] {
  const ids = new Set(remote.map((c) => c.id));
  return [
    ...remote,
    ...local.filter((c) => {
      if (ids.has(c.id)) return false;
      ids.add(c.id);
      return true;
    }),
  ];
}

/** Fingerprint only fields that affect edit media, never review or mutable job diagnostics. */
export function smartFingerprint(c: Campaign): string {
  return JSON.stringify([
    c.projectId,
    c.music,
    c.roomtone,
    c.sfx,
    c.sfxAt,
    c.musicGain,
    c.roomtoneGain,
    c.sfxGain,
    c.shots.map((s) => [
      s.id,
      s.durationSec,
      s.job,
      s.photo,
      c.assets.find((a) => a.id === s.photo)?.fileId,
      s.voiceJob,
      s.mode,
      audioRoute(s).edit,
      s.clipGain,
      s.narrationGain,
      s.audioDirty,
      s.prompt,
      ...(s.imageDirty ? ['changed-images'] : []),
      ...(s.type === 'remotion' ? [s.animationJob, animationRenderKey(c, s)] : []),
    ]),
    ...(c.animationPlan?.length ? [canonicalAnimationJson(c.animationPlan)] : []),
  ]);
}
export function smartFrames(p: SmartPlan) {
  return p.shots.reduce((n, s) => n + s.endFrame - s.startFrame, 0);
}
export function smartPlanIssues(p: SmartPlan, c: Campaign): string[] {
  const errors: string[] = [];
  if (p.fingerprint !== smartFingerprint(c)) errors.push('Sources or mix settings changed. Analyze again.');
  if (p.fps !== 30 || p.version !== 1 || p.shots.length !== c.shots.length) errors.push('Invalid edit plan.');
  for (let i = 0; i < p.shots.length; i++) {
    const s = p.shots[i]!,
      x = c.shots[i];
    if (
      !x ||
      s.id !== x.id ||
      s.frames !== Math.round(x.durationSec * 30) ||
      ![s.startFrame, s.endFrame, s.narrationOffsetFrames].every(Number.isInteger) ||
      s.startFrame < 0 ||
      s.endFrame > s.frames ||
      s.endFrame - s.startFrame < 15
    ) {
      errors.push(s.id + ': invalid trim.');
      continue;
    }
    if ((s.protected || animationProtected(c, x)) && (s.startFrame !== 0 || s.endFrame !== s.frames))
      errors.push(s.id + ': protected action; unlock explicitly before trimming.');
    if (animationProtected(c, x) && s.narrationOffsetFrames)
      errors.push(s.id + ': animation narration timing is protected.');
    if (s.activity.some((a) => a.startFrame < s.startFrame || a.endFrame > s.endFrame))
      errors.push(s.id + ': trim would remove detected audio activity.');
    if (
      Math.abs(s.narrationOffsetFrames) > 15 ||
      (s.narrationOffsetFrames && (audioRoute(x).edit !== 'narration' || x.mode === 'dialogue'))
    )
      errors.push(s.id + ': J/L offset only for independent narration, max 0.5s.');
  }
  const total = smartFrames(p);
  let cursor = 0;
  const spoken: { id: string; start: number; end: number; shifted: boolean }[] = [];
  for (const [i, s] of p.shots.entries()) {
    const shot = c.shots[i];
    if (!shot) continue;
    for (const a of s.activity) {
      const start = cursor + a.startFrame - s.startFrame + s.narrationOffsetFrames,
        end = cursor + a.endFrame - s.startFrame + s.narrationOffsetFrames;
      if (start < 0 || end > total) errors.push(s.id + ': shifted audio would be clipped.');
      if (shot.mode !== 'nat' || ['narration', 'mix'].includes(audioRoute(shot).edit))
        spoken.push({ id: s.id, start, end, shifted: !!s.narrationOffsetFrames });
    }
    cursor += s.endFrame - s.startFrame;
  }
  for (let i = 0; i < spoken.length; i++)
    for (let j = i + 1; j < spoken.length; j++) {
      const a = spoken[i]!,
        b = spoken[j]!;
      if (a.id !== b.id && (a.shifted || b.shifted) && a.start < b.end && b.start < a.end)
        errors.push(a.id + '/' + b.id + ': shifted speech overlaps.');
    }
  if (c.sfx) {
    let at = 0;
    const cue = Math.round((c.sfxAt ?? 20.8) * 30);
    for (const s of p.shots) {
      if (cue >= at && cue < at + s.frames && (cue - at < s.startFrame || cue - at >= s.endFrame))
        errors.push(s.id + ': sound effect cue is in a removed interval.');
      at += s.frames;
    }
  }
  return [...new Set(errors)];
}

export function audioDifferences(s: Shot): string[] {
  const d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
  if (!d) return [];
  const a = audioRoute(s),
    out: string[] = [];
  const actual = d.audioFileId ? 'library' : d.attached ? 'voice' : 'native';
  if (actual !== a.source) out.push('Source: ' + actual + ' → ' + a.source);
  if (d.lockRequested !== null && d.lockRequested !== a.lock)
    out.push('Audio Lock: ' + (d.lockRequested ? 'ON' : 'OFF') + ' → ' + (a.lock ? 'ON' : 'OFF'));
  if (d.savedPurpose && d.savedPurpose !== a.purpose)
    out.push('Purpose: ' + d.savedPurpose + ' → ' + a.purpose);
  if (a.source === 'voice' && d.attachedVoiceJobId && d.attachedVoiceJobId !== s.voiceJob)
    out.push(
      'Speech take changed (rendered ' +
        d.attachedVoiceJobId.slice(0, 8) +
        ' → selected ' +
        (s.voiceJob?.slice(0, 8) ?? 'none') +
        ')',
    );
  if (a.source === 'library' && d.audioFileId !== s.audioLibraryId) out.push('Library recording changed');
  return out;
}
/** Only restore settings for a take with identifiable saved input, purpose and lock. */
export function restoreRenderedRoute(s: Shot): Partial<Shot> | null {
  const d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
  if (
    !s.job ||
    s.pending ||
    !s.audioDirty ||
    !d ||
    d.status !== 'SUCCEEDED' ||
    !d.savedPurpose ||
    d.lockRequested === null ||
    d.dispatch?.matches !== true
  )
    return null;
  const source: AudioSource = d.audioFileId ? 'library' : d.attached ? 'voice' : 'native';
  if (source === 'voice' && (!d.attachedVoiceJobId || d.source?.signal !== true)) return null;
  const p: Partial<Shot> = {
    audioSource: source,
    audioLock: d.lockRequested,
    audioPurpose: d.savedPurpose,
    audioLibraryId: d.audioFileId ?? undefined,
    audioDirty: false,
    accepted: false,
  };
  if (source === 'voice' && d.attachedVoiceJobId) {
    Object.assign(p, selectSpeechTake(s, d.attachedVoiceJobId), { audioDirty: false, accepted: false });
  }
  return dialogueVerified({ ...s, ...p }) && !routingError({ ...s, ...p }) ? p : null;
}
export type AssemblyIssue = {
  shotId?: string;
  message: string;
  action: 'settings' | 'audio' | 'assets' | 'inspect' | 'render' | 'queue';
};
export function assemblyIssues(
  c: Campaign,
  voiceReady: (s: Shot) => boolean,
  videoStatus: (s: Shot) => string | undefined,
): AssemblyIssue[] {
  const out: AssemblyIssue[] = [];
  if (!c.projectId) out.push({ message: 'Production project is missing.', action: 'settings' });
  for (const s of c.shots) {
    const add = (message: string, action: AssemblyIssue['action']) =>
      out.push({ shotId: s.id, message, action });
    const problem = routingError(s);
    if (problem) add(problem, 'audio');
    if (!voiceReady(s)) add('Required speech missing, failed or too long.', 'audio');
    if (s.type === 'remotion') {
      if (
        !s.animation ||
        requiredAnimationSlots(s.animation.config).some(
          (i) => !c.assets.some((a) => a.id === s.animation!.assets[i] && a.fileId),
        )
      )
        add('Add missing animation images.', 'assets');
      if (
        !s.animationJob ||
        s.animationRenderKey !== animationRenderKey(c, s) ||
        videoStatus(s) !== 'SUCCEEDED'
      )
        add('Generate or regenerate this Remotion scene.', 'render');
      continue;
    }
    if (s.type === 'photo') {
      if (!c.assets.some((a) => a.id === s.photo && a.fileId))
        add('Add the original product photo.', 'assets');
      continue;
    }
    if (s.pending) {
      add('Job admission uncertain. Inspect queue.', 'queue');
      continue;
    }
    if (!s.job) {
      add('Video has not been generated.', 'render');
      continue;
    }
    if (videoStatus(s) !== 'SUCCEEDED') {
      add(
        'Video status: ' + (videoStatus(s) ?? 'unverified') + '.',
        videoStatus(s) === 'FAILED' || videoStatus(s) === 'CANCELLED' ? 'render' : 'queue',
      );
      continue;
    }
    if (s.imageDirty) {
      add('Reference images changed. Regenerate this shot; previous take is preserved.', 'render');
      continue;
    }
    if (s.audioDirty) {
      add(
        'Rendered audio is outdated. ' +
          (audioDifferences(s).join('; ') || 'Inspect the existing take to compare settings.'),
        'render',
      );
      continue;
    }
    if (!dialogueVerified(s)) {
      const d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
      add(
        d?.output?.signal === false
          ? 'Rendered audio is missing or near silent.'
          : d?.dispatch?.matches === false
            ? 'Dispatched audio input/lock differs from the request.'
            : d?.sourceError
              ? 'Source inspection failed: ' + d.sourceError
              : 'Audio route or output is not verified.',
        'inspect',
      );
    }
  }
  return out;
}

/** Old Director Kit V2.1 full-photo replacement plans become native scene renders.
 * Overlays and partial replacements stay post-assembly clips. Never generate both. */
export function promotePhotoAnimations(c: Campaign): Campaign {
  const used = new Set<string>();
  const shots = c.shots.map((s) => {
    if (s.type !== 'photo') return s;
    const overlaps = (c.animationPlan ?? []).filter(
      (a) => a.startFrame < Math.round(s.endSec * 30) && a.endFrame > Math.round(s.startSec * 30),
    );
    const a = overlaps[0];
    if (
      overlaps.length !== 1 ||
      !a ||
      a.mode !== 'replace' ||
      a.startFrame !== Math.round(s.startSec * 30) ||
      a.endFrame !== Math.round(s.endSec * 30)
    )
      return s;
    used.add(a.id);
    return { ...s, type: 'remotion' as const, animation: a };
  });
  return { ...c, shots, animationPlan: c.animationPlan?.filter((a) => !used.has(a.id)) };
}
export function canonicalAnimationJson(v: unknown): string {
  function sorted(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(sorted);
    if (x && typeof x === 'object')
      return Object.fromEntries(
        Object.entries(x)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, sorted(v)]),
      );
    return x;
  }
  return JSON.stringify(sorted(v));
}
export function animationRenderKey(c: Campaign, s: Shot) {
  if (s.type !== 'remotion' || !s.animation) return '';
  return canonicalAnimationJson([
    s.animation,
    Math.round(s.durationSec * 30),
    requiredAnimationSlots(s.animation.config).map((i) => {
      const a = c.assets.find((a) => a.id === s.animation!.assets[i]);
      return [i, a?.fileId, a?.approved];
    }),
  ]);
}
export function animationProtected(c: Campaign, s: Shot) {
  return (
    s.type === 'remotion' ||
    !!c.animationPlan?.some(
      (a) => a.startFrame < Math.round(s.endSec * 30) && a.endFrame > Math.round(s.startSec * 30),
    )
  );
}
/** Preserve animation timing exactly by protecting all intersecting source shots;
 * shift the interval by cuts to earlier shots. Refuse destructive historical cuts. */
export function remapAnimationPlan(c: Campaign, cuts: SmartReport['cuts']): AnimationClip[] {
  if (!cuts) return structuredClone(c.animationPlan ?? []);
  if (cuts.length !== c.shots.length || cuts.some((x, i) => x.id !== c.shots[i]!.id))
    throw Error('Animation remap requires matching source cuts');
  let at = 0;
  const segments = cuts.map((x, i) => {
    const shot = c.shots[i]!,
      start = Math.round(shot.startSec * 30) + x.startFrame,
      end = Math.round(shot.startSec * 30) + x.endFrame;
    if (x.startFrame < 0 || x.endFrame > Math.round(shot.durationSec * 30) || end <= start)
      throw Error('Invalid source cuts');
    const mapped = { start, end, at };
    at += end - start;
    return mapped;
  });
  return (c.animationPlan ?? []).map((a) => {
    const intersections = segments
      .map((s) => ({ ...s, lo: Math.max(s.start, a.startFrame), hi: Math.min(s.end, a.endFrame) }))
      .filter((s) => s.hi > s.lo);
    if (intersections.reduce((n, s) => n + s.hi - s.lo, 0) !== a.endFrame - a.startFrame)
      throw Error('Smart Edit removed planned animation frames. Reanalyze with animation protection.');
    const first = intersections[0];
    if (!first) throw Error('Animation outside source');
    const startFrame = first.at + first.lo - first.start;
    return { ...a, startFrame, endFrame: startFrame + a.endFrame - a.startFrame };
  });
}

/** Additional animation media must not modify inputs of previously generated footage. */
export const animationAssetKinds = [
  'animation_product',
  'animation_background',
  'animation_foreground',
  'animation_detail',
] as const;
export type AnimationAssetKind = (typeof animationAssetKinds)[number];
export function isAnimationAsset(a: Asset) {
  return (animationAssetKinds as readonly string[]).includes(a.kind);
}
export function campaignAssetUsage(c: Campaign) {
  const used = new Set<string>(),
    locked = new Set<string>();
  const clip = (a: AnimationClip) =>
    requiredAnimationSlots(a.config).forEach((i) => {
      if (a.assets[i]) used.add(a.assets[i]!);
    });
  // Plans are references too, even before a dependent image has been generated.
  for (const a of c.assets) for (const ref of a.imagePlan?.references ?? []) used.add(ref);
  for (const s of c.shots) {
    const refs = [s.firstFrame, s.targetFrame, s.photo, ...s.references.map((r) => r.asset_id)].filter(
      (x): x is string => !!x,
    );
    refs.forEach((id) => used.add(id));
    if (s.pending) refs.forEach((id) => locked.add(id));
    if (s.animation) {
      clip(s.animation);
    }
  }
  (c.animationPlan ?? []).forEach(clip);
  for (const draft of [
    c.creative,
    ...Object.values(c.creativeDrafts ?? {}),
    ...Object.values(c.captionDrafts ?? {}),
  ]) {
    draft?.tracks.forEach((t) => {
      if (t.kind === 'photo') used.add(t.assetId);
    });
    draft?.animations?.forEach(clip);
  }
  return { used, locked };
}
export function campaignAssetsReady(c: Campaign) {
  const { used } = campaignAssetUsage(c);
  return c.assets.every((a) => (isAnimationAsset(a) && !used.has(a.id)) || !!a.fileId);
}
export function animationAssetEditIssues(before: Campaign, after: Campaign): string[] {
  const errors: string[] = [];
  const { locked } = campaignAssetUsage(before),
    { used } = campaignAssetUsage(after);
  const next = new Map(after.assets.map((a) => [a.id, a]));
  for (const a of before.assets) {
    const n = next.get(a.id);
    if (!n && used.has(a.id)) errors.push('Asset ' + a.path + ' is used by a scene or saved edit.');
    if (
      locked.has(a.id) &&
      (!n || n.fileId !== a.fileId || n.approved !== a.approved || n.kind !== a.kind || n.path !== a.path)
    )
      errors.push(
        'Asset ' + a.path + ' has an uncertain submission. Reconcile the shot before replacing its image.',
      );
  }
  return errors;
}

/** Updating a draft binding does not mutate historical job inputs or exported files.
 * Keep the selected take for preview, but mark only affected H3 shots for rerender. */
export function reconcileAssetChanges(before: Campaign, after: Campaign): Campaign {
  const previous = new Map(before.assets.map((a) => [a.id, a]));
  const changed = new Set(
    after.assets
      .filter((a) => previous.has(a.id) && previous.get(a.id)?.fileId !== a.fileId)
      .map((a) => a.id),
  );
  if (!changed.size) return after;
  const assets = after.assets.map((a) => {
    const old = previous.get(a.id);
    if (!old || !changed.has(a.id)) return a;
    return {
      ...a,
      versions: [
        ...new Set([...(a.versions ?? []), ...(old.versions ?? []), ...(old.fileId ? [old.fileId] : [])]),
      ]
        .filter((id) => id !== a.fileId)
        .slice(-20),
    };
  });
  const shots = after.shots.map((s) => {
    const actual = s.references
      .filter((r) => r.target === 'start_frame' || r.target === 'model_reference')
      .filter(
        (r) => defaultBinding(s) !== 'i2v' || (r.target === 'start_frame' && r.asset_id === s.firstFrame),
      );
    const old = before.shots.find((x) => x.id === s.id);
    if (s.type === 'h3' && s.job && old?.job === s.job && actual.some((r) => changed.has(r.asset_id)))
      return { ...s, imageDirty: true, accepted: false };
    if (
      (s.type === 'photo' && s.photo && changed.has(s.photo)) ||
      (s.type === 'remotion' &&
        s.animation &&
        requiredAnimationSlots(s.animation.config).some((i) => changed.has(s.animation!.assets[i]!)))
    )
      return { ...s, accepted: false };
    return s;
  });
  return { ...after, assets, shots, review: [] };
}

/** Visual-only draft edits can be committed without changing any admitted render or speech receipt. */
export type UgcRunLock = { campaignId: string; status: string; mode?: string; shotId?: string };
export function canEditUgcVisualDraft(run: UgcRunLock | null | undefined, c: Campaign, shot: Shot): boolean {
  if (shot.type !== 'h3' || shot.job || shot.pending) return false;
  if (!run || !['QUEUED', 'RUNNING'].includes(run.status) || run.campaignId !== c.id) return true;
  if (run.mode === 'shot' && run.shotId === shot.id) return false;
  return ['videos', 'complete', 'shot'].includes(run.mode ?? '');
}
export function ugcVisualDraft(shot: Shot) {
  return { prompt: shot.prompt, references: shot.references, binding: shot.binding };
}

/** Changing the profile for a *future* recording never replaces the selected audio receipt. */
export function canEditUgcNextVoice(run: UgcRunLock | null | undefined, c: Campaign, shot: Shot): boolean {
  if (!shot.voiceJob || shot.pending || (shot.speechCandidate && !shot.speechCandidate.jobId)) return false;
  return (
    !run ||
    !['QUEUED', 'RUNNING'].includes(run.status) ||
    run.campaignId !== c.id ||
    !(run.mode === 'retake' && run.shotId === shot.id)
  );
}
