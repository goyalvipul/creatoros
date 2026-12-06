import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const exec = promisify(execFile);
const FPS = 24;

/** Use the same per-segment rounding as buildH3Prompt, not the sum of raw decimal seconds. */
export function contextTakeSpan(lengths: number[], index: number) {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= lengths.length ||
    lengths.some((n) => !Number.isFinite(n) || n <= 0 || n > 30)
  )
    throw new Error(
      'The original context render has no valid segment timing. Regeneration may be necessary.',
    );
  const frames = lengths.map((n) => Math.max(1, Math.round(n * FPS)));
  return { startFrame: frames.slice(0, index).reduce((sum, n) => sum + n, 0), frameCount: frames[index]! };
}
type VideoInfo = {
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  nb_read_frames?: string;
};
async function videoInfo(file: string) {
  const { stdout } = await exec(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-select_streams',
      'v:0',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,pix_fmt,width,height,avg_frame_rate,nb_read_frames',
      '-of',
      'json',
      file,
    ],
    { timeout: 180_000, maxBuffer: 1024 * 1024 },
  );
  const info = (JSON.parse(stdout) as { streams?: VideoInfo[] }).streams?.[0];
  if (!info?.width || !info.height || !Number.isFinite(Number(info.nb_read_frames)))
    throw new Error('The rendered video has no readable video frames.');
  return info;
}

/** Decode on exact frame boundaries, preserve dimensions, and create an independently playable MP4.
 * The combined original is never modified. A failed cut is never published as a ready take. */
export async function writeContextTake(
  source: string,
  dest: string,
  span: { startFrame: number; frameCount: number },
) {
  const info = await videoInfo(source);
  const [num, den] = (info.avg_frame_rate ?? '').split('/').map(Number);
  if (!num || !den || Math.abs(num / den - FPS) > 0.01)
    throw new Error('The context output is not at the expected 24 FPS; cannot split safely.');
  if (span.startFrame + span.frameCount > Number(info.nb_read_frames))
    throw new Error('The combined render is shorter than its saved segment timing.');
  const temp = dest + '.' + randomUUID() + '.mp4';
  try {
    const end = span.startFrame + span.frameCount;
    await exec(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        source,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        `trim=start_frame=${span.startFrame}:end_frame=${end},settb=expr=1/24,setpts=N`,
        '-af',
        `atrim=start=${span.startFrame / FPS}:end=${end / FPS},asetpts=PTS-STARTPTS`,
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '16',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '24',
        '-fps_mode',
        'cfr',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        '-threads',
        '2',
        temp,
      ],
      { timeout: 300_000, maxBuffer: 1024 * 1024 },
    );
    const output = await videoInfo(temp);
    if (
      output.codec_name !== 'h264' ||
      output.avg_frame_rate !== '24/1' ||
      output.pix_fmt !== 'yuv420p' ||
      output.width !== info.width ||
      output.height !== info.height ||
      Number(output.nb_read_frames) !== span.frameCount
    )
      throw new Error('The split take failed video validation.');
    await rename(temp, dest);
  } finally {
    await rm(temp, { force: true });
  }
}
