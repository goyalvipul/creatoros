import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { videoFrameDuration, extractVideoFrame } from './video-frame';
describe('real finished-video evidence', () => {
  it('extracts all QA slots including a request beyond EOF and reports the actual timestamp', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frame-regression-'));
    try {
      const input = join(dir, 'clip.mp4'),
        output = join(dir, 'frame.jpg');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=64x96:r=24',
        '-t',
        '1',
        '-pix_fmt',
        'yuv420p',
        input,
      ]);
      const duration = await videoFrameDuration(input);
      expect(duration).toBeCloseTo(1);
      for (const second of [0.05, 1.5, 6.1, 9.75]) {
        const frame = await extractVideoFrame(input, output, second, duration, 'scale=64:96');
        expect(frame.bytes[0]).toBe(255);
        expect(frame.bytes[1]).toBe(216);
        expect(frame.actualSecond).toBeLessThan(duration);
        expect(frame.actualSecond).toBeLessThanOrEqual(second);
      }
      await expect(extractVideoFrame(input, output, 9.75, 10, 'scale=64:96')).rejects.toThrow(
        'no decodable frame',
      );
      await writeFile(output, 'stale frame from a previous extraction');
      await expect(extractVideoFrame(input, output, 0, duration, 'invalid-filter')).rejects.toThrow(
        'Video frame decoding failed',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30000);
  it('reports corrupt media as a controlled service error', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frame-corrupt-'));
    try {
      const input = join(dir, 'broken.mp4');
      await writeFile(input, 'invalid video bytes');
      await expect(videoFrameDuration(input)).rejects.toMatchObject({ status: 409 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
