import { bundle } from '@remotion/bundler';
import { openBrowser, selectComposition, renderStill } from '@remotion/renderer';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { captionPresetIds } from '../../../packages/domain/src/ugc-captions.ts';
const exec = promisify(execFile),
  here = dirname(fileURLToPath(import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'kk-caption-thumbs-')),
  dest = join(here, '../public/caption-previews');
let browser;
try {
  await mkdir(dest, { recursive: true });
  const browserExecutable = process.env.UGC_CHROME;
  if (!browserExecutable) throw Error('UGC_CHROME required');
  const serveUrl = await bundle({
    entryPoint: join(here, 'caption-acceptance-entry.tsx'),
    outDir: join(root, 'bundle'),
    onProgress: () => {},
  });
  browser = await openBrowser('chrome', { browserExecutable });
  const composition = await selectComposition({
    serveUrl,
    id: 'CaptionAcceptance',
    browserExecutable,
    puppeteerInstance: browser,
  });
  for (let i = 0; i < captionPresetIds.length; i++) {
    const image = join(root, 'frame.png');
    await renderStill({
      serveUrl,
      composition,
      frame: i * 30 + 22,
      output: image,
      browserExecutable,
      puppeteerInstance: browser,
    });
    await exec('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      image,
      '-vf',
      'crop=360:270:0:185',
      '-c:v',
      'libwebp',
      '-quality',
      '85',
      join(dest, captionPresetIds[i] + '.webp'),
    ]);
    console.log('Thumbnail', captionPresetIds[i]);
  }
} finally {
  if (browser) await browser.close({ silent: true });
  await rm(root, { recursive: true, force: true });
}
