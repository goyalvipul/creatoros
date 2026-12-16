import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rename, lstat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { animationConfigSchema, requiredAnimationSlots } from '@creatoros/domain/animation';
import {
  creativeRecipeSchema,
  newCreativeComposition,
  type CreativeRecipe,
} from '@creatoros/domain/ugc-creative';
import {
  beginVideoProcessing,
  advanceVideoProcessing,
  cancelVideoProcessing,
  type ProcessingRun,
} from './ugc-video-processing';
import { renderCreativeLocal } from './ugc-creative-media';
import { badRequest, notFound, conflict, systemCtx, type Ctx, type Db, type ServiceEnv } from './types';

export const animationJobInput = z
  .object({
    config: animationConfigSchema,
    durationFrames: z.number().int().min(15).max(1800).optional(),
    projectId: z.uuid().optional(),
    bindings: z.array(z.uuid().nullable()).max(6),
    soundtrack: z
      .object({ fileId: z.uuid(), volume: z.number().min(0).max(1) })
      .strict()
      .optional(),
    rightsConfirmed: z.literal(true),
  })
  .strict()
  .superRefine((v, c) => {
    if (requiredAnimationSlots(v.config).some((i) => !v.bindings[i]))
      c.addIssue({ code: 'custom', message: 'Assign every required original image slot' });
  });
export type AnimationJobInput = z.infer<typeof animationJobInput>;
async function checkBrand(ctx: Ctx, id: string) {
  const r = await ctx.db.execute(
    sql`select id from brands where id=${id} and org_id=${ctx.orgId} and active and deleted_at is null`,
  );
  if (!r.rows.length) throw notFound('Creator');
}
export function standaloneRecipe(id: string, input: AnimationJobInput): CreativeRecipe {
  const spec = newCreativeComposition(id, input.durationFrames ?? input.config.durationFrames);
  spec.style = { ...spec.style, captions: 'none' };
  spec.animations = [
    {
      id: 'animation',
      startFrame: 0,
      endFrame: spec.durationFrames,
      mode: 'replace',
      config: input.config,
      assets: Array.from({ length: input.bindings.length }, (_, i) => (input.bindings[i] ? 'slot-' + i : '')),
    },
  ];
  if (input.soundtrack)
    spec.audioTracks = [
      {
        id: 'soundtrack',
        fileId: input.soundtrack.fileId,
        startFrame: 0,
        endFrame: spec.durationFrames,
        trimBefore: 0,
        volume: input.soundtrack.volume,
      },
    ];
  return creativeRecipeSchema.parse({
    composition: spec,
    standaloneAspect: input.config.aspect,
    photos: requiredAnimationSlots(input.config).map((i) => ({
      assetId: 'slot-' + i,
      fileId: input.bindings[i]!,
    })),
  });
}
export async function listAnimationJobs(ctx: Ctx, brandId: string) {
  await checkBrand(ctx, brandId);
  const r = await ctx.db.execute(
    sql`select id,name,status,detail,project_id,byte_size,created_at,updated_at,recipe->>'standaloneAspect' as aspect,report from animation_jobs where org_id=${ctx.orgId} and brand_id=${brandId} order by created_at desc limit 100`,
  );
  return r.rows;
}
export async function queueAnimationJob(ctx: Ctx, brandId: string, input: AnimationJobInput) {
  await checkBrand(ctx, brandId);
  const id = randomUUID(),
    recipe = standaloneRecipe(id, input);
  if (input.projectId) {
    const target = await ctx.db.execute(
      sql`select id from creative_projects where id=${input.projectId} and org_id=${ctx.orgId} and brand_id=${brandId} and deleted_at is null`,
    );
    if (!target.rows.length) throw badRequest('The production project must belong to this creator.');
  }

  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} for update`);
    const count = await tx.execute(
      sql`select count(*)::int as count from animation_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and status in ('QUEUED','RUNNING')`,
    );
    if (Number(count.rows[0]?.count) >= 3) throw conflict('Up to 3 active animation renders per creator');
    await tx.execute(
      sql`insert into animation_jobs(id,org_id,brand_id,project_id,name,recipe,status,detail) values(${id},${ctx.orgId},${brandId},${input.projectId ?? null},${input.config.name},${JSON.stringify(recipe)}::jsonb,'QUEUED','Waiting for processing worker')`,
    );
  });
  return { id };
}
export async function stopAnimationJob(ctx: Ctx, brandId: string, id: string) {
  await checkBrand(ctx, brandId);
  await ctx.db.execute(
    sql`update animation_jobs set stop_requested=true,detail='Cancellation requested',updated_at=now() where id=${id} and org_id=${ctx.orgId} and brand_id=${brandId} and status in ('QUEUED','RUNNING')`,
  );
  return { ok: true };
}
function outputPath(ctx: Ctx, id: string) {
  const org = z.uuid().parse(ctx.orgId),
    job = z.uuid().parse(id);
  const root = resolve(ctx.env.attachmentsDir, 'animation-exports');
  const path = resolve(root, org, job + '.mp4');
  if (!path.startsWith(root + sep)) throw badRequest('Invalid animation path');
  return path;
}
export async function openAnimationExport(ctx: Ctx, id: string) {
  const r = await ctx.db.execute(
    sql`select id from animation_jobs where id=${id} and org_id=${ctx.orgId} and status='READY'`,
  );
  if (!r.rows.length) throw notFound('Animation export');
  const path = outputPath(ctx, id),
    info = await lstat(path).catch(() => null);
  if (!info?.isFile()) throw notFound('Animation export file');
  return { id, path, size: info.size };
}
/** Reuses the existing worker, staging, cache, encoder, integrity and cancellation protocol. */
export async function runDueAnimations(db: Db, env: ServiceEnv) {
  const due = await db.execute(
    sql`select id,org_id from animation_jobs where status in ('QUEUED','RUNNING') order by updated_at limit 5`,
  );
  for (const row of due.rows as { id: string; org_id: string }[]) {
    await db.transaction(async (tx) => {
      const r = await tx.execute(
        sql`select id,recipe,processing,stop_requested from animation_jobs where id=${row.id} and org_id=${row.org_id} and status in ('QUEUED','RUNNING') for update skip locked`,
      );
      const job = r.rows[0] as
        | { id: string; recipe: unknown; processing: ProcessingRun | null; stop_requested: boolean }
        | undefined;
      if (!job) return;
      const ctx = systemCtx({ db: tx, env }, row.org_id);
      try {
        const recipe = creativeRecipeSchema.parse(job.recipe);
        if (!recipe.standaloneAspect) throw Error('Standalone recipe required');
        let p = job.processing;
        if (job.stop_requested) {
          if (!p || (await cancelVideoProcessing(ctx, p))) {
            await tx.execute(
              sql`update animation_jobs set status='STOPPED',detail='Stopped',updated_at=now() where id=${job.id}`,
            );
          } else
            await tx.execute(
              sql`update animation_jobs set detail='Waiting for worker cancellation',updated_at=now() where id=${job.id}`,
            );
          return;
        }
        if (!p) {
          p = await beginVideoProcessing(ctx, job.id);
          await tx.execute(
            sql`update animation_jobs set status='RUNNING',processing=${JSON.stringify(p)}::jsonb,detail=${p.label},updated_at=now() where id=${job.id}`,
          );
          return;
        }
        const result =
          p.target === 'windows'
            ? await advanceVideoProcessing(ctx, p, recipe, {
                mode: 'report',
                fingerprint: 'animation:' + job.id,
                protectedIds: [],
              })
            : await renderCreativeLocal(ctx, recipe);
        if (!result) {
          await tx.execute(
            sql`update animation_jobs set processing=${JSON.stringify(p)}::jsonb,detail=${p.label + ': ' + p.stage},updated_at=now() where id=${job.id}`,
          );
          return;
        }
        const path = outputPath(ctx, job.id);
        await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
        const temp = path + '.tmp';
        await writeFile(temp, result.bytes, { mode: 0o600 });
        await rename(temp, path);
        await tx.execute(
          sql`update animation_jobs set status='READY',detail='MP4 ready',processing=${JSON.stringify(p)}::jsonb,byte_size=${result.bytes.length},report=${JSON.stringify(result.report ?? null)}::jsonb,updated_at=now() where id=${job.id}`,
        );
      } catch (e) {
        await tx.execute(
          sql`update animation_jobs set status='FAILED',detail=${e instanceof Error ? e.message.slice(0, 1500) : 'Animation failed'},updated_at=now() where id=${job.id}`,
        );
      }
    });
  }
  return { checked: due.rows.length };
}

/** Completed output usage, not paid-ad conversion data. */
export async function animationUsage(ctx: Ctx, brandId: string) {
  await checkBrand(ctx, brandId);
  const r = await ctx.db.execute(sql`
 with uses as (
 select j.id as export_id,'standalone' as kind,j.status,j.created_at,a
 from animation_jobs j cross join lateral jsonb_array_elements(coalesce(j.recipe->'composition'->'animations','[]'::jsonb)) a
 where j.org_id=${ctx.orgId} and j.brand_id=${brandId}
 union all
 select e.id,'campaign','READY',e.created_at,a
 from ugc_exports e cross join lateral jsonb_array_elements(coalesce(e.composition->'animations','[]'::jsonb)) a
 where e.org_id=${ctx.orgId} and e.brand_id=${brandId} and e.status='READY' and e.edit_kind='creative'
 )
 select coalesce(a->'config'->>'originPresetId','custom:'||(a->'config'->>'name')) as id,
 max(a->'config'->>'name') as name,
 count(*) filter(where status='READY')::int as completed_clips,
 count(distinct export_id) filter(where status='READY')::int as completed_exports,
 count(*) filter(where kind='standalone' and status='FAILED')::int as failed_renders,
 coalesce(sum(((a->>'endFrame')::int-(a->>'startFrame')::int)/30.0) filter(where status='READY'),0)::float8 as rendered_seconds,
 max(created_at) as last_used
 from uses group by 1 order by completed_clips desc,last_used desc limit 100
 `);
  return r.rows;
}
export async function projectAnimationRenders(ctx: Ctx, projectId: string) {
  const p = await ctx.db.execute(
    sql`select id from creative_projects where id=${projectId} and org_id=${ctx.orgId} and deleted_at is null`,
  );
  if (!p.rows.length) throw notFound('Project');
  const r = await ctx.db.execute(
    sql`select id,name,status,detail,created_at,recipe->>'standaloneAspect' as aspect from animation_jobs where org_id=${ctx.orgId} and project_id=${projectId} order by created_at desc limit 100`,
  );
  return r.rows;
}
