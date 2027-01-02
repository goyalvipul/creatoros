import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rm } from 'node:fs/promises';
import { conflict } from './types';
const exec = promisify(execFile);
const io = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,matroska,avi,mpegts,mpeg,flv'];
export async function videoFrameDuration(input: string) {
  try {
    const { stdout } = await exec(
      'ffprobe',
      [
        '-v',
        'error',
        ...io,
        '-show_entries',
        'format=duration:stream=codec_type,duration',
        '-of',
        'json',
        input,
      ],
      { timeout: 30000, maxBuffer: 65536 },
    );
    const probe = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: { codec_type: string; duration?: string }[];
    };
    const video = probe.streams?.find((stream) => stream.codec_type === 'video');
    if (!video) throw Error('No video stream');
    const streamDuration = Number(video.duration);
    const duration =
      Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : Number(probe.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw Error('Invalid duration');
    return duration;
  } catch {
    throw conflict(
      'Video duration unavailable for frame extraction; verify the indexed media and FFmpeg tools.',
    );
  }
}
/** Decode accurately, avoid seeking beyond EOF, and never relabel fallback frames. */
export async function extractVideoFrame(
  input: string,
  output: string,
  requestedSecond: number,
  duration: number,
  filter: string,
  ffmpeg = 'ffmpeg',
) {
  if (!Number.isFinite(requestedSecond) || requestedSecond < 0 || !Number.isFinite(duration) || duration <= 0)
    throw conflict('Invalid video frame timestamp or duration.');
  const target = Math.min(requestedSecond, Math.max(0, duration - 0.1));
  for (const actualSecond of [...new Set([target, Math.max(0, target - 0.25)])]) {
    await rm(output, { force: true });
    try {
      await exec(
        ffmpeg,
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-threads',
          '1',
          ...io,
          ...(actualSecond === target ? ['-ss', String(actualSecond)] : []),
          '-i',
          input,
          ...(actualSecond === target ? [] : ['-ss', String(actualSecond)]),
          '-map',
          '0:v:0',
          '-frames:v',
          '1',
          '-vf',
          filter,
          '-q:v',
          '5',
          output,
        ],
        { timeout: 30000, maxBuffer: 65536 },
      );
    } catch (error) {
      // Some FFmpeg builds exit nonzero instead of writing an empty image when
      // the seek lands beyond the final decoded packet. Try the nearby slot.
      const stderr = (error as { stderr?: unknown }).stderr;
      if (typeof stderr === 'string' && stderr.includes('Could not open encoder before EOF')) continue;
      throw conflict('Video frame decoding failed; verify the indexed video and FFmpeg availability.');
    }
    const bytes = await readFile(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (bytes?.length) return { bytes, actualSecond };
  }
  throw conflict(
    'Video has no decodable frame near the assigned timestamp. Video retained; frame evidence unavailable.',
  );
}
