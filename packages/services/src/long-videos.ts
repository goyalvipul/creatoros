import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  and,
  assetVersions,
  creativeProjects,
  distributionVariants,
  eq,
  generationJobs,
  gpuWorkers,
  logicalAssets,
  longVideoProjects,
  longVideoRefs,
  longVideoScenes,
  sql,
  type H3SegmentDraft,
} from '@creatoros/db';
import {
  clipTitle,
  clipVideoFit,
  h3AspectRatio,
  H3_MEGAPIXEL_MODE,
  longVideoH3Settings,
  h3RequestSeconds,
  imageFileKey,
  isDefaultClipTitle,
  longVideoOutputFolder,
  matchMotionFile,
  motionVideoRange,
  orderByPlanName,
  parseClipPlan,
  planGenerationGroups,
  planScenes,
  resizeSceneSpan,
  songSpansForClips,
  sceneAudioPlanSpans,
  type MotionTrackPlan,
  type SceneSpan,
} from '@creatoros/domain';
import { openAgentFile } from './agent-file';
import { openAnimationExport } from './animation-jobs';
import { notify } from './notifications';
import { stopOwnedComfyPrompts } from './comfy-stop';
import { contextTakeSpan, writeContextTake } from './long-video-takes';
import { badRequest, notFound, conflict, type Ctx, type ServiceEnv } from './types';

const AUDIO = new Set(['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg']);
const IMAGE = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO = new Set(['mp4', 'mov', 'webm']);

function extOf(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ext.replace(/[^a-z0-9]/g, '').slice(0, 5);
}

function safeFile(root: string, rel: string) {
  const clean = rel.replace(/\\/g, '/');
  if (!clean.startsWith('long-videos/') || clean.includes('..'))
    throw badRequest('That file is not part of a long video.');
  const abs = path.resolve(root, clean);
  if (!abs.startsWith(path.resolve(root))) throw badRequest('That file is not part of a long video.');
  return abs;
}

function run(cmd: string, args: string[], out?: Buffer[]) {
  return new Promise<string>((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.stdout.on('data', (chunk: Buffer) => out?.push(chunk));
    child.on('error', (e: NodeJS.ErrnoException) =>
      finish(e.code === 'ENOENT' ? `${cmd} is not installed.` : e.message),
    );
    child.on('close', (code) => finish(code === 0 ? '' : err.trim().split('\n').pop() || `${cmd} failed`));
  });
}

async function probe(file: string) {
  const chunks: Buffer[] = [];
  const err = await run(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    chunks,
  );
  if (err) {
    throw badRequest(
      err.includes('not installed')
        ? 'The API server does not have ffprobe, so the song was not saved. FFmpeg on a PC is a different install. Rebuild the API image, then upload the song again.'
        : err,
    );
  }
  const body = JSON.parse(Buffer.concat(chunks).toString()) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; sample_rate?: string; channels?: number }[];
  };
  const audio = body.streams?.find((s) => s.codec_type === 'audio');
  const durationMs = Math.round(Number(body.format?.duration ?? 0) * 1000);
  if (!audio || !Number.isFinite(durationMs) || durationMs < 1000) {
    throw badRequest('That file has no playable audio, or it is shorter than one second.');
  }
  return { durationMs, sampleRate: Number(audio.sample_rate ?? 0) || null, channels: audio.channels ?? null };
}

async function peaksFor(file: string) {
  const chunks: Buffer[] = [];
  const err = await run(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'],
    chunks,
  );
  if (err) return [];
  const pcm = Buffer.concat(chunks);
  const bars = 240;
  const samples = Math.floor(pcm.length / 2);
  const step = Math.max(1, Math.floor(samples / bars));
  const peaks: number[] = [];
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const from = i * step;
    for (let s = from; s < from + step && s < samples; s += 8) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(s * 2)));
    }
    peaks.push(Math.round((peak / 32767) * 100));
  }
  return peaks;
}

function clipLabel(label: string, position: number) {
  if (!label.trim() || isDefaultClipTitle(label)) return clipTitle(position);
  return label;
}

async function replaceScenes(ctx: Ctx, projectId: string, spans: SceneSpan[]) {
  const existing = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    const row = existing[i];
    if (row) {
      await ctx.db
        .update(longVideoScenes)
        .set({
          position: i + 1,
          startMs: span.startMs,
          endMs: span.endMs,
          label: clipLabel(row.label, i + 1),
          outdated: Boolean(row.takePath),
          updatedAt: new Date(),
        })
        .where(eq(longVideoScenes.id, row.id));
    } else {
      await ctx.db.insert(longVideoScenes).values({
        projectId,
        position: i + 1,
        startMs: span.startMs,
        endMs: span.endMs,
        label: clipTitle(i + 1),
      });
    }
  }
  for (const extra of existing.slice(spans.length)) {
    await ctx.db.delete(longVideoScenes).where(eq(longVideoScenes.id, extra.id));
  }
}

export async function listLongVideos(ctx: Ctx) {
  return ctx.db
    .select()
    .from(longVideoProjects)
    .where(and(eq(longVideoProjects.orgId, ctx.orgId), sql`${longVideoProjects.archivedAt} is null`))
    .orderBy(sql`${longVideoProjects.updatedAt} desc`);
}

async function defaultLongVideoWorker(ctx: Ctx) {
  const workers = await ctx.db
    .select({ id: gpuWorkers.id, label: gpuWorkers.label, enabled: gpuWorkers.enabled })
    .from(gpuWorkers)
    .where(eq(gpuWorkers.orgId, ctx.orgId));
  return (
    workers
      .filter((worker) => worker.enabled && /\b3090\b/i.test(worker.label))
      .sort((a, b) => a.id.localeCompare(b.id))[0]?.id ?? null
  );
}

export async function createLongVideo(
  ctx: Ctx,
  input: { title: string; brandId?: string | null; sceneAudioMode?: boolean } & Parameters<
    typeof longVideoH3Settings
  >[0],
) {
  const title = input.title.trim();
  if (!title) throw badRequest('Name the project.');
  const [row] = await ctx.db
    .insert(longVideoProjects)
    .values({
      orgId: ctx.orgId,
      brandId: input.brandId ?? null,
      title: title.slice(0, 160),
      sceneAudioMode: input.sceneAudioMode ?? false,
      workerId: await defaultLongVideoWorker(ctx),
      ...checkedRenderSettings(input),
    })
    .returning();
  await ensureStudioProject(ctx, row!);
  return row!;
}

async function owned(ctx: Ctx, id: string) {
  const [row] = await ctx.db
    .select()
    .from(longVideoProjects)
    .where(
      and(
        eq(longVideoProjects.id, id),
        eq(longVideoProjects.orgId, ctx.orgId),
        sql`${longVideoProjects.archivedAt} is null`,
      ),
    )
    .limit(1);
  if (!row) throw notFound('Long video');
  return row;
}

export async function getLongVideo(ctx: Ctx, id: string) {
  const project = await owned(ctx, id);
  if (!project.workerId) project.workerId = await defaultLongVideoWorker(ctx);
  if (!project.creativeProjectId) {
    const linked = await ensureStudioProject(ctx, project);
    project.creativeProjectId = linked.creativeProjectId;
  }
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, id))
    .orderBy(longVideoScenes.position);
  const refs = await ctx.db
    .select()
    .from(longVideoRefs)
    .where(eq(longVideoRefs.projectId, id))
    .orderBy(longVideoRefs.createdAt, longVideoRefs.id);
  const workers = await ctx.db
    .select({ id: gpuWorkers.id, label: gpuWorkers.label, enabled: gpuWorkers.enabled })
    .from(gpuWorkers)
    .where(eq(gpuWorkers.orgId, ctx.orgId));
  const pending = await ctx.db.execute(
    sql`select count(*)::int as count from generation_jobs where org_id=${ctx.orgId} and settings->>'longVideoProjectId'=${id} and settings->>'longVideoStopPending'='true'`,
  );
  return {
    project,
    scenes,
    refs,
    workers,
    stopPending: Number((pending as unknown as { rows: { count: number }[] }).rows[0]?.count ?? 0),
  };
}

function checkedRenderSettings(input: Parameters<typeof longVideoH3Settings>[0]) {
  try {
    return longVideoH3Settings(input);
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : 'Invalid H3 render settings.');
  }
}

export async function updateLongVideo(
  ctx: Ctx,
  id: string,
  patch: {
    title?: string;
    aspect?: string;
    megapixels?: number;
    resolution?: string;
    upscaleBy?: number;
    samplingMode?: string;
    transitionRatio?: number;
    lowresScale?: number;
    highresTiling?: boolean;
    tileCount?: number;
    taskMode?: string;
    continuity?: string;
    refSize?: string;
    fps?: number;
    workerId?: string | null;
    targetSceneMs?: number;
  },
) {
  const current = await owned(ctx, id);
  if (patch.workerId !== undefined) await assertLongVideoMediaEditable(ctx, current);
  const renderPatch =
    patch.aspect !== undefined ||
    patch.resolution !== undefined ||
    patch.megapixels !== undefined ||
    patch.upscaleBy !== undefined ||
    patch.samplingMode !== undefined ||
    patch.transitionRatio !== undefined ||
    patch.lowresScale !== undefined ||
    patch.highresTiling !== undefined ||
    patch.tileCount !== undefined;
  const render = renderPatch
    ? checkedRenderSettings({
        aspect: patch.aspect ?? current.aspect,
        resolution:
          patch.resolution ??
          (patch.aspect && h3AspectRatio(patch.aspect) !== h3AspectRatio(current.aspect)
            ? H3_MEGAPIXEL_MODE
            : current.resolution),
        megapixels: patch.megapixels ?? current.megapixels,
        upscaleBy: patch.upscaleBy ?? current.upscaleBy,
        samplingMode: patch.samplingMode ?? current.samplingMode,
        transitionRatio: patch.transitionRatio ?? current.transitionRatio,
        lowresScale: patch.lowresScale ?? current.lowresScale,
        highresTiling: patch.highresTiling ?? current.highresTiling,
        tileCount: patch.tileCount ?? current.tileCount,
      })
    : null;
  const changed =
    render &&
    (render.aspect !== h3AspectRatio(current.aspect) ||
      render.resolution !== current.resolution ||
      render.megapixels !== current.megapixels ||
      render.upscaleBy !== current.upscaleBy ||
      render.samplingMode !== current.samplingMode ||
      render.transitionRatio !== current.transitionRatio ||
      render.lowresScale !== current.lowresScale ||
      render.highresTiling !== current.highresTiling ||
      render.tileCount !== current.tileCount);
  if (changed) {
    const active = await ctx.db
      .select({ id: longVideoScenes.id })
      .from(longVideoScenes)
      .where(and(eq(longVideoScenes.projectId, id), sql`${longVideoScenes.status} in ('QUEUED', 'RUNNING')`))
      .limit(1);
    if (active.length || ['run', 'planning'].includes(current.batchState))
      throw badRequest('Stop generation before changing render settings.');
  }
  const [row] = await ctx.db
    .update(longVideoProjects)
    .set({
      ...(patch.title != null ? { title: patch.title.trim().slice(0, 160) } : {}),
      ...(render ?? {}),
      ...(patch.taskMode === 'i2v' ||
      patch.taskMode === 'ref' ||
      patch.taskMode === 'v2v' ||
      patch.taskMode === 'l2v'
        ? { taskMode: patch.taskMode }
        : {}),
      ...(patch.continuity === 'shot' || patch.continuity === 'context' || patch.continuity === 'context_swap'
        ? { continuity: patch.continuity }
        : {}),
      ...(patch.refSize === 'max' || patch.refSize === 'match' ? { refSize: patch.refSize } : {}),
      ...(patch.fps === 24 || patch.fps === 30 ? { fps: patch.fps } : {}),
      ...(patch.workerId !== undefined ? { workerId: patch.workerId } : {}),
      ...(patch.targetSceneMs != null
        ? { targetSceneMs: Math.min(15_000, Math.max(4_000, patch.targetSceneMs)) }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(longVideoProjects.id, id))
    .returning();
  if (changed)
    await ctx.db
      .update(longVideoScenes)
      .set({ outdated: true, updatedAt: new Date() })
      .where(and(eq(longVideoScenes.projectId, id), sql`${longVideoScenes.takePath} is not null`));
  if (patch.title != null && row?.creativeProjectId)
    await syncStudioTitle(ctx, row.creativeProjectId, row.title);
  return row!;
}

/** One Production project and one Publishing row for this long video. Later renders join that same row. */
async function ensureStudioProject(
  ctx: Ctx,
  project: { id: string; title: string; brandId: string | null; creativeProjectId: string | null },
) {
  const folder = longVideoOutputFolder(project.title);
  const title = project.title.slice(0, 160);
  if (project.creativeProjectId) {
    const ids = await studioIds(ctx, project.creativeProjectId);
    if (ids.variantId && ids.assetId) {
      await attachExistingJobs(
        ctx,
        project.id,
        project.creativeProjectId,
        ids.variantId,
        ids.assetId,
        ids.assetVersionId,
        folder,
      );
      return { creativeProjectId: project.creativeProjectId, folder, ...ids };
    }
  }
  const creativeProjectId =
    project.creativeProjectId ?? (await insertCreativeProject(ctx, project.brandId, title, folder));
  const [asset] = await ctx.db
    .insert(logicalAssets)
    .values({
      orgId: ctx.orgId,
      title,
      kind: 'VIDEO',
      brandId: project.brandId,
      projectId: creativeProjectId,
      source: 'comfyui-h3',
      creativeState: 'DRAFT',
    })
    .returning({ id: logicalAssets.id });
  const [version] = await ctx.db
    .insert(assetVersions)
    .values({
      orgId: ctx.orgId,
      assetId: asset!.id,
      label: 'MiniMax',
      number: 1,
      variantType: 'LYRIC_VIDEO',
      isMaster: true,
      approvalState: 'PENDING',
    })
    .returning({ id: assetVersions.id });
  const [variant] = await ctx.db
    .insert(distributionVariants)
    .values({
      orgId: ctx.orgId,
      assetId: asset!.id,
      assetVersionId: version!.id,
      projectId: creativeProjectId,
      brandId: project.brandId,
      format: 'LYRIC_VIDEO',
      titleMaster: title,
      readiness: 'DRAFT',
    })
    .returning({ id: distributionVariants.id });
  await ctx.db
    .update(logicalAssets)
    .set({ selectedVersionId: version!.id })
    .where(eq(logicalAssets.id, asset!.id));
  if (!project.creativeProjectId) {
    await ctx.db
      .update(longVideoProjects)
      .set({ creativeProjectId })
      .where(eq(longVideoProjects.id, project.id));
  }
  await attachExistingJobs(ctx, project.id, creativeProjectId, variant!.id, asset!.id, version!.id, folder);
  return {
    creativeProjectId,
    folder,
    variantId: variant!.id,
    assetId: asset!.id,
    assetVersionId: version!.id,
  };
}

async function attachExistingJobs(
  ctx: Ctx,
  longVideoId: string,
  creativeProjectId: string,
  variantId: string,
  assetId: string,
  assetVersionId: string | null,
  folder: string,
) {
  const link = JSON.stringify({ variantId, assetId, assetVersionId });
  await ctx.db.execute(sql`
    update generation_jobs
    set project_id = ${creativeProjectId}::uuid,
        settings = settings || ${link}::jsonb,
        updated_at = now()
    where org_id = ${ctx.orgId}
      and project_id is null
      and settings->>'longVideoProjectId' = ${longVideoId}`);
  await ctx.db.execute(sql`
    update generation_jobs
    set settings = jsonb_set(settings, '{projectName}', to_jsonb(${folder}::text), true),
        updated_at = now()
    where org_id = ${ctx.orgId}
      and status = 'QUEUED'
      and coalesce(settings->>'projectName', '') = ''
      and settings->>'longVideoProjectId' = ${longVideoId}`);
}

async function insertCreativeProject(ctx: Ctx, brandId: string | null, title: string, folder: string) {
  const [created] = await ctx.db
    .insert(creativeProjects)
    .values({
      orgId: ctx.orgId,
      brandId,
      type: 'MUSIC_VIDEO',
      contentFormat: 'LYRIC_VIDEO',
      title,
      stage: 'IN_PROGRESS',
      ownerUserId: ctx.userId,
      brief: `Long video. The PC that renders it saves the files in easy_media/projects/${folder}.`,
    })
    .returning({ id: creativeProjects.id });
  return created!.id;
}

async function studioIds(ctx: Ctx, creativeProjectId: string) {
  const [row] = await ctx.db
    .select({
      variantId: distributionVariants.id,
      assetId: distributionVariants.assetId,
      assetVersionId: distributionVariants.assetVersionId,
    })
    .from(distributionVariants)
    .where(
      and(eq(distributionVariants.projectId, creativeProjectId), eq(distributionVariants.orgId, ctx.orgId)),
    )
    .limit(1);
  return {
    variantId: row?.variantId ?? null,
    assetId: row?.assetId ?? null,
    assetVersionId: row?.assetVersionId ?? null,
  };
}

async function syncStudioTitle(ctx: Ctx, creativeProjectId: string, title: string) {
  const next = title.slice(0, 160);
  await ctx.db
    .update(creativeProjects)
    .set({ title: next, updatedAt: new Date() })
    .where(eq(creativeProjects.id, creativeProjectId));
  await ctx.db
    .update(logicalAssets)
    .set({ title: next, updatedAt: new Date() })
    .where(and(eq(logicalAssets.projectId, creativeProjectId), eq(logicalAssets.orgId, ctx.orgId)));
  await ctx.db
    .update(distributionVariants)
    .set({ titleMaster: next, updatedAt: new Date() })
    .where(
      and(eq(distributionVariants.projectId, creativeProjectId), eq(distributionVariants.orgId, ctx.orgId)),
    );
}

async function assertLongVideoMediaEditable(ctx: Ctx, project: { id: string; batchState: string }) {
  const active = await ctx.db.execute(
    sql`select id from long_video_scenes where project_id=${project.id} and status in ('QUEUED','RUNNING') limit 1`,
  );
  if (['run', 'planning'].includes(project.batchState) || active.rows.length)
    throw badRequest('Stop generation before replacing or deleting queued source media.');
}

export async function saveLongVideoAudio(ctx: Ctx, id: string, file: { bytes: Buffer; name: string }) {
  const project = await owned(ctx, id);
  await assertLongVideoMediaEditable(ctx, project);
  if (project.sceneAudioMode) throw badRequest('Upload audio on individual scenes for this project.');
  const ext = extOf(file.name);
  if (!AUDIO.has(ext)) throw badRequest('Use an mp3, wav, m4a, flac, aac, or ogg song.');
  if (file.bytes.length > 80 * 1024 * 1024) throw badRequest('The song is over 80 MB.');
  const rel = `long-videos/${id}/audio.${ext}`;
  const abs = safeFile(ctx.env.attachmentsDir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, file.bytes);
  const meta = await probe(abs);
  const peaks = await peaksFor(abs);
  await ctx.db
    .update(longVideoProjects)
    .set({
      audioPath: rel,
      audioName: file.name.slice(0, 200),
      audioMime: ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : 'audio/mp4',
      durationMs: meta.durationMs,
      sampleRate: meta.sampleRate,
      channels: meta.channels,
      peaks,
      comfyAudioName: null,
      status: 'READY',
      updatedAt: new Date(),
    })
    .where(eq(longVideoProjects.id, id));
  await replaceScenes(ctx, id, planScenes(meta.durationMs, project.targetSceneMs));
  return getLongVideo(ctx, id);
}

export async function openLongVideoSceneAudio(ctx: Ctx, projectId: string, sceneId: string) {
  await owned(ctx, projectId);
  const [scene] = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(and(eq(longVideoScenes.id, sceneId), eq(longVideoScenes.projectId, projectId)))
    .limit(1);
  if (!scene?.audioPath) throw notFound('Scene audio');
  return { abs: safeFile(ctx.env.attachmentsDir, scene.audioPath), mime: scene.audioMime || 'audio/mpeg' };
}

export async function saveLongVideoSceneAudio(
  ctx: Ctx,
  projectId: string,
  sceneId: string,
  file: { bytes: Buffer; name: string },
) {
  const project = await owned(ctx, projectId);
  if (!project.sceneAudioMode) throw badRequest('This project uses a shared song.');
  await assertLongVideoMediaEditable(ctx, project);
  const [scene] = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(and(eq(longVideoScenes.id, sceneId), eq(longVideoScenes.projectId, projectId)))
    .limit(1);
  if (!scene) throw notFound('Scene');
  const ext = extOf(file.name);
  if (!AUDIO.has(ext) || file.bytes.length > 80 * 1024 * 1024)
    throw badRequest('Choose an audio file under 80 MB.');
  const rel = `long-videos/${projectId}/scene-audio/${sceneId}-${createHash('sha256').update(file.bytes).digest('hex').slice(0, 16)}.${ext}`;
  const abs = safeFile(ctx.env.attachmentsDir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, file.bytes);
  const meta = await probe(abs);
  await ctx.db
    .update(longVideoScenes)
    .set({
      audioPath: rel,
      audioName: file.name.slice(0, 200),
      audioMime:
        (
          {
            mp3: 'audio/mpeg',
            wav: 'audio/wav',
            flac: 'audio/flac',
            ogg: 'audio/ogg',
            aac: 'audio/aac',
            m4a: 'audio/mp4',
          } as Record<string, string>
        )[ext] ?? 'audio/mpeg',
      audioDurationMs: meta.durationMs,
      outdated: Boolean(scene.takePath),
      updatedAt: new Date(),
    })
    .where(eq(longVideoScenes.id, sceneId));
  return getLongVideo(ctx, projectId);
}

export async function rebalanceLongVideo(ctx: Ctx, id: string, seconds?: number) {
  const project = await owned(ctx, id);
  if (!project.durationMs) {
    throw badRequest(
      'This project has no song length yet. The upload did not finish, so choose the song again. Rebuild only splits a song that already has a length.',
    );
  }
  const busy = await ctx.db
    .select({ id: longVideoScenes.id })
    .from(longVideoScenes)
    .where(and(eq(longVideoScenes.projectId, id), sql`${longVideoScenes.status} in ('QUEUED', 'RUNNING')`))
    .limit(1);
  if (busy.length) throw badRequest('Stop the section that is still generating before rebuilding.');
  const targetMs =
    seconds == null ? project.targetSceneMs : Math.min(15_000, Math.max(4_000, Math.round(seconds * 1000)));
  if (targetMs !== project.targetSceneMs) {
    await ctx.db
      .update(longVideoProjects)
      .set({ targetSceneMs: targetMs, updatedAt: new Date() })
      .where(eq(longVideoProjects.id, id));
  }
  await replaceScenes(ctx, id, planScenes(project.durationMs, targetMs));
  return getLongVideo(ctx, id);
}

export async function updateLongVideoScene(
  ctx: Ctx,
  projectId: string,
  sceneId: string,
  patch: {
    label?: string;
    prompt?: string;
    mode?: string;
    durationSec?: number;
    continuity?: string;
    workerId?: string | null;
  },
) {
  const project = await owned(ctx, projectId);
  if (patch.workerId !== undefined) {
    const [scene] = await ctx.db
      .select()
      .from(longVideoScenes)
      .where(and(eq(longVideoScenes.id, sceneId), eq(longVideoScenes.projectId, projectId)))
      .limit(1);
    if (
      ['run', 'planning'].includes(project.batchState) ||
      (scene && ['QUEUED', 'RUNNING'].includes(scene.status))
    )
      throw badRequest('Stop generation before changing GPU assignment.');
  }
  if (patch.durationSec != null) await resizeLongVideoScene(ctx, projectId, sceneId, patch.durationSec);
  if (patch.workerId) {
    const [worker] = await ctx.db
      .select({ id: gpuWorkers.id })
      .from(gpuWorkers)
      .where(and(eq(gpuWorkers.id, patch.workerId), eq(gpuWorkers.orgId, ctx.orgId)))
      .limit(1);
    if (!worker) throw badRequest('That PC is no longer in Settings.');
  }
  const [row] = await ctx.db
    .update(longVideoScenes)
    .set({
      ...(patch.label != null ? { label: patch.label.slice(0, 80) } : {}),
      ...(patch.prompt != null ? { prompt: patch.prompt } : {}),
      ...(patch.mode === 'vocal' || patch.mode === 'broll' ? { mode: patch.mode } : {}),
      ...(patch.continuity === 'shot' || patch.continuity === 'context'
        ? { continuity: patch.continuity }
        : {}),
      ...(patch.workerId !== undefined ? { workerId: patch.workerId } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(longVideoScenes.id, sceneId), eq(longVideoScenes.projectId, projectId)))
    .returning();
  if (!row) throw notFound('Scene');
  if (patch.prompt != null && row.jobId && row.status === 'QUEUED')
    await rewriteQueuedPrompt(ctx, row.jobId, sceneId, row.prompt);
  return row;
}

async function rewriteQueuedPrompt(ctx: Ctx, jobId: string, sceneId: string, prompt: string) {
  const [job] = await ctx.db
    .select()
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.id, jobId),
        eq(generationJobs.orgId, ctx.orgId),
        eq(generationJobs.status, 'QUEUED'),
      ),
    )
    .limit(1);
  if (!job) return;
  const settings = job.settings as {
    longVideoSceneIds?: string[];
    segments?: { prompt?: string }[];
    prompt?: string;
  };
  const index = settings.longVideoSceneIds?.indexOf(sceneId) ?? -1;
  const segment = index >= 0 ? settings.segments?.[index] : undefined;
  if (!segment) return;
  segment.prompt = prompt;
  settings.prompt = (settings.segments ?? [])
    .map((item) => item.prompt?.trim() ?? '')
    .filter(Boolean)
    .join('\n');
  await ctx.db
    .update(generationJobs)
    .set({ settings, updatedAt: new Date() })
    .where(and(eq(generationJobs.id, jobId), eq(generationJobs.status, 'QUEUED')));
}

function motionReviewFor(
  plan: { tracks: MotionTrackPlan[] } | null | undefined,
  trackId: string | null,
  startMs: number,
  endMs: number,
  sourceDurationMs: number | null,
) {
  if (!trackId) return null;
  const track = plan?.tracks.find((item) => item.id === trackId);
  if (!track) return 'missing';
  return motionVideoRange(track, startMs, endMs, sourceDurationMs).status === 'ready'
    ? null
    : motionVideoRange(track, startMs, endMs, sourceDurationMs).status;
}

function clipVideoReview(startMs: number, endMs: number, file: { durationMs: number | null } | undefined) {
  const fit = clipVideoFit(startMs, endMs, file);
  return fit === 'ready' ? null : fit;
}

/** A shorter scene gives the spare song to the next one. A longer scene takes that song from the following scenes and removes one that is fully used. The last scene trades with the scenes before it. */
async function resizeLongVideoScene(ctx: Ctx, projectId: string, sceneId: string, durationSec: number) {
  const project = await owned(ctx, projectId);
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const index = scenes.findIndex((s) => s.id === sceneId);
  if (index < 0) throw notFound('Scene');
  const moved = resizeSceneSpan(
    scenes.map((item) => ({ startMs: item.startMs, endMs: item.endMs })),
    index,
    durationSec * 1000,
  );
  if ('error' in moved) throw badRequest(moved.error);
  const removed = new Set(moved.removed);
  const changing = scenes.filter(
    (scene, sceneIndex) =>
      removed.has(sceneIndex) ||
      moved.spans[sceneIndex] == null ||
      scene.startMs !== moved.spans[sceneIndex]?.startMs ||
      scene.endMs !== moved.spans[sceneIndex]?.endMs,
  );
  if (changing.some((scene) => scene.status === 'QUEUED' || scene.status === 'RUNNING')) {
    throw badRequest('Wait until the section that would change finishes before changing this length.');
  }
  const motions = await ctx.db
    .select()
    .from(longVideoRefs)
    .where(and(eq(longVideoRefs.projectId, projectId), eq(longVideoRefs.kind, 'motion')));
  const plan = project.motionPlan;
  const durationOf = (trackId: string | null) => {
    const track = plan?.tracks.find((item) => item.id === trackId);
    const source = plan?.sources.find((item) => item.id === track?.sourceId);
    const ref = source
      ? motions.find((item) => imageFileKey(item.name) === imageFileKey(source.filename))
      : undefined;
    return ref?.durationMs ?? null;
  };
  if (removed.size) {
    const gone = new Set(scenes.filter((_, sceneIndex) => removed.has(sceneIndex)).map((scene) => scene.id));
    const refRows = await ctx.db.select().from(longVideoRefs).where(eq(longVideoRefs.projectId, projectId));
    await ctx.db
      .update(longVideoProjects)
      .set({
        sceneUndo: {
          scenes: scenes.map((scene) => ({
            id: scene.id,
            position: scene.position,
            startMs: scene.startMs,
            endMs: scene.endMs,
            label: scene.label,
            mode: scene.mode,
            prompt: scene.prompt,
            songNotes: scene.songNotes,
            imageNotes: scene.imageNotes,
            imageOrder: scene.imageOrder,
            continuity: scene.continuity,
            workerId: scene.workerId,
            takePath: scene.takePath,
            priorTakePath: scene.priorTakePath,
            renderMs: scene.renderMs,
            motionTrackId: scene.motionTrackId,
            videoName: scene.videoName,
            videoStartMs: scene.videoStartMs,
            videoEndMs: scene.videoEndMs,
            outdated: scene.outdated,
          })),
          refs: refRows
            .filter((ref) => ref.sceneId && gone.has(ref.sceneId))
            .map((ref) => ({
              id: ref.id,
              sceneId: ref.sceneId,
              kind: ref.kind,
              name: ref.name,
              path: ref.path,
              durationMs: ref.durationMs,
              contentSha256: ref.contentSha256,
            })),
        },
        updatedAt: new Date(),
      })
      .where(eq(longVideoProjects.id, projectId));
  }
  const kept = scenes.filter((_, sceneIndex) => !removed.has(sceneIndex));
  for (const [keptIndex, span] of moved.spans.entries()) {
    const row = kept[keptIndex];
    if (!row) continue;
    const same = row.startMs === span.startMs && row.endMs === span.endMs && row.position === keptIndex + 1;
    await ctx.db
      .update(longVideoScenes)
      .set({
        position: keptIndex + 1,
        startMs: span.startMs,
        endMs: span.endMs,
        label: clipLabel(row.label, keptIndex + 1),
        outdated: same ? row.outdated : Boolean(row.takePath) || row.outdated,
        motionReview:
          row.videoStartMs != null
            ? row.motionReview
            : motionReviewFor(
                plan,
                row.motionTrackId,
                span.startMs,
                span.endMs,
                durationOf(row.motionTrackId),
              ),
        updatedAt: new Date(),
      })
      .where(eq(longVideoScenes.id, row.id));
  }
  for (const sceneIndex of moved.removed) {
    const row = scenes[sceneIndex];
    if (row) await ctx.db.delete(longVideoScenes).where(eq(longVideoScenes.id, row.id));
  }
  if (!(await owned(ctx, projectId)).sceneAudioMode) await syncQueuedSong(ctx, projectId);
}

export async function undoLongVideoResize(ctx: Ctx, projectId: string) {
  const project = await owned(ctx, projectId);
  const undo = project.sceneUndo as {
    scenes?: Record<string, unknown>[];
    refs?: Record<string, unknown>[];
  } | null;
  const saved = undo?.scenes;
  if (!saved?.length) throw badRequest('There is no section change to undo.');
  const live = await ctx.db.select().from(longVideoScenes).where(eq(longVideoScenes.projectId, projectId));
  if (live.some((scene) => scene.status === 'QUEUED' || scene.status === 'RUNNING')) {
    throw badRequest('Wait until the current render finishes before undoing the section change.');
  }
  const liveIds = new Set(live.map((scene) => scene.id));
  for (const raw of saved) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const values = {
      position: Number(raw.position),
      startMs: Number(raw.startMs),
      endMs: Number(raw.endMs),
      label: String(raw.label ?? ''),
      mode: raw.mode === 'broll' ? 'broll' : 'vocal',
      prompt: String(raw.prompt ?? ''),
      songNotes: String(raw.songNotes ?? ''),
      imageNotes: String(raw.imageNotes ?? ''),
      imageOrder: Array.isArray(raw.imageOrder)
        ? raw.imageOrder.filter((item): item is string => typeof item === 'string')
        : [],
      continuity: raw.continuity === 'context' ? 'context' : 'shot',
      workerId: typeof raw.workerId === 'string' ? raw.workerId : null,
      takePath: typeof raw.takePath === 'string' ? raw.takePath : null,
      priorTakePath: typeof raw.priorTakePath === 'string' ? raw.priorTakePath : null,
      renderMs: typeof raw.renderMs === 'number' ? raw.renderMs : null,
      motionTrackId: typeof raw.motionTrackId === 'string' ? raw.motionTrackId : null,
      videoName: typeof raw.videoName === 'string' ? raw.videoName : null,
      videoStartMs: typeof raw.videoStartMs === 'number' ? raw.videoStartMs : null,
      videoEndMs: typeof raw.videoEndMs === 'number' ? raw.videoEndMs : null,
      motionReview: null,
      outdated: raw.outdated === true || (typeof raw.takePath === 'string' && raw.takePath.length > 0),
      status: typeof raw.takePath === 'string' && raw.takePath ? 'READY' : 'DRAFT',
      updatedAt: new Date(),
    };
    if (liveIds.has(id)) await ctx.db.update(longVideoScenes).set(values).where(eq(longVideoScenes.id, id));
    else await ctx.db.insert(longVideoScenes).values({ id, projectId, ...values });
  }
  for (const raw of undo?.refs ?? []) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const sceneId = typeof raw.sceneId === 'string' ? raw.sceneId : null;
    if (!id || !sceneId) continue;
    await ctx.db.insert(longVideoRefs).values({
      id,
      projectId,
      sceneId,
      kind: typeof raw.kind === 'string' ? raw.kind : 'image',
      name: String(raw.name ?? 'picture'),
      path: String(raw.path ?? ''),
      durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : null,
      contentSha256: typeof raw.contentSha256 === 'string' ? raw.contentSha256 : null,
    });
  }
  const savedIds = new Set(saved.map((raw) => (typeof raw.id === 'string' ? raw.id : '')));
  for (const scene of live) {
    if (!savedIds.has(scene.id)) await ctx.db.delete(longVideoScenes).where(eq(longVideoScenes.id, scene.id));
  }
  await ctx.db
    .update(longVideoProjects)
    .set({ sceneUndo: null, updatedAt: new Date() })
    .where(eq(longVideoProjects.id, projectId));
  return getLongVideo(ctx, projectId);
}

async function syncQueuedSong(ctx: Ctx, projectId: string) {
  const scenes = await ctx.db.select().from(longVideoScenes).where(eq(longVideoScenes.projectId, projectId));
  const jobIds = [...new Set(scenes.map((scene) => scene.jobId).filter((id): id is string => !!id))];
  for (const jobId of jobIds) {
    const [job] = await ctx.db
      .select()
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.id, jobId),
          eq(generationJobs.orgId, ctx.orgId),
          eq(generationJobs.status, 'QUEUED'),
        ),
      )
      .limit(1);
    if (!job) continue;
    const settings = job.settings as {
      longVideoSceneIds?: string[];
      samplingMode?: string;
      segments?: { audioStartSec?: number; audioUseSec?: number; durationSec?: number }[];
    };
    let changed = false;
    for (const [segmentIndex, sceneId] of (settings.longVideoSceneIds ?? []).entries()) {
      const scene = scenes.find((item) => item.id === sceneId);
      const segment = settings.segments?.[segmentIndex];
      if (!scene || !segment) continue;
      segment.audioStartSec = scene.startMs / 1000;
      segment.audioUseSec = (scene.endMs - scene.startMs) / 1000;
      segment.durationSec =
        settings.samplingMode === 'passthrough'
          ? segment.audioUseSec
          : h3RequestSeconds(scene.endMs - scene.startMs, scene.renderMs).renderSec;
      changed = true;
    }
    if (!changed) continue;
    await ctx.db
      .update(generationJobs)
      .set({ settings, updatedAt: new Date() })
      .where(and(eq(generationJobs.id, jobId), eq(generationJobs.status, 'QUEUED')));
  }
}

export async function splitLongVideoScene(ctx: Ctx, projectId: string, sceneId: string) {
  await owned(ctx, projectId);
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene');
  const mid = scene.startMs + Math.floor((scene.endMs - scene.startMs) / 2);
  if (mid - scene.startMs < 1000 || scene.endMs - mid < 1000)
    throw badRequest('That scene is too short to split.');
  await ctx.db
    .update(longVideoScenes)
    .set({ endMs: mid, outdated: Boolean(scene.takePath), updatedAt: new Date() })
    .where(eq(longVideoScenes.id, scene.id));
  await ctx.db.insert(longVideoScenes).values({
    projectId,
    position: scene.position + 1,
    startMs: mid,
    endMs: scene.endMs,
    label: clipTitle(scene.position + 1),
    mode: scene.mode,
    prompt: scene.prompt,
  });
  for (const later of scenes.filter((s) => s.position > scene.position)) {
    const position = later.position + 1;
    await ctx.db
      .update(longVideoScenes)
      .set({ position, label: clipLabel(later.label, position) })
      .where(eq(longVideoScenes.id, later.id));
  }
  return getLongVideo(ctx, projectId);
}

export async function deleteLongVideoScene(ctx: Ctx, projectId: string, sceneId: string) {
  await owned(ctx, projectId);
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  if (scenes.length < 2) throw badRequest('The song needs at least one scene.');
  const index = scenes.findIndex((s) => s.id === sceneId);
  if (index < 0) throw notFound('Scene');
  const scene = scenes[index]!;
  const neighbor = scenes[index + 1] ?? scenes[index - 1]!;
  await ctx.db
    .update(longVideoScenes)
    .set({
      startMs: Math.min(neighbor.startMs, scene.startMs),
      endMs: Math.max(neighbor.endMs, scene.endMs),
      outdated: Boolean(neighbor.takePath),
      updatedAt: new Date(),
    })
    .where(eq(longVideoScenes.id, neighbor.id));
  await ctx.db.delete(longVideoScenes).where(eq(longVideoScenes.id, scene.id));
  const left = scenes.filter((s) => s.id !== scene.id);
  for (let i = 0; i < left.length; i++) {
    const position = i + 1;
    await ctx.db
      .update(longVideoScenes)
      .set({ position, label: clipLabel(left[i]!.label, position) })
      .where(eq(longVideoScenes.id, left[i]!.id));
  }
  return getLongVideo(ctx, projectId);
}

async function bytesOf(body: ReadableStream<Uint8Array>, max: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > max) throw badRequest('That library file is too large to copy into this project.');
    chunks.push(next.value);
  }
  return Buffer.concat(chunks);
}

export async function addLongVideoFromLibrary(
  ctx: Ctx,
  projectId: string,
  fileId: string,
  sceneId: string | null,
) {
  await owned(ctx, projectId);
  const opened = await openAgentFile(ctx.db, ctx.env, ctx.orgId, fileId);
  const ext = extOf(opened.name);
  const audio = AUDIO.has(ext) || opened.mime.startsWith('audio');
  const video = VIDEO.has(ext) || opened.mime.startsWith('video');
  const bytes = await bytesOf(
    opened.body,
    audio ? 80 * 1024 * 1024 : video ? 250 * 1024 * 1024 : 20 * 1024 * 1024,
  );
  if (audio) {
    if (sceneId)
      throw badRequest('A song from the library replaces the project song. Pick it from the song row.');
    return saveLongVideoAudio(ctx, projectId, { bytes, name: opened.name });
  }
  if (video) {
    if (sceneId) throw badRequest('A dance video is stored on the project, not on one section.');
    return addLongVideoMotion(ctx, projectId, { bytes, name: opened.name });
  }
  if (!IMAGE.has(ext) && !opened.mime.startsWith('image'))
    throw badRequest('Choose an image, a song, or a video from the library.');
  return addLongVideoRef(ctx, projectId, sceneId, { bytes, name: opened.name });
}

export async function addLongVideoRef(
  ctx: Ctx,
  projectId: string,
  sceneId: string | null,
  file: { bytes: Buffer; name: string },
) {
  await owned(ctx, projectId);
  const ext = extOf(file.name);
  if (!IMAGE.has(ext)) throw badRequest('Use a jpg, png, or webp picture.');
  if (file.bytes.length > 20 * 1024 * 1024) throw badRequest('That picture is over 20 MB.');
  const [ref] = await ctx.db
    .insert(longVideoRefs)
    .values({ projectId, sceneId, name: file.name.slice(0, 160), path: 'pending' })
    .returning();
  const rel = `long-videos/${projectId}/refs/${ref!.id}.${ext}`;
  const abs = safeFile(ctx.env.attachmentsDir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, file.bytes);
  await ctx.db.update(longVideoRefs).set({ path: rel }).where(eq(longVideoRefs.id, ref!.id));
  return { ...ref!, path: rel };
}

export async function importLongVideoPlan(
  ctx: Ctx,
  projectId: string,
  jsonText: string,
  files: { name: string; bytes: Buffer }[],
) {
  const project = await owned(ctx, projectId);
  if (!project.sceneAudioMode && !project.durationMs)
    throw badRequest('Upload the song before applying a clip plan.');
  await assertLongVideoMediaEditable(ctx, project);
  let value: unknown;
  try {
    value = JSON.parse(jsonText.replace(/^\uFEFF/, ''));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invalid JSON';
    throw badRequest(`That file is not valid JSON. ${message}`);
  }
  const parsed = parseClipPlan(value);
  if ('error' in parsed) throw badRequest(parsed.error);
  const laid = project.sceneAudioMode
    ? sceneAudioPlanSpans(parsed.plan.clips)
    : songSpansForClips(project.durationMs!, parsed.plan.clips);
  const duration = 'error' in laid ? 0 : (laid.spans.at(-1)?.endMs ?? 0);
  if ('error' in laid) throw badRequest(laid.error);
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  if (scenes.some((scene) => scene.status === 'QUEUED' || scene.status === 'RUNNING'))
    throw badRequest('Wait until the current render finishes before applying a clip plan.');

  if (files.length > 40) throw badRequest('Upload at most 40 pictures with a clip plan.');
  const byKey = new Map<string, { name: string; bytes: Buffer }>();
  for (const file of files) {
    const key = imageFileKey(file.name || '');
    if (!key) throw badRequest('One of the pictures has no file name.');
    if (byKey.has(key)) throw badRequest(`Two pictures are named ${file.name}. Keep one.`);
    const ext = extOf(file.name);
    if (!IMAGE.has(ext)) throw badRequest(`${file.name} needs to be a jpg, png, or webp.`);
    if (file.bytes.length > 20 * 1024 * 1024) throw badRequest(`${file.name} is over 20 MB.`);
    byKey.set(key, file);
  }
  const neededNames: string[] = [];
  const needed = new Set<string>();
  for (const clip of parsed.plan.clips) {
    for (const name of clip.images) {
      const key = imageFileKey(name);
      if (needed.has(key)) continue;
      needed.add(key);
      neededNames.push(name);
    }
  }
  const missing = neededNames.filter((name) => !byKey.has(imageFileKey(name)));
  if (missing.length)
    throw badRequest(`These pictures are named in the plan and were not uploaded: ${missing.join(', ')}`);
  const unusedImages = [...byKey.entries()].filter(([key]) => !needed.has(key)).map(([, file]) => file.name);
  const gpu3090 = await defaultLongVideoWorker(ctx);
  if (!gpu3090) throw badRequest('Add an enabled RTX 3090 before applying a clip plan.');
  await ctx.db
    .update(longVideoProjects)
    .set({
      workerId: gpu3090,
      ...(project.sceneAudioMode ? { durationMs: duration } : {}),
      motionPlan: parsed.plan.motion.tracks.length ? parsed.plan.motion : project.motionPlan,
      updatedAt: new Date(),
    })
    .where(eq(longVideoProjects.id, projectId));
  const shortSceneCount = 0; // compatibility field: no automatic 3060 assignments
  const globalKeys = new Set(parsed.plan.globalImages.map((name) => imageFileKey(name)));
  const oldRefs = await ctx.db.select().from(longVideoRefs).where(eq(longVideoRefs.projectId, projectId));
  for (const ref of oldRefs) {
    if (ref.kind === 'motion') continue;
    await removeLongVideoRef(ctx, projectId, ref.id);
  }
  const motions = oldRefs.filter((ref) => ref.kind === 'motion');
  const sourceDuration = (sourceId: string) => {
    const source = parsed.plan.motion.sources.find((item) => item.id === sourceId);
    const ref = source
      ? motions.find((item) => imageFileKey(item.name) === imageFileKey(source.filename))
      : undefined;
    return ref?.durationMs ?? null;
  };

  for (let i = 0; i < parsed.plan.clips.length; i++) {
    const clip = parsed.plan.clips[i]!;
    const span = laid.spans[i]!;
    const row = scenes[i];
    const track = parsed.plan.motion.tracks.find((item) => item.id === clip.motionTrackId);
    const review = clip.motionTrackId
      ? motionReviewFor(
          parsed.plan.motion,
          clip.motionTrackId,
          span.startMs,
          span.endMs,
          track ? sourceDuration(track.sourceId) : null,
        )
      : null;
    const file = clip.videoName ? matchMotionFile(motions, clip.videoName) : undefined;
    const explicit = clip.videoStartMs != null && clip.videoEndMs != null && clip.videoName;
    const values = {
      position: i + 1,
      startMs: span.startMs,
      endMs: span.endMs,
      label: clip.name,
      mode: clip.vocal ? 'vocal' : 'broll',
      prompt: clip.prompt,
      songNotes: clip.songDetails,
      imageNotes: clip.imageDetails,
      imageOrder: clip.images,
      continuity: i === 0 || !clip.context ? 'shot' : 'context',
      workerId: null,
      renderMs: laid.fromSongTime ? span.endMs - span.startMs : Math.round(clip.durationSec * 1000),
      motionTrackId: clip.motionTrackId,
      videoName: explicit ? clip.videoName : null,
      videoStartMs: explicit ? clip.videoStartMs : null,
      videoEndMs: explicit ? clip.videoEndMs : null,
      motionReview: explicit ? clipVideoReview(clip.videoStartMs!, clip.videoEndMs!, file) : review,
      outdated: Boolean(row?.takePath),
      error: null as string | null,
      updatedAt: new Date(),
    };
    if (row) await ctx.db.update(longVideoScenes).set(values).where(eq(longVideoScenes.id, row.id));
    else await ctx.db.insert(longVideoScenes).values({ projectId, ...values });
  }
  for (const extra of scenes.slice(parsed.plan.clips.length)) {
    await ctx.db.delete(longVideoScenes).where(eq(longVideoScenes.id, extra.id));
  }
  const written = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  for (const name of parsed.plan.globalImages) {
    const file = byKey.get(imageFileKey(name));
    if (file) await addLongVideoRef(ctx, projectId, null, file);
  }
  for (let i = 0; i < parsed.plan.clips.length; i++) {
    const scene = written[i];
    if (!scene) continue;
    for (const name of parsed.plan.clips[i]!.images) {
      if (globalKeys.has(imageFileKey(name))) continue;
      const file = byKey.get(imageFileKey(name));
      if (file) await addLongVideoRef(ctx, projectId, scene.id, file);
    }
  }
  // Never report a successful import merely because the writes completed.
  // Read back both the scene text/order and the actual attached picture rows.
  const saved = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const savedRefs = await ctx.db.select().from(longVideoRefs).where(eq(longVideoRefs.projectId, projectId));
  const keys = (names: string[]) => names.map(imageFileKey);
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const attached = (sceneId: string | null) =>
    savedRefs
      .filter((ref) => ref.sceneId === sceneId && ref.kind !== 'motion' && ref.path !== 'pending')
      .map((ref) => imageFileKey(ref.name))
      .sort();
  if (
    saved.length !== parsed.plan.clips.length ||
    !same(attached(null), keys(parsed.plan.globalImages).sort())
  )
    throw conflict(
      'Clip plan verification failed: section count or shared pictures do not match. Do not regenerate; reapply the plan.',
    );
  const verifiedScenes = parsed.plan.clips.map((clip, i) => {
    const row = saved[i]!;
    const span = laid.spans[i]!;
    const own = keys(clip.images)
      .filter((key) => !globalKeys.has(key))
      .sort();
    if (
      row.position !== i + 1 ||
      row.label !== clip.name ||
      row.prompt !== clip.prompt ||
      row.mode !== (clip.vocal ? 'vocal' : 'broll') ||
      row.continuity !== (i === 0 || !clip.context ? 'shot' : 'context') ||
      row.startMs !== span.startMs ||
      row.endMs !== span.endMs ||
      !same(keys(row.imageOrder ?? []), keys(clip.images)) ||
      !same(attached(row.id), own) ||
      (scenes[i]?.takePath && row.takePath !== scenes[i]?.takePath)
    )
      throw conflict(
        `Clip plan verification failed at section ${i + 1}. Do not regenerate; reapply the plan.`,
      );
    return {
      id: row.id,
      position: row.position,
      label: clip.name,
      prompt: clip.prompt,
      mode: row.mode,
      continuity: row.continuity,
      startMs: span.startMs,
      endMs: span.endMs,
      imageOrder: clip.images,
      ownImages: own,
    };
  });
  return {
    sceneCount: parsed.plan.clips.length,
    globalImages: parsed.plan.globalImages,
    songDifferenceMs: laid.songDifferenceMs,
    shortSceneCount,
    unusedImages,
    verifiedScenes,
  };
}

export async function removeLongVideoRef(ctx: Ctx, projectId: string, refId: string) {
  const project = await owned(ctx, projectId);
  await assertLongVideoMediaEditable(ctx, project);
  const [ref] = await ctx.db
    .select()
    .from(longVideoRefs)
    .where(and(eq(longVideoRefs.id, refId), eq(longVideoRefs.projectId, projectId)))
    .limit(1);
  if (!ref) return;
  await ctx.db.delete(longVideoRefs).where(eq(longVideoRefs.id, ref.id));
  if (ref.path.startsWith('long-videos/'))
    await rm(safeFile(ctx.env.attachmentsDir, ref.path), { force: true });
}

type StopJob = {
  id: string;
  orgId: string;
  promptId: string | null;
  workerId: string | null;
  status: string;
};
async function confirmLongVideoStops(ctx: Ctx, jobs: StopJob[]) {
  const byWorker = new Map<string, StopJob[]>();
  for (const job of jobs) {
    if (!job.workerId) continue;
    const group = byWorker.get(job.workerId) ?? [];
    group.push(job);
    byWorker.set(job.workerId, group);
  }
  await Promise.all(
    [...byWorker].map(async ([workerId, group]) => {
      const [worker] = await ctx.db
        .select({ baseUrl: gpuWorkers.baseUrl })
        .from(gpuWorkers)
        .where(and(eq(gpuWorkers.id, workerId), eq(gpuWorkers.orgId, ctx.orgId)))
        .limit(1);
      if (!worker) return;
      const confirmed = await stopOwnedComfyPrompts(worker.baseUrl, group);
      for (const id of confirmed)
        await ctx.db
          .execute(sql`update generation_jobs set settings=settings-'longVideoStopPending'-'longVideoStopNotBefore',updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and status in ('CANCELLED','FAILED')
        and coalesce((settings->>'longVideoStopNotBefore')::numeric,0)<=extract(epoch from now())`);
    }),
  );
}

async function cancelGeneration(ctx: Ctx, jobId: string) {
  const jobs = await ctx.db.transaction(async (tx) => {
    const result =
      await tx.execute(sql`update generation_jobs set status='CANCELLED',error='Stopped from Long Videos.',finished_at=now(),updated_at=now(),
      settings=settings||jsonb_build_object('longVideoStopPending',status='RUNNING' or prompt_id is not null)
      where id=${jobId} and org_id=${ctx.orgId} and status in ('QUEUED','RUNNING')
      returning id,org_id as "orgId",prompt_id as "promptId",settings->>'workerId' as "workerId",status`);
    await tx.execute(sql`update long_video_scenes set status=case when take_path is not null or shown_job_id is not null then 'READY' else 'DRAFT' end,
      job_id=null,error=null,updated_at=now() where job_id=${jobId} and status in ('QUEUED','RUNNING')
      and exists(select 1 from generation_jobs j where j.id=${jobId} and j.org_id=${ctx.orgId} and j.status='CANCELLED')`);
    return (result as unknown as { rows: StopJob[] }).rows;
  });
  await confirmLongVideoStops(ctx, jobs);
}

/** Invalidate admissions and cancel every active project job before contacting either GPU. */
export async function stopLongVideoBatch(ctx: Ctx, projectId: string) {
  await owned(ctx, projectId);
  const jobs = await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`update long_video_projects set batch_state='off',batch_token=${randomUUID()},status='REVIEW',updated_at=now()
      where id=${projectId} and org_id=${ctx.orgId}`);
    const result =
      await tx.execute(sql`update generation_jobs set status='CANCELLED',error='Stopped from Long Videos.',finished_at=now(),updated_at=now(),
      settings=settings||jsonb_build_object('longVideoStopPending',status='RUNNING' or prompt_id is not null)
      where org_id=${ctx.orgId} and settings->>'longVideoProjectId'=${projectId} and status in ('QUEUED','RUNNING')
      returning id,org_id as "orgId",prompt_id as "promptId",settings->>'workerId' as "workerId",status`);
    await tx.execute(sql`update long_video_scenes set status=case when take_path is not null or shown_job_id is not null then 'READY' else 'DRAFT' end,
      job_id=null,error=null,updated_at=now() where project_id=${projectId} and status in ('QUEUED','RUNNING')
      and (job_id is null or exists(select 1 from generation_jobs j where j.id=long_video_scenes.job_id and j.org_id=${ctx.orgId} and j.status='CANCELLED'))`);
    return (result as unknown as { rows: StopJob[] }).rows;
  });
  await confirmLongVideoStops(ctx, jobs);
  return getLongVideo(ctx, projectId);
}

export async function cancelLongVideoScene(ctx: Ctx, projectId: string, sceneId: string) {
  await owned(ctx, projectId);
  const [scene] = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(and(eq(longVideoScenes.id, sceneId), eq(longVideoScenes.projectId, projectId)))
    .limit(1);
  if (!scene) throw notFound('Scene');
  if (scene.status !== 'QUEUED' && scene.status !== 'RUNNING')
    throw badRequest('This section is not generating.');
  if (scene.jobId) await cancelGeneration(ctx, scene.jobId);
  else {
    await ctx.db
      .update(longVideoScenes)
      .set({ status: scene.takePath ? 'READY' : 'DRAFT', error: null, updatedAt: new Date() })
      .where(eq(longVideoScenes.id, scene.id));
  }
  // Individual Stop cancels that generation group only. Other assigned GPU queues remain active.
  await ctx.db.execute(sql`update long_video_projects set batch_state='off',status='REVIEW',updated_at=now()
    where id=${projectId} and org_id=${ctx.orgId} and batch_state='run'
    and not exists(select 1 from long_video_scenes where project_id=${projectId} and status in ('QUEUED','RUNNING'))`);
  return getLongVideo(ctx, projectId);
}

export async function resetLongVideoGpuAssignments(ctx: Ctx, projectId: string) {
  await owned(ctx, projectId);
  const workerId = await defaultLongVideoWorker(ctx);
  if (!workerId) throw badRequest('Add an enabled RTX 3090 first.');
  await ctx.db.transaction(async (tx) => {
    const result = await tx.execute(
      sql`select batch_state from long_video_projects where id=${projectId} and org_id=${ctx.orgId} and archived_at is null for update`,
    );
    const state = result.rows[0]?.['batch_state'];
    const active = await tx.execute(
      sql`select id from long_video_scenes where project_id=${projectId} and status in ('QUEUED','RUNNING') limit 1`,
    );
    if (!state || state === 'run' || state === 'planning' || active.rows.length)
      throw badRequest('Stop generation before resetting GPU assignments.');
    await tx
      .update(longVideoProjects)
      .set({ workerId, batchToken: randomUUID(), updatedAt: new Date() })
      .where(eq(longVideoProjects.id, projectId));
    await tx
      .update(longVideoScenes)
      .set({ workerId: null, updatedAt: new Date() })
      .where(eq(longVideoScenes.projectId, projectId));
  });
  return getLongVideo(ctx, projectId);
}

export async function deleteLongVideo(ctx: Ctx, projectId: string) {
  await stopLongVideoBatch(ctx, projectId);
  await ctx.db
    .update(longVideoProjects)
    .set({ archivedAt: new Date(), batchState: 'off', updatedAt: new Date() })
    .where(eq(longVideoProjects.id, projectId));
  return { ok: true as const };
}

export async function openLongVideoFile(
  ctx: Ctx,
  projectId: string,
  kind: 'audio' | 'export' | 'ref' | 'take' | 'prior-take',
  refId?: string,
) {
  const project = await owned(ctx, projectId);
  const rel = kind === 'audio' ? project.audioPath : kind === 'export' ? project.exportPath : null;
  if (kind === 'take' || kind === 'prior-take') {
    const [scene] = await ctx.db
      .select()
      .from(longVideoScenes)
      .where(and(eq(longVideoScenes.id, refId ?? ''), eq(longVideoScenes.projectId, projectId)))
      .limit(1);
    const stored = kind === 'prior-take' ? scene?.priorTakePath : scene?.takePath;
    if (!scene || !stored?.startsWith(`long-videos/${project.id}/scenes/`)) throw notFound('Video');
    const abs = safeFile(ctx.env.attachmentsDir, stored);
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile() || info.size === 0)
      throw notFound('Local scene video; use Repair preview to restore it.');
    return { abs, name: `scene-${scene.position}.mp4` };
  }
  if (kind === 'ref') {
    const [ref] = await ctx.db
      .select()
      .from(longVideoRefs)
      .where(and(eq(longVideoRefs.id, refId ?? ''), eq(longVideoRefs.projectId, projectId)))
      .limit(1);
    if (!ref) throw notFound('Picture');
    return { abs: safeFile(ctx.env.attachmentsDir, ref.path), name: ref.name };
  }
  if (!rel) throw notFound('File');
  return {
    abs: safeFile(ctx.env.attachmentsDir, rel),
    name: kind === 'audio' ? project.audioName || 'song' : `${project.title}.mp4`,
  };
}

export function sectionClipName(position: number, label: string) {
  const clean = (label.trim() || `scene-${String(position).padStart(2, '0')}`)
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${String(position).padStart(2, '0')}-${clean || 'scene'}.mp4`;
}

/** One file per section that already has a video. A local take is preferred. Otherwise the file is still on the PC that rendered it. */
export async function longVideoClipParts(ctx: Ctx, projectId: string) {
  const data = await getLongVideo(ctx, projectId);
  const parts: { name: string; abs?: string; jobId?: string }[] = [];
  for (const scene of data.scenes) {
    const name = sectionClipName(scene.position, scene.label);
    const jobId = scene.shownJobId ?? (scene.status === 'READY' ? scene.jobId : null);
    if (scene.takePath?.startsWith('long-videos/')) {
      // A context job's remote MP4 contains multiple sections; never substitute it for a missing local take.
      parts.push({ name, abs: safeFile(ctx.env.attachmentsDir, scene.takePath) });
      continue;
    }
    if (jobId) parts.push({ name, jobId });
  }
  if (!parts.length) throw badRequest('No section has a video yet.');
  return { title: data.project.title, parts };
}

async function uploadToWorker(origin: string, file: { bytes: Buffer; name: string; mime: string }) {
  const form = new FormData();
  form.append('image', new Blob([Uint8Array.from(file.bytes)], { type: file.mime }), file.name);
  form.append('overwrite', 'true');
  form.append('type', 'input');
  const res = await fetch(new URL('/upload/image', origin), {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw badRequest(`The PC refused the file (${res.status}).`);
  const body = (await res.json()) as { name?: string; subfolder?: string };
  if (!body.name) throw badRequest('The PC did not accept the file.');
  return body.subfolder ? `${body.subfolder}/${body.name}` : body.name;
}

async function probeVideo(file: string) {
  const chunks: Buffer[] = [];
  const err = await run(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    chunks,
  );
  if (err)
    throw badRequest(
      err.includes('not installed')
        ? 'The API server does not have ffprobe, so the video was not saved.'
        : err,
    );
  const body = JSON.parse(Buffer.concat(chunks).toString()) as {
    format?: { duration?: string };
    streams?: { codec_type?: string }[];
  };
  const durationMs = Math.round(Number(body.format?.duration ?? 0) * 1000);
  if (
    !body.streams?.some((stream) => stream.codec_type === 'video') ||
    !Number.isFinite(durationMs) ||
    durationMs < 2000
  ) {
    throw badRequest('That file has no video, or it is shorter than 2 seconds.');
  }
  return { durationMs };
}

async function cutSilentVideo(source: string, startSec: number, useSec: number, dest: string) {
  const err = await run('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-i',
    source,
    '-ss',
    String(startSec),
    '-t',
    String(useSec),
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    dest,
  ]);
  if (err) throw badRequest(`The video trim failed. The original file was not changed. ${err}`.slice(0, 300));
}

function motionClipPlan(
  project: {
    id: string;
    motionPlan: { sources: { id: string; filename: string }[]; tracks: MotionTrackPlan[] } | null;
  },
  scene: {
    position: number;
    startMs: number;
    endMs: number;
    motionTrackId: string | null;
    videoName: string | null;
    videoStartMs: number | null;
    videoEndMs: number | null;
  },
  refs: { id: string; kind: string; name: string; path: string; durationMs: number | null }[],
) {
  const direct =
    scene.videoStartMs != null && scene.videoEndMs != null && scene.videoName
      ? { name: scene.videoName, videoStartMs: scene.videoStartMs, videoEndMs: scene.videoEndMs }
      : null;
  const track = project.motionPlan?.tracks.find((item) => item.id === scene.motionTrackId);
  const source = project.motionPlan?.sources.find((item) => item.id === track?.sourceId);
  const wanted = direct?.name ?? source?.filename;
  if (!wanted)
    throw badRequest(`Scene ${scene.position} points at a motion track that is not on this project.`);
  const ref = matchMotionFile(
    refs.filter((item) => item.kind === 'motion'),
    wanted,
  );
  if (!ref) throw badRequest(`Upload ${wanted} before generating scene ${scene.position}.`);
  let videoStartMs = direct?.videoStartMs ?? 0;
  let videoEndMs = direct?.videoEndMs ?? 0;
  if (!direct) {
    if (!track)
      throw badRequest(`Scene ${scene.position} points at a motion track that is not on this project.`);
    const fitted = motionVideoRange(track, scene.startMs, scene.endMs, ref.durationMs);
    if (fitted.status !== 'ready')
      throw badRequest(
        `Scene ${scene.position} motion reference is ${fitted.status}. Fix the dance video or the song range before generating.`,
      );
    videoStartMs = fitted.videoStartMs;
    videoEndMs = fitted.videoEndMs;
  }
  return { refId: ref.id, path: ref.path, videoStartMs, videoEndMs };
}

export async function addLongVideoMotion(ctx: Ctx, projectId: string, file: { bytes: Buffer; name: string }) {
  await owned(ctx, projectId);
  const ext = extOf(file.name);
  if (!VIDEO.has(ext)) throw badRequest('Use an mp4, mov, or webm video.');
  if (file.bytes.length > 250 * 1024 * 1024) throw badRequest('That video is over 250 MB.');
  const [ref] = await ctx.db
    .insert(longVideoRefs)
    .values({ projectId, sceneId: null, kind: 'motion', name: file.name.slice(0, 160), path: 'pending' })
    .returning();
  const rel = `long-videos/${projectId}/refs/${ref!.id}.${ext}`;
  const abs = safeFile(ctx.env.attachmentsDir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, file.bytes);
  let durationMs: number;
  try {
    durationMs = (await probeVideo(abs)).durationMs;
  } catch (err) {
    await rm(abs, { force: true });
    await ctx.db.delete(longVideoRefs).where(eq(longVideoRefs.id, ref!.id));
    throw err;
  }
  const sha = createHash('sha256').update(file.bytes).digest('hex');
  await ctx.db
    .update(longVideoRefs)
    .set({ path: rel, durationMs, contentSha256: sha })
    .where(eq(longVideoRefs.id, ref!.id));
  return { ...ref!, path: rel, durationMs, kind: 'motion' as const };
}

export type LongVideoMediaPlan = {
  projectId: string;
  audio: { path: string; name: string; mime: string } | null;
  segments: {
    pictures: { id: string; path: string; shared: boolean }[];
    motion: ReturnType<typeof motionClipPlan> | null;
    audio?: { path: string; name: string; mime: string } | null;
  }[];
};

/** Media stays on the API/worker host until the assigned GPU claims this job. Queuing never contacts ComfyUI. */
export async function prepareLongVideoMedia(
  db: Ctx['db'],
  env: ServiceEnv,
  job: { id: string; orgId: string },
  worker: { id: string; baseUrl: string },
  plan: LongVideoMediaPlan,
  segments: H3SegmentDraft[],
): Promise<H3SegmentDraft[]> {
  if (plan.segments.length !== segments.length)
    throw badRequest('The saved Long Videos media plan is incomplete.');
  const assertActive = async () => {
    const result = await db.execute(
      sql`select id from generation_jobs where id=${job.id} and org_id=${job.orgId} and status='RUNNING' and settings->>'workerId'=${worker.id} and settings->>'longVideoProjectId'=${plan.projectId}`,
    );
    if (!result.rows.length) throw badRequest('Long Videos generation was stopped.');
  };
  const localFile = (stored: string) => {
    if (!stored.startsWith(`long-videos/${plan.projectId}/`))
      throw badRequest('Invalid Long Videos media location.');
    return safeFile(env.attachmentsDir, stored);
  };
  await assertActive();
  const audioUploads = new Map<string, string>();
  const uploadAudio = async (audio: NonNullable<LongVideoMediaPlan['audio']>) => {
    const cached = audioUploads.get(audio.path);
    if (cached) return cached;
    const bytes = await readFile(localFile(audio.path));
    await assertActive();
    const name = await uploadToWorker(worker.baseUrl, {
      bytes,
      name: `lv_${plan.projectId.slice(0, 8)}_${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.${extOf(audio.name)}`,
      mime: audio.mime,
    });
    audioUploads.set(audio.path, name);
    return name;
  };
  const imagesById = new Map<string, string>();
  const prepared: H3SegmentDraft[] = [];
  for (const [index, segment] of segments.entries()) {
    const media = plan.segments[index]!;
    const images: H3SegmentDraft['images'] = [];
    for (const picture of media.pictures) {
      await assertActive();
      let name = imagesById.get(picture.id);
      if (!name) {
        const bytes = await readFile(localFile(picture.path));
        await assertActive();
        name = await uploadToWorker(worker.baseUrl, {
          bytes,
          name: `lv_${picture.id.slice(0, 8)}.png`,
          mime: 'image/png',
        });
        imagesById.set(picture.id, name);
      }
      images.push({ fileId: null, uploadName: name, uploadWorkerId: worker.id, shared: picture.shared });
    }
    let videoName: string | null = null;
    if (media.motion) {
      await assertActive();
      const motion = media.motion;
      const dir = await mkdtemp(path.join(tmpdir(), 'lv-motion-'));
      try {
        const abs = path.join(dir, 'motion.mp4');
        await cutSilentVideo(
          localFile(motion.path),
          motion.videoStartMs / 1000,
          (motion.videoEndMs - motion.videoStartMs) / 1000,
          abs,
        );
        const bytes = await readFile(abs);
        await assertActive();
        videoName = await uploadToWorker(worker.baseUrl, {
          bytes,
          name: `lv_motion_${motion.refId.slice(0, 8)}_${motion.videoStartMs}_${motion.videoEndMs}.mp4`,
          mime: 'video/mp4',
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    const audio = media.audio === undefined ? plan.audio : media.audio;
    const audioName = audio ? await uploadAudio(audio) : null;
    prepared.push({
      ...segment,
      audioUploadName: audioName,
      audioUploadWorkerId: audioName ? worker.id : null,
      videoUploadName: videoName,
      videoUploadWorkerId: videoName ? worker.id : null,
      images,
    });
  }
  return prepared;
}

export async function queueLongVideoScene(ctx: Ctx, projectId: string, sceneId: string) {
  const project = await owned(ctx, projectId);
  if (['planning', 'run'].includes(project.batchState))
    throw badRequest('Stop the batch before starting an individual scene.');
  const pending = await ctx.db.execute(
    sql`select id from generation_jobs where org_id=${ctx.orgId} and settings->>'longVideoProjectId'=${projectId} and settings->>'longVideoStopPending'='true' limit 1`,
  );
  if (pending.rows.length) throw badRequest('Previous Stop is awaiting GPU confirmation.');
  const defaultWorker = project.workerId ?? (await defaultLongVideoWorker(ctx));
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const groups = planGenerationGroups(
    scenes.map((scene) => ({
      id: scene.id,
      continuity: scene.continuity === 'context' ? 'context' : 'shot',
      status: scene.status,
      workerId: scene.workerId ?? defaultWorker,
    })),
    'one',
    sceneId,
  );
  const group = groups[0];
  if (!group?.length) throw badRequest('That scene, or the one before it, is already generating.');
  return queueLongVideoGroup(ctx, projectId, group, project.batchToken, defaultWorker);
}

async function queueLongVideoGroup(
  ctx: Ctx,
  projectId: string,
  sceneIds: string[],
  token: string | null,
  defaultWorker: string | null,
) {
  const project = await owned(ctx, projectId);
  if (!project.sceneAudioMode && (!project.audioPath || !project.durationMs))
    throw badRequest('Upload the song first.');
  const scenes = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const chosen = sceneIds.map((id) => scenes.find((scene) => scene.id === id)).filter((scene) => !!scene);
  if (chosen.length !== sceneIds.length) throw notFound('Scene');
  if (chosen.some((scene) => scene.status === 'QUEUED' || scene.status === 'RUNNING'))
    throw badRequest('One of these scenes is already generating.');
  const workerId = chosen[0]!.workerId ?? defaultWorker;
  if (chosen.some((scene) => (scene.workerId ?? defaultWorker) !== workerId))
    throw badRequest('A context group cannot span two GPUs.');
  const assertAdmission = async () => {
    const live = await owned(ctx, projectId);
    if (live.batchToken !== token) throw badRequest('Generation stopped before admission.');
  };
  await assertAdmission();
  if (!workerId) throw badRequest('Choose the PC for this section, or the PC at the top of the project.');
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(and(eq(gpuWorkers.id, workerId), eq(gpuWorkers.orgId, ctx.orgId)))
    .limit(1);
  if (!worker?.enabled) throw badRequest('That PC is disabled or no longer in Settings.');
  const refs = await ctx.db
    .select()
    .from(longVideoRefs)
    .where(eq(longVideoRefs.projectId, projectId))
    .orderBy(longVideoRefs.createdAt, longVideoRefs.id);
  const passthrough = project.samplingMode === 'passthrough';
  if (passthrough) {
    for (const scene of chosen) {
      const direct = scene.videoStartMs != null && scene.videoEndMs != null && scene.videoName;
      const track = project.motionPlan?.tracks.find((item) => item.id === scene.motionTrackId);
      const source = project.motionPlan?.sources.find((item) => item.id === track?.sourceId);
      const ref = matchMotionFile(
        refs.filter((item) => item.kind === 'motion'),
        direct ? scene.videoName : (source?.filename ?? null),
      );
      const range = direct
        ? {
            status: clipVideoFit(scene.videoStartMs!, scene.videoEndMs!, ref),
            videoStartMs: scene.videoStartMs!,
            videoEndMs: scene.videoEndMs!,
          }
        : track && ref
          ? motionVideoRange(track, scene.startMs, scene.endMs, ref.durationMs)
          : null;
      if (!range || range.status !== 'ready' || !ref)
        throw badRequest(
          `Scene ${scene.position}: Passthrough needs a valid reference video covering the song section.`,
        );
      if (range.videoEndMs - range.videoStartMs < scene.endMs - scene.startMs)
        throw badRequest(
          `Scene ${scene.position}: Passthrough reference video is shorter than the song section.`,
        );
    }
  }
  const mediaPlan: LongVideoMediaPlan = {
    projectId,
    audio: project.sceneAudioMode
      ? null
      : {
          path: project.audioPath!,
          name: project.audioName || 'song.mp3',
          mime: project.audioMime || 'audio/mpeg',
        },
    segments: [],
  };
  const taskMode =
    project.taskMode === 'i2v' || project.taskMode === 'v2v' || project.taskMode === 'l2v'
      ? project.taskMode
      : 'ref';
  const segmentSeconds: number[] = [];
  const segments: H3SegmentDraft[] = [];
  for (const [index, scene] of chosen.entries()) {
    const slice = scene.endMs - scene.startMs;
    const asked = passthrough
      ? { audioSec: slice / 1000, renderSec: slice / 1000, note: null }
      : h3RequestSeconds(slice, scene.renderMs);
    if (asked.note && (slice > 15_000 || (scene.renderMs ?? 0) > 15_000))
      throw badRequest(`Scene ${scene.position}: ${asked.note}`);
    if (scene.videoStartMs != null && scene.videoEndMs != null) {
      const fit = clipVideoFit(
        scene.videoStartMs,
        scene.videoEndMs,
        matchMotionFile(
          refs.filter((ref) => ref.kind === 'motion'),
          scene.videoName,
        ),
      );
      if (fit !== 'ready')
        throw badRequest(
          `Scene ${scene.position} motion reference is ${fit}. Upload the dance video or fix the trim before generating.`,
        );
    } else if (scene.motionReview)
      throw badRequest(
        `Scene ${scene.position} motion reference is ${scene.motionReview}. Upload the dance video or fix the song range before generating.`,
      );
    const pool = refs.filter(
      (ref) => ref.kind !== 'motion' && (ref.sceneId === scene.id || ref.sceneId == null),
    );
    const pictures = orderByPlanName(pool, scene.imageOrder ?? []).slice(0, 8);
    if (!pictures.length && !passthrough)
      throw badRequest(
        `Add a reference picture to scene ${scene.position}, or one shared picture for the project.`,
      );
    const motion =
      scene.videoStartMs != null || scene.motionTrackId ? motionClipPlan(project, scene, refs) : null;
    mediaPlan.segments.push({
      pictures: (passthrough ? [] : pictures).map((picture) => ({
        id: picture.id,
        path: picture.path,
        shared: picture.sceneId == null,
      })),
      motion,
      ...(project.sceneAudioMode
        ? {
            audio: scene.audioPath
              ? {
                  path: scene.audioPath,
                  name: scene.audioName || 'scene.wav',
                  mime: scene.audioMime || 'audio/wav',
                }
              : null,
          }
        : {}),
    });
    segmentSeconds.push(asked.renderSec);
    segments.push({
      continuity: index === 0 ? 'shot' : 'context',
      taskMode: passthrough ? 'ref' : taskMode,
      refImageSize: project.refSize === 'match' ? 'match' : 'max',
      prompt: scene.prompt.trim(),
      audioFileId: null,
      audioUploadName: null,
      audioUploadWorkerId: null,
      audioTrim: project.sceneAudioMode ? Boolean(scene.audioPath) : true,
      audioStartSec: project.sceneAudioMode ? 0 : scene.startMs / 1000,
      audioUseSec: project.sceneAudioMode
        ? scene.audioPath
          ? Math.min(asked.audioSec, (scene.audioDurationMs ?? 0) / 1000)
          : null
        : asked.audioSec,
      videoFileId: null,
      videoUploadName: null,
      videoUploadWorkerId: null,
      videoTrim: false,
      durationSec: asked.renderSec,
      images: [],
    });
  }
  const studio = await ensureStudioProject(ctx, project);
  return ctx.db.transaction(async (tx) => {
    const lock = await tx.execute(
      sql`select batch_token as token from long_video_projects where id=${projectId} and org_id=${ctx.orgId} and archived_at is null for update`,
    );
    const live = (lock as unknown as { rows: { token: string | null }[] }).rows[0];
    if (!live || live.token !== token) throw badRequest('Generation stopped before admission.');
    const pending = await tx.execute(
      sql`select id from generation_jobs where org_id=${ctx.orgId} and settings->>'longVideoProjectId'=${projectId} and settings->>'longVideoStopPending'='true' limit 1`,
    );
    if (pending.rows.length) throw badRequest('Previous Stop is awaiting GPU confirmation.');
    const current = await tx.select().from(longVideoScenes).where(eq(longVideoScenes.projectId, projectId));
    if (
      chosen.some(
        (scene) =>
          !current.some(
            (now) =>
              now.id === scene.id &&
              !['QUEUED', 'RUNNING'].includes(now.status) &&
              (now.workerId ?? defaultWorker) === workerId,
          ),
      )
    )
      throw badRequest('A scene changed or is already generating.');
    const [job] = await tx
      .insert(generationJobs)
      .values({
        orgId: ctx.orgId,
        projectId: studio.creativeProjectId,
        provider: 'comfyui-h3',
        status: 'QUEUED',
        settings: {
          longVideoProjectId: project.id,
          longVideoSceneId: chosen[0]!.id,
          longVideoSceneIds: chosen.map((scene) => scene.id),
          segmentSeconds,
          longVideoMedia: mediaPlan,
          workerId: worker.id,
          projectName: studio.folder,
          variantId: studio.variantId,
          assetId: studio.assetId,
          assetVersionId: studio.assetVersionId,
          aspectRatio: project.aspect,
          resolution: project.resolution,
          megapixels: project.megapixels,
          upscaleBy: project.upscaleBy,
          samplingMode: project.samplingMode,
          transitionRatio: project.transitionRatio,
          lowresScale: project.lowresScale,
          highresTiling: project.highresTiling,
          tileCount: project.tileCount,
          audioLocked: true,
          videoLocked: true,
          prompt: segments
            .map((segment) => segment.prompt)
            .filter(Boolean)
            .join('\n'),
          segments,
        },
        workflow: { format: 'api', source: 'MINIMAX H3 Motion Context FINAL API.json' },
      })
      .returning();
    for (const scene of chosen) {
      await tx
        .update(longVideoScenes)
        .set({ status: 'QUEUED', jobId: job!.id, error: null, updatedAt: new Date() })
        .where(eq(longVideoScenes.id, scene.id));
    }
    await tx
      .update(longVideoProjects)
      .set({ status: 'GENERATING', updatedAt: new Date() })
      .where(eq(longVideoProjects.id, project.id));
    return {
      jobId: job!.id,
      sceneIds: chosen.map((scene) => scene.id),
      requestSec: segmentSeconds.reduce((sum, n) => sum + n, 0),
    };
  });
}

export async function setLongVideoBatch(
  ctx: Ctx,
  projectId: string,
  state: 'run' | 'pause' | 'off' | 'stop',
) {
  if (state === 'stop' || state === 'off') return stopLongVideoBatch(ctx, projectId);
  const data = await getLongVideo(ctx, projectId);
  if (state === 'pause') {
    // Retain backward API compatibility; legacy Pause now has the same hard-stop semantics.
    return stopLongVideoBatch(ctx, projectId);
  }
  if (data.stopPending)
    throw badRequest(
      'Previous Stop is awaiting GPU confirmation. Reconnect the affected machine before starting again.',
    );
  const token = randomUUID();
  const claim = await ctx.db
    .execute(sql`update long_video_projects set batch_state='planning',batch_token=${token},updated_at=now()
    where id=${projectId} and org_id=${ctx.orgId} and batch_token is not distinct from ${data.project.batchToken}::uuid and batch_state not in ('planning','run')
      and not exists(select 1 from generation_jobs j where j.org_id=${ctx.orgId} and j.settings->>'longVideoProjectId'=${projectId} and j.settings->>'longVideoStopPending'='true') returning id`);
  if (!(claim as unknown as { rows: unknown[] }).rows.length) return getLongVideo(ctx, projectId);
  const defaultWorker = data.project.workerId ?? (await defaultLongVideoWorker(ctx));
  const eligible = data.scenes.map((scene) => ({
    id: scene.id,
    continuity: scene.continuity === 'context' ? ('context' as const) : ('shot' as const),
    status: scene.status,
    hasVideo: Boolean(scene.takePath || scene.shownJobId),
    workerId: scene.workerId ?? defaultWorker,
  }));
  const groups = planGenerationGroups(eligible, 'all');
  const queues = new Map<string, string[][]>();
  try {
    for (const group of groups) {
      const workerId = eligible.find((scene) => scene.id === group[0])?.workerId;
      if (!workerId || !data.workers.some((worker) => worker.id === workerId && worker.enabled))
        throw badRequest('Assign every pending scene to an enabled GPU.');
      const queue = queues.get(workerId) ?? [];
      queue.push(group);
      queues.set(workerId, queue);
    }
    // Admit local plans in GPU FIFO order. The H3 worker transfers media only on claim, independently per GPU.
    const results = await Promise.allSettled(
      [...queues.values()].map(async (queue) => {
        for (const group of queue) await queueLongVideoGroup(ctx, projectId, group, token, defaultWorker);
      }),
    );
    const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    await ctx.db
      .execute(sql`update long_video_projects set batch_state=case when exists(select 1 from long_video_scenes where project_id=${projectId} and status in ('QUEUED','RUNNING')) then 'run' else 'off' end,updated_at=now()
      where id=${projectId} and org_id=${ctx.orgId} and batch_token=${token} and batch_state='planning'`);
    if (failed) throw failed.reason;
  } catch (error) {
    await ctx.db
      .execute(sql`update long_video_projects set batch_state=case when exists(select 1 from long_video_scenes where project_id=${projectId} and status in ('QUEUED','RUNNING')) then 'run' else 'off' end,updated_at=now()
      where id=${projectId} and org_id=${ctx.orgId} and batch_token=${token} and batch_state='planning'`);
    throw error;
  }
  return getLongVideo(ctx, projectId);
}

export async function requestLongVideoExport(ctx: Ctx, projectId: string) {
  const data = await getLongVideo(ctx, projectId);
  if (!data.project.sceneAudioMode && !data.project.audioPath) throw badRequest('Upload the song first.');
  const missing = data.scenes.filter((s) => !s.takePath);
  if (missing.length)
    throw badRequest(`${missing.length} scene${missing.length === 1 ? '' : 's'} still need a video.`);
  await ctx.db
    .update(longVideoProjects)
    .set({ exportStatus: 'QUEUED', exportError: null, updatedAt: new Date() })
    .where(eq(longVideoProjects.id, projectId));
  return { status: 'QUEUED' as const };
}

async function downloadWorkerFile(origin: string, stored: string) {
  const slash = stored.lastIndexOf('/');
  const url = new URL('/view', origin);
  url.searchParams.set('filename', slash >= 0 ? stored.slice(slash + 1) : stored);
  url.searchParams.set('type', 'output');
  if (slash >= 0) url.searchParams.set('subfolder', stored.slice(0, slash));
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`The PC did not return ${stored}.`);
  return Buffer.from(await res.arrayBuffer());
}

type ContextRenderSettings = {
  longVideoSceneIds?: string[];
  longVideoSceneId?: string;
  longVideoProjectId?: string;
  segmentSeconds?: number[];
  workerId?: string;
  outputs?: { node?: string; filename: string; subfolder: string }[];
};
function contextOutput(settings: ContextRenderSettings) {
  const outputs = settings.outputs ?? [];
  const output =
    outputs.find((item) => item.node === '25' && /\.mp4$/i.test(item.filename)) ??
    outputs.find((item) => /\.mp4$/i.test(item.filename));
  return output ? (output.subfolder ? output.subfolder + '/' + output.filename : output.filename) : null;
}

/** Rebuild one existing local scene from its original context render, with no GPU submission. */
export async function repairLongVideoPreview(ctx: Ctx, projectId: string, sceneId: string, prior = false) {
  const project = await owned(ctx, projectId);
  const [scene] = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(and(eq(longVideoScenes.projectId, project.id), eq(longVideoScenes.id, sceneId)))
    .limit(1);
  if (!scene) throw notFound('Scene');
  if (scene.status === 'QUEUED' || scene.status === 'RUNNING')
    throw badRequest('Wait for the current render to finish before repairing its preview.');
  const stored = prior ? scene.priorTakePath : scene.takePath;
  const local = stored?.startsWith(`long-videos/${project.id}/scenes/`);
  const prefix = local ? /-([a-f0-9]{8})(?:-playable)?\.mp4$/i.exec(stored!)?.[1] : null;
  if (local && !prefix) throw badRequest('The original context job cannot be identified for this take.');
  const jobId = prior ? scene.priorJobId : (scene.shownJobId ?? scene.jobId);
  const result = await ctx.db.execute(sql`select id,settings from generation_jobs
    where org_id=${ctx.orgId} and provider='comfyui-h3' and status='SUCCEEDED'
      and settings->>'longVideoProjectId'=${project.id}
      and (settings->'longVideoSceneIds' ? ${scene.id} or settings->>'longVideoSceneId'=${scene.id})
      and (${prefix ?? null}::text is not null and left(id::text,8)=${prefix ?? null}
        or ${prefix ?? null}::text is null and id::text=${jobId ?? null})
    limit 2`);
  const matches = result.rows as { id: string; settings: ContextRenderSettings }[];
  if (matches.length !== 1)
    throw badRequest('The original completed render could not be identified uniquely.');
  const job = matches[0]!;
  const ids = job.settings.longVideoSceneIds ?? [job.settings.longVideoSceneId];
  const index = ids.indexOf(scene.id);
  const lengths = job.settings.segmentSeconds ?? [];
  if (ids.length < 2 || lengths.length !== ids.length)
    throw badRequest('This take is not a recoverable multi-segment context render.');
  const combined = contextOutput(job.settings);
  if (!combined) throw badRequest('The original combined video is no longer recorded.');
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(and(eq(gpuWorkers.orgId, ctx.orgId), eq(gpuWorkers.id, job.settings.workerId ?? '')))
    .limit(1);
  if (!worker) throw badRequest('The PC that rendered this context video is unavailable.');
  const rel = `long-videos/${project.id}/scenes/${scene.id}-${job.id.slice(0, 8)}-playable.mp4`;
  const dest = safeFile(ctx.env.attachmentsDir, rel);
  const dir = await mkdtemp(path.join(tmpdir(), 'lv-repair-'));
  try {
    const source = path.join(dir, 'combined.mp4');
    await writeFile(source, await downloadWorkerFile(worker.baseUrl, combined));
    await mkdir(path.dirname(dest), { recursive: true });
    await writeContextTake(source, dest, contextTakeSpan(lengths, index));
    const updated = await ctx.db
      .update(longVideoScenes)
      .set(
        prior
          ? { priorTakePath: rel, priorJobId: job.id, updatedAt: new Date() }
          : { takePath: rel, shownJobId: job.id, status: 'READY', error: null, updatedAt: new Date() },
      )
      .where(
        and(
          eq(longVideoScenes.id, scene.id),
          eq(longVideoScenes.projectId, project.id),
          sql`${prior ? longVideoScenes.priorTakePath : longVideoScenes.takePath} is not distinct from ${stored ?? null}`,
          sql`${longVideoScenes.jobId} is not distinct from ${scene.jobId}::uuid`,
          sql`${longVideoScenes.status} not in ('QUEUED','RUNNING')`,
        ),
      )
      .returning({ id: longVideoScenes.id });
    if (!updated.length) throw badRequest('The take changed during repair. Refresh the project.');
    return { repaired: true };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function reconcileLongVideos(db: Ctx['db'], env: ServiceEnv) {
  const pending = await db.execute(
    sql`select id,org_id as "orgId",prompt_id as "promptId",settings->>'workerId' as "workerId",status from generation_jobs where status in ('CANCELLED','FAILED') and settings->>'longVideoStopPending'='true' order by updated_at limit 30`,
  );
  const byOrg = new Map<string, StopJob[]>();
  for (const job of (pending as unknown as { rows: StopJob[] }).rows) {
    const group = byOrg.get(job.orgId) ?? [];
    group.push(job);
    byOrg.set(job.orgId, group);
  }
  await Promise.all(
    [...byOrg].map(([orgId, jobs]) =>
      confirmLongVideoStops(
        { db, env, orgId, userId: null, actor: { type: 'system' }, now: () => new Date() },
        jobs,
      ),
    ),
  );
  const done = await db.execute(sql`
    select j.id, j.org_id as "orgId", j.status, j.error, j.settings
    from generation_jobs j
    where j.provider = 'comfyui-h3'
      and j.status in ('SUCCEEDED', 'FAILED')
      and (j.settings ? 'longVideoSceneIds' or j.settings ? 'longVideoSceneId')
      and exists (
        select 1 from long_video_scenes s
        where s.job_id = j.id and s.status in ('QUEUED', 'RUNNING')
      )
    limit 5`);
  type JobRow = {
    id: string;
    orgId: string;
    status: string;
    error: string | null;
    settings: {
      longVideoSceneId?: string;
      longVideoSceneIds?: string[];
      longVideoProjectId?: string;
      segmentSeconds?: number[];
      workerId?: string;
      outputs?: { node?: string; filename: string; subfolder: string }[];
    };
  };
  for (const job of (done as unknown as { rows: JobRow[] }).rows) {
    const sceneIds = job.settings?.longVideoSceneIds?.length
      ? job.settings.longVideoSceneIds
      : job.settings?.longVideoSceneId
        ? [job.settings.longVideoSceneId]
        : [];
    const projectId = job.settings?.longVideoProjectId;
    if (!sceneIds.length || !projectId) continue;
    const combinedPath = contextOutput(job.settings);
    let splitError: string | null = null;
    const localTakes = new Map<string, string>();
    if (job.status === 'SUCCEEDED' && combinedPath && sceneIds.length > 1) {
      const [worker] = await db
        .select()
        .from(gpuWorkers)
        .where(and(eq(gpuWorkers.id, job.settings.workerId ?? ''), eq(gpuWorkers.orgId, job.orgId)))
        .limit(1);
      if (worker) {
        const dir = await mkdtemp(path.join(tmpdir(), 'lv-takes-'));
        try {
          const source = path.join(dir, 'combined.mp4');
          await writeFile(source, await downloadWorkerFile(worker.baseUrl, combinedPath));
          const lengths = job.settings.segmentSeconds ?? [];
          if (lengths.length !== sceneIds.length) throw new Error('Missing original context segment timing.');
          for (let i = 0; i < sceneIds.length; i++) {
            const rel = `long-videos/${projectId}/scenes/${sceneIds[i]}-${job.id.slice(0, 8)}-playable.mp4`;
            const abs = safeFile(env.attachmentsDir, rel);
            await mkdir(path.dirname(abs), { recursive: true });
            await writeContextTake(source, abs, contextTakeSpan(lengths, i));
            localTakes.set(sceneIds[i]!, rel);
          }
        } catch (err) {
          splitError =
            'Context preview could not be prepared. Use Repair preview without regenerating. ' +
            (err instanceof Error ? err.message : 'Unknown error').slice(0, 300);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      } else splitError = 'The rendering PC is unavailable. Use Repair preview when it reconnects.';
    } else if (job.status === 'SUCCEEDED' && !combinedPath)
      splitError = 'The render has no recorded MP4 output.';
    for (const sceneId of sceneIds) {
      const [existing] = await db
        .select()
        .from(longVideoScenes)
        .where(eq(longVideoScenes.id, sceneId))
        .limit(1);
      if (!existing) continue;
      const local = localTakes.get(sceneId);
      const succeeded = job.status === 'SUCCEEDED' && (local || (sceneIds.length === 1 && combinedPath));
      await db
        .update(longVideoScenes)
        .set({
          status: succeeded ? 'READY' : existing.takePath || existing.shownJobId ? 'READY' : 'FAILED',
          takePath: succeeded ? (local ?? combinedPath) : existing.takePath,
          shownJobId: succeeded ? job.id : existing.shownJobId,
          priorJobId:
            succeeded && existing.shownJobId && existing.shownJobId !== job.id
              ? existing.shownJobId
              : existing.priorJobId,
          priorTakePath:
            succeeded && existing.takePath && existing.takePath !== (local ?? combinedPath)
              ? existing.takePath
              : existing.priorTakePath,
          outdated: succeeded ? false : existing.outdated,
          error: succeeded ? null : (splitError ?? job.error),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(longVideoScenes.id, sceneId),
            eq(longVideoScenes.jobId, job.id),
            sql`${longVideoScenes.status} in ('QUEUED','RUNNING')`,
          ),
        );
    }
    const [project] = await db
      .select()
      .from(longVideoProjects)
      .where(eq(longVideoProjects.id, projectId))
      .limit(1);
    if (!project) continue;
    const scenes = await db.select().from(longVideoScenes).where(eq(longVideoScenes.projectId, projectId));
    const ready = scenes.filter((s) => s.status === 'READY').length;
    await notify(db, {
      orgId: job.orgId,
      type: 'comfy.ready',
      dedupeKey: `long-video:${job.id}`,
      title: job.status === 'SUCCEEDED' ? `${project.title}: scene ready` : `${project.title}: scene failed`,
      body: job.status === 'SUCCEEDED' ? `${ready} of ${scenes.length} scenes have a video.` : job.error,
      deepLink: '/comfy#long',
      sourceType: 'long_video',
      sourceId: projectId,
    }).catch(() => undefined);
    // All eligible jobs are already admitted. No completion callback can enqueue new work.
    await db.execute(sql`update long_video_projects set batch_state='off',status='REVIEW',updated_at=now()
      where id=${projectId} and org_id=${job.orgId} and batch_state='run'
      and not exists(select 1 from long_video_scenes where project_id=${projectId} and status in ('QUEUED','RUNNING'))`);
  }
  const running = await db.execute(sql`
    update long_video_scenes s
    set status = 'RUNNING', updated_at = now()
    from generation_jobs j
    where s.job_id = j.id and j.status = 'RUNNING' and s.status = 'QUEUED'`);
  void running;
  const exports = await db
    .select()
    .from(longVideoProjects)
    .where(eq(longVideoProjects.exportStatus, 'QUEUED'))
    .limit(1);
  for (const project of exports) {
    await assembleExport(db, env, project.id).catch(async (e: Error) => {
      await db
        .update(longVideoProjects)
        .set({ exportStatus: 'FAILED', exportError: e.message.slice(0, 400), updatedAt: new Date() })
        .where(eq(longVideoProjects.id, project.id));
    });
  }
}

async function assembleExport(db: Ctx['db'], env: ServiceEnv, projectId: string) {
  const [project] = await db
    .select()
    .from(longVideoProjects)
    .where(eq(longVideoProjects.id, projectId))
    .limit(1);
  if (!project || (!project.sceneAudioMode && !project.audioPath))
    throw new Error('The project song is missing.');
  const scenes = await db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, projectId))
    .orderBy(longVideoScenes.position);
  const dir = path.join(tmpdir(), `lv-${projectId}`);
  await mkdir(dir, { recursive: true });
  const list: string[] = [];
  const hasAnimation = scenes.some((s) => s.takePath?.includes('-animation-'));
  const portrait = h3AspectRatio(project.aspect)?.startsWith('9:16');
  const [width, height] = portrait ? [1080, 1920] : [1920, 1080];
  for (const scene of scenes) {
    if (!scene.takePath) throw new Error(`Scene ${scene.position} has no video.`);
    let bytes: Buffer;
    if (scene.takePath.startsWith('long-videos/')) {
      bytes = await readFile(safeFile(env.attachmentsDir, scene.takePath));
    } else {
      const jobId = scene.shownJobId ?? scene.jobId;
      if (!jobId) throw new Error(`Scene ${scene.position} has no rendering job.`);
      const origin = await db.execute(
        sql`select w.base_url as "baseUrl" from generation_jobs j join gpu_workers w on w.id::text=j.settings->>'workerId' and w.org_id=j.org_id where j.id=${jobId} and j.org_id=${project.orgId} and j.settings->>'longVideoProjectId'=${projectId}`,
      );
      const worker = (origin.rows[0] as { baseUrl?: string } | undefined)?.baseUrl;
      if (!worker) throw new Error(`The rendering PC for scene ${scene.position} is unavailable.`);
      bytes = await downloadWorkerFile(worker, scene.takePath);
    }
    const clip = path.join(dir, `${scene.position}.mp4`);
    await writeFile(clip, bytes);
    const trimmed = path.join(dir, `${scene.position}-cut.mp4`);
    const seconds = ((scene.endMs - scene.startMs) / 1000).toFixed(3);
    const err = await run('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      clip,
      '-t',
      seconds,
      '-an',
      ...(hasAnimation
        ? [
            '-vf',
            'scale=' +
              width +
              ':' +
              height +
              ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' +
              width +
              ':' +
              height +
              ':(ow-iw)/2:(oh-ih)/2,setsar=1',
          ]
        : []),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(project.fps),
      trimmed,
    ]);
    if (err) throw new Error(err);
    list.push(`file '${trimmed.replace(/'/g, "'\\''")}'`);
  }
  const listFile = path.join(dir, 'list.txt');
  await writeFile(listFile, list.join('\n'));
  const video = path.join(dir, 'video.mp4');
  const joined = await run('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-c',
    'copy',
    video,
  ]);
  if (joined) throw new Error(joined);
  const rel = `long-videos/${projectId}/exports/final.mp4`;
  const abs = safeFile(env.attachmentsDir, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  let audio: string | null = project.audioPath ? safeFile(env.attachmentsDir, project.audioPath) : null;
  if (project.sceneAudioMode) {
    const audioParts: string[] = [];
    for (const scene of scenes) {
      const part = path.join(dir, `audio-${scene.position}.wav`);
      const seconds = ((scene.endMs - scene.startMs) / 1000).toFixed(3);
      const source = scene.audioPath
        ? ['-i', safeFile(env.attachmentsDir, scene.audioPath)]
        : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
      const error = await run('ffmpeg', [
        '-y',
        '-v',
        'error',
        ...source,
        '-af',
        'aresample=48000,apad',
        '-t',
        seconds,
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        part,
      ]);
      if (error) throw new Error(error);
      audioParts.push(`file '${part.replace(/'/g, "'\\''")}'`);
    }
    const audioList = path.join(dir, 'audio-list.txt');
    await writeFile(audioList, audioParts.join('\n'));
    audio = path.join(dir, 'scene-audio.wav');
    const error = await run('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      audioList,
      '-c:a',
      'pcm_s16le',
      audio,
    ]);
    if (error) throw new Error(error);
  }
  const mixed = audio
    ? await run('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-i',
        video,
        '-i',
        audio,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-shortest',
        abs,
      ])
    : await run('ffmpeg', ['-y', '-v', 'error', '-i', video, '-c', 'copy', abs]);
  if (mixed) throw new Error(mixed);
  await db
    .update(longVideoProjects)
    .set({ exportStatus: 'READY', exportPath: rel, exportError: null, updatedAt: new Date() })
    .where(eq(longVideoProjects.id, projectId));
}

/** Use an immutable rendered animation as a visual-only take, retaining the song and prior take. */
export async function listLongVideoAnimationRenders(ctx: Ctx, projectId: string) {
  const project = await owned(ctx, projectId);
  if (!project.brandId) return [];
  const r = await ctx.db.execute(
    sql`select id,name,recipe->>'standaloneAspect' as aspect,(recipe->'composition'->>'durationFrames')::int as duration_frames from animation_jobs where org_id=${ctx.orgId} and brand_id=${project.brandId} and status='READY' order by created_at desc limit 100`,
  );
  return r.rows;
}
export async function useLongVideoAnimation(
  ctx: Ctx,
  projectId: string,
  sceneId: string,
  animationId: string,
) {
  let pathToCleanup: string | undefined;
  try {
    return await ctx.db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      await tx.execute(
        sql`select id from long_video_projects where id=${projectId} and org_id=${ctx.orgId} for update`,
      );
      const project = await owned(scoped, projectId);
      if (!project.brandId)
        throw badRequest('Assign this long video to a creator before using an animation.');
      if (project.batchState !== 'off' || ['QUEUED', 'RUNNING'].includes(project.exportStatus ?? ''))
        throw conflict('Stop batch generation and export before replacing a scene.');
      const locked = await tx.execute(
        sql`select id from long_video_scenes where project_id=${projectId} and id=${sceneId} for update`,
      );
      if (!locked.rows.length) throw notFound('Scene');
      const [scene] = await tx
        .select()
        .from(longVideoScenes)
        .where(and(eq(longVideoScenes.projectId, projectId), eq(longVideoScenes.id, sceneId)));
      if (!scene || ['QUEUED', 'RUNNING'].includes(scene.status))
        throw conflict('Stop the scene render first.');
      const r = await tx.execute(
        sql`select recipe->>'standaloneAspect' as aspect,(recipe->'composition'->>'durationFrames')::int as frames from animation_jobs where id=${animationId} and org_id=${ctx.orgId} and brand_id=${project.brandId} and status='READY'`,
      );
      const a = r.rows[0] as { aspect: string; frames: number } | undefined;
      const aspect = h3AspectRatio(project.aspect)?.startsWith('9:16') ? '9:16' : '16:9';
      if (!a || a.aspect !== aspect)
        throw badRequest('Choose a ready animation from this creator with matching aspect ratio.');
      if (a.frames / 30 + 1 / 30 < (scene.endMs - scene.startMs) / 1000)
        throw badRequest('The animation is shorter than this section. Render a longer clip.');
      const file = await openAnimationExport(scoped, animationId);
      const rel = 'long-videos/' + projectId + '/scenes/' + sceneId + '-animation-' + randomUUID() + '.mp4';
      const abs = safeFile(ctx.env.attachmentsDir, rel);
      await mkdir(path.dirname(abs), { recursive: true });
      pathToCleanup = abs;
      await copyFile(file.path, abs);
      await tx
        .update(longVideoScenes)
        .set({
          takePath: rel,
          priorTakePath: scene.takePath ?? scene.priorTakePath,
          priorJobId: scene.shownJobId ?? scene.jobId ?? scene.priorJobId,
          shownJobId: null,
          jobId: null,
          mode: 'broll',
          continuity: 'shot',
          status: 'READY',
          outdated: false,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(longVideoScenes.id, sceneId));
      await tx
        .update(longVideoProjects)
        .set({ exportStatus: null, exportError: null, updatedAt: new Date() })
        .where(eq(longVideoProjects.id, projectId));
      return { ok: true, takePath: rel };
    });
  } catch (e) {
    if (pathToCleanup) await rm(pathToCleanup, { force: true }).catch(() => {});
    throw e;
  }
}
