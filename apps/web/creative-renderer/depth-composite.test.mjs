import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { compositeDepth } from './depth-composite.mjs';
const exec = promisify(execFile);
const hash = (b) => createHash('sha256').update(b).digest('hex');
test('foreground matte restores original pixels over captions, keeps timing and audio', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kk-depth-test-'));
  try {
    const source = join(dir, 'source.mp4'),
      captioned = join(dir, 'captioned.mp4'),
      mask = join(dir, 'mask.mkv'),
      output = join(dir, 'result.mp4');
    const run = (args, options = {}) =>
      exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { timeout: 30000, ...options });
    await run([
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=1080x1920:r=30',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '0.5',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-c:a',
      'aac',
      source,
    ]);
    await run([
      '-i',
      source,
      '-vf',
      'drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-c:a',
      'copy',
      captioned,
    ]);
    await run([
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=360x640:r=30',
      '-vf',
      'drawbox=x=0:y=0:w=180:h=640:color=white:t=fill,format=gray',
      '-frames:v',
      '15',
      '-c:v',
      'ffv1',
      '-threads',
      '1',
      mask,
    ]);
    const before = hash(await readFile(source));
    await compositeDepth({ source, captioned, mask, output, frames: 15 });
    assert.equal(hash(await readFile(source)), before);
    // Sample well inside each region; downsampling to two pixels blends 4:2:0 chroma across the edge.
    const pixel = async (x) =>
      (
        await run(
          [
            '-i',
            output,
            '-frames:v',
            '1',
            '-vf',
            'crop=32:32:' + x + ':900,scale=1:1:flags=area',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-',
          ],
          { encoding: 'buffer' },
        )
      ).stdout;
    const left = await pixel(100),
      right = await pixel(900);
    assert.ok(left[0] > 180 && left[2] < 60, 'left original foreground red: ' + Array.from(left));
    assert.ok(right[0] < 60 && right[2] > 180, 'right captioned background blue: ' + Array.from(right));
    const probe = JSON.parse(
      (
        await exec('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name,width,height,nb_frames,r_frame_rate',
          '-of',
          'json',
          output,
        ])
      ).stdout,
    );
    assert.deepEqual(probe.streams[0], {
      codec_name: 'h264',
      width: 1080,
      height: 1920,
      r_frame_rate: '30/1',
      nb_frames: '15',
    });
    assert.equal(probe.streams[1].codec_name, 'aac');
    const audio = async (f) =>
      hash(
        (await run(['-i', f, '-map', '0:a:0', '-f', 'adts', '-c:a', 'copy', '-'], { encoding: 'buffer' }))
          .stdout,
      );
    assert.equal(await audio(output), await audio(captioned));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
