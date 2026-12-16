// Real Chromium rendering of each preset at two timed frames, plus Devanagari and Gurmukhi.
// The full-size MP4 smoke below uses the production composition, not this fixture.
import { bundle } from '@remotion/bundler';
import { selectComposition, renderStill, openBrowser } from '@remotion/renderer';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const here = dirname(fileURLToPath(import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'kk-caption-accept-'));
let browser;
try {
  const browserExecutable = process.env.UGC_CHROME;
  if (!browserExecutable) throw Error('UGC_CHROME is required');
  const serveUrl = await bundle({
    entryPoint: join(here, 'caption-acceptance-entry.tsx'),
    outDir: join(root, 'bundle'),
    onProgress: () => {},
  });
  browser = await openBrowser('chrome', { browserExecutable });
  const composition = await selectComposition({
    puppeteerInstance: browser,
    serveUrl,
    id: 'CaptionAcceptance',
    browserExecutable,
    timeoutInMilliseconds: 60000,
  });
  const hashes = new Set();
  const frameHashes = [];
  for (let i = 0; i < 19; i++) {
    const values = [];
    for (const f of [10, 22]) {
      const output = join(root, 'caption-' + i + '-' + f + '.png');
      await renderStill({
        puppeteerInstance: browser,
        serveUrl,
        composition,
        frame: i * 30 + f,
        output,
        browserExecutable,
        timeoutInMilliseconds: 60000,
      });
      values.push(
        createHash('sha256')
          .update(await readFile(output))
          .digest('hex'),
      );
    }
    assert.notEqual(values[0], values[1], 'Timed style ' + i + ' did not change between frames');
    hashes.add(values[1]);
    frameHashes.push(values);
    console.log('Rendered caption case', i + 1, '/19');
  }
  assert.equal(hashes.size, 19, 'Two styles/language cases rendered identically');
  if (process.env.UGC_CAPTION_HASHES)
    await writeFile(process.env.UGC_CAPTION_HASHES, JSON.stringify(frameHashes));
  console.log(
    'CAPTION ACCEPTANCE: 38 real rendered frames, 17 presets plus Hindi and Punjabi, timing and visual distinctness verified',
  );
} finally {
  if (browser) await browser.close({ silent: true });
  await rm(root, { recursive: true, force: true });
}
