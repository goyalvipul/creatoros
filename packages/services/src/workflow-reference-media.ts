import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { researchSourceId } from './facebook-research';
import { openAgentFile } from './agent-file';
import { importBinaryMedia, importReferenceVideo, MAX_REFERENCE_VIDEO_BYTES } from './gateway-media';
import { badRequest, conflict, notFound, type Ctx } from './types';

const exec = promisify(execFile);
const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const referenceImportInput = z
  .object({
    brandId: z.uuid(),
    projectId: z.uuid().nullable(),
    requestId: z.uuid(),
    path: z
      .string()
      .max(500)
      .regex(/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.mp4$/i),
    rightsConfirmed: z.literal(true),
  })
  .strict();

export function publicReferenceIpv4(ip: string) {
  if (isIP(ip) !== 4) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return (
    a! > 0 &&
    a! < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b! >= 64 && b! <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b! >= 16 && b! <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}
function referenceOrigin(raw: string | undefined) {
  if (!raw) throw conflict('Configure an owner-controlled HTTPS reference media origin first.');
  const u = new URL(raw);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.pathname !== '/' ||
    u.search ||
    u.hash ||
    isIP(u.hostname) ||
    !u.hostname.includes('.')
  )
    throw badRequest('Reference media origin must be a fixed HTTPS DNS origin without path or credentials.');
  return u;
}
function uploadRoot(ctx: Ctx) {
  const root = ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID;
  if (!root || !z.uuid().safeParse(root).success) throw conflict('Configure an indexed media upload root.');
  return root;
}

/** Only the server-configured origin can be contacted; user input is a constrained MP4 path.
 * Pin TLS to that origin and connect only to a public resolved IPv4 address. Never follow redirects. */
export async function ingestAuthorizedReference(ctx: Ctx, raw: z.infer<typeof referenceImportInput>) {
  const p = referenceImportInput.parse(raw);
  const rootId = uploadRoot(ctx);
  const origin = referenceOrigin(ctx.env.processEnv.AI_GATEWAY_REFERENCE_MEDIA_ORIGIN);
  const answers = await lookup(origin.hostname, { family: 4, all: true });
  if (!answers.length || answers.some((a) => !publicReferenceIpv4(a.address)))
    throw badRequest('Reference media origin resolved to a forbidden network.');
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const req = request(
      {
        hostname: answers[0]!.address,
        servername: origin.hostname,
        port: 443,
        method: 'GET',
        path: p.path,
        headers: { host: origin.hostname, accept: 'video/mp4' },
        signal: AbortSignal.timeout(30000),
        agent: false,
      },
      (res) => {
        if (
          res.statusCode !== 200 ||
          res.headers['content-type']?.split(';')[0] !== 'video/mp4' ||
          Number(res.headers['content-length'] ?? 0) > MAX_REFERENCE_VIDEO_BYTES
        ) {
          res.destroy();
          reject(badRequest('Reference origin did not return a bounded MP4 response.'));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_REFERENCE_VIDEO_BYTES) {
            res.destroy();
            reject(badRequest('Reference video exceeds 50 MiB.'));
          } else chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
        res.on('aborted', () => reject(conflict('Reference download interrupted.')));
      },
    );
    req.on('error', () => reject(conflict('Reference origin is unavailable or TLS validation failed.')));
    req.end();
  });
  return importReferenceVideo(
    ctx,
    {
      brandId: p.brandId,
      projectId: p.projectId,
      rootId,
      fileName: 'authorized-reference.mp4',
      mime: 'video/mp4',
    },
    p.requestId,
    bytes,
  );
}
export const referenceAudioInput = z
  .object({
    videoFileId: z.uuid(),
    startSec: z.number().min(0).max(600),
    rightsConfirmed: z.literal(true),
  })
  .strict();
export type ReferenceAudio = z.infer<typeof referenceAudioInput>;
export async function verifyReferenceAudio(
  ctx: Ctx,
  brandId: string,
  source: ReferenceAudio,
  duration: number,
) {
  const [file] = rows<{ size: number; duration: number }>(
    await ctx.db.execute(sql`
      select f.size::float8 as size,nullif(f.tech->>'durationMs','')::float8 as duration
      from file_instances f join asset_file_links l on l.file_instance_id=f.id and l.org_id=f.org_id
      join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id
      join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id
      where f.id=${source.videoFileId} and f.org_id=${ctx.orgId} and a.brand_id=${brandId}
        and not a.is_archived and f.archived_at is null and f.availability='AVAILABLE'
        and f.file_type='VIDEO' and lower(f.ext)='mp4' and f.size>0
    `),
  );
  if (!file) throw notFound('Creator reference MP4');
  if (
    file.size > MAX_REFERENCE_VIDEO_BYTES ||
    !file.duration ||
    file.duration / 1000 < source.startSec + duration
  )
    throw badRequest('Choose a bounded reference MP4 with sufficient measured duration.');
  return file;
}

/** A new FLAC is extracted; original bytes and path are never modified. */
export async function extractReferenceAudio(
  ctx: Ctx,
  brandId: string,
  projectId: string,
  source: ReferenceAudio,
  duration: number,
  requestId: string,
) {
  const expected = await verifyReferenceAudio(ctx, brandId, source, duration);
  const rootId = uploadRoot(ctx);
  const file = await openAgentFile(ctx.db, ctx.env, ctx.orgId, source.videoFileId, (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(30000) }),
  );
  const reader = file.body.getReader();
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REFERENCE_VIDEO_BYTES) throw badRequest('Reference video exceeds the byte limit.');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (size !== expected.size) throw conflict('Reference video size changed. Review the selected file.');
  const dir = await mkdtemp(join(tmpdir(), 'kk-reference-audio-'));
  try {
    const input = join(dir, 'reference.mp4');
    const output = join(dir, 'audio.flac');
    await writeFile(input, Buffer.concat(chunks), { mode: 0o600 });
    await exec(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'mov',
        '-i',
        input,
        '-ss',
        String(source.startSec),
        '-t',
        String(duration),
        '-map',
        '0:a:0',
        '-vn',
        '-ac',
        '2',
        '-ar',
        '48000',
        '-c:a',
        'flac',
        output,
      ],
      { timeout: 30000, maxBuffer: 65536 },
    );
    if ((await stat(output)).size > 10 * 1024 * 1024) throw badRequest('Extracted audio exceeds the limit.');
    const imported = await importBinaryMedia(
      ctx,
      {
        rootId,
        brandId,
        projectId,
        fileName: 'reference-audio.flac',
        mime: 'audio/flac',
      },
      requestId,
      'AUDIO',
      await readFile(output),
    );
    return imported.fileId;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const referenceSourceInput = z
  .object({
    brandId: z.uuid(),
    videoId: researchSourceId,
    fileId: z.uuid().nullable(),
    originPath: referenceImportInput.shape.path.nullable(),
    rightsConfirmed: z.literal(true),
  })
  .strict()
  .refine((v) => (v.fileId !== null) !== (v.originPath !== null), 'Choose exactly one authorized source.');
export async function saveReferenceSource(ctx: Ctx, raw: z.infer<typeof referenceSourceInput>) {
  const p = referenceSourceInput.parse(raw);
  if (
    !rows(
      await ctx.db.execute(
        sql`select id from brands where id=${p.brandId} and org_id=${ctx.orgId} and active and deleted_at is null`,
      ),
    ).length
  )
    throw notFound('Creator');
  if (p.fileId)
    await verifyReferenceAudio(
      ctx,
      p.brandId,
      { videoFileId: p.fileId, startSec: 0, rightsConfirmed: true },
      0,
    );
  else referenceOrigin(ctx.env.processEnv.AI_GATEWAY_REFERENCE_MEDIA_ORIGIN);
  await ctx.db
    .execute(sql`insert into workflow_reference_sources(org_id,brand_id,video_id,file_id,origin_path,approved_by)
    values(${ctx.orgId},${p.brandId},${p.videoId},${p.fileId},${p.originPath},${ctx.userId})
    on conflict(org_id,brand_id,video_id) do update set file_id=excluded.file_id,origin_path=excluded.origin_path,approved_by=excluded.approved_by,approved_at=now()`);
  return p;
}
export async function listReferenceSources(ctx: Ctx, brandId: string) {
  return rows<{ videoId: string; fileId: string | null; originPath: string | null }>(
    await ctx.db.execute(sql`
    select video_id as "videoId",file_id as "fileId",origin_path as "originPath" from workflow_reference_sources
    where org_id=${ctx.orgId} and brand_id=${brandId} order by approved_at desc limit 200
  `),
  );
}
export async function revokeReferenceSource(ctx: Ctx, brandId: string, videoId: string) {
  await ctx.db.execute(
    sql`delete from workflow_reference_sources where org_id=${ctx.orgId} and brand_id=${brandId} and video_id=${videoId}`,
  );
  return { videoId, revoked: true };
}
export async function ingestResearchReference(
  ctx: Ctx,
  brandId: string,
  projectId: string,
  videoId: string,
  requestId: string,
) {
  const source = (await listReferenceSources(ctx, brandId)).find((s) => s.videoId === videoId);
  if (!source) throw conflict('No owner-approved downloadable media for researched video ' + videoId + '.');
  if (source.fileId) {
    await verifyReferenceAudio(
      ctx,
      brandId,
      { videoFileId: source.fileId, startSec: 0, rightsConfirmed: true },
      0,
    );
    return { videoId, fileId: source.fileId };
  }
  if (!source.originPath) throw conflict('Reference approval has no media path.');
  const result = await ingestAuthorizedReference(ctx, {
    brandId,
    projectId,
    requestId,
    path: source.originPath,
    rightsConfirmed: true,
  });
  return { videoId, fileId: result.fileId };
}
