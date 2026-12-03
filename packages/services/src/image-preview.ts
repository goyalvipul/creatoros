import { sql } from '@creatoros/db';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gatewayMediaBytes, referenceMime } from './reference-image';
import { readPreview, writeDerivedPreview } from './library';
import { AppError, badRequest, notFound, type Ctx } from './types';

const exec = promisify(execFile);
type ImageRecord = {
  id: string;
  orgId: string;
  mediaObjectId: string | null;
  fingerprint: string;
  scannerPreviewFresh: boolean;
};
const rows = <T>(result: unknown) => (result as { rows: T[] }).rows;
async function imageRecord(ctx: Ctx, id: string) {
  const [row] = rows<ImageRecord>(
    await ctx.db.execute(sql`
    select f.id,f.org_id as "orgId",f.media_object_id as "mediaObjectId",
      md5(concat_ws('|',f.size::text,coalesce(f.mtime::text,''),coalesce(f.full_hash,''),coalesce(f.media_object_id::text,''))) as fingerprint,
      exists(select 1 from derived_previews p where p.org_id=f.org_id and p.file_instance_id=f.id
        and p.variant_key='thumb' and p.status='READY' and p.media_object_id is not distinct from f.media_object_id
        and (f.mtime is null or p.generated_at>=f.mtime)) as "scannerPreviewFresh"
    from file_instances f join devices d on d.id=f.device_id join storage_roots r on r.id=f.root_id
    where f.id=${id} and f.org_id=${ctx.orgId} and f.archived_at is null and f.file_type='IMAGE'
      and d.state<>'REVOKED' and r.state<>'RETIRED'
      and f.availability not in ('CONFIRMED_MISSING','MISSING_CANDIDATE','PERMISSION_DENIED')
  `),
  );
  if (!row) throw notFound('Accessible image');
  return row;
}

type Preview = { bytes: Buffer; contentType: string };
const pending = new Map<string, Promise<Preview>>();
const MAX_ACTIVE = 4;
let active = 0;
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_ACTIVE)
    throw new AppError(503, 'PREVIEW_BUSY', 'Image preview queue is busy. Retry in a moment.');
  active++;
  try {
    return await fn();
  } finally {
    active--;
  }
}

/** A derived gallery preview is never used as production identity evidence. */
export async function getImagePreview(ctx: Ctx, id: string): Promise<Preview> {
  const row = await imageRecord(ctx, id);
  const variant = 'browser-thumb-' + row.fingerprint;
  const cached = await readPreview(ctx, id, variant);
  if (cached && cached.bytes.length <= 2_000_000) {
    const mime = referenceMime(cached.bytes);
    if (mime) return { bytes: cached.bytes, contentType: mime };
  }
  if (row.scannerPreviewFresh) {
    const scanner = await readPreview(ctx, id);
    if (scanner && scanner.bytes.length <= 2_000_000) {
      const mime = referenceMime(scanner.bytes);
      if (mime) return { bytes: scanner.bytes, contentType: mime };
    }
  }
  const key = ctx.orgId + ':' + id + ':' + variant;
  const existing = pending.get(key);
  if (existing) return existing;
  const task = slot(async () => {
    const bytes = await gatewayMediaBytes(ctx, id, 'IMAGE', 16 * 1024 * 1024);
    const mime = referenceMime(bytes);
    if (!mime)
      throw badRequest(
        'This image format has no browser preview. Generate a scanner thumbnail or use PNG, JPEG or WebP.',
      );
    const dir = await mkdtemp(join(tmpdir(), 'kk-thumb-'));
    try {
      const input = join(dir, 'input');
      const output = join(dir, 'thumb.jpg');
      await writeFile(input, bytes, { mode: 0o600 });
      const format = mime === 'image/png' ? 'png_pipe' : mime === 'image/webp' ? 'webp_pipe' : 'jpeg_pipe';
      try {
        await exec(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-y',
            '-threads',
            '1',
            '-max_alloc',
            '67108864',
            '-protocol_whitelist',
            'file,pipe',
            '-f',
            format,
            '-i',
            input,
            '-frames:v',
            '1',
            '-vf',
            'scale=512:512:force_original_aspect_ratio=decrease',
            '-q:v',
            '4',
            output,
          ],
          { timeout: 12000, maxBuffer: 65536 },
        );
      } catch {
        throw new AppError(
          422,
          'PREVIEW_DECODE_FAILED',
          'Could not decode the image. Check the original file and server FFmpeg installation.',
        );
      }
      const thumbnail = await readFile(output);
      if (!thumbnail.length || thumbnail.length > 2_000_000 || referenceMime(thumbnail) !== 'image/jpeg')
        throw badRequest('Derived image preview is invalid.');
      if ((await imageRecord(ctx, id)).fingerprint !== row.fingerprint)
        throw new AppError(409, 'REFERENCE_CHANGED', 'Image changed during preview generation. Retry.');
      await writeDerivedPreview(ctx.db, ctx.env, row, thumbnail, 'image/jpeg', variant);
      return { bytes: thumbnail, contentType: 'image/jpeg' };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}
