import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { sql, type Db, logicalAssets, assetVersions, assetFileLinks } from '@creatoros/db';
import { generateH3 } from './h3';
import { telegramH3ImageIds, telegramH3Prompt } from './h3-reference-policy';
import { resolvePlanForm } from './production-plan';
import { isRunImage, isApprovedAgentAsset } from './agent-p0';
import {
  advanceReferenceAssembly,
  referenceWorkerStatus,
  type ReferenceAssemblyProgress,
} from './ugc-video-processing';
import { readAgentFileBytes } from './agent-file';
import { referenceStorage } from './telegram-workflows';
import { AppError, badRequest, conflict, notFound, systemCtx, type Ctx, type ServiceEnv } from './types';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
type Payload = Parameters<typeof resolvePlanForm>[0];
type Source = {
  runId: string;
  planId: string;
  projectId: string;
  brandId: string;
  fileId: string;
  payload: Payload;
  state: string;
  title: string;
  sourceImageId: string | null;
  canonicalFileIds: string[] | null;
};
export const referenceClipInput = z
  .object({
    index: z.number().int().min(0).max(7),
    prompt: z.string().trim().min(1).max(6000),
    imageFileId: z.uuid().optional(),
    confirm: z.literal(true),
  })
  .strict();

async function source(ctx: Ctx, runId: string): Promise<Source> {
  const [s] = rows<Source>(
    await ctx.db.execute(sql`
 select r.id as "runId",p.id as "planId",p.project_id as "projectId",p.brand_id as "brandId",
 p.payload,r.state,c.title,r.snapshot->'telegramSource'->>'sourceImageId' as "sourceImageId", r.snapshot->'referenceFileIds' as "canonicalFileIds",coalesce(rev.output_file_id,f.id) as "fileId"
 from agent_runs r join production_plans p on p.id=r.plan_id and p.org_id=r.org_id and p.project_id=r.project_id
 join creative_projects c on c.id=p.project_id and c.org_id=r.org_id and c.deleted_at is null
 join generation_jobs j on j.id=p.job_id and j.org_id=r.org_id and j.status='SUCCEEDED'
 join generation_outputs o on o.job_id=j.id and o.org_id=r.org_id and o.output_role='final'
 join file_instances f on f.id=o.file_instance_id and f.org_id=r.org_id and f.file_type='VIDEO' and f.availability='AVAILABLE' and f.archived_at is null
 left join lateral (select e.output_file_id from reference_clip_edits e join file_instances ef on ef.id=e.output_file_id
  and ef.org_id=e.org_id and ef.availability='AVAILABLE' and ef.archived_at is null
  where e.org_id=r.org_id and e.run_id=r.id and e.state='READY' order by e.created_at desc limit 1) rev on true
 where r.id=${runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId}
 and r.snapshot->>'telegramInputId' is not null order by o.created_at desc limit 1`),
  );
  if (!s) throw notFound('Indexed Telegram reference video');
  return s;
}
async function formFor(ctx: Ctx, s: Source) {
  const jobs = rows<{ id: string; fileId: string }>(
    await ctx.db.execute(sql`
 select id,file_id as "fileId" from local_image_jobs where org_id=${ctx.orgId}
 and state='COMPLETE' and file_id is not null and id in
 (select jsonb_array_elements_text(${JSON.stringify(s.payload.assetIds)}::jsonb)::uuid)`),
  );
  const revisions = rows<Revision>(
    await ctx.db.execute(sql`select segment_index as index,prompt,image_file_id as "imageFileId"
  from reference_clip_edits where org_id=${ctx.orgId} and owner_id=${ctx.userId} and run_id=${s.runId}
  and state='READY' order by created_at desc`),
  );
  return applyReferenceClipRevisions(
    resolvePlanForm(
      s.payload,
      s.payload.assetIds.map((id) => jobs.find((j) => j.id === id)?.fileId ?? ''),
    ),
    revisions,
  );
}
type Revision = { index: number; prompt: string; imageFileId: string | null };
export function applyReferenceClipRevisions(form: ReturnType<typeof resolvePlanForm>, revisions: Revision[]) {
  const seen = new Set<number>(),
    seenImages = new Set<number>();
  for (const rev of revisions) {
    const segment = form.segments[rev.index];
    if (!segment) continue;
    if (!seen.has(rev.index)) {
      seen.add(rev.index);
      if (rev.prompt) segment.prompt = rev.prompt;
    }
    if (rev.imageFileId && !seenImages.has(rev.index)) {
      seenImages.add(rev.index);
      segment.images = [{ fileId: rev.imageFileId, uploadName: null, uploadWorkerId: null, shared: false }];
    }
  }
  return form;
}
export async function listReferenceClipPlans(ctx: Ctx) {
  const sources = rows<Source>(
    await ctx.db.execute(sql`
 select distinct on (r.id) r.id as "runId",p.id as "planId",p.project_id as "projectId",p.brand_id as "brandId",
 p.payload,r.state,c.title,r.snapshot->'telegramSource'->>'sourceImageId' as "sourceImageId", r.snapshot->'referenceFileIds' as "canonicalFileIds",coalesce(rev.output_file_id,f.id) as "fileId",r.created_at
 from agent_runs r join production_plans p on p.id=r.plan_id and p.org_id=r.org_id and p.project_id=r.project_id
 join creative_projects c on c.id=p.project_id and c.org_id=r.org_id and c.deleted_at is null
 join generation_jobs j on j.id=p.job_id and j.org_id=r.org_id and j.status='SUCCEEDED'
 join generation_outputs o on o.job_id=j.id and o.org_id=r.org_id and o.output_role='final'
 join file_instances f on f.id=o.file_instance_id and f.org_id=r.org_id and f.file_type='VIDEO'
 and f.availability='AVAILABLE' and f.archived_at is null
 left join lateral (select e.output_file_id from reference_clip_edits e join file_instances ef on ef.id=e.output_file_id
  and ef.org_id=e.org_id and ef.availability='AVAILABLE' and ef.archived_at is null
  where e.org_id=r.org_id and e.run_id=r.id and e.state='READY' order by e.created_at desc limit 1) rev on true
 where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and r.snapshot->>'telegramInputId' is not null
 order by r.id,o.created_at desc limit 100`),
  );
  if (!sources.length) return [];
  const assetIds = [...new Set(sources.flatMap((s) => s.payload.assetIds))];
  const jobs = rows<{ id: string; fileId: string }>(
    await ctx.db.execute(sql`
 select id,file_id as "fileId" from local_image_jobs where org_id=${ctx.orgId} and state='COMPLETE'
 and file_id is not null and id in (select jsonb_array_elements_text(${JSON.stringify(assetIds)}::jsonb)::uuid)`),
  );
  type ListedEdit = {
    runId: string;
    id: string;
    index: number;
    prompt: string;
    imageFileId: string | null;
    state: string;
    detail: string;
    outputFileId: string | null;
    canRetryAssembly: boolean;
    createdAt: string;
  };
  const edits = rows<ListedEdit>(
    await ctx.db
      .execute(sql`select run_id as "runId",id,segment_index as index,prompt,image_file_id as "imageFileId",state,detail,
 output_file_id as "outputFileId",(clip_file_id is not null) as "canRetryAssembly",created_at as "createdAt"
 from reference_clip_edits where org_id=${ctx.orgId} and owner_id=${ctx.userId}
 and run_id in (select jsonb_array_elements_text(${JSON.stringify(sources.map((s) => s.runId))}::jsonb)::uuid)
 order by created_at desc`),
  );
  return sources.flatMap((s) => {
    const files = s.payload.assetIds.map((id) => jobs.find((j) => j.id === id)?.fileId ?? '');
    if (files.some((f) => !f)) return [];
    const form = applyReferenceClipRevisions(
      resolvePlanForm(s.payload, files),
      edits.filter((e) => e.runId === s.runId && e.state === 'READY'),
    );
    return [
      {
        runId: s.runId,
        originalFileId: s.fileId,
        segments: form.segments.map((v, index) => ({
          index,
          prompt: v.prompt,
          durationSec: v.durationSec,
          imageFileIds: v.images.flatMap((i) => (i.fileId && i.fileId !== s.sourceImageId ? [i.fileId] : [])),
        })),
        edits: edits.filter((e) => e.runId === s.runId),
      },
    ];
  });
}
export async function createReferenceClipEdit(
  ctx: Ctx,
  runId: string,
  raw: z.input<typeof referenceClipInput>,
) {
  const input = referenceClipInput.parse(raw);
  const storage = await referenceStorage(ctx);
  if (!storage.ready) throw conflict(storage.detail);
  const rootId = z.uuid().parse(ctx.env.processEnv.KEMOKEM_REFERENCE_STORAGE_ROOT_ID);
  const capabilities = await referenceWorkerStatus(ctx, rootId);
  if (!capabilities.referenceAssembly)
    throw conflict('Upgrade the Windows processing agent and worker bundle for clip assembly.');
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await tx.execute(
      sql`select id from agent_runs where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`,
    );
    const s = await source(scoped, runId);
    if (!['BLOCKED', 'FAILED', 'COMPLETED'].includes(s.state))
      throw conflict('Wait for the current run to finish or block before editing.');
    if (
      rows(
        await tx.execute(sql`select id from reference_clip_edits where org_id=${ctx.orgId} and run_id=${runId}
   and state in ('WAIT_CLIP','ASSEMBLING','INDEXING')`),
      ).length
    )
      throw conflict('A clip edit is already in progress.');
    const form = await formFor(scoped, s),
      segment = form.segments[input.index];
    const durations = form.segments.map((v) => v.durationSec ?? 0);
    if (
      !segment ||
      durations.some((v) => !Number.isInteger(v) || v < 1 || v > 9) ||
      durations.reduce((a, b) => a + b, 0) > 30
    )
      throw badRequest('This plan cannot be edited by the reference clip assembler.');
    if (input.imageFileId && input.imageFileId === s.sourceImageId)
      throw badRequest('The source performer image is motion evidence, not an approved creator scene.');
    if (
      input.imageFileId &&
      !segment.images.some((i) => i.fileId === input.imageFileId) &&
      !(await isRunImage(scoped, runId, s.projectId, input.imageFileId)) &&
      !(await isApprovedAgentAsset(scoped, s.brandId, input.imageFileId))
    )
      throw badRequest('Choose an approved creator or run image.');
    const canonical = [...new Set(s.canonicalFileIds ?? [])];
    const ids = telegramH3ImageIds(
      canonical,
      input.imageFileId
        ? [input.imageFileId]
        : segment.images.flatMap((image) => (image.fileId ? [image.fileId] : [])),
      s.sourceImageId ?? '',
    );
    if (!ids.length) throw conflict('Choose an approved creator scene.');
    const images = ids.map((fileId) => ({ fileId, uploadName: null, uploadWorkerId: null, shared: false }));
    const scene = ids.find((id) => !canonical.includes(id)) ?? ids[0]!;
    const prompt = telegramH3Prompt(input.prompt, canonical.length);
    const edited = {
      ...form,
      prompt,
      videoLocked: false,
      ...(form.samplingMode === 'passthrough' ? { samplingMode: 'single' as const } : {}),
      shareAudio: false,
      shareVideo: false,
      imageFileId: scene,
      imageUploadName: null,
      imageUploadWorkerId: null,
      segments: [{ ...segment, continuity: 'shot' as const, prompt, taskMode: 'ref' as const, images }],
    };
    const id = randomUUID();
    const { job } = await generateH3(scoped, edited, { skipDraft: true });
    await tx.execute(sql`update generation_jobs set settings=settings||${JSON.stringify({ referenceClipEditId: id, creativeOwner: 'chatgpt', postProduction: { phase: 'WAIT_INDEX', attempt: 1 } })}::jsonb
   where id=${job.id} and org_id=${ctx.orgId}`);
    await tx.execute(sql`insert into reference_clip_edits(id,org_id,owner_id,run_id,plan_id,project_id,brand_id,segment_index,
   original_file_id,clip_job_id,root_id,durations,assembly,state,detail,prompt,image_file_id)
   values(${id},${ctx.orgId},${ctx.userId},${runId},${s.planId},${s.projectId},${s.brandId},${input.index},
   ${s.fileId},${job.id},${rootId},${JSON.stringify(durations)}::jsonb,
   ${JSON.stringify({ job: randomUUID(), phase: 'STAGE', files: {} })}::jsonb,'WAIT_CLIP','Selected clip queued.',${input.prompt},${input.imageFileId ?? null}::uuid)`);
    return { id, jobId: job.id };
  });
}
export async function retryReferenceClipAssembly(ctx: Ctx, id: string) {
  return ctx.db.transaction(async (tx) => {
    const [edit] = rows<{ runId: string }>(
      await tx.execute(sql`select run_id as "runId" from reference_clip_edits
   where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state='FAILED'
   and clip_file_id is not null and lease is null`),
    );
    if (!edit) throw conflict('Only a failed assembly with an indexed clip can be retried.');
    await tx.execute(
      sql`select id from agent_runs where id=${edit.runId} and org_id=${ctx.orgId} for update`,
    );
    if (
      rows(
        await tx.execute(sql`select id from reference_clip_edits where org_id=${ctx.orgId}
   and run_id=${edit.runId} and state in ('WAIT_CLIP','ASSEMBLING','INDEXING')`),
      ).length
    )
      throw conflict('Another clip edit is already in progress.');
    const [changed] = rows(
      await tx.execute(sql`update reference_clip_edits set state='ASSEMBLING',detail='Assembly retry requested.',
   assembly=${JSON.stringify({ job: randomUUID(), phase: 'STAGE', files: {} })}::jsonb,lease=null,lease_at=null,updated_at=now()
   where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state='FAILED'
   and clip_file_id is not null and lease is null returning id`),
    );
    if (!changed) throw conflict('The edit changed. Refresh and try again.');
    return { id };
  });
}

type Edit = {
  id: string;
  orgId: string;
  ownerId: string;
  runId: string;
  projectId: string;
  brandId: string;
  index: number;
  original: string;
  clipJob: string;
  clipFile: string | null;
  root: string;
  durations: number[];
  assembly: ReferenceAssemblyProgress;
  receipt: { sha: string; size: number; name: string } | null;
  state: string;
  lease: string;
};
const editColumns = sql`id,org_id as "orgId",owner_id as "ownerId",run_id as "runId",project_id as "projectId",
 brand_id as "brandId",segment_index as index,original_file_id as original,clip_job_id as "clipJob",
 clip_file_id as "clipFile",root_id as root,durations,assembly,receipt,state,lease`;
async function update(
  ctx: Ctx,
  e: Edit,
  state: string,
  detail: string,
  extra: { clipFile?: string; assembly?: ReferenceAssemblyProgress; receipt?: unknown } = {},
) {
  await ctx.db.execute(sql`update reference_clip_edits set state=${state},detail=${detail.slice(0, 1000)},
 clip_file_id=coalesce(${extra.clipFile ?? null}::uuid,clip_file_id),
 assembly=coalesce(${extra.assembly ? JSON.stringify(extra.assembly) : null}::jsonb,assembly),
 receipt=coalesce(${extra.receipt ? JSON.stringify(extra.receipt) : null}::jsonb,receipt),
 lease=null,lease_at=null,updated_at=now() where id=${e.id} and org_id=${ctx.orgId} and lease=${e.lease}`);
}
async function advance(ctx: Ctx, e: Edit) {
  if (e.state === 'WAIT_CLIP') {
    const [job] = rows<{ status: string }>(
      await ctx.db.execute(
        sql`select status from generation_jobs where id=${e.clipJob} and org_id=${ctx.orgId}`,
      ),
    );
    if (!job || ['FAILED', 'CANCELLED', 'CANCELED'].includes(job.status))
      return update(
        ctx,
        e,
        'FAILED',
        'Selected clip generation failed. Start a new edit after correcting the issue.',
      );
    const [file] = rows<{ id: string }>(
      await ctx.db
        .execute(sql`select f.id from generation_outputs o join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
   where o.org_id=${ctx.orgId} and o.job_id=${e.clipJob} and o.output_role='final' and f.file_type='VIDEO'
   and f.availability='AVAILABLE' and f.archived_at is null order by o.created_at desc limit 1`),
    );
    if (job.status !== 'SUCCEEDED' || !file)
      return update(ctx, e, 'WAIT_CLIP', 'Waiting for selected clip and library indexing.');
    return update(ctx, e, 'ASSEMBLING', 'Selected clip indexed.', { clipFile: file.id });
  }
  if (e.state === 'ASSEMBLING') {
    if (!e.clipFile) throw badRequest('Missing selected clip.');
    const next = await advanceReferenceAssembly(ctx, e.root, e.assembly, {
      original: e.original,
      replacement: e.clipFile,
      durations: e.durations,
      index: e.index,
    });
    return update(ctx, e, next.result ? 'INDEXING' : 'ASSEMBLING', next.stage, {
      assembly: next.progress,
      receipt: next.result,
    });
  }
  if (e.state === 'INDEXING') {
    if (!e.receipt) throw badRequest('Missing assembly receipt.');
    const [f] = rows<{ id: string; size: number | string }>(
      await ctx.db.execute(sql`select id,size from file_instances where org_id=${ctx.orgId}
   and root_id=${e.root} and file_name=${e.receipt.name} and file_type='VIDEO' and availability='AVAILABLE' and archived_at is null
   order by last_seen_at desc limit 1`),
    );
    if (!f) return update(ctx, e, 'INDEXING', 'Waiting for assembly library indexing.');
    const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, f.id, 200 * 1024 * 1024);
    if (
      Number(f.size) !== e.receipt.size ||
      createHash('sha256').update(media.bytes).digest('hex') !== e.receipt.sha
    )
      throw badRequest('Indexed assembly checksum mismatch.');
    await ctx.db.transaction(async (tx) => {
      const locked = rows(
        await tx.execute(
          sql`select id from reference_clip_edits where id=${e.id} and lease=${e.lease} for update`,
        ),
      );
      if (!locked.length) return;
      const [asset] = await tx
        .insert(logicalAssets)
        .values({
          orgId: ctx.orgId,
          brandId: e.brandId,
          projectId: e.projectId,
          kind: 'VIDEO',
          title: 'Reference video · clip ' + (e.index + 1) + ' revision',
          source: 'reference-clip-edit',
        })
        .returning();
      const [version] = await tx
        .insert(assetVersions)
        .values({ orgId: ctx.orgId, assetId: asset!.id, label: 'Revision', number: 1 })
        .returning();
      await tx.insert(assetFileLinks).values({
        orgId: ctx.orgId,
        assetVersionId: version!.id,
        fileInstanceId: f.id,
        linkReason: 'reference-clip-edit',
        primaryPreference: true,
      });
      await tx.execute(sql`update reference_clip_edits set state='READY',detail='Revision ready for review.',
    output_file_id=${f.id},asset_id=${asset!.id},lease=null,lease_at=null,updated_at=now() where id=${e.id} and lease=${e.lease}`);
    });
  }
}
export async function runDueReferenceClipEdits(db: Db, env: ServiceEnv) {
  const lease = randomUUID();
  const due = rows<Edit>(
    await db.execute(sql`update reference_clip_edits set lease=${lease},lease_at=now()
 where id in (select id from reference_clip_edits where state in ('WAIT_CLIP','ASSEMBLING','INDEXING')
 and (lease is null or lease_at<now()-interval '35 minutes') order by updated_at limit 10 for update skip locked)
 returning ${editColumns}`),
  );
  for (const e of due) {
    const ctx = systemCtx({ db, env }, e.orgId);
    try {
      await advance(ctx, e);
    } catch (error) {
      const waiting = error instanceof AppError && [409, 503].includes(error.status);
      await update(
        ctx,
        e,
        waiting ? e.state : 'FAILED',
        waiting
          ? 'Waiting for processing services.'
          : error instanceof AppError
            ? error.message
            : 'Clip edit failed. Inspect the processing worker before retrying.',
      );
    }
  }
  return { processed: due.length };
}
