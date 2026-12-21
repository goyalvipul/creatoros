import { sql, type Db } from '@creatoros/db';
import { readWorkerQueue } from './comfy';
import { badRequest, conflict, notFound, type Ctx } from './types';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const GIB = 1024 ** 3;
type Worker = { id: string; orgId: string; baseUrl: string; enabled: boolean };
type Idle = { since: number; observed: number; attempted: number | null };
const idle = new Map<string, Idle>();

export function idleUnloadSeconds(value: string | undefined) {
  const n = Number(value ?? '60');
  return Number.isInteger(n) && (n === 0 || (n >= 30 && n <= 3600)) ? n : 60;
}

export function observeIdle(previous: Idle | undefined, now: number): Idle {
  // A long gap or an unavailable queue is not evidence of continuous idleness.
  if (!previous || now - previous.observed > 60_000 || now < previous.observed)
    return { since: now, observed: now, attempted: null };
  return { ...previous, observed: now };
}

async function usedVram(baseUrl: string): Promise<number | null> {
  try {
    const res = await fetch(new URL('/system_stats', baseUrl), {
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { devices?: { vram_total?: number; vram_free?: number }[] };
    // A ComfyUI instance must identify its device unambiguously.
    if (!Array.isArray(body.devices) || body.devices.length !== 1) return null;
    const { vram_total: total, vram_free: free } = body.devices[0] ?? {};
    return typeof total === 'number' &&
      typeof free === 'number' &&
      Number.isFinite(total) &&
      Number.isFinite(free) &&
      total > 0 &&
      free >= 0 &&
      free <= total
      ? total - free
      : null;
  } catch {
    return null;
  }
}

async function releaseLocked(db: Db, workerId: string, orgId: string, delay: number | null, now: number) {
  return db.transaction(async (tx) => {
    const worker = rows<Worker>(
      await tx.execute(sql`
      select id,org_id as "orgId",base_url as "baseUrl",enabled from gpu_workers
      where id=${workerId} and org_id=${orgId} for update
    `),
    )[0];
    if (!worker?.enabled) {
      idle.delete(workerId);
      return { state: 'disabled' as const };
    }
    // Same row lock as native H3/LTX, local-image and VoiceStudio admission.
    const busy =
      rows(
        await tx.execute(sql`
      select 1 from generation_jobs where org_id=${orgId} and status in ('QUEUED','RUNNING')
        and (settings->>'workerId'=${workerId} or (settings->>'workerId' is null and provider like 'comfyui-%'))
      union all select 1 from local_image_jobs where org_id=${orgId} and worker_id=${workerId}
        and state in ('QUEUED','SUBMITTING','RENDERING')
      union all select 1 from production_plans where org_id=${orgId} and payload->'form'->>'workerId'=${workerId}
        and state in ('PREPARING','WAIT_IMAGES','QUEUE_VIDEO','REGENERATE')
      limit 1
    `),
      ).length > 0;
    if (busy || (await readWorkerQueue(worker.baseUrl)) !== 'free') {
      idle.delete(workerId);
      return { state: 'not-idle' as const };
    }
    const sample = observeIdle(idle.get(workerId), now);
    idle.set(workerId, sample);
    if (
      delay !== null &&
      (now - sample.since < delay * 1000 || (sample.attempted !== null && now - sample.attempted < 300_000))
    )
      return { state: 'waiting' as const };
    if (delay !== null) {
      const cutoff = new Date(now - delay * 1000).toISOString();
      // A quick job may finish between observations. Keep its model warm for the full grace period.
      const recent = rows(
        await tx.execute(sql`
        select 1 from generation_jobs where org_id=${orgId} and settings->>'workerId'=${workerId}
          and finished_at > ${cutoff}::timestamptz
        union all select 1 from local_image_jobs where org_id=${orgId} and worker_id=${workerId}
          and updated_at > ${cutoff}::timestamptz
        limit 1
      `),
      ).length;
      if (recent) return { state: 'waiting' as const };
    }
    const before = await usedVram(worker.baseUrl);
    if (delay !== null && (before === null || before < 2 * GIB)) return { state: 'low-or-unknown' as const };
    if ((await readWorkerQueue(worker.baseUrl)) !== 'free') {
      idle.delete(workerId);
      return { state: 'not-idle' as const };
    }
    // ComfyUI handles these flags between prompts. Never interrupt or restart the service.
    sample.attempted = now;
    const res = await fetch(new URL('/free', worker.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!res.ok) throw badRequest('ComfyUI rejected the memory release request.');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const after = await usedVram(worker.baseUrl);
    return {
      state: 'requested' as const,
      beforeBytes: before,
      afterBytes: after,
      releasedBytes: before !== null && after !== null ? Math.max(0, before - after) : null,
    };
  });
}

export async function freeIdleComfyMemory(ctx: Ctx, workerId: string) {
  const result = await releaseLocked(ctx.db, workerId, ctx.orgId, null, Date.now());
  if (result.state === 'disabled') throw notFound('Enabled GPU worker');
  if (result.state !== 'requested')
    throw conflict('Memory release requires an empty, reachable queue and no reserved work.');
  return result;
}

export async function sweepIdleComfyMemory(db: Db, seconds: number, now = Date.now()) {
  if (!seconds) return [];
  const workers = rows<Worker>(
    await db.execute(sql`
    select id,org_id as "orgId",base_url as "baseUrl",enabled from gpu_workers where enabled
  `),
  );
  const enabled = new Set(workers.map((w) => w.id));
  for (const id of idle.keys()) if (!enabled.has(id)) idle.delete(id);
  return Promise.all(
    workers.map(async (w) => {
      try {
        return { workerId: w.id, ...(await releaseLocked(db, w.id, w.orgId, seconds, now)) };
      } catch {
        return { workerId: w.id, state: 'failed' as const };
      }
    }),
  );
}
