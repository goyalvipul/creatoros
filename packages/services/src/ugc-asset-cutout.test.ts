import { expect, it, describe } from 'vitest';
import { cutoutPixels, productCutout, productComposite } from './ugc-asset-cutout';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function fixture() {
  const w = 20,
    h = 20,
    rgba = Buffer.alloc(w * h * 4, 255);
  for (let y = 4; y < 16; y++)
    for (let x = 4; x < 16; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = 30;
      rgba[i + 1] = 60;
      rgba[i + 2] = 150;
    }
  return { w, h, rgba };
}
describe('original product pixels', () => {
  it('removes only the edge-connected background and retains interior RGB', () => {
    const { w, h, rgba } = fixture();
    const original = Buffer.from(rgba);
    const result = cutoutPixels(rgba, w, h);
    expect(result[3]).toBe(0);
    expect(result[(10 * w + 10) * 4 + 3]).toBe(255);
    for (let i = 0; i < result.length; i++) if (i % 4 !== 3) expect(result[i]).toBe(original[i]);
  });
  it('rejects all-background or unsuitable images rather than guessing', () => {
    expect(() => cutoutPixels(Buffer.alloc(20 * 20 * 4, 255), 20, 20)).toThrow('Unsafe');
    const { w, h, rgba } = fixture();
    rgba[0] = 0;
    expect(() => cutoutPixels(rgba, w, h)).toThrow('not uniform');
  });
  it('produces a real alpha PNG and a 1080×1920 original photo plate with FFmpeg', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ugc-asset-test-'));
    try {
      const { w, h, rgba } = fixture(),
        raw = join(dir, 'rgba'),
        src = join(dir, 'source.png'),
        out = join(dir, 'out.png');
      writeFileSync(raw, rgba);
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pixel_format',
        'rgba',
        '-video_size',
        w + 'x' + h,
        '-i',
        raw,
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-y',
        src,
      ]);
      const bytes = readFileSync(src);
      writeFileSync(out, await productCutout(bytes, 'image/png'));
      const decoded = execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        out,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-frames:v',
        '1',
        '-',
      ]);
      expect(decoded[3]).toBe(0);
      expect(decoded[(10 * w + 10) * 4 + 3]).toBe(255);
      const plate = await productComposite({ bytes, mime: 'image/png' }, { bytes, mime: 'image/png' });
      writeFileSync(out, plate);
      const size = execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height',
          '-of',
          'csv=p=0',
          out,
        ],
        { encoding: 'utf8' },
      ).trim();
      expect(size).toBe('1080,1920');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
