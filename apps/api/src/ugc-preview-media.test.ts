import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { prepareUgcPreview } from './ugc-preview-media';
const exec = promisify(execFile);
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
describe('UGC lightweight playback', () => {
  it('caches one real 360p proxy, retains frame timing and audio, never modifies original', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kk-preview-test-'));
    let proxyDir: string | undefined;
    try {
      const source = join(root, 'source.mp4');
      await exec(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=size=1080x1920:rate=30',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:sample_rate=48000',
          '-t',
          '1',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-threads',
          '1',
          '-c:a',
          'aac',
          source,
        ],
        { timeout: 20000 },
      );
      const originalHash = hash(await readFile(source)),
        input = { path: source, size: (await stat(source)).size };
      const [a, b] = await Promise.all([prepareUgcPreview(input), prepareUgcPreview(input)]);
      proxyDir = dirname(a.path);
      expect(a.path).toBe(b.path);
      expect((await prepareUgcPreview(input)).path).toBe(a.path);
      expect(a.size).toBeLessThan(input.size);
      expect(hash(await readFile(source))).toBe(originalHash);
      const raw = await exec('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,width,height,nb_frames,r_frame_rate,duration',
        '-of',
        'json',
        a.path,
      ]);
      const streams = JSON.parse(raw.stdout).streams;
      expect(streams[0]).toMatchObject({
        codec_name: 'h264',
        width: 360,
        height: 640,
        nb_frames: '30',
        r_frame_rate: '30/1',
      });
      expect(streams[1].codec_name).toBe('aac');
      expect(Number(streams[0].duration)).toBeCloseTo(1, 2);
    } finally {
      await rm(root, { recursive: true, force: true });
      if (proxyDir) await rm(proxyDir, { recursive: true, force: true });
    }
  }, 45000);
});
