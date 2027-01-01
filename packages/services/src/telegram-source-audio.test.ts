import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  defaultSourceAudioFileId,
  extractTelegramSourceAudio,
  sourceAudioDurationAdequate,
} from './telegram-source-audio';

const ID = '11111111-1111-4111-8111-111111111111';

describe('Telegram locked source audio', () => {
  it('accepts only sub-frame/encoder rounding for video-derived audio', () => {
    expect(sourceAudioDurationAdequate(9.9, 10)).toBe(true);
    expect(sourceAudioDurationAdequate(9.7, 10)).toBe(false);
    expect(sourceAudioDurationAdequate(6, 10)).toBe(false);
    expect(sourceAudioDurationAdequate(10, 10)).toBe(true);
  });
  it('uses source audio only if no other audio is selected or prepared', () => {
    expect(defaultSourceAudioFileId({ sourceAudioFileId: ID })).toBe(ID);
    for (const field of ['h3Audio', 'referenceAudio', 'referenceFromResearch', 'ttsAudio', 'preparedAudio']) {
      expect(defaultSourceAudioFileId({ sourceAudioFileId: ID, [field]: {} })).toBeNull();
    }
    expect(defaultSourceAudioFileId({})).toBeNull();
  });
  it('extracts and aligns video audio without touching the source media', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kk-audio-test-'));
    try {
      const source = join(dir, 'source.mp4');
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=160x120:r=15:d=2',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=1.3',
          '-c:v',
          'mpeg4',
          '-c:a',
          'aac',
          '-shortest',
          source,
        ],
        { timeout: 30000 },
      );
      const original = await readFile(source);
      const extracted = await extractTelegramSourceAudio(original, 2);
      expect(extracted).not.toBeNull();
      expect(extracted!.length).toBeGreaterThan(128);
      const out = join(dir, 'sound.mp3');
      await writeFile(out, extracted!);
      const probe = JSON.parse(
        execFileSync('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', out], { encoding: 'utf8' }),
      );
      expect(Number(probe.format.duration)).toBeGreaterThanOrEqual(1.9);
      expect(await readFile(source)).toEqual(original);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('returns null for a truly silent reference, never a fake audio track', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kk-silent-test-'));
    try {
      const source = join(dir, 'silent.mp4');
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=160x120:r=15:d=1',
          '-c:v',
          'mpeg4',
          source,
        ],
        { timeout: 30000 },
      );
      expect(await extractTelegramSourceAudio(await readFile(source), 1)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
