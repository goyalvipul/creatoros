import { sql } from '@creatoros/db';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openAgentFile } from './agent-file';
import { retryScannerRead } from './scanner-transport';
import { badRequest, notFound, type Ctx } from './types';

const exec = promisify(execFile);
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;

export async function gatewayMediaBytes(ctx: Ctx, id: string, kind: 'IMAGE' | 'VIDEO', max: number) {
  const [f] = rows<{ size: number; file_type: string; mime: string | null }>(
    await ctx.db.execute(
      sql`select size::float8 as size,file_type,mime from file_instances where org_id=${ctx.orgId} and id=${id} and archived_at is null and availability='AVAILABLE'`,
    ),
  );
  if (!f || f.file_type !== kind) throw notFound('Media');
  if (f.size > max) throw badRequest('File exceeds gateway media size limit.');
  const totalSignal = AbortSignal.timeout(30000);
  return retryScannerRead(async () => {
    const file = await openAgentFile(ctx.db, ctx.env, ctx.orgId, id, (url, init) =>
      fetch(url, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, totalSignal]) : totalSignal,
      }),
    );
    if (file.size > max) {
      void file.body.cancel().catch(() => {});
      throw badRequest('File exceeds gateway media size limit.');
    }
    const reader = file.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) throw badRequest('File exceeds gateway media size limit.');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (
      !size ||
      (Number.isFinite(file.size) && file.size > 0 && file.size !== size) ||
      (kind === 'IMAGE' && f.size > 0 && f.size !== size)
    )
      throw badRequest('The original media download was incomplete. Rescan the source folder and retry.');
    return Buffer.concat(chunks);
  }, totalSignal);
}
export function referenceMime(bytes: Buffer) {
  return bytes[0] === 255 && bytes[1] === 216
    ? 'image/jpeg'
    : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? 'image/png'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
        ? 'image/webp'
        : null;
}
export async function referenceImage(ctx: Ctx, id: string) {
  const max = 2 * 1024 * 1024;
  const bytes = await gatewayMediaBytes(ctx, id, 'IMAGE', 16 * 1024 * 1024);
  const mime = referenceMime(bytes);
  if (!mime) throw badRequest('Unsupported image type.');
  if (bytes.length <= max) return { mime, base64: bytes.toString('base64') };
  // Return a bounded preview, never modify the original library asset.
  const dir = await mkdtemp(join(tmpdir(), 'kk-reference-'));
  try {
    const input = join(dir, 'input');
    const out = join(dir, 'preview.jpg');
    await writeFile(input, bytes, { mode: 0o600 });
    const format = mime === 'image/png' ? 'png_pipe' : mime === 'image/webp' ? 'webp_pipe' : 'jpeg_pipe';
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
        'scale=1536:1536:force_original_aspect_ratio=decrease',
        '-q:v',
        '4',
        out,
      ],
      { timeout: 15000, maxBuffer: 65536 },
    );
    const preview = await readFile(out);
    if (!preview.length || preview.length > max || referenceMime(preview) !== 'image/jpeg')
      throw badRequest('Reference preview exceeds media limit.');
    return { mime: 'image/jpeg', base64: preview.toString('base64') };
  } catch {
    throw badRequest('Unable to prepare the original reference image. Check the image and server FFmpeg.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Uses exactly the same original-byte and format path as the claim-bound executor.
 * No preview-cache substitute, no media generation, no gateway permission change.
 */
export async function verifyReferenceImage(ctx: Ctx, id: string) {
  const result = await referenceImage(ctx, id);
  return { fileId: id, mime: result.mime, bytes: Buffer.from(result.base64, 'base64').length };
}
