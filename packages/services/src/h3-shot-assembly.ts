import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exec = promisify(execFile);
export type H3ShotOutput = {
  node: string;
  filename: string;
  subfolder: string;
  type: string;
};
/** Prefer the final ComfyUI output node, with a fallback to another MP4 output. */
export function findH3ShotOutput(outputs: H3ShotOutput[]): H3ShotOutput | undefined {
  return (
    outputs.find((item) => item.node === '25' && /\.mp4$/i.test(item.filename)) ??
    outputs.find((item) => /\.mp4$/i.test(item.filename))
  );
}

const maximumClipBytes = 180 * 1024 * 1024;

async function download(origin: string, output: H3ShotOutput) {
  const url = new URL('/view', origin);
  url.searchParams.set('filename', output.filename);
  url.searchParams.set('subfolder', output.subfolder);
  url.searchParams.set('type', output.type || 'output');
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error('Cannot read finished short shot (' + response.status + ').');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maximumClipBytes)
    throw new Error('Finished short shot was missing or too large.');
  return bytes;
}

async function upload(origin: string, bytes: Buffer, name: string, type: 'input' | 'output', mime: string) {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(bytes)], { type: mime }), name);
  form.append('overwrite', 'false');
  form.append('type', type);
  const response = await fetch(new URL('/upload/image', origin), {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  const result = (await response.json().catch(() => ({}))) as {
    name?: string;
    subfolder?: string;
  };
  if (!response.ok || result.name !== name) throw new Error('Worker refused the assembled media file.');
  return { filename: result.name, subfolder: result.subfolder ?? '', type };
}

async function ffmpeg(args: string[]) {
  await exec('ffmpeg', ['-nostdin', '-y', '-v', 'error', ...args], {
    timeout: 180_000,
    maxBuffer: 1024 * 1024,
  });
}

async function probe(file: string) {
  const { stdout } = await exec(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
    { timeout: 30_000, maxBuffer: 1024 * 1024 },
  );
  return JSON.parse(stdout) as {
    streams: { codec_type: string; width?: number; height?: number }[];
    format: { duration?: string };
  };
}

export async function uploadH3ContextFrame(origin: string, id: string, output: H3ShotOutput) {
  const dir = await mkdtemp(join(tmpdir(), 'kk-h3-context-'));
  try {
    const source = join(dir, 'previous.mp4');
    const frame = join(dir, 'last.png');
    await writeFile(source, await download(origin, output));
    await ffmpeg(['-sseof', '-0.10', '-i', source, '-frames:v', '1', frame]);
    const name =
      'cos_' + id.slice(0, 8) + '_context_' + output.filename.replace(/[^A-Za-z0-9_-]/g, '_') + '.png';
    return (await upload(origin, await readFile(frame), name, 'input', 'image/png')).filename;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** CPU-only final assembly. Never send the combined timeline back through H3. */
export async function stitchH3Shots(
  origin: string,
  id: string,
  shots: { output: H3ShotOutput; durationSec: number }[],
  masterAudio?: { bytes: Buffer; startSec: number },
) {
  if (!shots.length || shots.length > 8) throw new Error('Invalid short-shot assembly.');
  const dir = await mkdtemp(join(tmpdir(), 'kk-h3-join-'));
  try {
    const parts: string[] = [];
    let width = 0;
    let height = 0;
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i]!;
      const source = join(dir, 'source-' + i + '.mp4');
      await writeFile(source, await download(origin, shot.output));
      const info = await probe(source);
      const video = info.streams.find((s) => s.codec_type === 'video');
      if (!video?.width || !video.height) throw new Error('Shot ' + (i + 1) + ' lacks video.');
      const actual = Number(info.format.duration ?? 0);
      if (!Number.isFinite(actual) || actual + 0.25 < shot.durationSec)
        throw new Error('Short shot ' + (i + 1) + ' is incomplete; not padding missing motion.');
      width ||= video.width;
      height ||= video.height;
      const hasAudio = info.streams.some((s) => s.codec_type === 'audio');
      const part = join(dir, 'part-' + i + '.mp4');
      await ffmpeg([
        '-i',
        source,
        ...(!hasAudio ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : []),
        '-t',
        String(shot.durationSec),
        '-map',
        '0:v:0',
        '-map',
        hasAudio ? '0:a:0' : '1:a:0',
        '-vf',
        'scale=' +
          width +
          ':' +
          height +
          ':force_original_aspect_ratio=decrease,pad=' +
          width +
          ':' +
          height +
          ':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-shortest',
        part,
      ]);
      parts.push(part);
    }
    const list = join(dir, 'parts.txt');
    await writeFile(list, parts.map((part) => "file '" + part.replace(/'/g, "'\\''") + "'").join('\n'));
    const final = join(dir, 'combined.mp4');
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', final]);
    const duration = Number((await probe(final)).format.duration ?? 0);
    const expected = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    if (!Number.isFinite(duration) || Math.abs(duration - expected) > 0.5)
      throw new Error('Assembled duration does not match the original timing.');
    let delivery = final;
    if (masterAudio) {
      // Audio is mastered ONCE from the source; H3 segments are video only in
      // this final mux. No silence/gain reset or encoder delay at shot joins.
      const audio = join(dir, 'master-audio');
      await writeFile(audio, masterAudio.bytes);
      const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
      const audioInfo = await probe(audio);
      const available = Number(audioInfo.format.duration ?? 0) - masterAudio.startSec;
      if (!Number.isFinite(available) || available + 2 / 24 < total)
        throw new Error(
          'Locked master soundtrack is shorter than the video; audio continuity cannot be guaranteed.',
        );
      const mastered = join(dir, 'mastered.mp4');
      await ffmpeg([
        '-i',
        final,
        '-i',
        audio,
        '-filter_complex',
        '[1:a:0]atrim=start=' + masterAudio.startSec + ':duration=' + total + ',asetpts=PTS-STARTPTS[a]',
        '-map',
        '0:v:0',
        '-map',
        '[a]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-t',
        String(total),
        '-movflags',
        '+faststart',
        mastered,
      ]);
      delivery = mastered;
    }
    return upload(origin, await readFile(delivery), 'cos_' + id + '_assembled.mp4', 'output', 'video/mp4');
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
