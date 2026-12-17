import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const exec = promisify(execFile);

/** Edge-connected uniform-background removal. Never redraw the product or its label. */
export function cutoutPixels(data: Buffer, w: number, h: number, tolerance = 32) {
  const n = w * h;
  if (w < 2 || h < 2 || n > 16777216 || data.length !== n * 4) throw Error('Invalid image dimensions');
  // Respect a genuine existing alpha channel.
  let transparent = 0;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] === 0) transparent++;
  if (transparent > n * 0.01 && transparent < n * 0.95) return data;
  const corners = [0, w - 1, n - w, n - 1].map((i) => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!]);
  const bg = [0, 1, 2].map((c) => corners.map((p) => p[c]!).sort((a, b) => a - b)[1]!);
  const distance = (p: number) =>
    Math.max(
      Math.abs(data[p * 4]! - bg[0]!),
      Math.abs(data[p * 4 + 1]! - bg[1]!),
      Math.abs(data[p * 4 + 2]! - bg[2]!),
    );
  if (
    corners.some((_, i) => distance([0, w - 1, n - w, n - 1][i]!) > tolerance) &&
    !Array.from([0, w - 1, n - w, n - 1]).every((i) => data[i * 4 + 3] === 0)
  )
    throw Error('Background is not uniform. Upload a manually verified transparent product PNG.');
  const seen = new Uint8Array(n),
    queue = new Int32Array(n);
  let tail = 0,
    head = 0;
  function offer(i: number) {
    if (seen[i]) return;
    seen[i] = 1;
    if (distance(i) <= tolerance) {
      queue[tail++] = i;
      data[i * 4 + 3] = 0;
    }
  }
  for (let x = 0; x < w; x++) {
    offer(x);
    offer((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    offer(y * w);
    offer(y * w + w - 1);
  }
  while (head < tail) {
    const p = queue[head++]!,
      x = p % w,
      y = Math.floor(p / w);
    if (x > 0) offer(p - 1);
    if (x < w - 1) offer(p + 1);
    if (y > 0) offer(p - w);
    if (y < h - 1) offer(p + w);
  }
  if (tail < n * 0.01 || tail > n * 0.85)
    throw Error('Unsafe cutout mask. Upload a manually verified transparent product PNG.');
  return data;
}
export async function productCutout(bytes: Buffer, mime: string) {
  const ext =
    mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : null;
  if (!ext) throw Error('Use an original PNG, JPEG or WebP.');
  const dir = await mkdtemp(join(tmpdir(), 'ugc-cutout-'));
  try {
    const src = join(dir, 'source.' + ext),
      raw = join(dir, 'rgba'),
      out = join(dir, 'cutout.png');
    await writeFile(src, bytes);
    const { stdout } = await exec(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', src],
      { timeout: 15000, maxBuffer: 65536 },
    );
    const { width: w, height: h } = JSON.parse(stdout).streams[0] ?? {};
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || w > 4096 || h > 4096)
      throw Error('Invalid source dimensions');
    await exec(
      'ffmpeg',
      ['-v', 'error', '-i', src, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-y', raw],
      { timeout: 30000 },
    );
    await writeFile(raw, cutoutPixels(await readFile(raw), w, h));
    await exec(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pixel_format',
        'rgba',
        '-video_size',
        w + 'x' + h,
        '-i',
        raw,
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-y',
        out,
      ],
      { timeout: 30000 },
    );
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Product plate with the actual source photograph, never an AI-redrawn product.
 * Preserve the whole photo as a clean inset when a background cannot safely be removed. */
export async function productComposite(
  background: { bytes: Buffer; mime: string },
  source: { bytes: Buffer; mime: string },
) {
  const ext = (m: string) =>
    m === 'image/png' ? 'png' : m === 'image/jpeg' ? 'jpg' : m === 'image/webp' ? 'webp' : null;
  const be = ext(background.mime),
    se = ext(source.mime);
  if (!be || !se) throw Error('Use original PNG, JPEG or WebP images.');
  const dir = await mkdtemp(join(tmpdir(), 'ugc-product-plate-'));
  try {
    const bg = join(dir, 'bg.' + be),
      original = join(dir, 'original.' + se),
      out = join(dir, 'plate.png');
    await writeFile(bg, background.bytes);
    await writeFile(original, source.bytes);
    let fg = original;
    // A flat, safe cutout is preferred; complex backgrounds stay inside the authentic photo.
    try {
      const alpha = await productCutout(source.bytes, source.mime);
      fg = join(dir, 'alpha.png');
      await writeFile(fg, alpha);
    } catch {
      /* retain original pixels */
    }
    await exec(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        bg,
        '-i',
        fg,
        '-filter_complex',
        '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[b];[1:v]scale=820:1120:force_original_aspect_ratio=decrease,setsar=1[p];[b][p]overlay=(W-w)/2:(H-h)/2:format=auto',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-y',
        out,
      ],
      { timeout: 60000 },
    );
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
