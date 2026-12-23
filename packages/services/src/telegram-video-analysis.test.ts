import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analysisPages, analyzeTelegramVideo, readAnalysisPage } from './telegram-video-analysis';
import { readFile } from 'node:fs/promises';

describe('reference analysis', () => {
  it('covers the complete duration and samples fast movement more densely', () => {
    expect(analysisPages(12.5, [{ second: 6, change: 12 }])).toEqual([
      { start: 0, end: 5, fps: 4, sheets: 1 },
      { start: 5, end: 10, fps: 8, sheets: 2 },
      { start: 10, end: 12.5, fps: 4, sheets: 1 },
    ]);
    expect(() => analysisPages(1801, [])).toThrow();
  });
  it('decodes a 45-second video and returns the final timestamped page', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kk-analysis-test-'));
    try {
      const input = join(dir, 'input.mp4'),
        sheets = join(dir, 'sheets');
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=size=160x120:rate=10',
          '-t',
          '45',
          '-c:v',
          'mpeg4',
          '-threads',
          '1',
          input,
        ],
        { timeout: 30000 },
      );
      const manifest = await analyzeTelegramVideo(await readFile(input), sheets);
      expect(manifest.duration).toBeCloseTo(45, 1);
      expect(manifest.frameCount).toBe(450);
      expect(manifest.pages).toHaveLength(9);
      const page = await readAnalysisPage(sheets, manifest, 8);
      expect(page).toMatchObject({ start: 40, end: 45 });
      expect(page.sheets[0]?.length).toBeGreaterThan(100);
      await expect(readAnalysisPage(sheets, manifest, 9)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120000);
});
