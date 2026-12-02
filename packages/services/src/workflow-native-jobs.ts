import { sql, type Db } from '@creatoros/db';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openQwenAudio } from './qwen';
import { importBinaryMedia } from './gateway-media';
import {
  extractReferenceAudio,
  ingestResearchReference,
  referenceAudioInput,
} from './workflow-reference-media';
import { workflowResourceSettings } from './workflow-resource-manager';
import { conflict, type Ctx, type ServiceEnv } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
const payloadSchema = z.union([
  z
    .object({
      kind: z.literal('REFERENCE_INGESTION'),
      videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
      requestId: z.uuid(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('AUDIO_PREPARATION'),
      source: referenceAudioInput,
      duration: z.number().min(3).max(30),
      requestId: z.uuid(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('AUDIO_PREPARATION'),
      ttsJobId: z.uuid(),
      duration: z.number().int().min(3).max(30),
      durationMode: z.enum(['FIXED', 'NARRATION']).optional(),
      requestId: z.uuid(),
    })
    .strict(),
]);
type Payload = z.infer<typeof payloadSchema>;
type Job = {
  id: string;
  runId: string;
  orgId: string;
  ownerId: string;
  brandId: string;
  projectId: string;
  payload: Payload;
  state: string;
  output: unknown;
  detail: string | null;
};
const exec = promisify(execFile);

export function narrationVideoDuration(seconds: number, target: number, mode?: 'FIXED' | 'NARRATION') {
  if (!Number.isFinite(seconds) || seconds <= 0) throw conflict('Cannot measure generated narration.');
  const duration = mode === 'NARRATION' ? Math.max(3, Math.ceil(seconds)) : target;
  if (duration > 30 || seconds > duration)
    throw conflict(
      'Narration is ' +
        seconds.toFixed(2) +
        ' seconds, longer than the supported ' +
        Math.min(duration, 30) +
        ' second video. Shorten the script; no speech was cut.',
    );
  return duration;
}

/** Do not cut speech to fit a fixed video duration. Pad a shorter clip with
 * silence; a longer recording requires an explicit owner correction. */
export async function indexWorkflowNarration(
  ctx: Ctx,
  j: Pick<Job, 'runId' | 'brandId' | 'projectId'>,
  p: { ttsJobId: string; duration: number; requestId: string; durationMode?: 'FIXED' | 'NARRATION' },
) {
  const [job] = rows<{ id: string }>(
    await ctx.db.execute(sql`select id from generation_jobs where id=${p.ttsJobId}
      and org_id=${ctx.orgId} and project_id=${j.projectId} and provider in ('comfyui-qwen-tts','comfyui-voicestudio-tts')
      and settings->>'narrationRunId'=${j.runId} and status='SUCCEEDED'`),
  );
  if (!job) throw conflict('Exact completed narration job is unavailable.');
  const rootId = ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID;
  if (!rootId || !z.uuid().safeParse(rootId).success) throw conflict('Configure the indexed upload root.');
  const audio = await openQwenAudio(ctx.db, ctx.env.attachmentsDir, ctx.orgId, job.id);
  if (!audio.bytes.length || audio.bytes.length > 80 * 1024 * 1024)
    throw conflict('Narration output exceeds the audio size limit.');
  const dir = await mkdtemp(join(tmpdir(), 'kk-narration-'));
  try {
    const input = join(dir, 'input.audio');
    const output = join(dir, 'narration.flac');
    await writeFile(input, audio.bytes, { mode: 0o600 });
    const probe = await exec(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_type:format=duration',
        '-of',
        'json',
        input,
      ],
      { timeout: 30000, maxBuffer: 65536 },
    );
    const info = JSON.parse(probe.stdout) as {
      streams?: { codec_type?: string }[];
      format?: { duration?: string };
    };
    const seconds = Number(info.format?.duration);
    if (
      !info.streams?.some((stream) => stream.codec_type === 'audio') ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      throw conflict('Cannot measure generated narration.');
    const duration = narrationVideoDuration(seconds, p.duration, p.durationMode);
    await exec(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        input,
        '-map',
        '0:a:0',
        '-vn',
        '-ac',
        '2',
        '-ar',
        '48000',
        '-af',
        'apad',
        '-t',
        String(duration),
        '-c:a',
        'flac',
        output,
      ],
      { timeout: 30000, maxBuffer: 65536 },
    );
    const imported = await importBinaryMedia(
      ctx,
      {
        rootId,
        brandId: j.brandId,
        projectId: j.projectId,
        fileName: 'original-narration.flac',
        mime: 'audio/flac',
      },
      p.requestId,
      'AUDIO',
      await readFile(output),
    );
    return { fileId: imported.fileId, durationSec: duration };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function nativeWorkflowResult(
  ctx: Ctx,
  runId: string,
  videoIndex: number,
  nodeId: string,
  raw: Payload,
) {
  const payload = payloadSchema.parse(raw);
  await ctx.db.execute(sql`insert into workflow_native_jobs(run_id,video_index,node_id,kind,payload)
    values(${runId},${videoIndex},${nodeId},${payload.kind},${JSON.stringify(payload)}::jsonb) on conflict do nothing`);
  const [job] = rows<{ state: string; output: unknown; detail: string | null; matches: boolean }>(
    await ctx.db.execute(sql`
    select state,output,detail,payload=${JSON.stringify(payload)}::jsonb as matches from workflow_native_jobs
    where run_id=${runId} and video_index=${videoIndex} and node_id=${nodeId}`),
  );
  if (!job?.matches) throw conflict('Native job input changed; inspect existing job.');
  if (job.state === 'BLOCKED' || job.state === 'CANCELLED')
    throw conflict(job.detail ?? 'Native job requires owner review.');
  return job.state === 'COMPLETED'
    ? z
        .object({
          fileId: z.uuid(),
          videoId: z.string().optional(),
          durationSec: z.number().int().min(3).max(30).optional(),
        })
        .parse(job.output)
    : null;
}
export async function runDueWorkflowNativeJobs(db: Db, env: ServiceEnv) {
  // An interrupted external write may have succeeded. Never auto-replay a stale claim.
  await db.execute(sql`update workflow_native_jobs set state='BLOCKED',detail='Uncertain native operation after interruption; inspect media before retrying.',finished_at=now(),updated_at=now()
    where state='RUNNING' and started_at<now()-interval '5 minutes'`);
  const candidates = rows<{ id: string; orgId: string; ownerId: string }>(
    await db.execute(sql`
    select n.id,r.org_id as "orgId",r.owner_id as "ownerId" from workflow_native_jobs n join agent_runs r on r.id=n.run_id
    where n.state='QUEUED' and r.state='ACTIVE' order by n.created_at,n.id limit 40`),
  );
  const claims: Job[] = [];
  for (const c of candidates) {
    const job = await db.transaction(async (tx) => {
      await tx.execute(sql`select id from organizations where id=${c.orgId} for update`);
      const ctx: Ctx = {
        db: tx,
        env,
        orgId: c.orgId,
        userId: c.ownerId,
        actor: { type: 'system' },
        now: () => new Date(),
      };
      const settings = await workflowResourceSettings(ctx);
      if (settings.paused) return null;
      const [count] = rows<{ n: number }>(
        await tx.execute(
          sql`select count(*)::int as n from workflow_native_jobs n join agent_runs r on r.id=n.run_id where r.org_id=${c.orgId} and n.state='RUNNING'`,
        ),
      );
      if ((count?.n ?? 0) >= settings.nativeConcurrency) return null;
      const [j] = rows<Job>(
        await tx.execute(sql`
        update workflow_native_jobs n set state='RUNNING',started_at=now(),updated_at=now()
        from agent_runs r,ai_gateway_connections g,mcp_agent_subscriptions s,organization_memberships m,users u
        where n.id=${c.id} and n.run_id=r.id and n.state='QUEUED' and not n.cancel_requested and r.state='ACTIVE'
          and r.org_id=${c.orgId} and r.owner_id=${c.ownerId} and r.project_id is not null
          and g.org_id=r.org_id and g.agent_exclusive and g.enabled and g.mode='hosted' and g.hosted_owner=r.owner_id
          and s.id=r.snapshot->'config'->>'subscriptionId' and s.org_id=r.org_id and s.owner_id=r.owner_id
          and s.revoked_at is null and s.expires_at>now() and s.credential_hash=g.hosted_hash
          and m.org_id=r.org_id and m.user_id=r.owner_id and m.role='OWNER' and m.status='ACTIVE' and u.id=m.user_id and u.status='ACTIVE'
        returning n.id,r.id as "runId",r.org_id as "orgId",r.owner_id as "ownerId",r.brand_id as "brandId",r.project_id as "projectId",n.payload,n.state,n.output,n.detail`),
      );
      return j ?? null;
    });
    if (job) claims.push(job);
  }
  await Promise.allSettled(
    claims.map(async (j) => {
      const ctx: Ctx = {
        db,
        env,
        orgId: j.orgId,
        userId: j.ownerId,
        actor: { type: 'system' },
        now: () => new Date(),
      };
      try {
        const p = payloadSchema.parse(j.payload);
        const output =
          p.kind === 'REFERENCE_INGESTION'
            ? await ingestResearchReference(ctx, j.brandId, j.projectId, p.videoId, p.requestId)
            : 'ttsJobId' in p
              ? await indexWorkflowNarration(ctx, j, p)
              : {
                  fileId: await extractReferenceAudio(
                    ctx,
                    j.brandId,
                    j.projectId,
                    p.source,
                    p.duration,
                    p.requestId,
                  ),
                };
        await db.execute(sql`update workflow_native_jobs set state=case when cancel_requested then 'CANCELLED' else 'COMPLETED' end,output=${JSON.stringify(output)}::jsonb,
        detail=case when cancel_requested then 'Operation finished after cancellation; retained media for inspection.' else 'Indexed output verified.' end,finished_at=now(),updated_at=now() where id=${j.id} and state='RUNNING'`);
      } catch (e) {
        const detail = e instanceof Error ? e.message.slice(0, 500) : 'Native operation failed.';
        await db.execute(
          sql`update workflow_native_jobs set state='BLOCKED',detail=${detail},finished_at=now(),updated_at=now() where id=${j.id} and state='RUNNING'`,
        );
      }
    }),
  );
  return claims.length;
}
