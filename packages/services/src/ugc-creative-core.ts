import { spawn } from 'node:child_process';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import {
  creativeCompositionSchema,
  sourceDurationFrames,
  type CreativeRecipe,
} from '@creatoros/domain/ugc-creative';
import { probe } from './ugc-media-core';
import { finalSmartReport } from './ugc-smart-edit';

export function videoStudioAssetIds(recipe: CreativeRecipe) {
  return [...new Set((recipe.composition.videoLayers ?? []).map((v) => v.assetId))];
}
export function creativeMediaNames(recipe: CreativeRecipe) {
  return [
    'source-0',
    ...recipe.photos.map((_, i) => 'source-' + (i + 1)),
    ...(recipe.composition.audioTracks ?? []).map((_, i) => 'source-' + (recipe.photos.length + i + 1)),
    ...videoStudioAssetIds(recipe).map(
      (_, i) => 'source-' + (recipe.photos.length + (recipe.composition.audioTracks?.length ?? 0) + i + 1),
    ),
  ];
}
async function runCreativeRecipe(
  root: string,
  recipe: CreativeRecipe,
  materialize: (name: string, dest: string) => Promise<void>,
  progress?: (s: string) => void,
  encoder: 'cpu' | 'nvenc' = 'cpu',
  allowCpu = false,
) {
  const runner = process.env.UGC_CREATIVE_RENDERER;
  if (!runner || !isAbsolute(runner))
    throw Error('Creative renderer is not installed/configured on this processing worker.');
  for (const name of creativeMediaNames(recipe)) await materialize(name, join(root, name));
  await writeFile(join(root, 'creative-recipe.json'), JSON.stringify(recipe), { mode: 0o600 });
  const info = await probe(join(root, 'source-0'));
  if (
    !info.streams.some((s) => s.codec_type === 'video') ||
    Math.abs(Number(info.format.duration) - sourceDurationFrames(recipe.composition) / 30) > 0.15
  )
    throw Error('Creative source duration does not match composition.');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [runner, root], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 25 * 60000,
      env: { ...process.env, UGC_CREATIVE_ENCODER: encoder, UGC_CREATIVE_ALLOW_CPU: allowCpu ? '1' : '0' },
    });
    let tail = '',
      pending = '';
    child.stderr.on('data', (b) => {
      tail = (tail + b.toString()).slice(-1600);
    });
    child.stdout.on('data', (b) => {
      pending += b.toString();
      const lines = pending.split('\n');
      pending = lines.pop()!.slice(-4096);
      for (const l of lines) {
        try {
          const v = JSON.parse(l);
          if (typeof v.stage === 'string' && v.stage.length < 200) progress?.(v.stage);
        } catch {
          /* renderer diagnostics */
        }
      }
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(Error('Creative render failed: ' + tail));
    });
  });
  const spec = creativeCompositionSchema.parse(
    JSON.parse(await readFile(join(root, 'creative-result.json'), 'utf8')),
  );
  return spec;
}
export async function processCaptionTranscript(
  root: string,
  recipe: CreativeRecipe,
  materialize: (name: string, dest: string) => Promise<void>,
  progress?: (s: string) => void,
) {
  if (!recipe.transcriptOnly) throw Error('Transcript-only recipe required.');
  const spec = await runCreativeRecipe(root, recipe, materialize, progress);
  if (
    spec.autoTranscribe ||
    spec.captionAnalyzeSpeakers ||
    spec.sourceExportId !== recipe.composition.sourceExportId ||
    spec.durationFrames !== recipe.composition.durationFrames
  )
    throw Error('Invalid transcript receipt.');
  return spec;
}
export async function processCreativeMedia(
  root: string,
  recipe: CreativeRecipe,
  materialize: (name: string, dest: string) => Promise<void>,
  progress?: (s: string) => void,
  encoder: 'cpu' | 'nvenc' = 'cpu',
  allowCpu = false,
) {
  if (recipe.transcriptOnly) throw Error('Rendering recipe required.');
  const spec = await runCreativeRecipe(root, recipe, materialize, progress, encoder, allowCpu);
  const final = join(root, 'creative.mp4'),
    result = await probe(final),
    size = (await stat(final)).size;
  if (recipe.depthPreviewOnly) {
    if (
      size <= 0 ||
      size > 64 * 1024 * 1024 ||
      !result.streams.some(
        (s) => s.codec_type === 'video' && s.codec_name === 'h264' && s.width === 360 && s.height === 640,
      ) ||
      result.streams.some((s) => s.codec_type === 'audio') ||
      Math.abs(Number(result.format.duration) - spec.durationFrames / 30) > 0.15
    )
      throw Error('Depth preview failed stream/duration validation.');
    return { final, spec, report: undefined, encoder: 'cpu' as const };
  }
  const width = recipe.standaloneAspect === '16:9' ? 1920 : 1080;
  const height = recipe.standaloneAspect === '16:9' || recipe.standaloneAspect === '1:1' ? 1080 : 1920;
  if (
    size <= 0 ||
    size > 200 * 1024 * 1024 ||
    !result.streams.some(
      (s) => s.codec_type === 'video' && s.codec_name === 'h264' && s.width === width && s.height === height,
    ) ||
    !result.streams.some((s) => s.codec_type === 'audio') ||
    Math.abs(Number(result.format.duration) - spec.durationFrames / 30) > 0.15
  )
    throw Error('Creative export failed stream/duration validation.');
  progress?.('Validating creative output');
  const report = await finalSmartReport(final, spec.durationFrames / 30, recipe.photos.length > 0, {
    width,
    height,
  });
  const actual = JSON.parse(await readFile(join(root, 'creative-encoder.json'), 'utf8')).encoder;
  if (actual !== 'cpu' && actual !== 'nvenc') throw Error('Invalid creative encoder receipt');
  if (encoder === 'nvenc' && !allowCpu && actual !== 'nvenc') throw Error('Required NVENC was not used');
  return { final, spec, report, encoder: actual as 'cpu' | 'nvenc' };
}
