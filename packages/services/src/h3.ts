import { nativeRenderPolicyAllows } from './workflow-dispatch-policy';
import { stopOwnedComfyPrompts } from './comfy-stop';
import { prepareLongVideoMedia, type LongVideoMediaPlan } from './long-videos';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  generationJobs,
  generationOutputs,
  gpuWorkers,
  h3Drafts,
  sql,
  type Db,
  type H3Continuity,
  type H3ImageDraft,
  type H3SegmentDraft,
  type H3TaskMode,
} from '@creatoros/db';
import {
  H3_MEGAPIXEL_MODE,
  LONG_VIDEO_H3_DEFAULTS,
  h3AspectRatio,
  h3Canvas,
  h3ScaledCanvas,
  longVideoH3Settings,
  type H3SamplingMode,
} from '@creatoros/domain';
import { readAgentFileBytes } from './agent-file';
import {
  bypassFaceChunk,
  finishFaceChunk,
  prepareFaceChunk,
  retryFaceChunkAfterOom,
  type FaceState,
} from './face-refine';
import { isNoFaceError, isGpuMemoryError } from './face-refine-graph';
import { audit } from './audit';
import {
  fileForWorker,
  linkRecentGeneratedOutputs,
  machineQueue,
  readComfyInputCopy,
  readWorkerQueue,
} from './comfy';
import { notifyGenerationReady } from './notifications';
import { requestH3OutputScan } from './h3-output-scan';
import { findH3ShotOutput, stitchH3Shots, uploadH3ContextFrame, type H3ShotOutput } from './h3-shot-assembly';
import { assertRunSubmission, runEvent, setAutomatedProjectStage } from './production-run';
import { AppError, badRequest, conflict, type Ctx, type ServiceEnv } from './types';

const PROVIDER = 'comfyui-h3';
const WORKFLOW = 'MINIMAX H3 Motion Context FINAL API.json';

export const H3_MOTION_CONTRACT = [
  'H3 TIMING CONTRACT:',
  'Use one-to-one real-time playback for the entire requested duration.',
  'When a motion reference is attached, match its source cadence and elapsed action beats.',
  'Keep continuous grounded movement, stable camera timing, and native 24 fps.',
  'Preserve the action order, starting pose, ending pose, and transitions through the full clip.',
].join('\n');

export function hardenH3Prompt(prompt: string) {
  return [prompt.trim(), H3_MOTION_CONTRACT].filter(Boolean).join('\n\n').slice(0, 16000);
}
const MISSING = `The MiniMax workflow ${WORKFLOW} is not in this install.`;
const FPS = 24;
const MAX_SEGMENTS = 8;
const MAX_SECONDS = 30;

/** Frames of audio on a segment. A trim cannot run past the segment. */
export function h3AudioFrames(segmentFrames: number, spanSec: number | null): number {
  if (spanSec == null) return segmentFrames;
  return Math.max(1, Math.min(segmentFrames, Math.round(spanSec * FPS)));
}

const rowsOf = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

export interface H3Form {
  projectId: string | null;
  workerId: string | null;
  imageFileId: string | null;
  imageUploadName: string | null;
  imageUploadWorkerId: string | null;
  prompt: string;
  aspectRatio: string;
  megapixels: number;
  resolution?: string;
  upscaleBy?: number;
  samplingMode?: H3SamplingMode;
  transitionRatio?: number;
  lowresScale?: number;
  highresTiling?: boolean;
  tileCount?: number;
  audioLocked: boolean;
  shareAudio: boolean;
  videoLocked: boolean;
  shareVideo: boolean;
  segments: H3SegmentDraft[];
}

type Graph = Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;

interface BuiltSegment {
  continuity: H3Continuity;
  taskMode: H3TaskMode;
  refImageSize?: 'max' | 'match';
  prompt: string;
  images: { name: string; shared: boolean }[];
  audioName: string | null;
  /** Only a segment whose source is locked should constrain its generated audio. */
  audioLocked?: boolean;
  durationSec: number;
  /** Trimmed audio length. Null means the whole file, spanning this segment. */
  audioSpanSec?: number | null;
  videoName?: string | null;
  /** Trimmed reference-video length. Null means the whole file, spanning this segment. */
  videoSpanSec?: number | null;
}

let cached: { path: string; mtimeMs: number; sha256: string; graph: Graph; prompt: string } | null = null;

function findFile(name: string): string | null {
  const candidates = [
    resolve(process.cwd(), 'docs/comfy', name),
    resolve(process.cwd(), 'packages/services/h3', name),
    resolve(process.cwd(), '../../docs/comfy', name),
    resolve(process.cwd(), '../../packages/services/h3', name),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function h3Workflow() {
  const path = findFile(WORKFLOW);
  if (!path) return null;
  const mtimeMs = statSync(path).mtimeMs;
  if (!cached || cached.path !== path || cached.mtimeMs !== mtimeMs) {
    const bytes = readFileSync(path);
    const graph = JSON.parse(bytes.toString('utf8')) as Graph;
    cached = {
      path,
      mtimeMs,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      graph,
      prompt: defaultPrompt(graph),
    };
  }
  return cached;
}

function defaultPrompt(graph: Graph): string {
  const raw = graph['29']?.inputs?.track_data;
  if (typeof raw !== 'string') return '';
  try {
    const data = JSON.parse(raw) as {
      tracks?: { type?: string; segments?: { content?: { user_prompt?: string } }[] }[];
    };
    const task = data.tracks?.find((t) => t.type === 'task');
    return task?.segments?.[0]?.content?.user_prompt ?? '';
  } catch {
    return '';
  }
}

/** Clones the API graph, drops the unused song-trim branch, and writes a fresh project. */
export function buildH3Prompt(
  graph: Graph,
  input: {
    projectName: string;
    segments: BuiltSegment[];
    seed: number;
    aspectRatio: string;
    megapixels: number;
    resolution?: string;
    upscaleBy?: number;
    samplingMode?: H3SamplingMode;
    transitionRatio?: number;
    lowresScale?: number;
    highresTiling?: boolean;
    tileCount?: number;
    audioLocked: boolean;
    videoLocked?: boolean;
  },
) {
  if (input.samplingMode === 'passthrough' && input.segments.some((segment) => !segment.videoName))
    throw badRequest('Passthrough requires a reference video for every segment.');
  const copy = structuredClone(graph) as Graph;
  // Allow standard sampler preview packets alongside the optional ComfyUI node widget.
  const preview = copy['21'];
  if (preview?.class_type === 'ModelPreviewOverrideKJ' && preview.inputs)
    preview.inputs.suppress_default_preview = false;
  delete copy['37'];
  delete copy['38'];
  const frames = input.segments.map((a) => Math.max(1, Math.round(a.durationSec * FPS)));
  let cursor = 0;
  const ranges = frames.map((count) => {
    const start = cursor;
    cursor += count;
    return { start, end: cursor };
  });
  const seenImages = new Set<string>();
  const taskSegments = input.segments.map((segment, i) => ({
    id: randomUUID(),
    start_frame: ranges[i]!.start,
    end_frame: ranges[i]!.end,
    color: 'var(--multitrack-task-bg)',
    content: {
      media_type: 'none',
      task_mode: segment.taskMode,
      continuity_mode: i === 0 ? 'shot' : segment.continuity,
      ref_image_size: segment.refImageSize === 'match' ? 'match' : 'max',
      images: segment.images.map((image) => {
        const again = image.shared && seenImages.has(image.name);
        if (image.shared) seenImages.add(image.name);
        return {
          id: randomUUID(),
          source_type: 'input',
          file_path: image.name,
          file_name: image.name,
          shared_reference: image.shared,
          ...(again ? { shared_reference_copy: true } : {}),
        };
      }),
      muted: false,
      volume_db: 0,
      user_prompt: hardenH3Prompt(segment.prompt),
    },
  }));
  // Easy Media's audio_locked switch belongs to a track, but each H3 task checks
  // whether that locked track overlaps its own frames. Keep unlocked references
  // on a separate track: they can guide sound without locking their task audio.
  const audioItems = input.segments.flatMap((segment, i) => {
    if (!segment.audioName) return [];
    const span = h3AudioFrames(frames[i]!, segment.audioSpanSec ?? null);
    return [
      {
        locked: segment.audioLocked ?? input.audioLocked,
        clip: {
          id: randomUUID(),
          start_frame: ranges[i]!.start,
          end_frame: ranges[i]!.start + span,
          color: 'var(--highlight)',
          content: {
            media_type: 'audio',
            source_type: 'input',
            file_path: segment.audioName,
            file_name: segment.audioName,
            muted: false,
            volume_db: 0,
            duration: span / FPS,
            shared_reference: false,
          },
        },
      },
    ];
  });
  const lockedAudioSegments = audioItems.filter((item) => item.locked).map((item) => item.clip);
  const referenceAudioSegments = audioItems.filter((item) => !item.locked).map((item) => item.clip);
  const audioLocked = lockedAudioSegments.length > 0;
  const videoSegments = input.segments.flatMap((segment, i) => {
    if (!segment.videoName) return [];
    const span = h3AudioFrames(frames[i]!, segment.videoSpanSec ?? null);
    return [
      {
        id: randomUUID(),
        start_frame: ranges[i]!.start,
        end_frame: ranges[i]!.start + span,
        color: 'var(--primary)',
        content: {
          media_type: 'video',
          source_type: 'input',
          file_path: segment.videoName,
          file_name: segment.videoName,
          muted: false,
          volume_db: 0,
          duration: span / FPS,
          shared_reference: false,
        },
      },
    ];
  });
  const videoLocked = input.videoLocked === true && input.segments.every((segment) => !!segment.videoName);
  const editor = copy['29'];
  const previous = JSON.parse(String(editor?.inputs?.track_data ?? '{}')) as {
    tracks?: {
      id?: string;
      name?: string;
      type?: string;
      color?: string;
      muted?: boolean;
      solo?: boolean;
      volume_db?: number;
      locked?: boolean;
      audio_locked?: boolean;
    }[];
  };
  const audioTemplate = (previous.tracks ?? []).find((track) => track.type === 'audio');
  const tracks = (previous.tracks ?? []).map((track) => {
    if (track.type === 'task') return { ...track, segments: taskSegments };
    if (track.type === 'audio') {
      return {
        ...track,
        segments: audioLocked ? lockedAudioSegments : referenceAudioSegments,
        audio_locked: audioLocked,
      };
    }
    if (track.type === 'video') return { ...track, segments: videoSegments, audio_locked: videoLocked };
    return track;
  });
  if (audioTemplate && audioLocked && referenceAudioSegments.length) {
    tracks.push({
      ...audioTemplate,
      id: randomUUID(),
      name: 'Audio references (unlocked)',
      segments: referenceAudioSegments,
      audio_locked: false,
    });
  }
  const resolution =
    input.resolution === '1' || input.resolution == null ? H3_MEGAPIXEL_MODE : input.resolution;
  const canvas = h3Canvas(input.aspectRatio, input.megapixels, resolution);
  if (editor?.inputs) {
    editor.inputs.resolution = resolution;
    if (resolution === H3_MEGAPIXEL_MODE) {
      editor.inputs['resolution.aspect_ratio'] = h3AspectRatio(input.aspectRatio) ?? input.aspectRatio;
      editor.inputs['resolution.megapixels'] = input.megapixels;
    } else {
      delete editor.inputs['resolution.aspect_ratio'];
      delete editor.inputs['resolution.megapixels'];
    }
    editor.inputs.format = 'MiniMax';
    editor.inputs.track_data = JSON.stringify({
      ...previous,
      tracks,
      total_length: cursor,
      frame_rate: FPS,
    });
  }
  const project = copy['15'];
  if (project?.inputs) {
    project.inputs.project_name = input.projectName;
    project.inputs.seed = input.seed;
    if (input.upscaleBy !== undefined) project.inputs.upscale_by = input.upscaleBy;
    if (input.samplingMode !== undefined) project.inputs.sampling_mode = input.samplingMode;
    delete project.inputs['sampling_mode.transition_ratio'];
    delete project.inputs['sampling_mode.lowres_scale'];
    if (input.samplingMode === 'selflift') {
      project.inputs['sampling_mode.transition_ratio'] =
        input.transitionRatio ?? LONG_VIDEO_H3_DEFAULTS.transitionRatio;
      project.inputs['sampling_mode.lowres_scale'] = input.lowresScale ?? LONG_VIDEO_H3_DEFAULTS.lowresScale;
    }
    if (input.highresTiling !== undefined) {
      const tiling =
        input.highresTiling && (input.samplingMode === 'dual' || input.samplingMode === 'selflift');
      project.inputs.enabled_tiling = tiling ? 'true' : 'false';
      delete project.inputs['enabled_tiling.tile_count'];
      if (tiling)
        project.inputs['enabled_tiling.tile_count'] = input.tileCount ?? LONG_VIDEO_H3_DEFAULTS.tileCount;
    }
  }
  const combine = copy['17'];
  if (combine?.inputs) {
    combine.inputs.project_data = JSON.stringify({
      project_name: input.projectName,
      ...(input.samplingMode === 'dual'
        ? h3ScaledCanvas(canvas, input.upscaleBy ?? LONG_VIDEO_H3_DEFAULTS.upscaleBy)
        : canvas),
      frame_rate: FPS,
      clips: [],
      auto_combine: true,
      updated_at: Date.now() / 1000,
    });
  }
  const save = copy['25'];
  if (save?.inputs) {
    save.inputs['input_mode.video'] = ['17', 0];
  }
  return copy;
}

export async function getH3Studio(ctx: Ctx) {
  const workflow = h3Workflow();
  const listed = rowsOf<{
    id: string;
    label: string;
    baseUrl: string;
    role: string;
    expectedVramGb: number | null;
    enabled: boolean;
  }>(
    await ctx.db.execute(sql`
      select id, label, base_url as "baseUrl", role, expected_vram_gb as "expectedVramGb", enabled
      from gpu_workers where org_id = ${ctx.orgId} and enabled
      order by case when role = 'primary' then 0 else 1 end, label`),
  );
  const workers = await Promise.all(
    listed.map(async (worker) => ({ ...worker, queue: await machineQueue(ctx.db, ctx.orgId, worker) })),
  );
  const [draft] = await ctx.db
    .select()
    .from(h3Drafts)
    .where(sql`${h3Drafts.orgId} = ${ctx.orgId}`)
    .limit(1);
  const imageName = draft?.imageFileId
    ? (rowsOf<{ fileName: string }>(
        await ctx.db.execute(
          sql`select file_name as "fileName" from file_instances where id = ${draft.imageFileId} and org_id = ${ctx.orgId}`,
        ),
      )[0]?.fileName ?? null)
    : null;
  const jobs = await listH3Jobs(ctx.db, ctx.orgId);
  const fallbackImage: H3ImageDraft | null =
    draft?.imageFileId || draft?.imageUploadName
      ? {
          fileId: draft.imageFileId,
          uploadName: draft.imageUploadName,
          uploadWorkerId: draft.imageUploadWorkerId,
          shared: false,
        }
      : null;
  const segments = await labelSegments(
    ctx,
    normalizeSegments(draft?.segments, draft?.prompt ?? '', fallbackImage),
  );
  return {
    ready: workflow != null,
    blockReason: workflow ? null : MISSING,
    defaults: { prompt: workflow?.prompt ?? '' },
    workers,
    draft: draft ? { ...draft, imageName, segments } : null,
    jobs,
  };
}

async function labelSegments(ctx: Ctx, segments: H3SegmentDraft[]) {
  const ids = [
    ...new Set(
      segments
        .flatMap((s) => [s.audioFileId, s.videoFileId, ...s.images.map((image) => image.fileId)])
        .filter((id): id is string => !!id),
    ),
  ];
  const rows = ids.length
    ? rowsOf<{ id: string; fileName: string }>(
        await ctx.db.execute(sql`
          select id, file_name as "fileName" from file_instances
          where org_id = ${ctx.orgId} and id in (${sql.join(
            ids.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`),
      )
    : [];
  const byId = new Map(rows.map((row) => [row.id, row.fileName]));
  return segments.map((segment) => ({
    ...segment,
    audioName: (segment.audioFileId && byId.get(segment.audioFileId)) || segment.audioUploadName,
    videoName: (segment.videoFileId && byId.get(segment.videoFileId)) || segment.videoUploadName,
    images: segment.images.map((image) => ({
      ...image,
      name: (image.fileId && byId.get(image.fileId)) || image.uploadName,
    })),
  }));
}

async function listH3Jobs(db: Db, orgId: string) {
  const jobs = rowsOf<{
    id: string;
    status: string;
    error: string | null;
    createdAt: Date;
    projectId: string | null;
    brandId: string | null;
    projectTitle: string | null;
    settings: Record<string, unknown>;
  }>(
    await db.execute(sql`
      select j.id, j.status, j.error, j.created_at as "createdAt", j.project_id as "projectId",
             p.brand_id as "brandId",
             coalesce(p.title, j.settings->>'projectTitle') as "projectTitle", j.settings
      from generation_jobs j
      left join creative_projects p on p.id = j.project_id and p.org_id = j.org_id and p.deleted_at is null
      where j.org_id = ${orgId} and j.provider = ${PROVIDER} and not (j.settings ? 'faceRefine')
      order by j.created_at desc
      limit 20`),
  );
  const outputs = jobs.length
    ? rowsOf<{ jobId: string; fileId: string | null; fileName: string | null; expectedPath: string | null }>(
        await db.execute(sql`
          select o.job_id as "jobId", o.file_instance_id as "fileId", o.expected_path as "expectedPath", f.file_name as "fileName"
          from generation_outputs o
          left join file_instances f on f.id = o.file_instance_id
          where o.org_id = ${orgId} and o.job_id in (${sql.join(
            jobs.map((j) => sql`${j.id}::uuid`),
            sql`, `,
          )})`),
      )
    : [];
  return jobs.map((j) => ({ ...j, files: outputs.filter((o) => o.jobId === j.id) }));
}

export async function saveH3Draft(ctx: Ctx, form: H3Form) {
  const render = h3RenderSettings(form);
  const now = ctx.now();
  const values = {
    projectId: form.projectId,
    workerId: form.workerId,
    imageFileId: form.imageFileId,
    imageUploadName: form.imageUploadName,
    imageUploadWorkerId: form.imageUploadWorkerId,
    prompt: form.prompt,
    ...render,
    audioLocked: form.audioLocked,
    shareAudio: form.shareAudio,
    videoLocked: form.videoLocked,
    shareVideo: form.shareVideo,
    segments: form.segments.slice(0, MAX_SEGMENTS),
    updatedBy: ctx.userId,
    updatedAt: now,
  };
  const [row] = await ctx.db
    .insert(h3Drafts)
    .values({ orgId: ctx.orgId, ...values })
    .onConflictDoUpdate({ target: h3Drafts.orgId, set: values })
    .returning();
  return { draft: row! };
}

const CONTINUITY = new Set<H3Continuity>(['shot', 'context', 'context_swap']);
const TASK_MODE = new Set<H3TaskMode>(['i2v', 'ref', 'v2v', 'l2v']);

function normalizeSegments(
  raw: unknown,
  fallbackPrompt: string,
  fallbackImage: H3ImageDraft | null,
): H3SegmentDraft[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, i) => {
    const row = (item ?? {}) as Partial<H3SegmentDraft>;
    const images = (
      Array.isArray(row.images) && row.images.length ? row.images : fallbackImage ? [fallbackImage] : []
    ).map((image) => ({
      ...image,
      shared: image.shared === true,
    }));
    const continuity = CONTINUITY.has(row.continuity as H3Continuity)
      ? (row.continuity as H3Continuity)
      : i === 0
        ? 'shot'
        : 'context';
    const taskMode = TASK_MODE.has(row.taskMode as H3TaskMode) ? (row.taskMode as H3TaskMode) : 'ref';
    return {
      continuity: i === 0 ? 'shot' : continuity,
      taskMode,
      refImageSize: row.refImageSize === 'match' ? 'match' : 'max',
      prompt: typeof row.prompt === 'string' && row.prompt.trim() ? row.prompt : fallbackPrompt,
      audioFileId: row.audioFileId ?? null,
      audioUploadName: row.audioUploadName ?? null,
      audioUploadWorkerId: row.audioUploadWorkerId ?? null,
      audioLocked: typeof row.audioLocked === 'boolean' ? row.audioLocked : undefined,
      audioTrim: row.audioTrim === true,
      audioStartSec: typeof row.audioStartSec === 'number' ? row.audioStartSec : null,
      audioUseSec: typeof row.audioUseSec === 'number' ? row.audioUseSec : null,
      videoFileId: row.videoFileId ?? null,
      videoUploadName: row.videoUploadName ?? null,
      videoUploadWorkerId: row.videoUploadWorkerId ?? null,
      videoTrim: row.videoTrim === true,
      videoStartSec: typeof row.videoStartSec === 'number' ? row.videoStartSec : null,
      videoUseSec: typeof row.videoUseSec === 'number' ? row.videoUseSec : null,
      durationSec: typeof row.durationSec === 'number' ? row.durationSec : null,
      images,
    };
  });
}

export function h3RenderSettings(
  form: Pick<
    H3Form,
    | 'aspectRatio'
    | 'megapixels'
    | 'resolution'
    | 'upscaleBy'
    | 'samplingMode'
    | 'transitionRatio'
    | 'lowresScale'
    | 'highresTiling'
    | 'tileCount'
  >,
) {
  try {
    const { aspect, ...settings } = longVideoH3Settings({
      ...form,
      aspect: form.aspectRatio,
      samplingMode: form.samplingMode ?? 'single',
    });
    return { aspectRatio: aspect, ...settings };
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : 'Invalid H3 render settings.');
  }
}

function checkForm(form: H3Form) {
  if (!form.workerId) throw badRequest('Choose the PC first.');
  const render = h3RenderSettings(form);
  if (!form.segments.length) throw badRequest('Add a segment.');
  if (form.segments.length > MAX_SEGMENTS)
    throw badRequest(`The timeline can take at most ${MAX_SEGMENTS} segments.`);
  form.segments.forEach((segment, i) => {
    if (render.samplingMode === 'passthrough') {
      if (!segment.videoFileId && !segment.videoUploadName)
        throw badRequest(`Add a reference video on segment ${i + 1} for Passthrough.`);
      if (segment.durationSec == null)
        throw badRequest(`Enter the duration of segment ${i + 1} for Passthrough.`);
    } else {
      if (!segment.prompt.trim()) throw badRequest(`Write the prompt for segment ${i + 1}.`);
      if (!segment.images.some((image) => image.fileId || image.uploadName))
        throw badRequest(`Add a picture on segment ${i + 1}.`);
    }
    if (!TASK_MODE.has(segment.taskMode)) throw badRequest(`Segment ${i + 1} has an unknown mode.`);
    if (!CONTINUITY.has(segment.continuity)) throw badRequest(`Segment ${i + 1} has an unknown join.`);
    if (segment.durationSec != null && (segment.durationSec <= 0 || segment.durationSec > MAX_SECONDS)) {
      throw badRequest(`Segment ${i + 1} must be between 0 and ${MAX_SECONDS} seconds.`);
    }
    if (segment.audioTrim) {
      if (!segment.audioFileId && !segment.audioUploadName)
        throw badRequest(`Choose audio before trimming segment ${i + 1}.`);
      const start = segment.audioStartSec ?? -1;
      const use = segment.audioUseSec ?? 0;
      if (start < 0 || start > 3600) throw badRequest(`Segment ${i + 1} trim must start at zero or later.`);
      if (use <= 0 || use > MAX_SECONDS)
        throw badRequest(`Segment ${i + 1} trim must be between 0 and ${MAX_SECONDS} seconds.`);
    }
    if (segment.videoTrim) {
      if (!segment.videoFileId && !segment.videoUploadName)
        throw badRequest(`Choose a video before trimming segment ${i + 1}.`);
      const start = segment.videoStartSec ?? -1;
      const use = segment.videoUseSec ?? 0;
      if (start < 0 || start > 3600)
        throw badRequest(`Segment ${i + 1} video trim must start at zero or later.`);
      if (use <= 0 || use > MAX_SECONDS)
        throw badRequest(`Segment ${i + 1} video trim must be between 0 and ${MAX_SECONDS} seconds.`);
    }
  });
}

type H3Options = {
  skipDraft?: boolean;
  serialDispatch?: boolean;
  runId?: string;
  sourceEvidence?: string;
  productionPlanId?: string;
  productionAttempt?: number;
  retryOf?: string;
};
export async function generateH3(
  ctx: Ctx,
  form: H3Form,
  options: H3Options = {},
): Promise<{ job: { id: string; status: string } }> {
  if (options.runId) {
    if (!form.projectId || !options.sourceEvidence?.trim())
      throw badRequest('Run submission needs project and source-footage evidence.');
    return ctx.db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      const existing = await assertRunSubmission(scoped, options.runId!, form.projectId!);
      if (
        !options.productionPlanId &&
        !existing &&
        rowsOf(
          await tx.execute(
            sql`select id from production_plans where org_id=${ctx.orgId} and run_id=${options.runId} and project_id=${form.projectId}`,
          ),
        ).length
      )
        throw badRequest('This project is reserved for an executable production plan.');
      if (options.productionPlanId) {
        const [plan] = rowsOf<{ state: string; attempt: number; jobId: string | null }>(
          await tx.execute(
            sql`select state,attempt,job_id as "jobId" from production_plans where id=${options.productionPlanId} and org_id=${ctx.orgId} and run_id=${options.runId} and project_id=${form.projectId} for update`,
          ),
        );
        if (
          !plan ||
          !['QUEUE_VIDEO', 'REGENERATE'].includes(plan.state) ||
          !options.productionAttempt ||
          options.productionAttempt !== plan.attempt + 1
        )
          throw badRequest('Production plan is not ready to queue this attempt.');
        if (existing) {
          const [previous] = rowsOf<{ settings: Record<string, unknown> }>(
            await tx.execute(
              sql`select settings from generation_jobs where id=${existing.id} and org_id=${ctx.orgId}`,
            ),
          );
          if (previous?.settings.productionPlanId !== options.productionPlanId)
            throw badRequest('This project already has an unrelated H3 job in the run.');
          if (previous.settings.productionAttempt === options.productionAttempt) return { job: existing };
          if (
            plan.state !== 'REGENERATE' ||
            options.retryOf !== existing.id ||
            plan.jobId !== existing.id ||
            existing.status !== 'SUCCEEDED' ||
            previous.settings.productionQualityPassed === true ||
            previous.settings.productionAttempt !== plan.attempt
          )
            throw badRequest('Only a verified rejected render can be replaced.');
          await tx.execute(
            sql`update generation_jobs set settings=settings||'{"productionSuperseded":true,"postProduction":{"phase":"STOPPED","detail":"Rejected quality attempt; original output retained."}}'::jsonb,updated_at=now() where id=${existing.id} and org_id=${ctx.orgId}`,
          );
        } else if (options.retryOf) throw badRequest('Previous render no longer matches the production run.');
      } else if (existing) return { job: existing };
      await tx.execute(
        sql`update creative_projects set content_format=case when content_format='OTHER' then 'SHORTS'::content_format else content_format end,type=case when type='OTHER' then 'SHORT_FORM'::project_type else type end,updated_at=now() where id=${form.projectId} and org_id=${ctx.orgId}`,
      );
      const result = await generateH3Internal(scoped, form, { ...options, skipDraft: true });
      await setAutomatedProjectStage(
        tx,
        ctx.orgId,
        form.projectId,
        'IN_PROGRESS',
        'H3 production job queued.',
      );
      await runEvent(
        tx,
        ctx.orgId,
        options.runId,
        'QUEUED',
        'Detailed H3 plan and source evidence saved; waiting for GPU.',
        result.job.id,
      );
      return result;
    });
  }
  return generateH3Internal(ctx, form, options);
}
async function generateH3Internal(ctx: Ctx, form: H3Form, options: H3Options) {
  if (!h3Workflow()) throw badRequest(MISSING);
  checkForm(form);
  const render = h3RenderSettings(form);
  if (form.projectId) {
    const found = rowsOf<{ id: string }>(
      await ctx.db.execute(
        sql`select id from creative_projects where id = ${form.projectId} and org_id = ${ctx.orgId} and deleted_at is null`,
      ),
    )[0];
    if (!found) throw badRequest('That project is not in this workspace.');
  }
  if (!options.skipDraft) await saveH3Draft(ctx, form);
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(sql`${gpuWorkers.id} = ${form.workerId} and ${gpuWorkers.orgId} = ${ctx.orgId}`)
    .limit(1);
  if (!worker?.enabled) throw badRequest('That PC is not in the list.');
  const [job] = await ctx.db
    .insert(generationJobs)
    .values({
      orgId: ctx.orgId,
      projectId: form.projectId,
      provider: PROVIDER,
      status: 'QUEUED',
      settings: {
        workerId: worker.id,
        workerLabel: worker.label,
        serialDispatch: options.serialDispatch === true,
        // A managed H3 timeline is rendered as independent short GPU requests.
        segmentDispatch: options.serialDispatch === true && form.segments.length > 1,
        ...(options.runId
          ? {
              productionRunId: options.runId,
              sourceEvidence: options.sourceEvidence,
              postProduction: { phase: 'WAIT_INDEX', attempt: 1 },
            }
          : {}),
        ...(options.serialDispatch
          ? { creativeOwner: 'chatgpt', postProduction: { phase: 'WAIT_INDEX', attempt: 1 } }
          : {}),
        ...(options.productionPlanId
          ? {
              productionPlanId: options.productionPlanId,
              productionAttempt: options.productionAttempt,
              productionQualityPassed: false,
            }
          : {}),
        progress: { phase: 'waiting', detail: 'Waiting for the selected GPU.' },
        imageFileId: form.imageFileId,
        imageUploadName: form.imageUploadName,
        prompt: form.prompt,
        ...render,
        audioLocked: form.audioLocked,
        videoLocked: form.videoLocked,
        segments: form.segments,
      },
      workflow: { format: 'api', source: WORKFLOW, sha256: h3Workflow()!.sha256 },
    })
    .returning();
  if (options.serialDispatch && form.projectId)
    await setAutomatedProjectStage(
      ctx.db,
      ctx.orgId,
      form.projectId,
      'IN_PROGRESS',
      'H3 production job queued.',
    );
  await audit(ctx, 'comfy.h3.generate', { type: 'generation_job', id: job!.id }, undefined, {
    workerLabel: worker.label,
  });
  return { job: { id: job!.id, status: 'QUEUED' as const } };
}

async function uploadBytes(origin: string, file: { bytes: Buffer; name: string; mime: string }) {
  const form = new FormData();
  form.append('image', new Blob([Uint8Array.from(file.bytes)], { type: file.mime }), file.name);
  form.append('overwrite', 'true');
  form.append('type', 'input');
  const res = await fetch(new URL('/upload/image', origin), {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw badRequest(`ComfyUI refused the file (${res.status}).`);
  const body = (await res.json()) as { name?: string; subfolder?: string };
  if (!body.name) throw badRequest('ComfyUI did not accept the file.');
  return body.subfolder ? `${body.subfolder}/${body.name}` : body.name;
}

async function readStream(
  body: ReadableStream<Uint8Array>,
  name: string,
  mime: string,
  jobId: string,
  label: string,
  maxBytes = 80 * 1024 * 1024,
) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > maxBytes)
      throw badRequest(`${label} is over ${Math.round(maxBytes / (1024 * 1024))} MB, so it was not sent.`);
    chunks.push(next.value);
  }
  const base = (name.split(/[/\\]/).pop() || 'file').replace(/[^A-Za-z0-9._-]+/g, '_');
  return {
    bytes: Buffer.concat(chunks),
    name: `cos_${jobId.slice(0, 8)}_${base}`,
    mime: mime || 'application/octet-stream',
  };
}

async function loadMediaBytes(
  db: Db,
  env: ServiceEnv,
  orgId: string,
  baseUrl: string,
  file: { fileId: string | null; uploadName: string | null; uploadWorkerId: string | null },
  label: string,
  maxBytes = 80 * 1024 * 1024,
) {
  if (file.fileId) {
    const opened = await readAgentFileBytes(db, env, orgId, file.fileId, maxBytes);
    return readStream(
      new Blob([new Uint8Array(opened.bytes)]).stream(),
      opened.name,
      opened.mime,
      `${orgId}-${file.fileId}`,
      label,
      maxBytes,
    );
  }
  const name = file.uploadName;
  if (!name || name.includes('..') || name.includes('\\') || name.startsWith('/'))
    throw badRequest(`${label} is not on the PC.`);
  if (file.uploadWorkerId) {
    const copy = await readComfyInputCopy(env.attachmentsDir, orgId, file.uploadWorkerId, name);
    if (copy) {
      const slash = name.lastIndexOf('/');
      return {
        bytes: copy,
        name: slash >= 0 ? name.slice(slash + 1) : name,
        mime: 'application/octet-stream',
      };
    }
  }
  const slash = name.lastIndexOf('/');
  const filename = slash >= 0 ? name.slice(slash + 1) : name;
  const subfolder = slash >= 0 ? name.slice(0, slash) : '';
  const url = new URL('/view', baseUrl);
  url.searchParams.set('filename', filename);
  url.searchParams.set('type', 'input');
  if (subfolder) url.searchParams.set('subfolder', subfolder);
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw badRequest(`${label} could not be read back from the PC.`);
  return readStream(
    res.body,
    filename,
    res.headers.get('content-type') || 'application/octet-stream',
    name,
    label,
    maxBytes,
  );
}

async function loadAudioBytes(
  db: Db,
  env: ServiceEnv,
  orgId: string,
  baseUrl: string,
  segment: H3SegmentDraft,
  label: string,
) {
  return loadMediaBytes(
    db,
    env,
    orgId,
    baseUrl,
    {
      fileId: segment.audioFileId,
      uploadName: segment.audioUploadName,
      uploadWorkerId: segment.audioUploadWorkerId,
    },
    label,
  );
}

/** Writes a new file that contains only [start, start+use). The upload on the PC is not changed. */
async function cutAudio(bytes: Buffer, name: string, start: number, use: number) {
  const dir = await mkdtemp(join(tmpdir(), 'h3-audio-'));
  const src = join(dir, 'in');
  const out = join(dir, 'clip.flac');
  try {
    await writeFile(src, bytes);
    const err = await new Promise<string>((resolve) => {
      const child = spawn(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-i',
          src,
          '-ss',
          String(start),
          '-af',
          'apad',
          '-t',
          String(use),
          '-vn',
          '-c:a',
          'flac',
          out,
        ],
        {
          stdio: ['ignore', 'ignore', 'pipe'],
        },
      );
      let text = '';
      let settled = false;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      child.stderr.on('data', (chunk: Buffer) => {
        text += chunk.toString();
      });
      child.on('error', (e: NodeJS.ErrnoException) =>
        finish(e.code === 'ENOENT' ? 'ffmpeg is not installed, so the audio was not cut.' : e.message),
      );
      child.on('close', (code) => finish(code === 0 ? '' : text.trim().split('\n').pop() || 'ffmpeg failed'));
    });
    if (err)
      throw badRequest(
        `The audio trim failed. The original file was not changed. ${err.trim().split('\n').pop() ?? ''}`.slice(
          0,
          300,
        ),
      );
    const cut = await readFile(out);
    const base = (name.split(/[/\\]/).pop() || 'audio')
      .replace(/\.[^.]+$/, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_');
    return { bytes: cut, name: `${base}_${start.toFixed(1)}s.flac`, mime: 'audio/flac' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Writes a new mp4 that contains only [start, start+use). The upload on the PC is not changed. */
async function cutVideo(bytes: Buffer, name: string, start: number, use: number) {
  const dir = await mkdtemp(join(tmpdir(), 'h3-video-'));
  const src = join(dir, 'in');
  const out = join(dir, 'clip.mp4');
  try {
    await writeFile(src, bytes);
    const err = await new Promise<string>((resolve) => {
      const child = spawn(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-i',
          src,
          '-ss',
          String(start),
          '-t',
          String(use),
          '-an',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          out,
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      );
      let text = '';
      let settled = false;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      child.stderr.on('data', (chunk: Buffer) => {
        text += chunk.toString();
      });
      child.on('error', (e: NodeJS.ErrnoException) =>
        finish(e.code === 'ENOENT' ? 'ffmpeg is not installed, so the video was not cut.' : e.message),
      );
      child.on('close', (code) => finish(code === 0 ? '' : text.trim().split('\n').pop() || 'ffmpeg failed'));
    });
    if (err)
      throw badRequest(
        `The video trim failed. The original file was not changed. ${err.trim().split('\n').pop() ?? ''}`.slice(
          0,
          300,
        ),
      );
    const cut = await readFile(out);
    const base = (name.split(/[/\\]/).pop() || 'video')
      .replace(/\.[^.]+$/, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_');
    return { bytes: cut, name: `${base}_${start.toFixed(1)}s.mp4`, mime: 'video/mp4' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function durationOf(db: Db, orgId: string, fileId: string | null, given: number | null) {
  if (given != null && given > 0) return given;
  if (!fileId) return null;
  const row = rowsOf<{ durationMs: number | null }>(
    await db.execute(sql`
      select nullif(tech->>'durationMs', '')::float8 as "durationMs"
      from file_instances where id = ${fileId} and org_id = ${orgId}`),
  )[0];
  if (row?.durationMs && row.durationMs > 0) return row.durationMs / 1000;
  return null;
}

interface H3Job {
  id: string;
  orgId: string;
  promptId: string | null;
  settings: {
    workerId?: string;
    productionRunId?: string;
    longVideoMedia?: LongVideoMediaPlan;
    longVideoProjectId?: string;
    cancelRequested?: boolean;
    faceRefine?: FaceState;
    imageFileId?: string | null;
    imageUploadName?: string | null;
    prompt?: string;
    aspectRatio?: string;
    megapixels?: number;
    resolution?: string;
    upscaleBy?: number;
    samplingMode?: H3SamplingMode;
    transitionRatio?: number;
    lowresScale?: number;
    highresTiling?: boolean;
    tileCount?: number;
    audioLocked?: boolean;
    videoLocked?: boolean;
    segments?: H3SegmentDraft[];
    segmentDispatch?: boolean;
    segmentExecution?: {
      index: number;
      built: BuiltSegment[];
      completed: { index: number; promptId: string; output: H3ShotOutput }[];
      seed: number;
      projectName: string;
    };
    filenamePrefix?: string;
    projectName?: string;
    progress?: { phase: string; detail: string };
    outputs?: { node: string; filename: string; subfolder: string; type: string }[];
  };
  startedAt: Date | null;
}

async function failJob(db: import('@creatoros/db').Executor, id: string, message: string) {
  await db.execute(sql`
    update generation_jobs
    set status = 'FAILED', error = ${message.slice(0, 2000)}, finished_at = now(), updated_at = now()
    where id = ${id} and status in ('QUEUED', 'RUNNING')`);
}

export async function submitH3Job(db: Db, env: ServiceEnv, jobId: string) {
  const claimed = await db.transaction(async (tx) => {
    const candidate = rowsOf<{ orgId: string; workerId: string | null; status: string }>(
      await tx.execute(sql`
      select org_id as "orgId",settings->>'workerId' as "workerId",status
      from generation_jobs where id=${jobId} and provider=${PROVIDER}`),
    )[0];
    if (!candidate || candidate.status !== 'QUEUED') return null;
    const [blocked] = rowsOf<{ id: string }>(
      await tx.execute(
        sql`select j.id from generation_jobs j join production_runs r on r.id::text=j.settings->>'productionRunId' and r.org_id=j.org_id join organizations o on o.id=r.org_id where j.id=${jobId} and (r.state<>'ACTIVE' or o.settings->'productionAutomation'->(r.brand_id::text)->>'paused'='true')`,
      ),
    );
    if (
      blocked ||
      rowsOf(
        await tx.execute(
          sql`select org_id from workflow_resource_settings where org_id=${candidate.orgId} and paused`,
        ),
      ).length
    )
      return null;
    // All H3 dispatch paths (periodic and on-demand) take the same worker lock.
    const worker = rowsOf<{ id: string; baseUrl: string; enabled: boolean }>(
      await tx.execute(sql`
      select id,base_url as "baseUrl",enabled from gpu_workers
      where org_id=${candidate.orgId} and id::text=${candidate.workerId} for update`),
    )[0];
    if (!worker?.enabled) {
      await failJob(tx, jobId, 'The selected GPU is disabled or removed.');
      return null;
    }
    if (!(await nativeRenderPolicyAllows(tx, candidate.orgId, jobId, worker.id, 'H3'))) {
      await tx.execute(
        sql`update generation_jobs set settings=settings||${JSON.stringify({ progress: { phase: 'waiting', detail: 'Waiting for a compatible GPU allocation policy.' } })}::jsonb,updated_at=now() where id=${jobId} and org_id=${candidate.orgId} and status='QUEUED'`,
      );
      return null;
    }
    const queued = rowsOf<{ id: string; settings: Record<string, unknown> }>(
      await tx.execute(sql`
      select id,settings from generation_jobs where org_id=${candidate.orgId} and provider in ('comfyui-h3','comfyui-ltx')
        and settings->>'workerId'=${worker.id} and status='QUEUED'
        and coalesce(settings->>'dispatchPaused','false')<>'true'
        and not exists(select 1 from production_runs r join organizations o on o.id=r.org_id where r.id::text=generation_jobs.settings->>'productionRunId' and r.org_id=generation_jobs.org_id and (r.state<>'ACTIVE' or o.settings->'productionAutomation'->(r.brand_id::text)->>'paused'='true'))
      order by created_at,id limit 1`),
    )[0];
    if (queued?.id !== jobId) return null;
    const running = rowsOf<{ id: string }>(
      await tx.execute(sql`
      select id from generation_jobs where org_id=${candidate.orgId}
        and settings->>'workerId'=${worker.id} and status='RUNNING' union all select id from local_image_jobs where org_id=${candidate.orgId} and worker_id=${worker.id} and state in ('SUBMITTING','RENDERING') limit 1`),
    )[0];
    const queue = running ? 'busy' : await readWorkerQueue(worker.baseUrl);
    if (queue !== 'free') {
      await tx.execute(sql`update generation_jobs set settings=settings||${JSON.stringify({ progress: { phase: 'waiting', detail: queue === 'offline' ? 'Waiting for ComfyUI to reconnect.' : 'Waiting for the selected GPU to finish existing work.' } })}::jsonb,updated_at=now()
        where id=${jobId} and status='QUEUED'`);
      return null;
    }
    return (
      rowsOf<H3Job>(
        await tx.execute(sql`
      update generation_jobs
      set status='RUNNING',started_at=now(),updated_at=now(),error=null,
        settings=settings||${JSON.stringify({ progress: { phase: 'sending', detail: 'Transferring reference media to the selected GPU.' } })}::jsonb
      where id=${jobId} and provider=${PROVIDER} and status='QUEUED'
        and coalesce(settings->>'dispatchPaused','false')<>'true'
      returning id,org_id as "orgId",prompt_id as "promptId",settings,started_at as "startedAt"`),
      )[0] ?? null
    );
  });
  if (!claimed) return { skipped: true };
  let uncertainSubmission = false;
  try {
    await runEvent(
      db,
      claimed.orgId,
      claimed.settings?.productionRunId,
      'RENDERING',
      'Reference transfer started.',
      claimed.id,
    );
    const workflow = h3Workflow();
    const settings = claimed.settings ?? {};
    const recoveredShots = settings.segmentExecution;
    if (!settings.faceRefine && !workflow) throw badRequest(MISSING);
    const [worker] = await db
      .select()
      .from(gpuWorkers)
      .where(sql`${gpuWorkers.id} = ${settings.workerId ?? null} and ${gpuWorkers.orgId} = ${claimed.orgId}`)
      .limit(1);
    if (!worker?.enabled) throw badRequest('The PC for this job is no longer in the list.');
    const facePrompt = settings.faceRefine
      ? await prepareFaceChunk(db, env, claimed, worker.baseUrl, uploadBytes)
      : null;
    const segments = settings.longVideoMedia
      ? await prepareLongVideoMedia(
          db,
          env,
          claimed,
          worker,
          settings.longVideoMedia,
          settings.segments ?? [],
        )
      : (settings.segments ?? []);
    const ensureNotStopped = async () => {
      if (!settings.longVideoProjectId) return;
      const active = await db.execute(
        sql`select id from generation_jobs where id=${claimed.id} and org_id=${claimed.orgId} and status='RUNNING'`,
      );
      if (!active.rows.length) throw badRequest('Long Videos generation was stopped.');
    };
    const names = new Map<string, string>();
    const place = async (
      fileId: string | null | undefined,
      uploadName: string | null | undefined,
      uploadWorkerId: string | null | undefined,
      label: string,
    ) => {
      await ensureNotStopped();
      const key = fileId
        ? `file:${fileId}`
        : uploadName
          ? `upload:${uploadWorkerId ?? ''}:${uploadName}`
          : '';
      if (!key) return null;
      const cached = names.get(key);
      if (cached) return cached;
      let stored = uploadName ?? null;
      if (fileId) {
        const opened = await readAgentFileBytes(db, env, claimed.orgId, fileId, 80 * 1024 * 1024);
        stored = await uploadBytes(
          worker.baseUrl,
          await readStream(
            new Blob([new Uint8Array(opened.bytes)]).stream(),
            opened.name,
            opened.mime,
            `${claimed.id}-${names.size}`,
            label,
          ),
        );
      } else if (uploadName) {
        stored = await fileForWorker(env.attachmentsDir, claimed.orgId, worker, {
          name: uploadName,
          workerId: uploadWorkerId,
        });
      }
      if (stored) names.set(key, stored);
      return stored;
    };
    const built: BuiltSegment[] = [];
    for (let i = 0; i < segments.length; i++) {
      await ensureNotStopped();
      const segment = segments[i]!;
      const imageNames: { name: string; shared: boolean }[] = [];
      for (const image of segment.images ?? []) {
        const name = await place(
          image.fileId,
          image.uploadName,
          image.uploadWorkerId,
          `Segment ${i + 1} picture`,
        );
        if (name) imageNames.push({ name, shared: image.shared === true });
      }
      if (!imageNames.length && settings.samplingMode !== 'passthrough')
        throw badRequest(`Segment ${i + 1} has no picture.`);
      let audioName: string | null = null;
      let audioSpanSec: number | null = null;
      if (segment.audioTrim && (segment.audioFileId || segment.audioUploadName)) {
        const start = segment.audioStartSec ?? 0;
        const use = segment.audioUseSec ?? 0;
        const raw = await loadAudioBytes(
          db,
          env,
          claimed.orgId,
          worker.baseUrl,
          segment,
          `Segment ${i + 1} audio`,
        );
        const cut = await cutAudio(raw.bytes, raw.name, start, use);
        await ensureNotStopped();
        audioName = await uploadBytes(worker.baseUrl, cut);
        audioSpanSec = use;
      } else {
        audioName = await place(
          segment.audioFileId,
          segment.audioUploadName,
          segment.audioUploadWorkerId,
          `Segment ${i + 1} audio`,
        );
      }
      let videoName: string | null = null;
      let videoSpanSec: number | null = null;
      if (segment.videoTrim && (segment.videoFileId || segment.videoUploadName)) {
        const start = segment.videoStartSec ?? 0;
        const use = segment.videoUseSec ?? 0;
        const raw = await loadMediaBytes(
          db,
          env,
          claimed.orgId,
          worker.baseUrl,
          {
            fileId: segment.videoFileId,
            uploadName: segment.videoUploadName,
            uploadWorkerId: segment.videoUploadWorkerId,
          },
          `Segment ${i + 1} video`,
          200 * 1024 * 1024,
        );
        const cut = await cutVideo(raw.bytes, raw.name, start, use);
        await ensureNotStopped();
        videoName = await uploadBytes(worker.baseUrl, cut);
        videoSpanSec = use;
      } else {
        videoName = await place(
          segment.videoFileId,
          segment.videoUploadName,
          segment.videoUploadWorkerId,
          `Segment ${i + 1} video`,
        );
      }
      const durationSec = await durationOf(db, claimed.orgId, segment.audioFileId, segment.durationSec);
      if (durationSec == null)
        throw badRequest(`Enter how many seconds segment ${i + 1} is. Its length was not scanned.`);
      if (settings.samplingMode === 'passthrough' && !videoName)
        throw badRequest(`Segment ${i + 1} needs a reference video for Passthrough.`);
      if (durationSec > MAX_SECONDS)
        throw badRequest(`Segment ${i + 1} is longer than ${MAX_SECONDS} seconds.`);
      built.push({
        continuity: segment.continuity,
        taskMode: segment.taskMode,
        refImageSize: segment.refImageSize === 'match' ? 'match' : 'max',
        prompt: segment.prompt,
        images: imageNames,
        audioName,
        audioLocked: segment.audioLocked ?? settings.audioLocked !== false,
        durationSec,
        audioSpanSec,
        videoName,
        videoSpanSec,
      });
    }
    const named = typeof settings.projectName === 'string' ? settings.projectName.trim() : '';
    const projectName =
      recoveredShots?.projectName || named || `cos${claimed.id.replace(/-/g, '').slice(0, 12)}`;
    const seed = recoveredShots?.seed ?? Math.floor(Math.random() * 1_000_000_000_000_000);
    const firstIndex = Math.min(recoveredShots?.index ?? 0, built.length - 1);
    const segmented = !facePrompt && settings.segmentDispatch === true && built.length > 1;
    if (segmented && recoveredShots?.completed.length === built.length) {
      try {
        const final = await stitchH3Shots(
          worker.baseUrl,
          claimed.id,
          recoveredShots.completed.map((part) => ({
            output: part.output,
            durationSec: built[part.index]!.durationSec,
          })),
          await masterAudioForShortShots(db, env, claimed),
        );
        const outputs = [{ node: '25', ...final }];
        await db.transaction(async (tx) => {
          const [saved] = rowsOf<{ id: string }>(
            await tx.execute(sql`update generation_jobs set status='SUCCEEDED',
              settings=settings||${JSON.stringify({ outputs, progress: { phase: 'done', detail: 'All short shots assembled.' } })}::jsonb,
              finished_at=now(),updated_at=now(),error=null
              where id=${claimed.id} and status='RUNNING' returning id`),
          );
          if (!saved) return;
          await tx.insert(generationOutputs).values({
            orgId: claimed.orgId,
            jobId: claimed.id,
            node: '25',
            outputRole: 'final',
            expectedPath: final.subfolder ? final.subfolder + '/' + final.filename : final.filename,
          });
          await runEvent(
            tx,
            claimed.orgId,
            settings.productionRunId,
            'RENDERED',
            'Previously completed H3 shots assembled; no GPU rerender.',
            claimed.id,
          );
        });
        return { done: true };
      } catch (error) {
        await failJob(
          db,
          claimed.id,
          'Short-shot assembly needs review: ' + (error instanceof Error ? error.message : 'unknown'),
        );
        return { failed: 'Assembly failed; prior clips were kept.' };
      }
    }
    const prompt =
      facePrompt ??
      buildH3Prompt(workflow!.graph, {
        projectName,
        segments: segmented ? [built[firstIndex]!] : built,
        seed,
        aspectRatio: settings.aspectRatio || '9:16 (Portrait Widescreen)',
        megapixels: settings.megapixels ?? 1,
        resolution: settings.resolution,
        upscaleBy: settings.upscaleBy,
        samplingMode: settings.samplingMode,
        transitionRatio: settings.transitionRatio,
        lowresScale: settings.lowresScale,
        highresTiling: settings.highresTiling,
        tileCount: settings.tileCount,
        audioLocked: settings.audioLocked !== false,
        videoLocked: settings.videoLocked === true,
      });
    // Inspect the exact timeline that will be sent to ComfyUI, not just the requested UI flags.
    // This receipt demonstrates submitted conditioning, not the model's internal execution or waveform identity.
    let h3AudioDispatch:
      | {
          segments: {
            expectedName: string | null;
            expectedLock: boolean;
            inputs: { name: string | null; locked: boolean; startFrame: number; endFrame: number }[];
            matches: boolean;
          }[];
        }
      | undefined;
    if (!facePrompt) {
      const timeline = JSON.parse(String(prompt['29']?.inputs?.track_data ?? '{}')) as {
        tracks?: {
          type?: string;
          audio_locked?: boolean;
          segments?: {
            start_frame: number;
            end_frame: number;
            content?: { file_name?: string; file_path?: string };
          }[];
        }[];
      };
      let start = 0;
      h3AudioDispatch = {
        segments: (segmented ? [built[firstIndex]!] : built).map((segment) => {
          const end = start + Math.max(1, Math.round(segment.durationSec * FPS));
          const inputs = (timeline.tracks ?? [])
            .filter((t) => t.type === 'audio')
            .flatMap((t) =>
              (t.segments ?? [])
                .filter((c) => c.start_frame < end && c.end_frame > start)
                .map((c) => ({
                  name: c.content?.file_name ?? c.content?.file_path ?? null,
                  locked: t.audio_locked === true,
                  startFrame: c.start_frame,
                  endFrame: c.end_frame,
                })),
            );
          start = end;
          const expectedName = segment.audioName;
          const expectedLock = !!expectedName && segment.audioLocked === true;
          const matches = expectedName
            ? inputs.length === 1 && inputs[0]?.name === expectedName && inputs[0]?.locked === expectedLock
            : inputs.length === 0;
          return { expectedName, expectedLock, inputs, matches };
        }),
      };
    }
    // Serialize submission with cancellation. If Stop wins, no prompt is posted; otherwise its exact ID is stored before Stop proceeds.
    const submitted = await db.transaction(async (tx) => {
      const live = rowsOf<{ status: string }>(
        await tx.execute(sql`select status from generation_jobs where id=${claimed.id} for update`),
      )[0];
      if (live?.status !== 'RUNNING') return { skipped: true };
      uncertainSubmission = Boolean(settings.longVideoProjectId);
      const res = await fetch(new URL('/prompt', worker.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, client_id: claimed.id }),
        signal: AbortSignal.timeout(60_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        prompt_id?: string;
        node_errors?: Record<string, unknown>;
        error?: { message?: string };
      };
      const nodeError = body.node_errors ? Object.entries(body.node_errors)[0] : null;
      const rejected = nodeError
        ? `ComfyUI rejected node ${nodeError[0]}. ${JSON.stringify(nodeError[1]).slice(0, 500)}`
        : body.error?.message;
      if (rejected && !body.prompt_id && res.status >= 400 && res.status < 500) uncertainSubmission = false;
      if (!res.ok || rejected || !body.prompt_id)
        throw badRequest(rejected || `ComfyUI did not start the video (${res.status}).`);
      const posted = rowsOf<{ id: string }>(
        await tx.execute(sql`
        update generation_jobs
        set prompt_id = ${body.prompt_id}, external_job_id = ${body.prompt_id},
            settings = settings || ${JSON.stringify(facePrompt ? { seed: settings.faceRefine!.seed } : { projectName, seed, ...(segmented ? { segmentExecution: { index: firstIndex, built, completed: recoveredShots?.completed ?? [], seed, projectName } } : {}), ...(h3AudioDispatch ? { h3AudioDispatch: { ...h3AudioDispatch, promptId: body.prompt_id } } : {}) })}::jsonb,
            workflow = case when ${Boolean(facePrompt)} then jsonb_set(coalesce(workflow,'{}'::jsonb),'{executions}',coalesce(workflow->'executions','[]'::jsonb)||${JSON.stringify(facePrompt ? [{ graph: facePrompt, promptId: body.prompt_id, chunk: settings.faceRefine!.chunks[settings.faceRefine!.index], index: settings.faceRefine!.index, seed: settings.faceRefine!.seed, submittedAt: new Date().toISOString() }] : [])}::jsonb) else workflow end,
            updated_at = now()
        where id = ${claimed.id} and status = 'RUNNING'
        returning id`),
      );
      if (!posted.length) {
        await stopOwnedComfyPrompts(worker.baseUrl, [{ id: claimed.id, promptId: body.prompt_id }]);
        return { skipped: true };
      }
      return { promptId: body.prompt_id };
    });
    uncertainSubmission = false;
    return submitted;
  } catch (e) {
    const message =
      e instanceof AppError ? e.message : e instanceof Error ? e.message : 'The video did not start.';
    if (uncertainSubmission) {
      // The request may have reached ComfyUI even if its response or the transaction was lost.
      // Preserve a durable cleanup flag and reconcile by client_id before allowing another batch.
      await db.execute(sql`update generation_jobs set status=case when status='RUNNING' then 'FAILED' else status end,
        error=case when status='RUNNING' then ${message.slice(0, 2000)} else error end,finished_at=coalesce(finished_at,now()),
        settings=settings||jsonb_build_object('longVideoStopPending',true,'longVideoStopNotBefore',extract(epoch from now())+120),updated_at=now()
        where id=${claimed.id} and org_id=${claimed.orgId} and status in ('RUNNING','CANCELLED','FAILED')`);
    } else await failJob(db, claimed.id, message);
    return { failed: message };
  }
}

export async function submitQueuedH3(db: Db, env: ServiceEnv) {
  // One FIFO candidate per worker, not the first 20 global jobs (which can all target one GPU).
  const waiting = rowsOf<{ id: string }>(
    await db.execute(sql`
    select id from (
      select distinct on (org_id, settings->>'workerId') id,created_at
      from generation_jobs where provider=${PROVIDER} and status='QUEUED'
        and coalesce(settings->>'dispatchPaused','false')<>'true'
        and not exists(select 1 from production_runs r join organizations o on o.id=r.org_id where r.id::text=generation_jobs.settings->>'productionRunId' and r.org_id=generation_jobs.org_id and (r.state<>'ACTIVE' or o.settings->'productionAutomation'->(r.brand_id::text)->>'paused'='true'))
      order by org_id, settings->>'workerId', created_at,id
    ) candidates order by created_at,id limit 20`),
  );
  // submitH3Job retains the existing per-worker lock and shared H3/LTX FIFO.
  return Promise.all(
    waiting.map((job) =>
      submitH3Job(db, env, job.id).catch((err: unknown) => ({
        failed: err instanceof Error ? err.message : 'H3 dispatch failed.',
      })),
    ),
  );
}

type HistoryEntry = {
  outputs?: Record<string, Record<string, unknown>>;
  status?: { status_str?: string; completed?: boolean; messages?: unknown[] };
};

function videosFromHistory(entry: HistoryEntry) {
  const message = (entry.status?.messages ?? []).find(
    (m) => Array.isArray(m) && m[0] === 'execution_error',
  ) as [string, { exception_message?: string; node_id?: string }] | undefined;
  const outputs: NonNullable<H3Job['settings']['outputs']> = [];
  for (const [node, out] of Object.entries(entry.outputs ?? {})) {
    for (const value of Object.values(out ?? {})) {
      const files = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
      for (const file of files) {
        const row = file as { filename?: string; subfolder?: string; type?: string };
        if (!row.filename || !/\.(mp4|webm|mkv|mov)$/i.test(row.filename)) continue;
        outputs.push({
          node,
          filename: row.filename,
          subfolder: row.subfolder ?? '',
          type: row.type ?? 'output',
        });
      }
    }
  }
  const status = entry.status?.status_str;
  const completed =
    entry.status?.completed === true || status === 'success' || (outputs.length > 0 && status !== 'error');
  return {
    outputs,
    error: message?.[1]?.exception_message,
    errorNode: message?.[1]?.node_id,
    status,
    completed,
  };
}

async function loadHistory(baseUrl: string, promptId: string) {
  try {
    const res = await fetch(new URL(`/history/${promptId}`, baseUrl), {
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const body = (await res.json()) as Record<string, HistoryEntry>;
      if (body[promptId]) return videosFromHistory(body[promptId]);
    }
  } catch {
    return null;
  }
  try {
    const res = await fetch(new URL('/history', baseUrl), { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as Record<string, HistoryEntry>;
    if (body[promptId]) return videosFromHistory(body[promptId]);
    return undefined;
  } catch {
    return null;
  }
}

async function stillQueued(baseUrl: string, promptId: string) {
  try {
    const res = await fetch(new URL('/queue', baseUrl), { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return true;
    const body = (await res.json()) as { queue_running?: unknown; queue_pending?: unknown };
    if (!Array.isArray(body.queue_running) || !Array.isArray(body.queue_pending)) return true;
    const text = JSON.stringify(body.queue_running ?? []) + JSON.stringify(body.queue_pending ?? []);
    return text.includes(promptId);
  } catch {
    return true;
  }
}

/** Inspect a previously submitted short-shot job without submitting work. */
export async function inspectSavedH3ShotForRecovery(ctx: Ctx, jobId: string) {
  const [job] = rowsOf<
    H3Job & { status: string; error: string | null; baseUrl: string; workerEnabled: boolean }
  >(
    await ctx.db
      .execute(sql`select j.id,j.org_id as "orgId",j.prompt_id as "promptId",j.settings,j.started_at as "startedAt",j.status,j.error,
      w.base_url as "baseUrl",w.enabled as "workerEnabled"
      from generation_jobs j join gpu_workers w on w.id::text=j.settings->>'workerId' and w.org_id=j.org_id
      where j.id=${jobId} and j.org_id=${ctx.orgId} and j.provider=${PROVIDER}`),
  );
  const state = job?.settings.segmentExecution;
  const segments = job?.settings.segments;
  if (
    !job ||
    job.status !== 'FAILED' ||
    !job.workerEnabled ||
    !job.promptId ||
    !state ||
    !Array.isArray(segments) ||
    !Array.isArray(state.completed) ||
    !Array.isArray(state.built) ||
    job.settings.cancelRequested ||
    job.settings.segmentDispatch !== true ||
    !(job.error ?? '').startsWith('Shot 1 has no MP4.') ||
    state.index !== 0 ||
    state.completed.length !== 0 ||
    state.index >= state.built.length ||
    state.built.length !== segments.length ||
    state.built.length < 2 ||
    state.built.length > 8
  )
    throw conflict('This render does not have a safely recoverable short-shot checkpoint.');
  if (await stillQueued(job.baseUrl, job.promptId))
    throw conflict('The original ComfyUI prompt is still running, queued, or cannot be checked.');
  const history = await loadHistory(job.baseUrl, job.promptId);
  const output =
    history?.status !== 'error' && history?.completed ? findH3ShotOutput(history.outputs) : undefined;
  if (!output) throw conflict('The original finished MP4 is unavailable in ComfyUI history.');
  const outputUrl = new URL('/view', job.baseUrl);
  outputUrl.searchParams.set('filename', output.filename);
  outputUrl.searchParams.set('subfolder', output.subfolder);
  outputUrl.searchParams.set('type', output.type);
  const outputResponse = await fetch(outputUrl, {
    headers: { Range: 'bytes=0-0' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!outputResponse.ok || !outputResponse.headers.get('content-type')?.toLowerCase().startsWith('video/')) {
    await outputResponse.body?.cancel().catch(() => {});
    throw conflict('The saved short-shot MP4 is unavailable on the GPU worker.');
  }
  await outputResponse.body?.cancel().catch(() => {});
  const verified: { fileId: string; sha256: string }[] = [];
  for (let i = 0; i < segments.length; i++) {
    const images = segments[i]?.images ?? [];
    const copies = state.built[i]?.images ?? [];
    if (!images.length || images.length !== copies.length)
      throw conflict('The saved image references cannot be reconciled.');
    for (let n = 0; n < images.length; n++) {
      const fileId = images[n]?.fileId;
      const name = copies[n]?.name;
      if (!fileId || !name) throw conflict('A saved image reference is missing its original indexed file.');
      const original = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, fileId, 20 * 1024 * 1024);
      const view = new URL('/view', job.baseUrl);
      view.searchParams.set('filename', name);
      view.searchParams.set('type', 'input');
      const response = await fetch(view, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw conflict('A previously submitted image is unavailable on the GPU worker.');
      const declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > 20 * 1024 * 1024) {
        await response.body?.cancel().catch(() => {});
        throw conflict('A saved image exceeds the recovery size limit.');
      }
      const copy = Buffer.from(await response.arrayBuffer());
      if (!copy.length || copy.length > 20 * 1024 * 1024 || !copy.equals(original.bytes))
        throw conflict('A previously submitted image differs from its current indexed original.');
      verified.push({ fileId, sha256: createHash('sha256').update(original.bytes).digest('hex') });
    }
  }
  return {
    jobId: job.id,
    promptId: job.promptId,
    settings: job.settings,
    index: state.index,
    output,
    images: verified,
  };
}

async function masterAudioForShortShots(db: Db, env: ServiceEnv, job: H3Job) {
  const parts = job.settings.segments ?? [];
  const first = parts[0];
  if (!first?.audioFileId || job.settings.audioLocked === false) return undefined;
  const startSec = first.audioStartSec ?? 0;
  let cursor = startSec;
  for (const [index, segment] of parts.entries()) {
    if (
      segment.audioFileId !== first.audioFileId ||
      segment.audioLocked === false ||
      !segment.audioTrim ||
      segment.audioStartSec == null ||
      Math.abs(segment.audioStartSec - cursor) > 2 / 24
    )
      throw new Error('Locked master audio is not contiguous at shot ' + (index + 1) + '.');
    cursor += segment.durationSec ?? 0;
  }
  const audio = await readAgentFileBytes(db, env, job.orgId, first.audioFileId, 100 * 1024 * 1024);
  if (!audio.mime.startsWith('audio/')) throw new Error('Locked master must be an audio file.');
  return { bytes: audio.bytes, startSec };
}

export async function pollRunningH3(db: Db, env: ServiceEnv) {
  const running = rowsOf<H3Job>(
    await db.execute(sql`
      select id, org_id as "orgId", prompt_id as "promptId", settings, started_at as "startedAt"
      from generation_jobs
      where provider = ${PROVIDER} and status = 'RUNNING'
      order by started_at asc
      limit 3`),
  );
  let updated = 0;
  for (const job of running) {
    const age = Date.now() - new Date(job.startedAt ?? 0).getTime();
    if (!job.promptId) {
      if (age > (job.settings.faceRefine ? 15 : 3) * 60_000)
        await failJob(db, job.id, 'The video did not start. Press Generate again.');
      else
        await db.execute(sql`
          update generation_jobs
          set settings = settings || ${JSON.stringify({ progress: { phase: 'sending', detail: 'Sending the picture and audio to the PC.' } })}::jsonb,
              updated_at = now()
          where id = ${job.id}`);
      continue;
    }
    const [worker] = await db
      .select()
      .from(gpuWorkers)
      .where(sql`${gpuWorkers.id} = ${job.settings?.workerId ?? null} and ${gpuWorkers.orgId} = ${job.orgId}`)
      .limit(1);
    if (!worker) {
      await failJob(db, job.id, 'The PC for this job was removed.');
      continue;
    }
    const entry = await loadHistory(worker.baseUrl, job.promptId);
    if (entry === null) continue;
    if (!entry) {
      const queued = await stillQueued(worker.baseUrl, job.promptId);
      if (job.settings?.cancelRequested && !queued) {
        await db.execute(
          sql`update generation_jobs set status='CANCELLED',error='Owner requested render interruption; prompt no longer in queue.',finished_at=now(),updated_at=now() where id=${job.id} and status='RUNNING'`,
        );
        await runEvent(
          db,
          job.orgId,
          job.settings.productionRunId,
          'CANCELLED',
          'Interrupted prompt left the verified queue.',
          job.id,
        );
      } else if (age > 3 * 60 * 60_000)
        await failJob(db, job.id, 'This video has been running for over three hours.');
      else
        await db.execute(sql`
          update generation_jobs
          set settings = settings || ${JSON.stringify({ progress: { phase: 'rendering', detail: queued ? 'Rendering on that PC.' : 'Waiting for the finished video.' } })}::jsonb,
              updated_at = now()
          where id = ${job.id}`);
      continue;
    }
    if (job.settings?.cancelRequested && entry.completed) {
      await db.execute(sql`update generation_jobs set status='CANCELLED',
        error='Owner requested render interruption.',finished_at=now(),updated_at=now()
        where id=${job.id} and status='RUNNING'`);
      await runEvent(
        db,
        job.orgId,
        job.settings.productionRunId,
        'CANCELLED',
        'Owner stopped the render; any completed GPU files remain on the worker.',
        job.id,
      );
      updated += 1;
      continue;
    }
    if (entry.status === 'error' || (entry.completed && entry.error && !entry.outputs.length)) {
      if (job.settings?.cancelRequested)
        await db.execute(
          sql`update generation_jobs set status='CANCELLED',error='Owner interrupted render.',finished_at=now(),updated_at=now() where id=${job.id} and status='RUNNING'`,
        );
      else if (job.settings.faceRefine && isNoFaceError(entry.errorNode, entry.error)) {
        try {
          await bypassFaceChunk(db, env, job, worker.baseUrl);
        } catch (err) {
          await failJob(db, job.id, err instanceof Error ? err.message : 'No-face bypass failed.');
        }
      } else if (
        job.settings.faceRefine &&
        isGpuMemoryError(entry.error) &&
        (await retryFaceChunkAfterOom(db, job))
      ) {
        // Preserve all earlier parts and only re-plan the failing core. No quality parameters are changed.
      } else await failJob(db, job.id, entry.error || 'ComfyUI stopped this video.');
      updated += 1;
      continue;
    }
    if (entry.completed && !entry.outputs.length) {
      await failJob(db, job.id, 'ComfyUI finished, but no video file was saved.');
      updated += 1;
      continue;
    }
    if (!entry.completed || !entry.outputs.length) continue;
    if (job.settings.faceRefine) {
      try {
        await finishFaceChunk(db, env, job, worker.baseUrl, entry.outputs);
      } catch (error) {
        await failJob(db, job.id, error instanceof Error ? error.message : 'Refinement assembly failed.');
      }
      updated += 1;
      continue;
    }
    if (job.settings.segmentExecution) {
      const state = job.settings.segmentExecution;
      const output = findH3ShotOutput(entry.outputs);
      if (!output) {
        await failJob(
          db,
          job.id,
          'Shot ' +
            (state.index + 1) +
            ' has no MP4. ' +
            (state.completed.length
              ? 'Previously completed shots remain saved.'
              : 'No earlier shots were completed.'),
        );
        updated += 1;
        continue;
      }
      const completed = [...state.completed, { index: state.index, promptId: job.promptId, output }];
      if (completed.length < state.built.length) {
        // A paused production run may finish its current GPU shot, but must not
        // start another one until the owner resumes the production run.
        if (job.settings.productionRunId) {
          const [run] = rowsOf<{ state: string }>(
            await db.execute(sql`select state from production_runs
              where id=${job.settings.productionRunId} and org_id=${job.orgId}`),
          );
          if (run?.state !== 'ACTIVE') {
            await db.execute(sql`update generation_jobs
              set settings=settings||${JSON.stringify({ progress: { phase: 'waiting', detail: 'Short-shot dispatch paused with the production run.' } })}::jsonb,
                  updated_at=now()
              where id=${job.id} and status='RUNNING'`);
            continue;
          }
        }
        const nextIndex = completed.length;
        const current = state.built[nextIndex]!;
        try {
          let next = current;
          if (current.continuity !== 'shot') {
            // A new ComfyUI project cannot share the previous project's
            // internal context track. Use the previous output's actual ending
            // frame as reference context instead of rerendering a long timeline.
            const frame = await uploadH3ContextFrame(worker.baseUrl, job.id, output);
            next = {
              ...current,
              continuity: 'shot',
              prompt:
                current.prompt +
                '\\n\\nStart from the prior finished shot ending frame: preserve exact camera position, pose, wardrobe, expression and movement direction. Keep the canonical creator identity unchanged.',
              images: [...current.images, { name: frame, shared: false }].slice(0, 8),
            };
          }
          const graph = h3Workflow();
          if (!graph) throw badRequest(MISSING);
          const prompt = buildH3Prompt(graph.graph, {
            projectName: state.projectName + '-shot-' + (nextIndex + 1),
            segments: [next],
            seed: state.seed + nextIndex,
            aspectRatio: job.settings.aspectRatio || '9:16',
            megapixels: job.settings.megapixels ?? 1,
            resolution: job.settings.resolution,
            upscaleBy: job.settings.upscaleBy,
            samplingMode: job.settings.samplingMode,
            transitionRatio: job.settings.transitionRatio,
            lowresScale: job.settings.lowresScale,
            highresTiling: job.settings.highresTiling,
            tileCount: job.settings.tileCount,
            audioLocked: job.settings.audioLocked !== false,
            videoLocked: job.settings.videoLocked === true,
          });
          // Persist the completed-shot checkpoint BEFORE external submission.
          // A crash during /prompt must never automatically replay a GPU job.
          const checkpoint = rowsOf<{ id: string }>(
            await db.execute(sql`
              update generation_jobs set prompt_id=null,
                settings=jsonb_set(settings,'{segmentExecution}',${JSON.stringify({ ...state, index: nextIndex, completed })}::jsonb,true),
                updated_at=now()
              where id=${job.id} and status='RUNNING' and prompt_id=${job.promptId}
                and coalesce(settings->>'cancelRequested','false')<>'true'
              returning id`),
          );
          if (!checkpoint.length) {
            updated += 1;
            continue;
          }
          const response = await fetch(new URL('/prompt', worker.baseUrl), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ prompt, client_id: job.id }),
            signal: AbortSignal.timeout(60_000),
          });
          const reply = (await response.json().catch(() => ({}))) as {
            prompt_id?: string;
            error?: { message?: string };
          };
          if (!response.ok || !reply.prompt_id)
            throw badRequest(reply.error?.message || 'Next short H3 prompt not acknowledged.');
          await db.execute(sql`
            update generation_jobs set prompt_id=${reply.prompt_id}, external_job_id=${reply.prompt_id},
              settings=settings||${JSON.stringify({ progress: { phase: 'rendering', detail: 'Rendering short shot ' + (nextIndex + 1) + '/' + state.built.length } })}::jsonb,
              updated_at=now()
            where id=${job.id} and status='RUNNING' and prompt_id is null`);
        } catch (error) {
          await failJob(
            db,
            job.id,
            'Short-shot handoff needs inspection, no automatic replay: ' +
              (error instanceof Error ? error.message : 'unknown failure'),
          );
        }
        updated += 1;
        continue;
      }
      try {
        // Keep all completed GPU shots even if the CPU-only join fails.
        await db.execute(sql`update generation_jobs
          set settings=jsonb_set(settings,'{segmentExecution}',${JSON.stringify({ ...state, completed })}::jsonb,true),updated_at=now()
          where id=${job.id} and status='RUNNING' and prompt_id=${job.promptId}`);
        const final = await stitchH3Shots(
          worker.baseUrl,
          job.id,
          completed.map((part) => ({
            output: part.output,
            durationSec: state.built[part.index]!.durationSec,
          })),
          await masterAudioForShortShots(db, env, job),
        );
        const outputs = [{ node: '25', ...final }];
        await db.transaction(async (tx) => {
          const saved = rowsOf<{ id: string }>(
            await tx.execute(sql`
              update generation_jobs
              set status='SUCCEEDED', finished_at=now(), updated_at=now(), error=null,
                settings=settings||${JSON.stringify({ outputs, segmentExecution: { ...state, completed }, progress: { phase: 'done', detail: 'All short shots assembled.' } })}::jsonb
              where id=${job.id} and status='RUNNING' and prompt_id=${job.promptId}
              returning id`),
          );
          if (!saved.length) return;
          await tx.insert(generationOutputs).values({
            orgId: job.orgId,
            jobId: job.id,
            node: '25',
            outputRole: 'final',
            expectedPath: final.subfolder ? final.subfolder + '/' + final.filename : final.filename,
          });
          await runEvent(
            tx,
            job.orgId,
            job.settings.productionRunId,
            'RENDERED',
            'Independent short H3 shots joined; awaiting output indexing.',
            job.id,
          );
        });
      } catch (error) {
        await failJob(
          db,
          job.id,
          'Shot assembly failed; original short shots are retained: ' +
            (error instanceof Error ? error.message : 'unknown failure'),
        );
      }
      updated += 1;
      continue;
    }
    const completed = await db.transaction(async (tx) => {
      const saved = rowsOf<{ id: string }>(
        await tx.execute(sql`
        update generation_jobs
        set status = 'SUCCEEDED', finished_at = now(), updated_at = now(), error = null,
            settings = settings || ${JSON.stringify({ outputs: entry.outputs, progress: { phase: 'done', detail: 'Video is ready.' } })}::jsonb
        where id = ${job.id} and status = 'RUNNING'
        returning id`),
      );
      if (!saved.length) return false;
      await tx.execute(sql`delete from generation_outputs where job_id = ${job.id}`);
      const ordered = [
        ...entry.outputs.filter((o) => o.node === '25'),
        ...entry.outputs.filter((o) => o.node !== '25'),
      ];
      for (const output of ordered) {
        await tx.insert(generationOutputs).values({
          orgId: job.orgId,
          jobId: job.id,
          node: output.node,
          outputRole: output.node === '25' ? 'final' : 'segment',
          expectedPath: output.subfolder ? `${output.subfolder}/${output.filename}` : output.filename,
        });
      }
      await runEvent(
        tx,
        job.orgId,
        job.settings?.productionRunId,
        'RENDERED',
        'Render complete; awaiting output indexing and analysis.',
        job.id,
      );
      return true;
    });
    if (!completed) continue;
    if (!job.settings?.productionRunId)
      await notifyGenerationReady(db, {
        id: job.id,
        orgId: job.orgId,
        provider: PROVIDER,
        settings: job.settings,
      }).catch(() => undefined);
    updated += 1;
  }
  await requestH3OutputScan(db).catch((error) =>
    console.warn('H3 output scan request failed', String(error)),
  );
  await linkRecentGeneratedOutputs(db).catch((error) =>
    console.warn('H3 output linking failed', String(error)),
  );
  return { checked: running.length, updated };
}
