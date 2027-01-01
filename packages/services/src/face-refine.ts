import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, stat, rename, rm } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { generationJobs, gpuWorkers, sql, type Db } from '@creatoros/db';
import { readAgentFileBytes } from './agent-file';
import { keepComfyInputCopy, listGpuWorkers, readComfyInputCopy } from './comfy';
import {
  faceAgentBinding,
  resolveFaceAgent,
  faceStageSource,
  faceAgentCall,
  faceAgentPath,
  faceScratch,
  retrieveFaceAgentFile,
  checkFaceComfyInput,
  saveVerifiedFaceLibrary,
  faceFileHash,
  type FaceAgentBinding,
} from './face-agent-media';
import { effectiveCreatorProduction } from './creator-identity';
import { faceIdentityProfile, selectFaceIdentity } from './face-identity';
export { faceIdentityProfile } from './face-identity';
import { openLongVideoFile } from './long-videos';
import { ltxFaceTarget, readLtxFaceSource, resolveLtxFaceSource } from './ltx-face-source';
export { ltxFaceSource } from './ltx-face-source';
import { systemCtx } from './types';
import {
  buildFaceRefineGraph,
  planFaceChunks,
  splitFaceChunkForOom,
  FACE_GRAPH_VERSION,
  faceDependencyIssues,
  type ContextChunk,
  faceOutputSize,
  h3PaddedFrames,
  type FaceOptions,
  type FaceGraph,
} from './face-refine-graph';
import { badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';

const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;
const MAX_BYTES = 250 * 1024 * 1024;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const idOk = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
function folder(env: ServiceEnv, org: string, id: string) {
  if (!idOk(org) || !idOk(id)) throw badRequest('Invalid refinement ID.');
  const root = resolve(env.attachmentsDir, 'face-refinement');
  const dir = resolve(root, org, id);
  const rel = relative(root, dir);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep))
    throw badRequest('Invalid refinement path.');
  return dir;
}
function command(bin: 'ffmpeg' | 'ffprobe', args: string[], timeout = 120_000) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(badRequest(`${bin} failed: ${stderr.slice(-1200) || err.message}`));
      else resolve({ stdout, stderr });
    });
  });
}
type Media = {
  fileId?: string;
  uploadName?: string;
  uploadWorkerId?: string;
  longVideoId?: string;
  sceneId?: string;
  ltxJobId?: string;
};
type LibraryDestination = { brandId: string; rootId: string };
type Probe = {
  width: number;
  height: number;
  fps: string;
  rate: number;
  frames: number;
  duration: number;
  audio: number;
  colorSpace?: string;
  colorRange?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
};
export type FaceState = {
  sourceName: string;
  sourceHash: string;
  referenceHash: string | null;
  creatorId?: string;
  referenceFileId?: string;
  source: Probe;
  options: FaceOptions;
  chunks: ContextChunk[];
  noFaceChunks?: number[];
  upscaleFallback?: boolean;
  phase?: string;
  createdMs?: number;
  library?: LibraryDestination;
  libraryStatus?: 'PENDING' | 'SAVING' | 'SAVED' | 'FAILED';
  libraryFileId?: string;
  libraryError?: string;
  index: number;
  seed: number;
  oomRetries?: number;
  graphVersion?: string;
  agent?: FaceAgentBinding;
  sourceFileId?: string;
  replacementMaskHash?: string;
  sourceLtxJobId?: string;
  sourceLtxWorkerId?: string;
  sourceLtxOutputPath?: string;
  finalHash?: string;
  scratchExpired?: boolean;
};
type Job = {
  id: string;
  orgId: string;
  promptId: string | null;
  settings: {
    workerId?: string;
    faceRefine?: FaceState;
    cancelRequested?: boolean;
    progress?: { phase: string; detail: string };
  };
};
async function probe(file: string, checkCfr = false): Promise<Probe> {
  const { stdout } = await command('ffprobe', [
    '-v',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    '-count_frames',
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    file,
  ]);
  const data = JSON.parse(stdout) as {
    streams: {
      codec_type: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      nb_read_frames?: string;
      pix_fmt?: string;
      sample_aspect_ratio?: string;
      color_space?: string;
      color_range?: string;
      color_primaries?: string;
      color_transfer?: string;
      side_data_list?: { rotation?: number }[];
      start_time?: string;
    }[];
  };
  const video = data.streams.find((s) => s.codec_type === 'video');
  if (!video?.width || !video.height || !video.avg_frame_rate) throw badRequest('No readable video stream.');
  const [n, d] = video.avg_frame_rate.split('/').map(Number);
  const rate = Number(n) / Number(d);
  const frames = Number(video.nb_read_frames);
  if (!Number.isFinite(rate) || rate < 1 || rate > 60 || !Number.isSafeInteger(frames) || frames < 1)
    throw badRequest('Unsupported frame rate or frame count.');
  if (checkCfr) {
    if (
      video.width % 2 ||
      video.height % 2 ||
      video.width > 4096 ||
      video.height > 4096 ||
      video.pix_fmt !== 'yuv420p' ||
      (video.sample_aspect_ratio && !['1:1', 'N/A'].includes(video.sample_aspect_ratio)) ||
      video.side_data_list?.some((s) => s.rotation) ||
      ['smpte2084', 'arib-std-b67'].includes(video.color_transfer ?? '')
    )
      throw badRequest(
        'Use an unrotated, square-pixel, 8-bit SDR yuv420p video with even dimensions, up to 4096 pixels per side.',
      );
    if (frames / rate > 180) throw badRequest('This release supports videos up to 180 seconds.');
    const timing = await command('ffprobe', [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-select_streams',
      'v:0',
      '-show_frames',
      '-show_entries',
      'frame=best_effort_timestamp_time',
      '-of',
      'json',
      file,
    ]);
    const times = (
      JSON.parse(timing.stdout) as {
        frames: { best_effort_timestamp_time?: string }[];
      }
    ).frames.map((frame) => Number(frame.best_effort_timestamp_time));
    if (
      times.length !== frames ||
      times.some(
        (t, i) => !Number.isFinite(t) || Math.abs(t - times[0]! - i / rate) > Math.max(0.002, 0.1 / rate),
      )
    )
      throw badRequest(
        'Variable-frame-rate input is not supported yet. Convert explicitly to constant FPS first.',
      );
    if (Math.abs(times[0] ?? 0) > 0.002)
      throw badRequest('Video timestamps must start at zero to preserve original audio sync.');
  }
  return {
    width: video.width,
    height: video.height,
    fps: video.avg_frame_rate,
    rate,
    frames,
    duration: frames / rate,
    audio: data.streams.filter((s) => s.codec_type === 'audio').length,
    colorSpace: video.color_space,
    colorRange: video.color_range,
    colorPrimaries: video.color_primaries,
    colorTransfer: video.color_transfer,
  };
}
function colorArgs(source: Probe) {
  const flags: string[] = [];
  for (const [key, value] of [
    ['-colorspace', source.colorSpace],
    ['-color_range', source.colorRange],
    ['-color_primaries', source.colorPrimaries],
    ['-color_trc', source.colorTransfer],
  ] as const) {
    if (value && value !== 'unknown' && value !== 'unspecified') flags.push(key, value);
  }
  return flags;
}
async function media(ctx: Ctx, item: Media, kind: 'video' | 'image') {
  if (item.ltxJobId) {
    if (
      kind !== 'video' ||
      item.fileId ||
      item.uploadName ||
      item.uploadWorkerId ||
      item.longVideoId ||
      item.sceneId
    )
      throw badRequest('Choose exactly one LTX video source.');
    return readLtxFaceSource(ctx, item.ltxJobId, MAX_BYTES);
  }
  if (kind === 'video' && item.longVideoId && item.sceneId) {
    const source = await openLongVideoFile(ctx, item.longVideoId, 'take', item.sceneId);
    if ((await stat(source.abs)).size > MAX_BYTES) throw badRequest('Scene exceeds 250 MB.');
    return { bytes: await readFile(source.abs), name: source.name };
  }
  if (item.fileId) return readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, item.fileId, MAX_BYTES);
  if (
    !item.uploadName ||
    !item.uploadWorkerId ||
    !/^[A-Za-z0-9._-]+$/.test(item.uploadName) ||
    item.uploadName.includes('..')
  )
    throw badRequest(`Choose a ${kind}.`);
  const bytes = await readComfyInputCopy(
    ctx.env.attachmentsDir,
    ctx.orgId,
    item.uploadWorkerId,
    item.uploadName,
  );
  if (!bytes) throw badRequest('The original upload is unavailable. Upload it again.');
  return { bytes, name: item.uploadName };
}
export async function facePreflight(ctx: Ctx, workerId: string, options: FaceOptions) {
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(sql`${gpuWorkers.id}=${workerId} and ${gpuWorkers.orgId}=${ctx.orgId}`)
    .limit(1);
  if (!worker?.enabled) throw badRequest('Choose an enabled GPU.');
  const response = await fetch(new URL('/object_info', worker.baseUrl), {
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!response?.ok) throw badRequest('Cannot inspect ComfyUI dependencies on this GPU.');
  const info = (await response.json()) as Parameters<typeof faceDependencyIssues>[1];
  const graph = buildFaceRefineGraph({
    video: 'check.mp4',
    reference: 'check.png',
    prefix: 'check',
    seed: 1,
    options,
  });
  const issues = faceDependencyIssues(graph, info);
  return { ready: issues.length === 0, issues };
}

export async function faceStudio(ctx: Ctx) {
  const workers = (await listGpuWorkers(ctx))
    .filter((w) => w.enabled)
    .map((w) => ({
      id: w.id,
      label: w.label,
      vram: w.reportedVramGb ?? w.expectedVramGb,
    }));
  const jobs = rows<{ id: string; status: string; error: string | null; settings: Job['settings'] }>(
    await ctx.db.execute(sql`select id,status,error,settings from generation_jobs
      where org_id=${ctx.orgId} and provider='comfyui-h3' and settings ? 'faceRefine'
      order by created_at desc limit 40`),
  );
  return {
    workers,
    jobs: jobs.map((j) => ({
      id: j.id,
      status: j.status,
      error: j.error,
      face: j.settings.faceRefine,
      progress: j.settings.progress,
    })),
  };
}
/** Browser uploads for this tab are kept as original bytes, never posted to ComfyUI on selection. */
export async function uploadFaceSource(
  ctx: Ctx,
  workerId: string,
  kind: 'video' | 'image',
  file: { bytes: Buffer; name: string },
) {
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(sql`${gpuWorkers.id}=${workerId} and ${gpuWorkers.orgId}=${ctx.orgId}`)
    .limit(1);
  if (!worker?.enabled) throw badRequest('Choose an enabled GPU.');
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  if (
    !(kind === 'video' ? ['mp4', 'mov', 'webm', 'mkv'] : ['png', 'jpg', 'jpeg', 'webp']).includes(ext) ||
    !file.bytes.length ||
    file.bytes.length > (kind === 'video' ? MAX_BYTES : 20 * 1024 * 1024)
  )
    throw badRequest('Invalid source file or file size.');
  const name = 'face-source-' + hash(file.bytes) + '.' + ext;
  await keepComfyInputCopy(ctx.env.attachmentsDir, ctx.orgId, workerId, name, file.bytes);
  return { name, workerId, label: worker.label };
}
export async function queueFaceRefine(
  ctx: Ctx,
  input: {
    workerId: string;
    source: Media;
    reference?: Media;
    options: FaceOptions;
    seed?: number;
    creatorId?: string;
    identityFileId?: string;
    replacementMask?: Media;
    library?: LibraryDestination;
  },
) {
  const [worker] = await ctx.db
    .select()
    .from(gpuWorkers)
    .where(sql`${gpuWorkers.id}=${input.workerId} and ${gpuWorkers.orgId}=${ctx.orgId}`)
    .limit(1);
  if (!worker?.enabled) throw badRequest('Choose an enabled GPU.');
  if ((worker.reportedVramGb ?? worker.expectedVramGb ?? 24) < 24)
    throw badRequest('Use a 24 GB GPU for this initial release.');
  const ltx = input.source.ltxJobId ? await resolveLtxFaceSource(ctx, input.source.ltxJobId) : null;
  if (ltx) {
    const target = ltxFaceTarget(await listGpuWorkers(ctx));
    if (!target || worker.id !== target.id)
      throw badRequest('LTX refinement requires the enabled 24 GB RTX 3090.');
    if (ltx.brandId && input.creatorId !== ltx.brandId && input.options.mode !== 'upscale')
      throw badRequest('Select the original LTX project creator.');
    const existing = rows<{ id: string }>(
      await ctx.db.execute(
        sql`select id from generation_jobs where org_id=${ctx.orgId} and provider='comfyui-h3' and status in ('QUEUED','RUNNING') and settings->'faceRefine'->>'sourceLtxJobId'=${ltx.id} limit 1`,
      ),
    )[0];
    if (existing) return { id: existing.id, reused: true };
  }
  const preflight = await facePreflight(ctx, worker.id, input.options);
  if (!preflight.ready) throw badRequest(preflight.issues.join('; '));
  if (input.identityFileId && (!input.creatorId || input.options.mode === 'upscale' || input.reference))
    throw badRequest('Choose an approved creator identity, or a custom reference, not both.');
  if (input.creatorId && input.reference)
    throw badRequest('Custom references require Custom reference / no creator.');
  const profile =
    input.creatorId && input.options.mode !== 'upscale'
      ? await faceIdentityProfile(ctx, input.creatorId)
      : null;
  if (input.creatorId && !profile) await effectiveCreatorProduction(ctx, input.creatorId);
  const primary = profile ? selectFaceIdentity(profile.references, input.identityFileId) : undefined;
  if (input.library) {
    if (input.creatorId && input.library.brandId !== input.creatorId)
      throw badRequest('Library creator must match the selected creator.');
    await effectiveCreatorProduction(ctx, input.library.brandId);
    if (
      !rows(
        await ctx.db.execute(sql`select r.id from storage_roots r join devices d
      on d.id=r.device_id and d.org_id=r.org_id where r.id=${input.library.rootId}
      and r.org_id=${ctx.orgId} and r.state='ACTIVE' and r.retired_at is null and d.state='ONLINE'`),
      ).length
    )
      throw badRequest('Choose an active Library folder on an online scanner.');
  }
  const source = await media(ctx, input.source, 'video');
  if (source.bytes.length > MAX_BYTES) throw badRequest('The source exceeds the 250 MB limit.');
  if (!/\.(mp4|mov|webm|mkv)$/i.test(source.name)) throw badRequest('Choose a video file.');
  const ref =
    input.options.mode === 'upscale'
      ? null
      : await media(ctx, primary ? { fileId: primary } : (input.reference ?? {}), 'image');
  if (ref && ref.bytes.length > 20 * 1024 * 1024) throw badRequest('Identity image exceeds 20 MB.');
  if (ref && !/\.(png|jpe?g|webp)$/i.test(ref.name))
    throw badRequest('Choose a PNG, JPEG or WebP identity image.');
  const replacementMask = input.replacementMask ? await media(ctx, input.replacementMask, 'video') : null;
  if (replacementMask && !/\.(mp4|mov|webm|mkv)$/i.test(replacementMask.name))
    throw badRequest('Choose a video mask file.');
  const id = randomUUID();
  const dir = folder(ctx.env, ctx.orgId, id);
  await mkdir(dir, { recursive: true });
  try {
    const original = join(dir, 'source');
    await writeFile(original, source.bytes);
    if (ref) await writeFile(join(dir, 'identity'), ref.bytes);
    if (replacementMask) await writeFile(join(dir, 'replacement-mask-source.mp4'), replacementMask.bytes);
    const info = await probe(original, true);
    if (info.rate > 48 && input.options.mode !== 'upscale')
      throw badRequest('Face refinement currently supports up to 48 FPS.');
    const detect = await command('ffmpeg', [
      '-hide_banner',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      original,
      '-an',
      '-vf',
      "select='gt(scene,0.35)',showinfo",
      '-f',
      'null',
      '-',
    ]);
    const cuts = [...detect.stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) =>
      Math.round(Number(m[1]) * info.rate),
    );
    let chunks: ContextChunk[];
    try {
      chunks = planFaceChunks(info.frames, cuts, input.options, info.width, info.height);
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : 'Unsupported refinement processing plan.');
    }
    const face: FaceState = {
      sourceName: source.name,
      sourceFileId: input.source.fileId,
      sourceLtxJobId: ltx?.id,
      sourceLtxWorkerId: ltx?.sourceWorkerId,
      sourceLtxOutputPath:
        ltx && (ltx.video.type || 'output') === 'output'
          ? [ltx.video.subfolder, ltx.video.filename].filter(Boolean).join('/')
          : undefined,
      agent: faceAgentBinding(ctx.env, worker.id) ?? undefined,
      sourceHash: hash(source.bytes),
      replacementMaskHash: replacementMask ? hash(replacementMask.bytes) : undefined,
      referenceHash: ref ? hash(ref.bytes) : null,
      creatorId: input.creatorId,
      referenceFileId: ref ? (primary ?? input.reference?.fileId) : undefined,
      source: info,
      options: input.options,
      chunks,
      index: 0,
      seed: input.seed ?? Math.floor(Math.random() * 2 ** 32),
      oomRetries: 0,
      graphVersion: FACE_GRAPH_VERSION,
      noFaceChunks: [],
      phase: 'Waiting for GPU',
      createdMs: Date.now(),
      library: input.library,
      libraryStatus: input.library ? 'PENDING' : undefined,
    };
    const queued = await ctx.db.transaction(async (tx) => {
      if (ltx) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ctx.orgId + ':ltx-face:' + ltx.id},0))`,
        );
        const existing = rows<{ id: string }>(
          await tx.execute(
            sql`select id from generation_jobs where org_id=${ctx.orgId} and provider='comfyui-h3' and status in ('QUEUED','RUNNING') and settings->'faceRefine'->>'sourceLtxJobId'=${ltx.id} limit 1`,
          ),
        )[0];
        if (existing) return { id: existing.id, reused: true };
      }
      await tx.insert(generationJobs).values({
        id,
        orgId: ctx.orgId,
        provider: 'comfyui-h3',
        status: 'QUEUED',
        settings: { workerId: worker.id, workerLabel: worker.label, faceRefine: face },
        workflow: { format: 'api', source: FACE_GRAPH_VERSION, executions: [] },
      });
      return { id, reused: false };
    });
    if (queued.reused) await rm(dir, { recursive: true, force: true });
    return queued;
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}
type Upload = (origin: string, file: { bytes: Buffer; name: string; mime: string }) => Promise<string>;
async function verifiedUpload(origin: string, upload: Upload, bytes: Buffer, name: string, mime: string) {
  const stored = await upload(origin, { bytes, name, mime });
  const url = new URL('/view', origin);
  const slash = stored.lastIndexOf('/');
  url.searchParams.set('filename', stored.slice(slash + 1));
  url.searchParams.set('subfolder', slash < 0 ? '' : stored.slice(0, slash));
  url.searchParams.set('type', 'input');
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
  if (!res.ok || !res.body) throw badRequest('GPU input verification failed.');
  const digest = createHash('sha256');
  let size = 0;
  for await (const part of Readable.fromWeb(res.body as import('stream/web').ReadableStream)) {
    const bytesPart = Buffer.from(part);
    size += bytesPart.length;
    if (size > bytes.length) throw badRequest('GPU input size mismatch.');
    digest.update(bytesPart);
  }
  if (size !== bytes.length || digest.digest('hex') !== hash(bytes))
    throw badRequest('GPU input checksum mismatch.');
  return stored;
}
export async function prepareFaceChunk(db: Db, env: ServiceEnv, job: Job, origin: string, upload: Upload) {
  const state = job.settings.faceRefine!;
  const dir = folder(env, job.orgId, job.id);
  const chunk = state.chunks[state.index];
  if (!chunk) throw badRequest('No refinement chunk remains.');
  const original = join(dir, 'source');
  const input = join(dir, 'chunk-input.mp4');
  const contextStart = chunk.contextStart ?? chunk.start;
  const contextCount = chunk.contextCount ?? chunk.count;
  const options: FaceOptions = state.upscaleFallback ? { ...state.options, mode: 'upscale' } : state.options;
  const padded = options.mode === 'upscale' ? contextCount : h3PaddedFrames(contextCount);
  let replacementMaskVideo: string | undefined;
  if (state.replacementMaskHash && options.mode !== 'upscale') {
    const maskSource = join(dir, 'replacement-mask-source.mp4');
    const maskChunk = join(dir, 'replacement-mask-chunk.mp4');
    const maskFilter = `trim=start_frame=${contextStart}:end_frame=${contextStart + contextCount},settb=expr=1/24,setpts=N,tpad=stop_mode=clone:stop=${padded - contextCount}`;
    await command('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      maskSource,
      '-an',
      '-vf',
      maskFilter,
      '-r',
      '24',
      '-frames:v',
      String(padded),
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '0',
      '-pix_fmt',
      'yuv420p',
      maskChunk,
    ]);
    const maskBytes = await readFile(maskChunk);
    replacementMaskVideo = await verifiedUpload(
      origin,
      upload,
      maskBytes,
      `face_${job.id}_${state.index}_sam2-mask.mp4`,
      'video/mp4',
    );
  }
  const start = contextStart / state.source.rate;
  const duration = padded / 24;
  const binding =
    state.agent ??
    (state.index === 0 && job.settings.workerId ? faceAgentBinding(env, job.settings.workerId) : null);
  let agentVideo: string | null = null;
  if (binding) {
    const agent = await resolveFaceAgent(db, env, job.orgId, binding);
    // Persist the binding before staging so an interrupted preparation can be cleaned/retried.
    await db.execute(
      sql`update generation_jobs set settings=jsonb_set(settings,'{faceRefine,agent}',${JSON.stringify(binding)}::jsonb),updated_at=now() where id=${job.id} and org_id=${job.orgId} and status='RUNNING'`,
    );
    await faceStageSource(
      db,
      job.orgId,
      agent,
      job.id,
      original,
      state.sourceHash,
      state.sourceFileId,
      state.sourceLtxWorkerId === job.settings.workerId ? state.sourceLtxOutputPath : undefined,
    );
    const result = await faceAgentCall(agent, {
      action: 'prepare',
      job: job.id,
      sha: state.sourceHash,
      index: state.index,
      start: contextStart,
      count: contextCount,
      padded,
      rate: state.source.rate,
      audio: Boolean(state.source.audio && options.mode !== 'upscale'),
      reuse: /\.mp4$/i.test(state.sourceName),
      parts: state.source.frames,
      width: state.source.width,
      height: state.source.height,
      color: [
        state.source.colorSpace ?? '',
        state.source.colorRange ?? '',
        state.source.colorPrimaries ?? '',
        state.source.colorTransfer ?? '',
      ],
    });
    await checkFaceComfyInput(origin, result.name);
    agentVideo = result.name;
  }
  // Frame-index selection avoids keyframe seek rounding. Retiming is temporary and reversed at assembly.
  const videoFilter = `trim=start_frame=${contextStart}:end_frame=${contextStart + contextCount},settb=expr=1/24,setpts=N,tpad=stop_mode=clone:stop=${padded - contextCount}`;
  const audio =
    state.source.audio && options.mode !== 'upscale'
      ? [
          '-ss',
          String(start),
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          original,
          '-map',
          '1:a:0',
          '-af',
          `atrim=duration=${contextCount / state.source.rate},asetpts=PTS-STARTPTS,atempo=${24 / state.source.rate},apad,atrim=duration=${duration}`,
        ]
      : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '1:a:0'];
  // atempo supports 0.5–100 on modern FFmpeg; lower ratios are outside the initial supported FPS.
  if (state.source.rate > 48 && state.options.mode !== 'upscale')
    throw badRequest('Face refinement currently supports up to 48 FPS.');
  if (!agentVideo) {
    // Compatible whole-source input does not need any lossy or lossless re-encode.
    if (
      contextStart === 0 &&
      contextCount === state.source.frames &&
      padded === contextCount &&
      state.source.rate === 24 &&
      state.source.audio &&
      options.mode !== 'upscale' &&
      /\.mp4$/i.test(state.sourceName)
    ) {
      await writeFile(input, await readFile(original));
    } else
      await command('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        original,
        ...audio.slice(0, audio.indexOf('-map')),
        '-map',
        '0:v:0',
        ...audio.slice(audio.indexOf('-map')),
        '-vf',
        videoFilter,
        '-r',
        '24',
        '-frames:v',
        String(padded),
        '-t',
        String(duration),
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        ...colorArgs(state.source),
        input,
      ]);
    const actual = await probe(input);
    if (
      actual.frames !== padded ||
      actual.width !== state.source.width ||
      actual.height !== state.source.height
    )
      throw badRequest('Chunk preparation changed source dimensions or lost frames.');
  }
  const video =
    agentVideo ??
    (await (async () => {
      const bytes = await readFile(input);
      try {
        return await verifiedUpload(origin, upload, bytes, `face_${job.id}_${state.index}.mp4`, 'video/mp4');
      } catch (err) {
        if (err instanceof Error && /413/.test(err.message))
          throw badRequest(
            `ComfyUI rejected the ${(bytes.length / 1024 ** 2).toFixed(1)} MiB prepared video (413). Configure the local face media agent or check the upload limit. No quality settings were reduced.`,
          );
        throw err;
      }
    })());
  const reference =
    options.mode !== 'upscale' && state.referenceHash
      ? await (async () => {
          const bytes = await readFile(join(dir, 'identity'));
          if (hash(bytes) !== state.referenceHash) throw badRequest('Identity reference checksum changed.');
          // Detect the original image format without trusting user-controlled extensions.
          const ext =
            bytes[0] === 0xff && bytes[1] === 0xd8
              ? 'jpg'
              : bytes.toString('ascii', 0, 4) === 'RIFF'
                ? 'webp'
                : 'png';
          return verifiedUpload(
            origin,
            upload,
            bytes,
            `face_${job.id}_identity.${ext}`,
            'application/octet-stream',
          );
        })()
      : null;
  return buildFaceRefineGraph({
    video,
    reference,
    options: replacementMaskVideo ? { ...options, replacementMaskVideo } : options,
    seed: state.seed,
    prefix: `face-refine/${job.id}_${state.index}`,
  });
}
type Output = { node: string; filename: string; subfolder: string; type: string };
async function downloadChunk(origin: string, output: Output, file: string) {
  const url = new URL('/view', origin);
  url.searchParams.set('filename', output.filename);
  url.searchParams.set('subfolder', output.subfolder);
  url.searchParams.set('type', 'output');
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000), redirect: 'error' });
  if (!res.ok || !res.body) throw badRequest('Refined chunk could not be retrieved.');
  let size = 0;
  await pipeline(
    Readable.fromWeb(res.body as import('stream/web').ReadableStream),
    new Transform({
      transform(data: Buffer, _encoding, done) {
        size += data.length;
        if (size > 2 * 1024 ** 3) done(badRequest('Refined chunk exceeded the 2 GB limit.'));
        else done(null, data);
      },
    }),
    createWriteStream(file),
  );
}
export async function finishFaceChunk(
  db: Db,
  env: ServiceEnv,
  job: Job,
  origin: string,
  outputs: Output[],
  bypass = false,
) {
  const state = job.settings.faceRefine!;
  const chunk = state.chunks[state.index];
  if (!chunk || !job.promptId) throw badRequest('Missing refinement chunk state.');
  const output = outputs.find((o) => o.node === '192' && o.type === 'output' && /\.mp4$/i.test(o.filename));
  if (!output && !bypass) throw badRequest('The refinement graph did not save its final output.');
  // Prevent concurrent pollers from finalizing the same chunk. Stale leases can be retried.
  const lease = rows<{ id: string }>(
    await db.execute(sql`update generation_jobs
    set settings=settings||${JSON.stringify({ faceFinalizeAt: Date.now() })}::jsonb,updated_at=now()
    where id=${job.id} and org_id=${job.orgId} and status='RUNNING' and prompt_id=${job.promptId}
    and coalesce((settings->>'faceFinalizeAt')::float8,0)<${Date.now() - 40 * 60_000}
    returning id`),
  );
  if (!lease.length) return;
  const dir = folder(env, job.orgId, job.id);
  const raw = join(dir, bypass ? 'chunk-input.mp4' : 'chunk-output.mp4');
  const agent = state.agent ? await resolveFaceAgent(db, env, job.orgId, state.agent) : null;
  if (!agent && output && !bypass) await downloadChunk(origin, output, raw);
  const actual = agent ? null : await probe(raw);
  const scale = state.options.mode === 'face' ? 1 : 2;
  const contextCount = chunk.contextCount ?? chunk.count;
  const trimStart = chunk.start - (chunk.contextStart ?? chunk.start);
  const expectedFrames =
    state.options.mode === 'upscale' || state.upscaleFallback ? contextCount : h3PaddedFrames(contextCount);
  if (
    actual &&
    (actual.frames !== expectedFrames ||
      actual.width !== state.source.width * scale ||
      actual.height !== state.source.height * scale)
  )
    throw badRequest('Refinement changed dimensions unexpectedly or dropped source frames.');
  const target = faceOutputSize(state.source.width, state.source.height, state.options);
  const part = join(dir, `part-${state.index}.mp4`);
  if (agent) {
    const start = chunk.contextStart ?? chunk.start;
    const direct =
      start === 0 &&
      contextCount === state.source.frames &&
      expectedFrames === contextCount &&
      state.source.rate === 24 &&
      state.source.audio &&
      state.options.mode !== 'upscale' &&
      /\.mp4$/i.test(state.sourceName);
    const rawName = direct
      ? faceScratch(job.id, 'source.mp4')
      : faceScratch(job.id, `chunk_${state.index}_${start}_${contextCount}_${expectedFrames}.mp4`);
    const outputName = output ? [output.subfolder, output.filename].filter(Boolean).join('/') : '';
    if (
      !bypass &&
      (!outputName.startsWith(`face-refine/${job.id}_${state.index}_`) || !/\.mp4$/i.test(outputName))
    )
      throw badRequest('Unexpected refinement output path.');
    await faceAgentCall(agent, {
      action: 'part',
      job: job.id,
      index: state.index,
      sourceRoot: bypass ? agent.input.id : agent.output.id,
      sourcePath: faceAgentPath(bypass ? agent.input : agent.output, bypass ? rawName : outputName),
      start: trimStart,
      count: chunk.count,
      padded: expectedFrames,
      rawWidth: state.source.width * scale,
      rawHeight: state.source.height * scale,
      fps: state.source.fps,
      width: target.width,
      height: target.height,
      color: [
        state.source.colorSpace ?? '',
        state.source.colorRange ?? '',
        state.source.colorPrimaries ?? '',
        state.source.colorTransfer ?? '',
      ],
    });
  } else {
    await command('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      raw,
      '-an',
      '-vf',
      `trim=start_frame=${trimStart}:end_frame=${trimStart + chunk.count},settb=expr=1/(${state.source.fps}),setpts=N,scale=${target.width}:${target.height}:flags=lanczos,setsar=1`,
      '-r',
      state.source.fps,
      '-frames:v',
      String(chunk.count),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '0',
      '-pix_fmt',
      'yuv420p',
      ...colorArgs(state.source),
      part,
    ]);
    const checked = await probe(part);
    if (checked.frames !== chunk.count || checked.width !== target.width || checked.height !== target.height)
      throw badRequest('Refined chunk failed frame/dimension verification.');
  }
  const next: FaceState = {
    ...state,
    index: state.index + 1,
    upscaleFallback: false,
    noFaceChunks: bypass ? [...new Set([...(state.noFaceChunks ?? []), state.index])] : state.noFaceChunks,
    phase: 'Waiting for next chunk',
  };
  if (next.index < state.chunks.length) {
    await db.execute(sql`update generation_jobs set status=case when settings->>'cancelRequested'='true'
      then 'CANCELLED'::generation_status else 'QUEUED'::generation_status end,
      prompt_id=null,external_job_id=null,started_at=null,updated_at=now(),
      settings=(settings-'faceFinalizeAt')||${JSON.stringify({ faceRefine: next })}::jsonb
      where id=${job.id} and org_id=${job.orgId} and prompt_id=${job.promptId} and status='RUNNING'`);
    return;
  }
  next.phase = 'Complete';
  const manifest = join(dir, 'parts.txt');
  await writeFile(manifest, state.chunks.map((_, i) => `file 'part-${i}.mp4'`).join('\n') + '\n');
  const original = join(dir, 'source');
  if (hash(await readFile(original)) !== state.sourceHash)
    throw badRequest('Original source checksum changed.');
  const temporary = join(dir, 'final.tmp.mp4');
  if (agent) {
    const assembled = await faceAgentCall(agent, {
      action: 'assemble',
      job: job.id,
      sha: state.sourceHash,
      fps: state.source.fps,
      parts: state.chunks.length,
      crf: state.options.crf,
      color: [
        state.source.colorSpace ?? '',
        state.source.colorRange ?? '',
        state.source.colorPrimaries ?? '',
        state.source.colorTransfer ?? '',
      ],
    });
    await retrieveFaceAgentFile(agent, assembled, temporary);
  } else
    await command(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'concat',
        '-safe',
        '1',
        '-i',
        manifest,
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        original,
        '-map',
        '0:v:0',
        '-map',
        '1:a?',
        '-vf',
        `settb=expr=1/(${state.source.fps}),setpts=N`,
        '-r',
        state.source.fps,
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        String(state.options.crf),
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        ...colorArgs(state.source),
        temporary,
      ],
      600_000,
    );
  const final = await probe(temporary);
  if (
    final.frames !== state.source.frames ||
    final.width !== target.width ||
    final.height !== target.height ||
    Math.abs(final.rate - state.source.rate) > 0.0001 ||
    final.audio !== state.source.audio ||
    Math.abs(final.duration - state.source.duration) > 1 / state.source.rate
  )
    throw badRequest(
      'Final output did not preserve the requested resolution, frame count, FPS or audio streams.',
    );
  if (state.source.audio) {
    const fingerprint = async (file: string) =>
      (
        await command('ffmpeg', [
          '-v',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          file,
          '-map',
          '0:a',
          '-c:a',
          'copy',
          '-f',
          'streamhash',
          '-hash',
          'sha256',
          '-',
        ])
      ).stdout.trim();
    if ((await fingerprint(original)) !== (await fingerprint(temporary)))
      throw badRequest('The final audio stream differs from the original.');
  }
  next.finalHash = await faceFileHash(temporary);
  await rename(temporary, join(dir, 'final.mp4'));
  await db.execute(sql`update generation_jobs set status='SUCCEEDED',finished_at=now(),updated_at=now(),error=null,
    settings=(settings-'faceFinalizeAt')||${JSON.stringify({ faceRefine: next })}::jsonb
    where id=${job.id} and org_id=${job.orgId} and prompt_id=${job.promptId} and status='RUNNING'`);
  // Keep originals and final output. Completed intermediates are no longer needed.
  await Promise.all(state.chunks.map((_, i) => rm(join(dir, `part-${i}.mp4`), { force: true })));
  await rm(raw, { force: true });
  await rm(join(dir, 'chunk-input.mp4'), { force: true });
  await rm(manifest, { force: true });
  if (next.library)
    await saveFaceToLibrary(systemCtx({ db, env }, job.orgId), job.id, next.library).catch(() => undefined);
  if (agent) await faceAgentCall(agent, { action: 'cleanup', job: job.id }).catch(() => undefined);
}
export async function retryFaceChunkAfterOom(db: Db, job: Job) {
  const state = job.settings.faceRefine;
  if (
    !state ||
    !job.promptId ||
    !state.options.retryOnOom ||
    state.options.strategy === 'single' ||
    (state.oomRetries ?? 0) >= 24
  )
    return false;
  const chunk = state.chunks[state.index];
  const options: FaceOptions = state.upscaleFallback ? { ...state.options, mode: 'upscale' } : state.options;
  const replacement = chunk ? splitFaceChunkForOom(chunk, options) : null;
  if (!replacement) return false;
  const next = {
    ...state,
    chunks: [...state.chunks.slice(0, state.index), ...replacement, ...state.chunks.slice(state.index + 1)],
    oomRetries: (state.oomRetries ?? 0) + 1,
    phase: 'GPU memory limit: retrying smaller chunks',
  };
  const changed = rows(
    await db.execute(sql`update generation_jobs set status='QUEUED',prompt_id=null,external_job_id=null,started_at=null,error=null,updated_at=now(),settings=(settings-'faceFinalizeAt')||${JSON.stringify({ faceRefine: next, progress: { phase: 'queued', detail: next.phase } })}::jsonb
    where id=${job.id} and org_id=${job.orgId} and prompt_id=${job.promptId} and status='RUNNING' and coalesce(settings->>'cancelRequested','false')<>'true' returning id`),
  );
  return changed.length > 0;
}

/** The exact submitted graph is exported from an organization-owned job, not from a filesystem path. */
export async function getFaceExecution(ctx: Ctx, id: string, attempt?: number) {
  const [job] = rows<{
    settings: Job['settings'];
    workflow: { source?: string; executions?: { graph: FaceGraph; promptId: string }[] };
  }>(
    await ctx.db.execute(
      sql`select settings,workflow from generation_jobs where id=${id} and org_id=${ctx.orgId} and provider='comfyui-h3' and settings ? 'faceRefine'`,
    ),
  );
  if (!job?.settings.faceRefine) throw notFound('Refinement job');
  const executions = job.workflow?.executions ?? [];
  if (attempt !== undefined) {
    const execution = executions[attempt];
    if (!execution) throw notFound('Executed refinement workflow');
    return execution.graph;
  }
  const state = job.settings.faceRefine;
  return {
    graphVersion: state.graphVersion ?? job.workflow?.source,
    sourceHash: state.sourceHash,
    referenceHash: state.referenceHash,
    creatorId: state.creatorId,
    referenceFileId: state.referenceFileId,
    sourceLtxJobId: state.sourceLtxJobId,
    source: state.source,
    options: state.options,
    seed: state.seed,
    chunks: state.chunks,
    executions,
  };
}

export async function bypassFaceChunk(db: Db, env: ServiceEnv, job: Job, origin: string) {
  const state = job.settings.faceRefine!;
  if (state.options.mode === 'both' && !state.upscaleFallback) {
    const next = {
      ...state,
      upscaleFallback: true,
      noFaceChunks: [...new Set([...(state.noFaceChunks ?? []), state.index])],
      phase: 'No face detected; upscale only',
    };
    await db.execute(sql`update generation_jobs set status=case when settings->>'cancelRequested'='true'
      then 'CANCELLED'::generation_status else 'QUEUED'::generation_status end,prompt_id=null,external_job_id=null,
      started_at=null,updated_at=now(),settings=(settings-'faceFinalizeAt')||${JSON.stringify({ faceRefine: next })}::jsonb
      where id=${job.id} and org_id=${job.orgId} and prompt_id=${job.promptId} and status='RUNNING'`);
    return;
  }
  if (state.options.mode !== 'face') throw badRequest('Unexpected no-face error in upscale-only graph.');
  await finishFaceChunk(db, env, job, origin, [], true);
}

export async function saveFaceToLibrary(ctx: Ctx, id: string, destination: LibraryDestination) {
  const [job] = rows<{ id: string; orgId: string; settings: Job['settings'] }>(
    await ctx.db.execute(sql`
    select id,org_id as "orgId",settings from generation_jobs where id=${id} and org_id=${ctx.orgId}
      and status='SUCCEEDED' and settings ? 'faceRefine'`),
  );
  const state = job?.settings.faceRefine;
  if (!state) throw notFound('Completed refinement');
  if (state.libraryFileId) return { fileId: state.libraryFileId };
  const locked = rows(
    await ctx.db.execute(sql`update generation_jobs
    set settings=jsonb_set(settings,'{faceRefine,libraryStatus}','"SAVING"'::jsonb),updated_at=now()
    where id=${id} and org_id=${ctx.orgId} and status='SUCCEEDED'
      and coalesce(settings->'faceRefine'->>'libraryStatus','PENDING') not in ('SAVING','SAVED')
      returning id`),
  );
  if (!locked.length) throw conflict('Library save is already in progress or completed.');
  const file = join(folder(ctx.env, job!.orgId, job!.id), 'final.mp4');
  try {
    const info = await probe(file);
    const expected = faceOutputSize(state.source.width, state.source.height, state.options);
    if (
      info.width !== expected.width ||
      info.height !== expected.height ||
      info.frames !== state.source.frames ||
      info.audio !== state.source.audio ||
      Math.abs(info.rate - state.source.rate) > 0.0001
    )
      throw badRequest('Final video failed Library validation.');
    const saved = await saveVerifiedFaceLibrary(
      ctx,
      job!.id,
      destination,
      file,
      state.finalHash ?? (await faceFileHash(file)),
      {
        width: info.width,
        height: info.height,
        durationMs: Math.round(info.duration * 1000),
        hasAudio: info.audio > 0,
      },
      state.agent,
    );
    await dbFaceLibraryStatus(ctx, id, {
      ...state,
      library: destination,
      libraryStatus: 'SAVED',
      libraryFileId: saved.fileId,
    });
    return { fileId: saved.fileId };
  } catch (err) {
    await dbFaceLibraryStatus(ctx, id, {
      ...state,
      library: destination,
      libraryStatus: 'FAILED',
      libraryError: err instanceof Error ? err.message : 'Library import failed.',
    });
    throw err;
  }
}
async function dbFaceLibraryStatus(ctx: Ctx, id: string, state: FaceState) {
  await ctx.db
    .execute(sql`update generation_jobs set settings=settings||${JSON.stringify({ faceRefine: state })}::jsonb,
    updated_at=now() where id=${id} and org_id=${ctx.orgId} and status='SUCCEEDED'`);
}
export async function cleanupFaceIntermediates(ctx: Ctx, id: string) {
  return ctx.db.transaction(async (tx) => {
    const [job] = rows<{ id: string; orgId: string; status: string }>(
      await tx.execute(sql`select id,org_id as "orgId",status from generation_jobs
      where id=${id} and org_id=${ctx.orgId} and settings ? 'faceRefine' for update`),
    );
    if (!job) throw notFound('Refinement job');
    if (!['FAILED', 'CANCELLED', 'SUCCEEDED'].includes(job.status))
      throw conflict('Stop the job before cleanup.');
    const dir = folder(ctx.env, job.orgId, job.id);
    // Keep original, identity and completed core parts required for retry.
    for (const name of ['chunk-input.mp4', 'chunk-output.mp4', 'final.tmp.mp4', 'parts.txt'])
      await rm(join(dir, name), { force: true });
    return { accepted: true };
  });
}

/** Expire only job-owned scratch after seven days. Keep original, identity and final output.
 * Lock terminal row against Retry while cleaning; reset progress so an expired job can be rerun. */
export async function expireFaceScratch(db: Db, env: ServiceEnv) {
  const stale = rows<{ id: string; orgId: string }>(
    await db.execute(
      sql`select id,org_id as "orgId" from generation_jobs where provider='comfyui-h3' and status in ('FAILED','CANCELLED') and settings ? 'faceRefine' and coalesce(settings->'faceRefine'->>'scratchExpired','false')<>'true' and coalesce(settings->>'longVideoStopPending','false')<>'true' and finished_at < now()-interval '7 days' order by finished_at limit 5`,
    ),
  );
  for (const candidate of stale) {
    await db
      .transaction(async (tx) => {
        const [job] = rows<Job>(
          await tx.execute(
            sql`select id,org_id as "orgId",prompt_id as "promptId",settings from generation_jobs where id=${candidate.id} and org_id=${candidate.orgId} and status in ('FAILED','CANCELLED') and coalesce(settings->'faceRefine'->>'scratchExpired','false')<>'true' and coalesce(settings->>'longVideoStopPending','false')<>'true' and finished_at < now()-interval '7 days' for update skip locked`,
          ),
        );
        if (!job?.settings.faceRefine) return;
        const state = job.settings.faceRefine;
        if (state.agent) {
          const agent = await resolveFaceAgent(db, env, job.orgId, state.agent);
          await faceAgentCall(agent, { action: 'cleanup', job: job.id });
        }
        const dir = folder(env, job.orgId, job.id);
        for (const name of [
          'chunk-input.mp4',
          'chunk-output.mp4',
          'final.tmp.mp4',
          'final.tmp.mp4.agent.part',
          'parts.txt',
          ...state.chunks.map((_, i) => `part-${i}.mp4`),
        ])
          await rm(join(dir, name), { force: true });
        const next: FaceState = {
          ...state,
          index: 0,
          oomRetries: 0,
          noFaceChunks: [],
          upscaleFallback: false,
          scratchExpired: true,
          phase: 'Expired intermediates removed; Retry starts from original',
        };
        await tx.execute(
          sql`update generation_jobs set settings=(settings-'faceFinalizeAt')||${JSON.stringify({ faceRefine: next })}::jsonb,updated_at=now() where id=${job.id} and org_id=${job.orgId}`,
        );
      })
      .catch(() => undefined); // unreachable agent: leave the job eligible for next maintenance pass.
  }
}

export async function faceControl(ctx: Ctx, id: string, action: 'retry' | 'cancel') {
  const [job] = rows<{ status: string; promptId: string | null; settings: Job['settings'] }>(
    await ctx.db.execute(sql`select status,prompt_id as "promptId",settings from generation_jobs
      where id=${id} and org_id=${ctx.orgId} and provider='comfyui-h3' and settings ? 'faceRefine'`),
  );
  if (!job) throw notFound('Refinement job');
  if (action === 'retry') {
    if (!['FAILED', 'CANCELLED'].includes(job.status))
      throw conflict('Only a failed or cancelled job can be retried.');
    await ctx.db.transaction(async (tx) => {
      const sourceId = job.settings.faceRefine?.sourceLtxJobId;
      if (sourceId) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ctx.orgId + ':ltx-face:' + sourceId},0))`,
        );
        const existing = rows<{ id: string }>(
          await tx.execute(
            sql`select id from generation_jobs where org_id=${ctx.orgId} and provider='comfyui-h3' and status in ('QUEUED','RUNNING') and settings->'faceRefine'->>'sourceLtxJobId'=${sourceId} and id<>${id} limit 1`,
          ),
        )[0];
        if (existing) throw conflict('Another refinement of this LTX video is already active.');
        const target = ltxFaceTarget(await listGpuWorkers(ctx));
        if (!target || target.id !== job.settings.workerId)
          throw badRequest('The original RTX 3090 is no longer available; start a new handoff.');
      }
      await tx.execute(sql`update generation_jobs set status='QUEUED',error=null,prompt_id=null,external_job_id=null,
      started_at=null,finished_at=null,updated_at=now(),settings=jsonb_set(settings-'faceFinalizeAt'-'cancelRequested','{faceRefine,scratchExpired}','false'::jsonb)
      where id=${id} and org_id=${ctx.orgId} and status in ('FAILED','CANCELLED')`);
    });
  } else {
    // Do not interrupt an unrelated ComfyUI prompt. A running chunk finishes, then the job stops.
    await ctx.db.execute(sql`update generation_jobs set status='CANCELLED',finished_at=now(),updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and status='QUEUED'`);
    await ctx.db
      .execute(sql`update generation_jobs set settings=settings||'{"cancelRequested":true}'::jsonb,updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and status='RUNNING'`);
  }
  return { accepted: true };
}
export async function openFaceVideo(ctx: Ctx, id: string, original: boolean, range?: string) {
  const [job] = rows<{ id: string; orgId: string; status: string; settings: Job['settings'] }>(
    await ctx.db.execute(sql`
    select id,org_id as "orgId",status,settings from generation_jobs where id=${id} and org_id=${ctx.orgId}
      and provider='comfyui-h3' and settings ? 'faceRefine'`),
  );
  if (!job?.settings.faceRefine || (!original && job.status !== 'SUCCEEDED'))
    throw notFound('Refinement video');
  // Use only database-returned identifiers after the organization-scoped lookup, never request path text.
  const file = join(folder(ctx.env, job.orgId, job.id), original ? 'source' : 'final.mp4');
  const size = (await stat(file)).size;
  const name = original ? job.settings.faceRefine.sourceName : `refined-${job.id.slice(0, 8)}.mp4`;
  const type =
    original && /\.webm$/i.test(name)
      ? 'video/webm'
      : original && /\.mov$/i.test(name)
        ? 'video/quicktime'
        : original && /\.mkv$/i.test(name)
          ? 'video/x-matroska'
          : 'video/mp4';
  let start = 0,
    end = size - 1;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2])) throw badRequest('Invalid byte range.');
    if (!m[1]) start = Math.max(0, size - Number(m[2]));
    else {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end)
      throw badRequest('Invalid byte range.');
  }
  return {
    stream: createReadStream(file, { start, end }),
    size,
    start,
    end,
    name,
    type,
    partial: Boolean(range),
  };
}
