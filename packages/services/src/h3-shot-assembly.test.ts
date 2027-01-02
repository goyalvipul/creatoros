import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stitchH3Shots } from './h3-shot-assembly';

afterEach(() => vi.unstubAllGlobals());

describe('segmented H3 audio', () => {
  it('preserves full video and pads a short master soundtrack with silence', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kk-short-master-'));
    try {
      const shot = join(dir, 'shot.mp4');
      const audio = join(dir, 'audio.wav');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=160x120:r=24:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.5',
        '-c:v',
        'mpeg4',
        '-c:a',
        'aac',
        '-t',
        '2',
        shot,
      ]);
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.5',
        audio,
      ]);
      const shotBytes = await readFile(shot);
      let delivered: Buffer | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL, init?: RequestInit) => {
          if (new URL(input).pathname === '/view') return new Response(shotBytes);
          const file = (init?.body as FormData).get('image') as File;
          delivered = Buffer.from(await file.arrayBuffer());
          return Response.json({ name: file.name, subfolder: '' });
        }),
      );
      const output = { node: '25', filename: 'shot.mp4', subfolder: '', type: 'output' };
      await stitchH3Shots(
        'http://worker.test',
        'short-master',
        [
          { output, durationSec: 2 },
          { output, durationSec: 2 },
        ],
        { bytes: await readFile(audio), startSec: 0 },
      );
      expect(delivered).toBeDefined();
      const result = join(dir, 'result.mp4');
      await writeFile(result, delivered!);
      const meta = JSON.parse(
        execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', result], {
          encoding: 'utf8',
        }),
      );
      expect(Number(meta.format.duration)).toBeGreaterThanOrEqual(3.9);
      const stream = meta.streams.find((item: { codec_type: string }) => item.codec_type === 'audio');
      expect(Number(stream.duration)).toBeGreaterThanOrEqual(3.9);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30000);
});
