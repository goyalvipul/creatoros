import { readFile, writeFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sql } from '@creatoros/db';
import { sourceDurationFrames, type CreativeRecipe } from '@creatoros/domain/ugc-creative';
import { readAgentFileBytes } from './agent-file';
import { badRequest, type Ctx } from './types';
import { processCreativeMedia, processCaptionTranscript, videoStudioAssetIds } from './ugc-creative-core';

export async function creativeSource(ctx: Ctx, brandId: string, campaignId: string, recipe: CreativeRecipe) {
  const r = await ctx.db.execute(
    sql`select id,report,byte_size as size from ugc_exports where id=${recipe.composition.sourceExportId} and org_id=${ctx.orgId} and brand_id=${brandId} and campaign_id=${campaignId} and status='READY' and (edit_kind in ('original','optimized') or (edit_kind='creative' and ${!!recipe.composition.style.captionDesign}))`,
  );
  const row = r.rows[0] as { report?: { durationSec?: number }; size: number } | undefined;
  if (
    !row ||
    !row.report?.durationSec ||
    Math.round(row.report.durationSec * 30) !== sourceDurationFrames(recipe.composition)
  )
    throw badRequest('Choose a validated original or optimized source export with matching duration.');
  if (Number(row.size) > 160 * 1024 * 1024)
    throw badRequest('Creative source exceeds 160 MiB staging limit.');
}
export async function readCreativeMedia(ctx: Ctx, recipe: CreativeRecipe, name: string) {
  if (name === 'source-0') {
    if (recipe.standaloneAspect) {
      const root = await mkdtemp(join(tmpdir(), 'kk-animation-source-'));
      try {
        const dest = join(root, 'base.mp4');
        const size =
          recipe.standaloneAspect === '16:9'
            ? '480x270'
            : recipe.standaloneAspect === '1:1'
              ? '270x270'
              : '270x480';
        await promisify(execFile)(
          process.env.UGC_FFMPEG || 'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-y',
            '-f',
            'lavfi',
            '-i',
            'color=c=black:s=' + size + ':r=30',
            '-f',
            'lavfi',
            '-i',
            'anullsrc=r=48000:cl=stereo',
            '-t',
            String(recipe.composition.durationFrames / 30),
            '-c:v',
            'libx264',
            '-threads',
            '1',
            '-c:a',
            'aac',
            '-pix_fmt',
            'yuv420p',
            dest,
          ],
          { timeout: 60000, maxBuffer: 256 * 1024 },
        );
        return await readFile(dest);
      } finally {
        await rm(root, { recursive: true, force: true }).catch(() => {});
      }
    }
    const path = join(
      ctx.env.attachmentsDir,
      'ugc-exports',
      ctx.orgId,
      recipe.composition.sourceExportId + '.mp4',
    );
    const size = (await stat(path)).size;
    if (!size || size > 160 * 1024 * 1024) throw badRequest('Creative source exceeds staging limit.');
    return readFile(path);
  }
  const match = /^source-(\d+)$/.exec(name);
  if (!match) throw badRequest('Unknown creative media.');
  const index = Number(match[1]) - 1;
  const audio = recipe.composition.audioTracks?.[index - recipe.photos.length];
  if (audio && index >= recipe.photos.length) {
    const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, audio.fileId, 40 * 1024 * 1024);
    if (!media.mime.startsWith('audio/')) throw badRequest('Choose an indexed audio file.');
    return media.bytes;
  }
  if (recipe.videoStudio && index >= recipe.photos.length + (recipe.composition.audioTracks?.length ?? 0)) {
    const id =
      videoStudioAssetIds(recipe)[
        index - recipe.photos.length - (recipe.composition.audioTracks?.length ?? 0)
      ];
    if (!id) throw badRequest('Unknown video source');
    const r = await ctx.db.execute(
      sql`select id from animation_sources where id=${id} and org_id=${ctx.orgId}`,
    );
    if (!r.rows.length) throw badRequest('Unavailable video source');
    const path = join(ctx.env.attachmentsDir, 'animation-sources', ctx.orgId, id, 'video.mp4');
    const size = (await stat(path)).size;
    if (!size || size > 160 * 1024 * 1024) throw badRequest('Video source exceeds staging limit');
    return readFile(path);
  }
  const photo = recipe.photos[index];
  if (!photo) throw badRequest('Unknown creative photo.');
  const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, photo.fileId, 20 * 1024 * 1024);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(media.mime))
    throw badRequest('Product overlay requires an original image.');
  return media.bytes;
}
export async function renderCreativeLocal(ctx: Ctx, recipe: CreativeRecipe) {
  const root = await mkdtemp(join(tmpdir(), 'kk-creative-'));
  try {
    const out = await processCreativeMedia(root, recipe, async (name, dest) =>
      writeFile(dest, await readCreativeMedia(ctx, recipe, name), { mode: 0o600 }),
    );
    return { bytes: await readFile(out.final), creative: out.spec, report: out.report };
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

export async function transcribeCreativeLocal(ctx: Ctx, recipe: CreativeRecipe) {
  const root = await mkdtemp(join(tmpdir(), 'kk-captions-'));
  try {
    const creative = await processCaptionTranscript(root, recipe, async (name, dest) =>
      writeFile(dest, await readCreativeMedia(ctx, recipe, name), { mode: 0o600 }),
    );
    return { bytes: Buffer.alloc(0), creative };
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}
