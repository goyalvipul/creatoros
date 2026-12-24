import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assembleReferenceClip,
  referenceAssemblyBody,
  referenceAssemblyFilter,
} from './reference-clip-assembly';

const ffmpeg = process.env.UGC_FFMPEG || 'ffmpeg';
const ffprobe = process.env.UGC_FFPROBE || 'ffprobe';
const available =
  spawnSync(ffmpeg, ['-version']).status === 0 && spawnSync(ffprobe, ['-version']).status === 0;
const run = (args: string[]) =>
  execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', ...args], { maxBuffer: 4 * 1024 * 1024 });
describe('reference assembly validation', () => {
  it('rejects out-of-range selections and durations', () => {
    expect(
      referenceAssemblyBody.safeParse({ referenceAssembly: true, index: 2, durations: [2, 2] }).success,
    ).toBe(false);
    expect(
      referenceAssemblyBody.safeParse({ referenceAssembly: true, index: 0, durations: [9, 9, 9, 9] }).success,
    ).toBe(false);
    expect(
      referenceAssemblyBody.safeParse({ referenceAssembly: true, index: 0, durations: [0] }).success,
    ).toBe(false);
  });
  it('uses the replacement only for the selected interval', () => {
    const filter = referenceAssemblyFilter(
      { referenceAssembly: true, index: 1, durations: [2, 3, 2] },
      320,
      240,
    );
    expect(filter).toContain('[0:v]trim=start=0:duration=2');
    expect(filter).toContain('[1:v]trim=start=0:duration=3');
    expect(filter).toContain('[0:v]trim=start=5:duration=2');
    expect(() =>
      referenceAssemblyFilter({ referenceAssembly: true, index: 0, durations: [1] }, 319, 240),
    ).toThrow();
  });
});
describe.skipIf(!available)('reference assembly ffmpeg integration', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reference-assembly-test-'));
    run([
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=160x120:r=24:d=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      join(dir, 'original-source.mp4'),
    ]);
    run([
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=120x160:r=24:d=1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      join(dir, 'replacement-source.mp4'),
    ]);
  }, 30000);
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  const materialize = async (name: string, path: string) =>
    copyFile(join(dir, name === 'source-0' ? 'original-source.mp4' : 'replacement-source.mp4'), path);
  it('replaces the middle clip while preserving original audio and duration', async () => {
    const out = await assembleReferenceClip(
      { referenceAssembly: true, index: 1, durations: [1, 1, 1] },
      materialize,
      join(dir, 'work'),
    );
    const meta = JSON.parse(
      execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out], {
        encoding: 'utf8',
      }),
    );
    expect(Number(meta.format.duration)).toBeCloseTo(3, 1);
    expect(meta.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
    const pixel = (t: number) =>
      run([
        '-ss',
        String(t),
        '-i',
        out,
        '-frames:v',
        '1',
        '-vf',
        'scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ]);
    const a = pixel(0.5),
      b = pixel(1.5),
      c = pixel(2.5);
    expect(a[0]!).toBeGreaterThan(a[2]! + 80);
    expect(b[2]!).toBeGreaterThan(b[0]! + 80);
    expect(c[0]!).toBeGreaterThan(c[2]! + 80);
  }, 60000);
  it('rejects a replacement shorter than the planned segment', async () => {
    await expect(
      assembleReferenceClip(
        { referenceAssembly: true, index: 0, durations: [2, 1] },
        materialize,
        join(dir, 'short'),
      ),
    ).rejects.toThrow('shorter');
  });
});
