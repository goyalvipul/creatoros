import { contentReferenceFingerprint } from './reference-fingerprint';
import { sql, type Executor } from '@creatoros/db';
import { z } from 'zod';
import { badRequest, conflict, notFound, type Ctx } from './types';
import {
  plannedResources,
  workflowStages,
  type AgentConfig,
  type AgentResources,
} from './agent-studio-contract';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
const day = sql`(now() at time zone 'America/Vancouver')::date`;
const start = sql`date_trunc('day',now() at time zone 'America/Vancouver') at time zone 'America/Vancouver'`;
export function agentResourceLimit(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 0)
    throw badRequest('Invalid configured agent resource limit.');
  return n;
}
export function agentResourceLimits(ctx: Ctx): AgentResources {
  const env = ctx.env.processEnv;
  return {
    tasks: agentResourceLimit(env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT, 12),
    images: agentResourceLimit(env.AI_GATEWAY_DAILY_IMAGE_UPLOAD_LIMIT, 24),
    renders: agentResourceLimit(env.AI_GATEWAY_DAILY_GENERATION_LIMIT, 2),
    credits: agentResourceLimit(env.AI_GATEWAY_AGENT_VIDIQ_DAILY_LIMIT, 20),
  };
}
export const workflowDailyLimitsSchema = z
  .object({
    tasks: z.number().int().min(0),
    images: z.number().int().min(0),
    renders: z.number().int().min(0),
    credits: z.number().int().min(0),
  })
  .strict();
export async function effectiveAgentResourceLimits(ctx: Ctx): Promise<AgentResources> {
  const [row] = rows<{ dailyLimits: unknown }>(
    await ctx.db.execute(sql`
    select daily_limits as "dailyLimits" from workflow_resource_settings where org_id=${ctx.orgId}
  `),
  );
  const parsed = workflowDailyLimitsSchema.safeParse(row?.dailyLimits);
  return parsed.success ? parsed.data : agentResourceLimits(ctx);
}
const zero: AgentResources = { tasks: 0, images: 0, renders: 0, credits: 0 };
/** Caller holds the organization lock. Admitted attempts are never refunded. */
export async function resourceHeadroom(ctx: Ctx): Promise<AgentResources> {
  const [used] = rows<AgentResources>(
    await ctx.db.execute(sql`
    select
      (select count(*) from agent_tasks where org_id=${ctx.orgId} and created_at>=${start})::int as tasks,
      ((select count(*) from agent_tasks where org_id=${ctx.orgId} and task_type='IMAGE_GENERATION' and created_at>=${start})
       +(select count(*) from ai_gateway_requests q where q.org_id=${ctx.orgId} and q.policy_authorized
         and q.operation in ('media.prepareImageUpload','media.uploadImage') and q.created_at>=${start}
         and not exists(select 1 from agent_tasks t where t.upload_request_id=q.id)))::int as images,
      (coalesce((select sum(1+coalesce((payload->>'maxRegenerations')::int,0)) from production_plans
         where org_id=${ctx.orgId} and created_at>=${start}),0)
       +(select count(*) from generation_jobs where org_id=${ctx.orgId} and (provider in ('comfyui-h3','comfyui-ltx') or (provider in ('comfyui-qwen-tts','comfyui-voicestudio-tts') and settings->>'narrationRunId' is not null))
         and settings->>'productionPlanId' is null and created_at>=${start})
       -- Gateway request admission commits before the render service persists its job.
       -- Conservatively hold capacity until the receipt is terminal; an inserted job may briefly count twice.
       +(select count(*) from ai_gateway_requests q join ai_gateway_connections g on g.org_id=q.org_id
         where q.org_id=${ctx.orgId} and q.mode='local' and g.agent_exclusive and g.mode='hosted'
           and q.status='RUNNING' and q.operation in ('generation.h3','generation.ltx','generation.longscene','generation.autogen')
           and q.created_at>=${start}))::int as renders,
      coalesce((select sum((input->>'reservedCredits')::int) from agent_tasks where org_id=${ctx.orgId}
        and task_type='RESEARCH' and created_at>=${start}),0)::int as credits
  `),
  );
  const [held] = rows<AgentResources>(
    await ctx.db.execute(sql`
    select coalesce(sum(tasks_left),0)::int as tasks,coalesce(sum(images_left),0)::int as images,
      coalesce(sum(renders_left),0)::int as renders,coalesce(sum(credits_left),0)::int as credits
    from agent_run_budgets where org_id=${ctx.orgId} and local_day=${day}
  `),
  );
  const cap = await effectiveAgentResourceLimits(ctx);
  return {
    tasks: cap.tasks - (used?.tasks ?? 0) - (held?.tasks ?? 0),
    images: cap.images - (used?.images ?? 0) - (held?.images ?? 0),
    renders: cap.renders - (used?.renders ?? 0) - (held?.renders ?? 0),
    credits: cap.credits - (used?.credits ?? 0) - (held?.credits ?? 0),
  };
}
function checkResources(need: AgentResources, free: AgentResources) {
  for (const key of Object.keys(need) as (keyof AgentResources)[]) {
    if (need[key] > 0 && need[key] > free[key])
      throw conflict(
        'Insufficient daily ' + key + ': need ' + need[key] + ', available ' + Math.max(0, free[key]) + '.',
        undefined,
        'AGENT_RESOURCE_LIMIT',
      );
  }
}
export async function reserveAgentRun(ctx: Ctx, runId: string, config: AgentConfig) {
  const need = plannedResources(config);
  checkResources(need, await resourceHeadroom(ctx));
  await ctx.db.execute(sql`
    insert into agent_run_budgets(run_id,org_id,local_day,planned,tasks_left,images_left,renders_left,credits_left)
    values(${runId},${ctx.orgId},${day},${JSON.stringify(need)}::jsonb,${need.tasks},${need.images},${need.renders},${need.credits})
  `);
}
/** Carry forward only unused reservations; already admitted work is not replayed or refunded. */
export async function renewAgentReservation(ctx: Ctx, runId: string) {
  const [held] = rows<AgentResources & { today: boolean }>(
    await ctx.db.execute(sql`
    select tasks_left as tasks,images_left as images,renders_left as renders,credits_left as credits,
      local_day=${day} as today from agent_run_budgets where run_id=${runId} and org_id=${ctx.orgId} for update`),
  );
  if (!held || held.today) return;
  checkResources(
    { tasks: held.tasks, images: held.images, renders: held.renders, credits: held.credits },
    await resourceHeadroom(ctx),
  );
  await ctx.db.execute(sql`update agent_run_budgets set local_day=${day}
    where run_id=${runId} and org_id=${ctx.orgId}`);
}
/**
 * Owner retries beyond prepaid slots reserve one additional attempt from workspace capacity.
 * Call inside the org-locked retry transaction; never borrow future stages' reservations.
 */
export async function reserveOwnerRetry(ctx: Ctx, runId: string, image: boolean) {
  const cost = { tasks: 1, images: image ? 1 : 0, renders: 0, credits: 0 };
  checkResources(cost, await resourceHeadroom(ctx));
  const changed = rows(
    await ctx.db.execute(sql`
    update agent_run_budgets set tasks_left=tasks_left+1,images_left=images_left+${cost.images},
      planned=jsonb_set(jsonb_set(planned,'{tasks}',to_jsonb(coalesce((planned->>'tasks')::int,0)+1)),
        '{images}',to_jsonb(coalesce((planned->>'images')::int,0)+${cost.images}::int))
    where run_id=${runId} and org_id=${ctx.orgId} and local_day=${day} returning run_id
  `),
  );
  if (!changed.length) throw conflict('Active resource reservation unavailable for this run.');
}
/** Converts this run's held capacity into one actual admission in the same transaction. */
export async function spendAgentReservation(
  ctx: Ctx,
  runId: string | undefined,
  cost: Partial<AgentResources>,
) {
  const need = { ...zero, ...cost };
  if (runId) {
    const [held] = rows<AgentResources & { today: boolean }>(
      await ctx.db.execute(sql`
      select tasks_left as tasks,images_left as images,renders_left as renders,credits_left as credits,
        local_day=${day} as today from agent_run_budgets where run_id=${runId} and org_id=${ctx.orgId} for update
    `),
    );
    if (held) {
      if (!held.today)
        throw conflict('The daily resource reservation has expired. Stop this run before starting another.');
      checkResources(need, held);
      await ctx.db.execute(sql`
        update agent_run_budgets set tasks_left=tasks_left-${need.tasks},images_left=images_left-${need.images},
          renders_left=renders_left-${need.renders},credits_left=credits_left-${need.credits}
        where run_id=${runId} and org_id=${ctx.orgId}
      `);
    }
  }
  // Existing/manual tasks may not consume capacity held for another run. Recheck after debit.
  checkResources(need, await resourceHeadroom(ctx));
}
export async function releaseAgentReservation(db: Executor, runId: string) {
  await db.execute(
    sql`update agent_run_budgets set tasks_left=0,images_left=0,renders_left=0,credits_left=0 where run_id=${runId}`,
  );
}
const fingerprint = sql`md5(concat_ws('|',f.size::text,coalesce(f.mtime::text,''),coalesce(f.full_hash,''),coalesce(f.media_object_id::text,'')))`;
const creatorLink = (brandId: string) => sql`exists (
  select 1 from asset_file_links l join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id
  join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id
  where l.file_instance_id=f.id and l.org_id=f.org_id and a.brand_id=${brandId} and not a.is_archived
)`;
export async function approveAgentAsset(ctx: Ctx, brandId: string, fileId: string, description: string) {
  const [file] = rows<{ fingerprint: string }>(
    await ctx.db.execute(sql`
    select ${fingerprint} as fingerprint from file_instances f
    where f.id=${fileId} and f.org_id=${ctx.orgId} and f.file_type='IMAGE'
      and f.availability='AVAILABLE' and f.archived_at is null and f.size>0 and ${creatorLink(brandId)}
      and exists(select 1 from brands b where b.id=${brandId} and b.org_id=f.org_id and b.active and b.deleted_at is null)
  `),
  );
  if (!file) throw notFound('Available creator-owned image');
  await ctx.db.execute(sql`
    insert into agent_approved_assets(org_id,brand_id,file_id,description,fingerprint,approved_by)
    values(${ctx.orgId},${brandId},${fileId},${description},${file.fingerprint},${ctx.userId})
    on conflict(org_id,brand_id,file_id) do update set description=excluded.description,
      fingerprint=excluded.fingerprint,approved_by=excluded.approved_by,approved_at=now()
  `);
}
export type ApprovedAsset = { fileId: string; description: string };
export async function approvedAgentAssets(ctx: Ctx, brandId: string): Promise<ApprovedAsset[]> {
  return rows<ApprovedAsset>(
    await ctx.db.execute(sql`
    select a.file_id as "fileId",a.description from agent_approved_assets a
    join file_instances f on f.id=a.file_id and f.org_id=a.org_id
    where a.org_id=${ctx.orgId} and a.brand_id=${brandId} and f.file_type='IMAGE'
      and f.availability='AVAILABLE' and f.archived_at is null and f.size>0
      and a.fingerprint=${fingerprint} and ${creatorLink(brandId)}
    order by a.approved_at desc,a.file_id limit 40
  `),
  );
}
export async function isApprovedAgentAsset(ctx: Ctx, brandId: string, fileId: string) {
  return (await approvedAgentAssets(ctx, brandId)).some((a) => a.fileId === fileId);
}
export async function isRunImage(ctx: Ctx, runId: string, projectId: string, fileId: string) {
  return (
    rows(
      await ctx.db.execute(sql`
    select t.id from agent_tasks t join file_instances f on f.id=${fileId} and f.org_id=t.org_id
    where t.agent_run_id=${runId} and t.org_id=${ctx.orgId} and t.project_id=${projectId}
      and t.task_type='IMAGE_GENERATION' and t.state='COMPLETED' and t.result->>'fileId'=f.id::text
      and f.availability='AVAILABLE' and f.archived_at is null and f.file_type='IMAGE'
  `),
    ).length > 0
  );
}
export async function capabilityEvidence(
  db: Executor,
  taskId: string,
  capability: string,
  status: 'VERIFIED' | 'UNAVAILABLE',
) {
  await db.execute(sql`
    insert into agent_capability_evidence(subscription_id,capability,task_id,status)
    select subscription_id,${capability},id,${status} from agent_tasks where id=${taskId}
    on conflict(subscription_id,capability) do update set task_id=excluded.task_id,status=excluded.status,observed_at=now()
  `);
}
export function requiredAgentCapabilities(c: AgentConfig): string[] {
  const stages = workflowStages(c);
  const required: string[] = stages.filter(
    (s) => !['RENDER', 'THUMBNAIL', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'].includes(s),
  );
  if (stages.includes('RENDER')) required.push('REFERENCE_IMAGES');
  if (c.assetQuality) required.push('IMAGE_REVIEW');
  return [...new Set(required)];
}
export async function missingAgentCapabilities(ctx: Ctx, c: AgentConfig) {
  const verified = rows<{ capability: string }>(
    await ctx.db.execute(sql`
    select e.capability from agent_capability_evidence e join mcp_agent_subscriptions s on s.id=e.subscription_id
    where s.id=${c.subscriptionId} and s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId}
      and s.revoked_at is null and s.expires_at>now() and e.status='VERIFIED'
      and e.observed_at>=now()-interval '7 days'
  `),
  );
  return requiredAgentCapabilities(c).filter((c) => !verified.some((v) => v.capability === c));
}

export async function imageFingerprint(db: Executor, orgId: string, fileId: string) {
  const [file] = rows<{ fingerprint: string }>(
    await db.execute(sql`
    select ${fingerprint} as fingerprint from file_instances f
    where f.id=${fileId} and f.org_id=${orgId} and f.file_type='IMAGE'
      and f.availability='AVAILABLE' and f.archived_at is null and f.size>0
  `),
  );
  if (!file) throw notFound('Available image');
  return file.fingerprint;
}

/** A scanner may refresh mtime or media_object_id after a scene review. In that
 * case only the original completed, scoped upload's SHA-256 can prove the
 * current file still contains the exact bytes that were reviewed. */
export async function reviewedSceneUploadUnchanged(
  db: Executor,
  orgId: string,
  runId: string,
  reviewTaskId: string,
  fileId: string,
) {
  const [proof] = rows<{ id: string }>(
    await db.execute(sql`
      select f.id from agent_tasks review
      join agent_tasks generated on generated.agent_run_id=review.agent_run_id
        and generated.org_id=review.org_id and generated.owner_id=review.owner_id
        and generated.project_id=review.project_id
        and generated.state='COMPLETED' and generated.result->>'fileId'=review.result->>'fileId'
        and generated.created_at<=review.created_at
      join ai_gateway_requests q on q.id=generated.upload_request_id and q.org_id=generated.org_id
        and q.mode='hosted' and q.status='COMPLETED' and q.operation='media.prepareImageUpload'
        and q.result->>'uploadState'='COMPLETE' and q.policy_authorized
        and q.input->>'projectId'=generated.project_id::text
        and q.result->'output'->>'projectId'=generated.project_id::text
        and q.result->'output'->>'fileId'=generated.result->>'fileId'
        and q.result->'output'->>'sha256'=q.input->>'sha256'
      join file_instances f on f.id=${fileId} and f.org_id=review.org_id
        and f.id::text=review.result->>'fileId' and f.file_type='IMAGE'
        and f.availability='AVAILABLE' and f.archived_at is null and f.size>0
        and lower(f.hash_alg)='sha256' and f.full_hash=q.result->'output'->>'sha256'
        and f.size::text=q.input->>'size'
      where review.id=${reviewTaskId} and review.agent_run_id=${runId}
        and review.org_id=${orgId} and review.state='COMPLETED'
        and review.reviewed_image_fingerprint is not null
      limit 1
    `),
  );
  return Boolean(proof);
}

/** Telegram's extracted style frame was uploaded by this exact input. Its
 * original upload audit hash is stable while scanner mtime and object IDs are
 * not. A changed file or absent scanner SHA must fail closed. */
export async function verifiedTelegramStyleFingerprint(
  db: Executor,
  orgId: string,
  inputId: string,
  fileId: string,
): Promise<string | null> {
  const [proof] = rows<{ hash: string }>(
    await db.execute(sql`
      select lower(f.full_hash) as hash from telegram_workflow_inputs i
      join file_instances f on f.id=i.source_image_id and f.org_id=i.org_id
      join audit_events a on a.org_id=i.org_id and a.action='ai_gateway.media.upload'
        and a.object_type='file_instance' and a.object_id=f.id::text
        and a.after->>'requestId'=i.id::text
        and a.after->>'brandId'=i.brand_id::text
        and a.after->>'sha256'=lower(f.full_hash)
        and a.after->>'size'=f.size::text
      where i.id=${inputId} and i.org_id=${orgId} and i.source_image_id=${fileId}
        and i.media_kind='VIDEO'
        and f.file_type='IMAGE' and f.availability='AVAILABLE' and f.archived_at is null
        and f.size>0 and lower(f.hash_alg)='sha256'
        and f.full_hash ~* '^[a-f0-9]{64}$'
      limit 1
    `),
  );
  return proof ? 'sha256:' + proof.hash : null;
}

/** Content hashes survive scanner metadata refreshes. Older records retain the
 * legacy fingerprint until a verified content hash is available. */
export async function referenceFingerprint(db: Executor, orgId: string, fileId: string) {
  const [file] = rows<{ fullHash: string | null; hashAlg: string | null }>(
    await db.execute(sql`select f.full_hash as "fullHash",f.hash_alg as "hashAlg"
      from file_instances f where f.id=${fileId} and f.org_id=${orgId}
      and f.file_type='IMAGE' and f.availability='AVAILABLE' and f.archived_at is null and f.size>0`),
  );
  if (!file) throw notFound('Available image');
  return (
    contentReferenceFingerprint(file.fullHash, file.hashAlg) ?? (await imageFingerprint(db, orgId, fileId))
  );
}

/** Existing snapshots use the original metadata fingerprint. Never silently
 * upgrade a mismatching legacy snapshot to the current file. */
export async function matchesReferenceFingerprint(
  db: Executor,
  orgId: string,
  fileId: string,
  expected: string,
) {
  const current = expected.startsWith('sha256:')
    ? await referenceFingerprint(db, orgId, fileId)
    : await imageFingerprint(db, orgId, fileId);
  return expected === current;
}

export async function agentAssetLibrary(ctx: Ctx, brandId: string, search: string) {
  // Parameterized case-insensitive substring search; no arbitrary paths or raw SQL.
  return rows<{ fileId: string; fileName: string; size: number }>(
    await ctx.db.execute(sql`
    select f.id as "fileId",f.file_name as "fileName",f.size::float8 as size
    from file_instances f where f.org_id=${ctx.orgId} and f.file_type='IMAGE'
      and f.availability='AVAILABLE' and f.archived_at is null and f.size>0 and ${creatorLink(brandId)}
      and (position(lower(${search}) in lower(f.file_name))>0 or exists (
        select 1 from asset_file_links l join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id
        join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id
        where l.file_instance_id=f.id and l.org_id=f.org_id and a.brand_id=${brandId} and not a.is_archived
          and position(lower(${search}) in lower(a.title||' '||coalesce(a.description,'')))>0
      ))
    order by f.updated_at desc,f.id limit 100
  `),
  );
}
