import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { badRequest } from '@creatoros/services';

const exec = promisify(execFile);
type Media = { path: string; size: number };
const entries = new Map<string, { file: Media; used: number }>();
let root: Promise<string> | undefined;
let active: { key: string; promise: Promise<Media> } | undefined;
const ttl = 30 * 60 * 1000;
const maxEntries = 16;
const maxBytes = 128 * 1024 * 1024;

// Only an already-authorized immutable export may enter here. No user-provided paths or FFmpeg arguments.
export async function prepareUgcPreview(source: Media): Promise<Media> {
  const original = await stat(source.path);
  if (!original.isFile() || original.size > 512 * 1024 * 1024)
    throw badRequest('Preview source is too large. Use original quality.');
  const key = createHash('sha256')
    .update(source.path)
    .update(String(original.size))
    .update(String(original.mtimeMs))
    .digest('hex');
  const existing = entries.get(key);
  if (existing && (await stat(existing.file.path).catch(() => null))) {
    existing.used = Date.now();
    return existing.file;
  }
  if (active) {
    if (active.key === key) return active.promise;
    throw badRequest('Another lightweight preview is being prepared. Retry or use original quality.');
  }
  const promise = (async () => {
    // A single bounded CPU transcode, private ephemeral cache; no source edits or render jobs.
    root ??= mkdtemp(join(tmpdir(), 'kemokem-ugc-previews-'));
    const dir = await root;
    const now = Date.now();
    for (const [k, e] of entries)
      if (now - e.used > ttl) {
        entries.delete(k);
        await rm(e.file.path, { force: true }).catch(() => {});
      }
    const output = join(dir, key + '.mp4'),
      temp = join(dir, key + '.part.mp4');
    try {
      const probe = await exec(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          source.path,
        ],
        { timeout: 5000, maxBuffer: 4096 },
      );
      const duration = Number(probe.stdout.trim());
      if (!Number.isFinite(duration) || duration <= 0 || duration > 125)
        throw badRequest('Preview duration exceeds the supported limit. Use original quality.');
      await exec(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-threads',
          '1',
          '-i',
          source.path,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-filter_threads',
          '1',
          '-vf',
          'scale=360:640:force_original_aspect_ratio=decrease:force_divisible_by=2',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '27',
          '-maxrate',
          '1100k',
          '-bufsize',
          '2200k',
          '-threads',
          '1',
          '-pix_fmt',
          'yuv420p',
          '-fps_mode',
          'passthrough',
          '-c:a',
          'copy',
          '-movflags',
          '+faststart',
          temp,
        ],
        { timeout: 35000, maxBuffer: 256 * 1024 },
      );
      const info = await stat(temp);
      if (info.size <= 0 || info.size > maxBytes) throw Error('Invalid preview output');
      await rename(temp, output);
      const file = { path: output, size: info.size };
      entries.set(key, { file, used: Date.now() });
      let size = [...entries.values()].reduce((n, e) => n + e.file.size, 0);
      for (const [k, e] of [...entries].sort((a, b) => a[1].used - b[1].used)) {
        if (entries.size <= maxEntries && size <= maxBytes) break;
        if (k === key) continue;
        entries.delete(k);
        size -= e.file.size;
        await rm(e.file.path, { force: true }).catch(() => {});
      }
      return file;
    } catch {
      throw badRequest('Lightweight preview could not be prepared. Retry or choose original quality.');
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
  })();
  active = { key, promise };
  try {
    return await promise;
  } finally {
    if (active?.promise === promise) active = undefined;
  }
}
