/** Bounded extraction of an owner-authorized source video's original soundtrack.
 * Null means there is no audio track, not an extraction failure. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { conflict } from './types';
import { TELEGRAM_MAX_BYTES } from './telegram-reference';

const exec = promisify(execFile);
/** H3 outputs integer-frame durations; allow only rounding differences from a
 * verified source-video soundtrack, never a missing multi-second section. */
export function sourceAudioDurationAdequate(actualSeconds: number, requiredSeconds: number) {
  return (
    Number.isFinite(actualSeconds) &&
    actualSeconds > 0 &&
    Number.isFinite(requiredSeconds) &&
    requiredSeconds > 0 &&
    actualSeconds + 0.25 >= requiredSeconds
  );
}

export async function extractTelegramSourceAudio(
  source: Buffer,
  durationSec: number,
): Promise<Buffer | null> {
  if (
    !source.length ||
    source.length > TELEGRAM_MAX_BYTES ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > 30.1
  )
    throw conflict('Source audio exceeds authorized production input limits.');
  const folder = await mkdtemp(join(tmpdir(), 'kk-source-audio-'));
  try {
    const input = join(folder, 'source.mp4');
    const output = join(folder, 'source.mp3');
    await writeFile(input, source, { mode: 0o600 });
    let streamCount: number;
    try {
      const { stdout } = await exec(
        process.env.UGC_FFPROBE || 'ffprobe',
        ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'json', input],
        { timeout: 10000, maxBuffer: 4096 },
      );
      const streams = (JSON.parse(stdout) as { streams?: unknown[] }).streams;
      streamCount = Array.isArray(streams) ? streams.length : 0;
    } catch {
      throw conflict('Could not determine whether the source video contains audio.');
    }
    if (!streamCount) return null;
    try {
      // Preserve the source timeline and pad silence only to the H3 whole-second
      // endpoint. H3 slices the track at source timestamps for every segment.
      await exec(
        process.env.UGC_FFMPEG || 'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-i',
          input,
          '-map',
          '0:a:0',
          '-vn',
          '-af',
          'apad',
          '-t',
          durationSec.toFixed(3),
          '-ac',
          '2',
          '-ar',
          '44100',
          '-c:a',
          'libmp3lame',
          '-q:a',
          '3',
          output,
        ],
        { timeout: 90000, maxBuffer: 8192 },
      );
    } catch {
      throw conflict('Source audio extraction failed; original audio was not silently replaced.');
    }
    const bytes = await readFile(output);
    if (bytes.length < 128 || bytes.length > 100 * 1024 * 1024)
      throw conflict('Extracted audio is empty or exceeds the media limit.');
    return bytes;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Explicit selected or prepared creator audio overrides extracted source audio. */
export function defaultSourceAudioFileId(input: {
  sourceAudioFileId?: string;
  h3Audio?: unknown;
  referenceAudio?: unknown;
  referenceFromResearch?: unknown;
  ttsAudio?: unknown;
  preparedAudio?: unknown;
}) {
  return input.h3Audio ||
    input.referenceAudio ||
    input.referenceFromResearch ||
    input.ttsAudio ||
    input.preparedAudio
    ? null
    : (input.sourceAudioFileId ?? null);
}
