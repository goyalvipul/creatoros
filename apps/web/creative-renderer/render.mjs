/** Fixed recipe CLI: only local, checksum-staged assets. */
import { bundleForJob } from './bundle-cache.mjs';
import { trackBeats } from './beat-grid.mjs';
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
  await writeFile(
    join(dir, 'caption-vocabulary.json'),
    JSON.stringify(spec.style.captionDesign?.vocabulary ?? []),
  );
  await exec(
    process.env.UGC_WHISPER_PYTHON,
    [
      join(here, 'transcribe.py'),
      join(dir, 'speech.wav'),
      join(dir, 'words.json'),
      String(spec.durationFrames),
      spec.style.captionDesign?.language || 'auto',
      join(dir, 'caption-vocabulary.json'),
    ],
    {
      timeout: 15 * 60000,
      maxBuffer: 512 * 1024,
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
    },
  );
  spec.words = JSON.parse(await readFile(join(dir, 'words.json'), 'utf8'));
  spec.autoTranscribe = false;
  delete spec.captionTranslation;
}
if (spec.autoBeats) {
  status('Detecting rhythmic audio onsets');
  const { stdout } = await exec(
    ff,
    ['-nostdin', '-v', 'error', '-i', join(dir, 'speech.wav'), '-f', 's16le', '-'],
    { encoding: 'buffer', timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
  );
  const result = trackBeats(stdout, spec.durationFrames);
  spec.beats = result.beats;
  status(
    result.bpm
      ? 'Tracked tempo: ' + result.bpm + ' BPM'
      : 'No reliable periodic beat detected; edit markers manually',
  );
  spec.autoBeats = false;
}
if (recipe.transcriptOnly) {
  status('Word-level transcript ready; no video encoded');
  await writeFile(join(dir, 'creative-result.json'), JSON.stringify(spec));
} else {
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
  const serveUrl = await bundleForJob(dir, publicDir, status);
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
  const requested = process.env.UGC_CREATIVE_ENCODER || 'cpu';
  let actual = requested === 'nvenc' ? 'nvenc' : 'cpu';
  async function render(encoder) {
    last = -1;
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
      ...(encoder === 'nvenc'
        ? { hardwareAcceleration: 'required', videoBitrate: '12M' }
        : { hardwareAcceleration: 'disable', crf: 20 }),
      overwrite: true,
      enforceAudioTrack: true,
      onProgress: ({ progress }) => {
        const p = Math.floor((progress * 100) / 10) * 10;
        if (p !== last) {
          last = p;
          status('Remotion rendering ' + p + '%');
        }
      },
    });
  }
  status('Creative encoder: ' + actual.toUpperCase());
  try {
    await render(actual);
  } catch (e) {
    if (
      actual !== 'nvenc' ||
      process.env.UGC_CREATIVE_ALLOW_CPU !== '1' ||
      !/nvenc|hardware.accelerat|encoder.*(?:unavailable|not found)|cuda|nvidia/i.test(String(e?.message))
    )
      throw e;
    actual = 'cpu';
    status('NVENC unavailable in Remotion; retrying CPU encoding');
    await render(actual);
  }
  await writeFile(join(dir, 'creative-encoder.json'), JSON.stringify({ encoder: actual }));
  await writeFile(join(dir, 'creative-result.json'), JSON.stringify(spec));
}
