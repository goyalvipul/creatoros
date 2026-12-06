import { describe, expect, it } from 'vitest';
import { contextTakeSpan, writeContextTake } from './long-video-takes';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
describe('context take splitting', () => {
  it('uses the exact rounded frame boundaries of the H3 timeline', () => {
    expect(contextTakeSpan([1.03, 1.03, 1.03], 2)).toEqual({ startFrame: 50, frameCount: 25 });
    expect(() => contextTakeSpan([2], 1)).toThrow();
    expect(() => contextTakeSpan([2, 0], 0)).toThrow();
  });
  it('cuts a non-keyframe scene into an independently playable H264 MP4', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'context-take-test-'));
    try {
      const source = join(dir, 'source.mp4');
      const dest = join(dir, 'second.mp4');
      execFileSync('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=160x96:rate=24',
        '-t',
        '3',
        '-c:v',
        'libx264',
        '-g',
        '240',
        '-threads',
        '2',
        source,
      ]);
      await writeContextTake(source, dest, contextTakeSpan([1, 1, 1], 1));
      const first = execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-read_intervals',
          '%+#1',
          '-show_entries',
          'frame=key_frame',
          '-of',
          'csv=p=0',
          dest,
        ],
        { encoding: 'utf8' },
      );
      expect(first.trim().startsWith('1')).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
