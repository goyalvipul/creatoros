/** Fixed recipe CLI: only local, checksum-staged assets. */
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join, dirname, resolve } from 'node:path';
const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? '');
const recipe = JSON.parse(await readFile(join(dir, 'creative-recipe.json'), 'utf8'));
const spec = recipe.composition;
const status = (stage) => process.stdout.write(JSON.stringify({ stage }) + '\n');
const source = join(dir, 'source-0');
const ff = process.env.UGC_FFMPEG || 'ffmpeg';
if (spec.autoTranscribe || spec.autoBeats) {
  status('Extracting final soundtrack for local analysis');
  await exec(
    ff,
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      source,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      join(dir, 'speech.wav'),
    ],
    { timeout: 60000 },
  );
}
if (spec.autoTranscribe) {
  status('Whisper — transcribing word timestamps locally');
  if (!process.env.UGC_WHISPER_PYTHON || !process.env.UGC_WHISPER_MODEL)
    throw Error('Configure local Whisper Python and model directory on the selected worker.');
  await exec(
    process.env.UGC_WHISPER_PYTHON,
    [
      join(here, 'transcribe.py'),
      join(dir, 'speech.wav'),
      join(dir, 'words.json'),
      String(spec.durationFrames),
    ],
    {
      timeout: 15 * 60000,
      maxBuffer: 512 * 1024,
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
    },
  );
  spec.words = JSON.parse(await readFile(join(dir, 'words.json'), 'utf8'));
  spec.autoTranscribe = false;
}
if (spec.autoBeats) {
  status('Detecting rhythmic audio onsets');
  const { stdout } = await exec(
    ff,
    ['-nostdin', '-v', 'error', '-i', join(dir, 'speech.wav'), '-f', 's16le', '-'],
    { encoding: 'buffer', timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
  );
  const rms = [];
  const hop = 320;
  for (let at = 0; at + hop * 2 <= stdout.length; at += hop * 2) {
    let sum = 0;
    for (let i = at; i < at + hop * 2; i += 2) {
      const n = stdout.readInt16LE(i) / 32768;
      sum += n * n;
    }
    rms.push(Math.sqrt(sum / hop));
  }
  const beats = [];
  let last = -20;
  for (let i = 2; i < rms.length - 2; i++) {
    const baseline = rms.slice(Math.max(0, i - 20), i).reduce((a, b) => a + b, 0) / Math.min(20, i);
    const rise = rms[i] - rms[i - 2];
    if (i - last >= 10 && rms[i] > 0.025 && rms[i] > baseline * 1.6 && rise > 0.018 && rms[i] >= rms[i + 1]) {
      const f = Math.round(i * 0.6);
      if (f < spec.durationFrames) beats.push(f);
      last = i;
    }
  }
  spec.beats = beats.slice(0, 1200);
  spec.autoBeats = false;
}
const publicDir = join(dir, 'creative-public');
await mkdir(publicDir, { recursive: true });
await copyFile(source, join(publicDir, 'base.mp4'));
const photos = Object.create(null);
for (const [i, p] of recipe.photos.entries()) {
  const b = await readFile(join(dir, 'source-' + (i + 1)));
  const ext =
    b[0] === 0x89 && b[1] === 0x50
      ? 'png'
      : b[0] === 0xff && b[1] === 0xd8
        ? 'jpg'
        : b.subarray(0, 4).toString() === 'RIFF'
          ? 'webp'
          : null;
  if (!ext) throw Error('Unsupported product photo bytes');
  const file = 'photo-' + i + '.' + ext;
  await writeFile(join(publicDir, file), b);
  photos[p.assetId] = 'asset:' + file;
}
status('Bundling shared Remotion composition');
const serveUrl = await bundle({
  entryPoint: join(here, 'entry.tsx'),
  publicDir,
  outDir: join(dir, 'creative-bundle'),
  onProgress: () => {},
});
const inputProps = { spec, src: 'asset:base.mp4', photos, guides: false, muted: false };
const browserExecutable = process.env.UGC_CHROME;
if (!browserExecutable) throw Error('Configure UGC_CHROME with a local Chromium executable.');
const composition = await selectComposition({
  serveUrl,
  id: 'KemokemCreative',
  inputProps,
  browserExecutable,
  timeoutInMilliseconds: 60000,
});
status('Rendering creative composition');
let last = -1;
await renderMedia({
  serveUrl,
  composition,
  inputProps,
  codec: 'h264',
  audioCodec: 'aac',
  pixelFormat: 'yuv420p',
  outputLocation: join(dir, 'creative.mp4'),
  browserExecutable,
  concurrency: 2,
  timeoutInMilliseconds: 60000,
  crf: 20,
  enforceAudioTrack: true,
  onProgress: ({ progress }) => {
    const p = Math.floor((progress * 100) / 10) * 10;
    if (p !== last) {
      last = p;
      status('Remotion rendering ' + p + '%');
    }
  },
});
await writeFile(join(dir, 'creative-result.json'), JSON.stringify(spec));
