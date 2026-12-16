import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { creativeRecipeSchema, type CreativeRecipe } from '@creatoros/domain/ugc-creative';
import { probe } from './ugc-media-core';
import { readAgentFileBytes } from './agent-file';
import { openUgcExport } from './ugc-workspace';
import { openAnimationExport } from './animation-jobs';
import { openLtxVideo } from './comfy';
import { badRequest, notFound, conflict, type Ctx } from './types';

const exec = promisify(execFile);
const limit = 160 * 1024 * 1024;
const ff = () => process.env.UGC_FFMPEG || 'ffmpeg';
const sourceDir = (ctx: Ctx, id: string) =>
  join(ctx.env.attachmentsDir, 'animation-sources', z.uuid().parse(ctx.orgId), z.uuid().parse(id));
export type VideoSourceMetadata = {
  durationFrames: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  aspect: '9:16' | '16:9' | '1:1';
  hasAudio: boolean;
  peaks: number[];
  thumbnailCount: number;
};
export type StudioVideoSource = { id: string; name: string; metadata: VideoSourceMetadata };
async function brand(ctx: Ctx, id: string) {
  const r = await ctx.db.execute(
    sql`select id from brands where id=${id} and org_id=${ctx.orgId} and active and deleted_at is null`,
  );
  if (!r.rows.length) throw notFound('Creator');
}
async function verifyProject(ctx: Ctx, brandId: string, id?: string | null) {
  if (!id) return;
  const r = await ctx.db.execute(
    sql`select id from creative_projects where id=${id} and org_id=${ctx.orgId} and brand_id=${brandId} and deleted_at is null`,
  );
  if (!r.rows.length) throw badRequest('Production project belongs to a different creator.');
}
export async function listVideoSources(ctx: Ctx, brandId: string) {
  await brand(ctx, brandId);
  return (
    await ctx.db.execute(
      sql`select id,name,metadata from animation_sources where org_id=${ctx.orgId} and brand_id=${brandId} order by created_at desc limit 100`,
    )
  ).rows;
}
export async function openVideoSource(ctx: Ctx, id: string, index?: number) {
  const r = await ctx.db.execute(
    sql`select id,metadata from animation_sources where id=${id} and org_id=${ctx.orgId}`,
  );
  const row = r.rows[0] as { metadata: VideoSourceMetadata } | undefined;
  if (
    !row ||
    (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= row.metadata.thumbnailCount))
  )
    throw notFound('Video source');
  const path = join(sourceDir(ctx, id), index === undefined ? 'video.mp4' : 'thumb-' + index + '.jpg');
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw notFound('Video source file');
  return { path, size: info.size };
}
/** Normalize a private copy; browser and render worker use the exact same MP4. Never mutate input. */
export async function prepareStudioVideo(input: string, dir: string): Promise<VideoSourceMetadata> {
  const { stdout: probeJson } = await exec(
    process.env.UGC_FFPROBE || 'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-format_whitelist',
      'mov,matroska,webm,avi,mpegts,mpeg,flv',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      input,
    ],
    { timeout: 15000, maxBuffer: 256 * 1024 },
  );
  const info = JSON.parse(probeJson) as Awaited<ReturnType<typeof probe>>,
    v = info.streams.find((s) => s.codec_type === 'video');
  const duration = Number(info.format.duration);
  if (!v?.width || !v.height || !Number.isFinite(duration) || duration < 0.5 || duration > 120.05)
    throw badRequest('Choose a video between 0.5 and 120 seconds.');
  const frames = Math.min(3600, Math.floor(duration * 30));
  const hasAudio = info.streams.some((s) => s.codec_type === 'audio');
  const dest = join(dir, 'video.mp4');
  await exec(
    ff(),
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      '-format_whitelist',
      'mov,matroska,webm,avi,mpegts,mpeg,flv',
      '-i',
      input,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-vf',
      "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30",
      '-t',
      String(frames / 30),
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-threads',
      '2',
      '-c:a',
      'aac',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      dest,
    ],
    { timeout: 180000, maxBuffer: 256 * 1024 },
  );
  const normalized = await probe(dest),
    nv = normalized.streams.find((s) => s.codec_type === 'video');
  const nframes = Math.min(frames, Math.round(Number(nv?.duration ?? normalized.format.duration) * 30));
  if (
    !nv?.width ||
    !nv.height ||
    !Number.isFinite(nframes) ||
    nframes < 15 ||
    (await stat(dest)).size > limit
  )
    throw badRequest('Normalized source exceeds limits or has no usable video.');
  const ratio = nv.width / nv.height,
    aspect = ratio > 1.2 ? '16:9' : ratio < 0.83 ? '9:16' : '1:1';
  const thumbnailCount = Math.min(8, Math.max(1, Math.ceil(nframes / 30)));
  for (let i = 0; i < thumbnailCount; i++) {
    await exec(
      ff(),
      [
        '-nostdin',
        '-v',
        'error',
        '-y',
        '-ss',
        String((Math.max(0, nframes - 3) * i) / Math.max(1, thumbnailCount - 1) / 30),
        '-i',
        dest,
        '-frames:v',
        '1',
        '-vf',
        'scale=160:-2',
        '-threads',
        '1',
        '-q:v',
        '4',
        join(dir, 'thumb-' + i + '.jpg'),
      ],
      { timeout: 15000, maxBuffer: 128 * 1024 },
    );
  }
  const peaks: number[] = [];
  if (hasAudio) {
    const { stdout } = await exec(
      ff(),
      ['-nostdin', '-v', 'error', '-i', dest, '-map', '0:a:0', '-ac', '1', '-ar', '2000', '-f', 's16le', '-'],
      { encoding: 'buffer', maxBuffer: 1024 * 1024, timeout: 15000 },
    );
    const bytes = stdout as Buffer,
      samples = Math.floor(bytes.length / 2);
    for (let i = 0; i < 120; i++) {
      let peak = 0;
      for (let k = Math.floor((samples * i) / 120); k < Math.floor((samples * (i + 1)) / 120); k++)
        peak = Math.max(peak, Math.abs(bytes.readInt16LE(k * 2)) / 32768);
      peaks.push(Math.round(peak * 1000) / 1000);
    }
  }
  return {
    durationFrames: nframes,
    width: nv.width,
    height: nv.height,
    originalWidth: v.width,
    originalHeight: v.height,
    aspect,
    hasAudio,
    peaks,
    thumbnailCount,
  };
}
export async function addVideoSource(ctx: Ctx, brandId: string, name: string, bytes: Buffer) {
  await brand(ctx, brandId);
  if (!bytes.length || bytes.length > limit) throw badRequest('Video upload limit is 160 MiB.');
  const id = randomUUID(),
    dir = sourceDir(ctx, id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    const input = join(dir, 'original');
    await writeFile(input, bytes, { mode: 0o600 });
    const metadata = await prepareStudioVideo(input, dir);
    await rm(input, { force: true });
    const title = name.trim().slice(0, 200) || 'Video';
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} for update`);
      const count = await tx.execute(
        sql`select count(*)::int as n from animation_sources where org_id=${ctx.orgId} and brand_id=${brandId}`,
      );
      if (Number(count.rows[0]?.n) >= 100) throw conflict('Creator video-source limit reached (100).');
      await tx.execute(
        sql`insert into animation_sources(id,org_id,brand_id,name,metadata) values(${id},${ctx.orgId},${brandId},${title},${JSON.stringify(metadata)}::jsonb)`,
      );
    });
    return { id, name: title, metadata };
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}
export const videoImportSchema = z
  .object({ kind: z.enum(['library', 'ugc', 'animation', 'generated']), id: z.uuid() })
  .strict();
export async function listProjectVideoSources(ctx: Ctx, brandId: string) {
  await brand(ctx, brandId);
  const r = await ctx.db.execute(sql`
 select e.id,'ugc' as kind,p.title||' · '||e.edit_kind as name,e.created_at from ugc_exports e join creative_projects p on p.id=e.project_id and p.org_id=e.org_id where e.org_id=${ctx.orgId} and e.brand_id=${brandId} and e.status='READY'
 union all select id,'animation',name,created_at from animation_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and status='READY'
 union all select j.id,'generated',p.title||' · '||j.provider,j.created_at from generation_jobs j join creative_projects p on p.id=j.project_id and p.org_id=j.org_id where j.org_id=${ctx.orgId} and p.brand_id=${brandId} and p.deleted_at is null and j.status='SUCCEEDED' and j.provider in ('comfyui-h3','comfyui-ltx')
 order by created_at desc limit 100`);
  return r.rows;
}
export async function importVideoSource(ctx: Ctx, brandId: string, input: z.infer<typeof videoImportSchema>) {
  await brand(ctx, brandId);
  if (input.kind === 'library') {
    const f = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, input.id, limit);
    if (!f.mime.startsWith('video/')) throw badRequest('Choose a video from Library.');
    return addVideoSource(ctx, brandId, f.name, f.bytes);
  }
  const options = await listProjectVideoSources(ctx, brandId);
  const item = options.find((r) => r.id === input.id && r.kind === input.kind);
  // Scope verification is separate from file ownership.
  if (!item) throw notFound('Production video');
  if (input.kind === 'generated') {
    const f = await openLtxVideo(ctx.db, ctx.orgId, input.id);
    if (!f.upstream.ok || !f.upstream.body) throw badRequest('Generated video is unavailable');
    const reader = f.upstream.body.getReader(),
      chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        size += r.value.length;
        if (size > limit) throw badRequest('Video exceeds 160 MiB');
        chunks.push(Buffer.from(r.value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return addVideoSource(ctx, brandId, String(item.name), Buffer.concat(chunks));
  }
  const f =
    input.kind === 'ugc' ? await openUgcExport(ctx, input.id) : await openAnimationExport(ctx, input.id);
  if (f.size > limit) throw badRequest('Video exceeds 160 MiB');
  return addVideoSource(ctx, brandId, String(item.name), await readFile(f.path));
}
export const videoProjectInput = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(100),
    projectId: z.uuid().nullable().optional(),
    revision: z.number().int().min(0),
    recipe: creativeRecipeSchema,
  })
  .strict()
  .refine((v) => v.recipe.videoStudio === true, 'Video studio recipe required');
export async function validateStudioRecipe(ctx: Ctx, brandId: string, recipe: CreativeRecipe) {
  if (!recipe.videoStudio) throw badRequest('Video studio recipe required');
  const sources = await listVideoSources(ctx, brandId);
  for (const clip of recipe.composition.videoLayers ?? []) {
    const src = sources.find((s) => s.id === clip.assetId) as StudioVideoSource | undefined;
    if (!src || clip.trimBefore + clip.endFrame - clip.startFrame > src.metadata.durationFrames)
      throw badRequest('Video layer exceeds its source or source is unavailable.');
  }
}
export async function listVideoProjects(ctx: Ctx, brandId: string) {
  await brand(ctx, brandId);
  return (
    await ctx.db.execute(
      sql`select id,name,project_id as "projectId",revision,recipe,updated_at as "updatedAt" from animation_video_projects where org_id=${ctx.orgId} and brand_id=${brandId} order by updated_at desc limit 100`,
    )
  ).rows;
}
export async function saveVideoProject(ctx: Ctx, brandId: string, input: z.infer<typeof videoProjectInput>) {
  await brand(ctx, brandId);
  await verifyProject(ctx, brandId, input.projectId);
  await validateStudioRecipe(ctx, brandId, input.recipe);
  const r = await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} for update`);
    if (input.revision === 0) {
      const n = await tx.execute(
        sql`select count(*)::int as n from animation_video_projects where org_id=${ctx.orgId} and brand_id=${brandId}`,
      );
      if (Number(n.rows[0]?.n) >= 100) throw conflict('Saved video project limit reached');
      return tx.execute(
        sql`insert into animation_video_projects(id,org_id,brand_id,project_id,name,recipe) values(${input.id},${ctx.orgId},${brandId},${input.projectId ?? null},${input.name},${JSON.stringify(input.recipe)}::jsonb) on conflict do nothing returning revision`,
      );
    }
    return tx.execute(
      sql`update animation_video_projects set project_id=${input.projectId ?? null},name=${input.name},recipe=${JSON.stringify(input.recipe)}::jsonb,revision=revision+1,updated_at=now() where id=${input.id} and org_id=${ctx.orgId} and brand_id=${brandId} and revision=${input.revision} returning revision`,
    );
  });
  if (!r.rows.length) throw conflict('Project changed elsewhere. Reopen the latest version before saving.');
  return { id: input.id, revision: Number(r.rows[0]?.revision) };
}
export const videoRenderInput = z
  .object({
    name: z.string().min(1).max(100),
    projectId: z.uuid().nullable().optional(),
    recipe: creativeRecipeSchema,
    rightsConfirmed: z.literal(true),
  })
  .strict();
export async function queueStudioVideo(ctx: Ctx, brandId: string, input: z.infer<typeof videoRenderInput>) {
  await brand(ctx, brandId);
  await verifyProject(ctx, brandId, input.projectId);
  await validateStudioRecipe(ctx, brandId, input.recipe);
  const id = randomUUID();
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} for update`);
    const n = await tx.execute(
      sql`select count(*)::int as n from animation_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and status in ('QUEUED','RUNNING')`,
    );
    if (Number(n.rows[0]?.n) >= 3) throw conflict('Up to 3 active animation renders per creator');
    await tx.execute(
      sql`insert into animation_jobs(id,org_id,brand_id,project_id,name,recipe,status,detail) values(${id},${ctx.orgId},${brandId},${input.projectId ?? null},${input.name},${JSON.stringify(input.recipe)}::jsonb,'QUEUED','Waiting for processing worker')`,
    );
  });
  return { id };
}

export async function studioAudioWaveform(ctx: Ctx, fileId: string) {
  const f = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, fileId, 40 * 1024 * 1024);
  if (!f.mime.startsWith('audio/')) throw badRequest('Choose an audio file.');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'kk-waveform-'));
  try {
    const input = join(dir, 'audio');
    await writeFile(input, f.bytes);
    const { stdout } = await exec(
      ff(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-format_whitelist',
        'wav,mp3,mov,ogg,flac,aac,matroska,webm,asf',
        '-i',
        input,
        '-map',
        '0:a:0',
        '-t',
        '240',
        '-ac',
        '1',
        '-ar',
        '2000',
        '-f',
        's16le',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, timeout: 30000 },
    );
    const bytes = stdout as Buffer,
      samples = Math.floor(bytes.length / 2),
      peaks: number[] = [];
    for (let i = 0; i < 240; i++) {
      let peak = 0;
      for (let k = Math.floor((samples * i) / 240); k < Math.floor((samples * (i + 1)) / 240); k++)
        peak = Math.max(peak, Math.abs(bytes.readInt16LE(k * 2)) / 32768);
      peaks.push(Math.round(peak * 1000) / 1000);
    }
    return { durationFrames: Math.round((samples / 2000) * 30), peaks };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
