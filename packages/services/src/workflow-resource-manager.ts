import { sql } from '@creatoros/db';
import { z } from 'zod';
import { readWorkerQueue, listWorkerLoras } from './comfy';
import { machineMonitor, matchMachine } from './machine-monitor';
import {
  effectiveAgentResourceLimits,
  resourceHeadroom,
  workflowDailyLimitCeilings,
  workflowDailyLimitsSchema,
} from './agent-p0';
import { badRequest, notFound, type Ctx } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const gpuPolicyInput = z
  .object({
    priority: z.number().int().min(1).max(100),
    h3MaxSeconds: z.number().int().min(1).max(30).nullable(),
    ltxEnabled: z.boolean(),
  })
  .strict();
type Policy = z.infer<typeof gpuPolicyInput>;
export type WorkerCapacity = Policy & {
  id: string;
  name: string;
  enabled: boolean;
  online: boolean;
  busy: boolean;
  queued: number;
};
export function workflowWorkerPriority(
  a: Pick<WorkerCapacity, 'name' | 'priority' | 'id'>,
  b: Pick<WorkerCapacity, 'name' | 'priority' | 'id'>,
) {
  // Prefer an explicitly labelled RTX 3090; use owner policy for all other workers.
  return (
    Number(/\b3090\b/.test(b.name)) - Number(/\b3090\b/.test(a.name)) ||
    a.priority - b.priority ||
    a.id.localeCompare(b.id)
  );
}
export function rankWorkflowWorkers<T extends WorkerCapacity>(
  workers: T[],
  workflow: string,
  duration: number,
) {
  return workers
    .filter(
      (w) =>
        w.enabled &&
        w.online &&
        !w.busy &&
        w.queued === 0 &&
        (workflow === 'H3_SHORT'
          ? w.h3MaxSeconds !== null && duration <= w.h3MaxSeconds
          : workflow === 'LTX_SHORT' && w.ltxEnabled),
    )
    .sort(workflowWorkerPriority);
}
export async function listWorkflowWorkers(ctx: Ctx) {
  return rows<Omit<WorkerCapacity, 'online'> & { configured: boolean; baseUrl: string; role: string }>(
    await ctx.db.execute(sql`
    select w.id,w.label as name,w.base_url as "baseUrl",w.enabled,w.role,
      p.worker_id is not null as configured,coalesce(p.priority,case when w.role='primary' then 1 else 2 end)::int as priority,
      p.h3_max_seconds as "h3MaxSeconds",coalesce(p.ltx_enabled,false) as "ltxEnabled",
      exists(select 1 from generation_jobs j where j.org_id=w.org_id and j.settings->>'workerId'=w.id::text and j.status='RUNNING')
        or exists(select 1 from local_image_jobs j where j.org_id=w.org_id and j.worker_id=w.id and j.state in ('SUBMITTING','RENDERING')) as busy,
      ((select count(*) from generation_jobs j where j.org_id=w.org_id and j.settings->>'workerId'=w.id::text and j.status='QUEUED')
       +(select count(*) from local_image_jobs j where j.org_id=w.org_id and j.worker_id=w.id and j.state='QUEUED')
       +(select count(*) from production_plans p where p.org_id=w.org_id and p.payload->'form'->>'workerId'=w.id::text and p.state in ('PREPARING','WAIT_IMAGES','QUEUE_VIDEO','REGENERATE')))::int as queued
    from gpu_workers w left join workflow_gpu_policies p on p.worker_id=w.id and p.org_id=w.org_id
    where w.org_id=${ctx.orgId} order by coalesce(p.priority,case when w.role='primary' then 1 else 2 end),w.label
  `),
  );
}
export async function saveWorkflowWorkerPolicy(ctx: Ctx, id: string, raw: Policy) {
  const p = gpuPolicyInput.parse(raw);
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    if (
      !rows(
        await tx.execute(sql`select id from gpu_workers where id=${id} and org_id=${ctx.orgId} for update`),
      ).length
    )
      throw notFound('GPU worker');
    await tx.execute(sql`insert into workflow_gpu_policies(worker_id,org_id,priority,h3_max_seconds,ltx_enabled)
      values(${id},${ctx.orgId},${p.priority},${p.h3MaxSeconds},${p.ltxEnabled})
      on conflict(worker_id) do update set priority=excluded.priority,h3_max_seconds=excluded.h3_max_seconds,ltx_enabled=excluded.ltx_enabled,updated_at=now()`);
    return { id, ...p };
  });
}
/** Caller holds organization lock. Existing H3/LTX dispatcher obtains a worker lock
 * before any upload, also checks outside ComfyUI jobs. Do not infer compatibility from GPU label. */
export async function validateWorkflowWorkerPolicy(
  ctx: Ctx,
  workflow: string,
  duration: number,
  mode: 'AUTO' | 'PINNED',
  id: string | null,
) {
  const workers = await listWorkflowWorkers(ctx);
  const compatible = (w: Omit<WorkerCapacity, 'online'>) =>
    w.enabled &&
    (workflow === 'H3_SHORT'
      ? w.h3MaxSeconds !== null && duration <= w.h3MaxSeconds
      : workflow === 'LTX_SHORT' && w.ltxEnabled);
  if (mode === 'AUTO' && !workers.some((w) => w.configured && compatible(w)))
    throw badRequest('Configure a compatible GPU worker before enabling automatic assignment.');
  if (mode === 'PINNED') {
    const w = workers.find((w) => w.id === id);
    if (!w?.enabled) throw notFound('Enabled GPU worker');
    if (w.configured && !compatible(w))
      throw badRequest('The pinned worker is incompatible with this generation type or duration.');
  }
}
/** Draft creation never depends on capacity. Check the current policy just before a new render. */
export async function workflowWorkerCompatible(
  ctx: Ctx,
  workflow: string,
  duration: number,
  id: string | null,
) {
  const w = (await listWorkflowWorkers(ctx)).find((worker) => worker.id === id);
  if (!w?.enabled) return false;
  // Preserve explicitly pinned legacy workers without a policy; Auto always needs an approved policy.
  return (
    !w.configured ||
    (workflow === 'H3_SHORT'
      ? w.h3MaxSeconds !== null && duration <= w.h3MaxSeconds
      : workflow === 'LTX_SHORT' && w.ltxEnabled)
  );
}
export async function selectWorkflowWorker(
  ctx: Ctx,
  workflow: string,
  duration: number,
  loraName?: string,
  windowsOnly = false,
) {
  const workers = await listWorkflowWorkers(ctx);
  const devices = windowsOnly
    ? rows<Parameters<typeof matchMachine>[1][number]>(
        await ctx.db.execute(
          sql`select id,display_name as name,hostname,os,state,last_seen_at as "seenAt",tailscale_hint as tailscale,listen_urls as urls,load as cpu,null as scanning from devices where org_id=${ctx.orgId} and state<>'REVOKED' and revoked_at is null`,
        ),
      )
    : [];
  const compatible = workers.filter(
    (w) =>
      (!windowsOnly || matchMachine(w.baseUrl, devices)?.os?.toLowerCase() === 'windows') &&
      w.configured &&
      w.enabled &&
      (workflow === 'H3_SHORT'
        ? w.h3MaxSeconds !== null && duration <= w.h3MaxSeconds
        : workflow === 'LTX_SHORT' && w.ltxEnabled),
  );
  if (!compatible.length) return null;
  // The historical model inventory check is not a live connectivity signal.
  // Only a fresh, valid ComfyUI queue response admits a worker; the dispatcher
  // still locks the worker and checks again before submitting any work.
  const candidates = rankWorkflowWorkers(
    compatible.map((w) => ({ ...w, online: true })),
    workflow,
    duration,
  );
  for (const worker of candidates) {
    if ((await readWorkerQueue(worker.baseUrl)) !== 'free') continue;
    if (workflow === 'LTX_SHORT' && loraName) {
      const inventory = await listWorkerLoras(ctx, worker.id).catch(() => null);
      if (!inventory?.loras.includes(loraName)) continue;
    }
    return worker.id;
  }
  return null;
}
/** Pinned and recovered render runs use the same live queue as automatic allocation.
 * A busy but reachable worker may accept a persisted job; dispatch remains serialized. */
export async function workflowWorkerReachable(ctx: Ctx, id: string | null) {
  const worker = (await listWorkflowWorkers(ctx)).find((w) => w.id === id && w.enabled);
  return !!worker && (await readWorkerQueue(worker.baseUrl)) !== 'offline';
}
export async function workflowQueue(ctx: Ctx) {
  const [stored, monitor] = await Promise.all([listWorkflowWorkers(ctx), machineMonitor(ctx)]);
  const workers = stored.map((w) => {
    const machine = monitor.machines.find((m) => m.id === w.id);
    return {
      id: w.id,
      name: w.name,
      role: w.role,
      enabled: w.enabled,
      online: !!machine?.counts,
      busy: w.busy || !!(machine?.counts && machine.counts.running + machine.counts.pending > 0),
      queued: w.queued,
      configured: w.configured,
      priority: w.priority,
      h3MaxSeconds: w.h3MaxSeconds,
      ltxEnabled: w.ltxEnabled,
      maxConcurrentGpuJobs: 1 as const,
    };
  });
  const nodes = rows(
    await ctx.db
      .execute(sql`select n.run_id as "runId",n.video_index as "videoIndex",n.node_id as "nodeId",n.capability,n.state,n.detail,n.started_at as "startedAt",n.finished_at as "finishedAt",n.output
    from workflow_node_runs n join agent_runs r on r.id=n.run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId}
    order by n.updated_at desc limit 200`),
  );
  const gpuJobs = rows(
    await ctx.db
      .execute(sql`select j.id,j.provider,j.status,j.settings->>'workerId' as "workerId",p.title,j.created_at as "createdAt"
    from generation_jobs j left join creative_projects p on p.id=j.project_id and p.org_id=j.org_id
    where j.org_id=${ctx.orgId} and j.provider in ('comfyui-h3','comfyui-ltx','comfyui-qwen-tts','comfyui-voicestudio-tts') and j.status in ('QUEUED','RUNNING')
    order by j.created_at,j.id limit 100`),
  );
  const hosted = rows(
    await ctx.db
      .execute(sql`select id,task_type as "taskType",state,agent_run_id as "runId",stage_key as "stageKey"
    from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId} and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')
    order by created_at,id limit 100`),
  );
  const native = rows(
    await ctx.db.execute(
      sql`select n.id,n.run_id as "runId",n.node_id as "nodeId",n.kind,n.state,n.detail,n.created_at as "createdAt" from workflow_native_jobs n join agent_runs r on r.id=n.run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by n.created_at desc limit 100`,
    ),
  );
  const queuedRuns = rows(
    await ctx.db.execute(sql`select r.id,d.name,r.detail
    from agent_runs r join agent_definitions d on d.id=r.agent_id
    where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and r.state='QUEUED' order by r.created_at limit 100`),
  );
  return {
    workers,
    monitor,
    nodes,
    gpuJobs,
    hosted,
    native,
    queuedRuns,
    settings: await workflowResourceSettings(ctx),
    dailyLimits: await effectiveAgentResourceLimits(ctx),
    dailyCeilings: workflowDailyLimitCeilings(ctx),
    headroom: await resourceHeadroom(ctx),
  };
}

export const workflowResourceSettingsInput = z
  .object({
    mcpConcurrency: z.number().int().min(1).max(16),
    nativeConcurrency: z.number().int().min(1).max(8),
    h3SegmentSeconds: z.number().int().min(4).max(9).optional(),
    paused: z.boolean(),
    dailyLimits: workflowDailyLimitsSchema.optional(),
  })
  .strict();
export async function workflowResourceSettings(ctx: Ctx) {
  const [v] = rows<z.infer<typeof workflowResourceSettingsInput>>(
    await ctx.db.execute(
      sql`select mcp_concurrency as "mcpConcurrency",native_concurrency as "nativeConcurrency",h3_segment_seconds as "h3SegmentSeconds",paused from workflow_resource_settings where org_id=${ctx.orgId}`,
    ),
  );
  const cap = ctx.env.processEnv.AI_GATEWAY_AGENT_ACTIVE_TASK_LIMIT;
  if (cap !== undefined && cap !== '' && (!/^\d+$/.test(cap) || !Number.isSafeInteger(Number(cap))))
    throw badRequest('Invalid administrator MCP capacity.');
  const fallback = cap && /^\d+$/.test(cap) ? Math.min(16, Number(cap)) : 2;
  return {
    ...(v ?? { mcpConcurrency: fallback, nativeConcurrency: 2, paused: false }),
    mcpConcurrency: Math.min(v?.mcpConcurrency ?? fallback, cap && /^\d+$/.test(cap) ? Number(cap) : 16),
    h3SegmentSeconds: v?.h3SegmentSeconds ?? 8,
  };
}
export async function saveWorkflowResourceSettings(
  ctx: Ctx,
  raw: z.infer<typeof workflowResourceSettingsInput>,
) {
  const v = workflowResourceSettingsInput.parse(raw);
  const cap = ctx.env.processEnv.AI_GATEWAY_AGENT_ACTIVE_TASK_LIMIT;
  if (cap && /^\d+$/.test(cap) && v.mcpConcurrency > Number(cap))
    throw badRequest('MCP capacity exceeds administrator environment ceiling.');
  if (v.dailyLimits) {
    const ceilings = workflowDailyLimitCeilings(ctx);
    for (const key of Object.keys(ceilings) as (keyof typeof ceilings)[])
      if (v.dailyLimits[key] > ceilings[key])
        throw badRequest('Daily ' + key + ' exceeds the administrator ceiling (' + ceilings[key] + ').');
  }
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    if (!v.paused)
      await tx.execute(
        sql`update agent_tasks set deadline_at=now()+interval '30 minutes',next_attempt_at=now() where org_id=${ctx.orgId} and state='QUEUED' and attempts=0 and exists(select 1 from workflow_resource_settings q where q.org_id=${ctx.orgId} and q.paused)`,
      );
    await tx.execute(sql`insert into workflow_resource_settings(org_id,mcp_concurrency,native_concurrency,paused,h3_segment_seconds,daily_limits)
      values(${ctx.orgId},${v.mcpConcurrency},${v.nativeConcurrency},${v.paused},coalesce(${v.h3SegmentSeconds ?? null},8),${v.dailyLimits ? JSON.stringify(v.dailyLimits) : null}::jsonb)
      on conflict(org_id) do update set mcp_concurrency=excluded.mcp_concurrency,native_concurrency=excluded.native_concurrency,paused=excluded.paused,h3_segment_seconds=coalesce(${v.h3SegmentSeconds ?? null},workflow_resource_settings.h3_segment_seconds),daily_limits=coalesce(excluded.daily_limits,workflow_resource_settings.daily_limits),updated_at=now()`);
  });
  return workflowResourceSettings(ctx);
}
