import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { generationJobs, generationOutputs, projectAttachments, sql, type Db } from '@creatoros/db';
import { z } from 'zod';
import { audit } from './audit';
import { readWorkerQueue } from './comfy';
import type { AuthedAgent } from './devices';
import { matchMachine } from './machine-monitor';
import { notifyGenerationReady } from './notifications';
import { badRequest, conflict, forbidden, notFound, type Ctx, type ServiceEnv } from './types';

export const VOICESTUDIO_PROVIDER = 'comfyui-voicestudio-tts';
export const VOICESTUDIO_ENGINE = 'voxcpm2';
export const VOICESTUDIO_MIN_FREE_MIB = 8192;
export const VOICESTUDIO_MAX_AUDIO_BYTES = 16 * 1024 * 1024;
export const VOICESTUDIO_NOISE_REDUCTION = 'gentle-v1';
const VOICESTUDIO_NOISE_FILTER = 'highpass=f=80,afftdn=nr=8:nf=-45:tn=1';
const exec = promisify(execFile);
const maxBase64 = Math.ceil(VOICESTUDIO_MAX_AUDIO_BYTES / 3) * 4;
export const VOICESTUDIO_RESULT_BODY_LIMIT = maxBase64 + 8192;
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const mib = z
  .number()
  .int()
  .min(0)
  .max(1024 * 1024);

export const voiceStudioProfileSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
    name: z.string().min(1).max(200),
    kind: z.enum(['design', 'clone']),
    locked: z.boolean(),
    revision,
  })
  .strict();

export const voiceStudioInput = z
  .object({
    requestId: z.uuid(),
    workerId: z.uuid(),
    projectId: z.uuid().nullable().default(null),
    brandId: z.uuid().nullable().default(null),
    mode: z.enum(['saved', 'design']).optional(),
    profileId: voiceStudioProfileSchema.shape.id.optional(),
    profileRevision: revision.optional(),
    voiceDescription: z.string().trim().min(1).optional(),
    text: z.string().trim().min(1).max(4000),
    speed: z.number().min(0.75).max(1.25).default(1),
    rightsConfirmed: z.literal(true),
  })
  .strict()
  .superRefine((p, ctx) => {
    const valid = p.mode === 'design'
      ? !!p.voiceDescription && !p.profileId && !p.profileRevision && !p.brandId && !p.projectId
      : !!p.profileId && !!p.profileRevision && p.voiceDescription === undefined;
    if (!valid) ctx.addIssue({ code: 'custom', message: 'Choose a saved profile or standalone voice design, not both.' });
  });
type VoiceStudioInput = z.infer<typeof voiceStudioInput>;

export const voiceStudioPollInput = z
  .object({
    operation: z.literal('voicestudio.poll'),
    available: z.boolean(),
    blocked: z.boolean(),
    resident: z.boolean(),
    freeMiB: mib.nullable(),
    profiles: z.array(voiceStudioProfileSchema).max(500),
    voiceDesign: z.boolean().optional(),
    designProtocol: z.number().int().nonnegative().optional(),
    designStatus: z.enum(['compatible', 'schema_unavailable', 'speech_route_missing', 'description_missing', 'discovery_failed']).optional(),
    voiceStudioVersion: z.string().max(100).optional(),
  })
  .strict();

export const voiceStudioResultInput = z
  .object({
    operation: z.literal('voicestudio.result'),
    id: z.uuid(),
    claimToken: z.uuid(),
    outcome: z.enum(['completed', 'not_started', 'clean_failure', 'blocked']),
    beforeMiB: mib.optional(),
    afterMiB: mib.optional(),
    unloaded: z.boolean().default(false),
    base64: z.string().max(maxBase64).optional(),
    error: z.string().max(500).optional(),
  })
  .strict();

type Poll = z.infer<typeof voiceStudioPollInput>;
type Result = z.infer<typeof voiceStudioResultInput>;
type Device = Parameters<typeof matchMachine>[1][number] & { voiceStudio: Record<string, unknown>; agentVersion: string | null };
type Worker = { id: string; baseUrl: string; enabled: boolean; label?: string };

async function devicesForOrg(db: Db, orgId: string) {
  return rows<Device>(
    await db.execute(sql`select id,display_name as name,hostname,os,state,
    last_seen_at as "seenAt",agent_version as "agentVersion",tailscale_hint as tailscale,listen_urls as urls,
    load as cpu, null as scanning,voice_studio as "voiceStudio"
    from devices where org_id=${orgId} and state<>'REVOKED' and revoked_at is null`),
  );
}

export function voiceDesignSupported(report: Pick<Poll, 'voiceDesign' | 'designProtocol' | 'designStatus'>) {
  return report.designProtocol === 2 && report.voiceDesign === true && report.designStatus === 'compatible';
}

export function voiceDesignReason(report: Pick<Poll, 'voiceDesign' | 'designProtocol' | 'designStatus'>) {
  if (report.designProtocol !== 2)
    return 'Scanner agent does not report the corrected voice-design protocol. Update the Windows scanner agent.';
  if (voiceDesignSupported(report)) return null;
  switch (report.designStatus) {
    case 'schema_unavailable': return 'Cannot read local VoiceStudio OpenAPI schema. Check VoiceStudio is running and its local API is accessible.';
    case 'speech_route_missing': return 'The local API does not expose the expected speech route. Check VoiceStudio version.';
    case 'description_missing': return 'Installed VoiceStudio speech API lacks the VoxCPM2 description field. Check or update VoiceStudio.';
    case 'discovery_failed': return 'VoxCPM2 or saved-profile API discovery failed. Check local VoiceStudio and installed model.';
    default: return 'Voice design is not confirmed; inspect the scanner agent and VoiceStudio API.';
  }
}

export function voiceStudioGpuReady(report: Pick<Poll, 'available' | 'blocked' | 'resident' | 'freeMiB'>) {
  return (
    report.available &&
    !report.blocked &&
    !report.resident &&
    report.freeMiB !== null &&
    report.freeMiB >= VOICESTUDIO_MIN_FREE_MIB
  );
}

export function voiceStudioCleanupVerified(before?: number, after?: number, unloaded = false) {
  return (
    unloaded &&
    before !== undefined &&
    after !== undefined &&
    before >= VOICESTUDIO_MIN_FREE_MIB &&
    after >= Math.max(VOICESTUDIO_MIN_FREE_MIB, before - 512)
  );
}

function deviceReport(device: Device) {
  if (device.os?.toLowerCase() !== 'windows') throw badRequest('The paired device is not Windows.');
  if (device.state !== 'ONLINE')
    throw badRequest('The paired Windows scanner agent is offline. Check its Windows service.');
  const parsed = voiceStudioPollInput.safeParse(device.voiceStudio.report);
  const timestamp = Date.parse(String(device.voiceStudio.reportedAt ?? ''));
  if (!parsed.success || !Number.isFinite(timestamp))
    throw badRequest(
      'No VoiceStudio report received. Update the paired scanner agent to the build containing VoiceStudio support.',
    );
  if (Date.now() - timestamp > 90_000 || timestamp > Date.now() + 5000)
    throw badRequest(
      'VoiceStudio report is stale. The agent may be processing an existing speech job or disconnected.',
    );
  if (!parsed.data.available)
    throw badRequest(
      'The Windows agent could not discover VoxCPM2 or saved profiles at localhost:3900. Open VoiceStudio and check its local API.',
    );
  return parsed.data;
}

async function resolveVoiceWorker(ctx: Ctx, workerId: string) {
  const workers = rows<Worker>(
    await ctx.db.execute(sql`select id,base_url as "baseUrl",enabled
    from gpu_workers where org_id=${ctx.orgId} and enabled`),
  );
  const worker = workers.find((w) => w.id === workerId);
  if (!worker) throw badRequest('Select an enabled GPU worker.');
  const devices = await devicesForOrg(ctx.db, ctx.orgId);
  const device = matchMachine(worker.baseUrl, devices) as Device | null;
  if (!device || workers.filter((w) => matchMachine(w.baseUrl, devices)?.id === device.id).length !== 1)
    throw badRequest(
      'The GPU worker must map uniquely to its paired Windows agent. Check its private address.',
    );
  return { worker, device, report: deviceReport(device) };
}

export async function getVoiceStudioProfiles(ctx: Ctx, workerId: string) {
  const { report } = await resolveVoiceWorker(ctx, workerId);
  return { engine: VOICESTUDIO_ENGINE, profiles: report.profiles, ready: voiceStudioGpuReady(report) };
}

export async function voiceStudioWorkers(ctx: Ctx) {
  const workers = rows<Worker>(
    await ctx.db.execute(sql`select id,base_url as "baseUrl",enabled,label
    from gpu_workers where org_id=${ctx.orgId} and enabled order by label`),
  );
  const devices = await devicesForOrg(ctx.db, ctx.orgId);
  return workers.map((worker) => {
    const device = matchMachine(worker.baseUrl, devices) as Device | null;
    const matched =
      device && workers.filter((w) => matchMachine(w.baseUrl, devices)?.id === device.id).length === 1;
    const parsed = voiceStudioPollInput.safeParse(device?.voiceStudio.report);
    const details = parsed.success ? parsed.data : null;
    const diagnostics = {
      agentVersion: device?.agentVersion ?? null,
      voiceStudioVersion: details?.voiceStudioVersion ?? null,
      designProtocol: details?.designProtocol ?? null,
      designReason: details ? voiceDesignReason(details) : 'No valid capability report from the paired Windows agent.',
    };
    try {
      if (!matched || !device) throw badRequest('No uniquely paired Windows agent.');
      const report = deviceReport(device);
      return {
        id: worker.id,
        label: worker.label,
        available: true,
        profiles: report.profiles,
        ...diagnostics,
        voiceDesign: voiceDesignSupported(report),
        ready: voiceStudioGpuReady(report),
        freeMiB: report.freeMiB,
        reason: null,
        reportedAt: String(device.voiceStudio.reportedAt),
      };
    } catch (error) {
      return {
        id: worker.id,
        label: worker.label,
        available: false,
        profiles: [],
        ...diagnostics,
        voiceDesign: false,
        ready: false,
        freeMiB: null,
        reason: error instanceof Error ? error.message : 'VoiceStudio discovery unavailable.',
        reportedAt: typeof device?.voiceStudio.reportedAt === 'string' ? device.voiceStudio.reportedAt : null,
      };
    }
  });
}

export async function verifyVoiceStudioSelection(
  ctx: Ctx,
  selection: {
    workerId: string;
    profileId: string;
    profileRevision: string;
    workerMode?: 'AUTO' | 'PINNED';
  },
) {
  if (selection.workerMode === 'AUTO') {
    if (
      !(await voiceStudioWorkers(ctx)).some(
        (w) =>
          w.available &&
          w.profiles.some((p) => p.id === selection.profileId && p.revision === selection.profileRevision),
      )
    )
      throw badRequest('The approved VoiceStudio profile is unavailable or changed on every Windows worker.');
    return;
  }
  const { report } = await resolveVoiceWorker(ctx, selection.workerId);
  if (!report.profiles.some((p) => p.id === selection.profileId && p.revision === selection.profileRevision))
    throw badRequest('The approved VoiceStudio profile changed or was removed. Select it again.');
}

export async function queueVoiceStudio(ctx: Ctx, raw: VoiceStudioInput, narrationRunId?: string) {
  const p = voiceStudioInput.parse(raw);
  if (p.mode === 'design' && narrationRunId) throw badRequest('Voice design is available for manual standalone audio only.');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([p, narrationRunId ?? null]))
    .digest('hex');
  const existing = async () =>
    rows<{ id: string; status: string; fingerprint: string }>(
      await ctx.db.execute(sql`select id,status,settings->>'presetFingerprint' as fingerprint
      from generation_jobs where id=${p.requestId} and org_id=${ctx.orgId} and provider=${VOICESTUDIO_PROVIDER}`),
    )[0];
  const previous = await existing();
  if (previous) {
    if (previous.fingerprint !== fingerprint)
      throw conflict('Request ID is already assigned to different audio.');
    return { job: { id: previous.id, status: previous.status } };
  }
  let brandId = p.brandId;
  if (p.projectId) {
    const [project] = rows<{ brandId: string | null }>(
      await ctx.db.execute(sql`select brand_id as "brandId" from creative_projects
      where id=${p.projectId} and org_id=${ctx.orgId} and deleted_at is null`),
    );
    if (!project || (brandId && project.brandId !== brandId)) throw notFound('Creator project');
    brandId = project.brandId;
  }
  if (
    brandId &&
    !rows(
      await ctx.db.execute(sql`select id from brands where id=${brandId}
    and org_id=${ctx.orgId} and active and deleted_at is null`),
    ).length
  )
    throw notFound('Creator');
  const { device, report } = await resolveVoiceWorker(ctx, p.workerId);
  const profile = report.profiles.find((v) => v.id === p.profileId && v.revision === p.profileRevision);
  if (p.mode === 'design' && !voiceDesignSupported(report))
    throw badRequest(voiceDesignReason(report) ?? 'Voice design compatibility is not confirmed.');
  if (p.mode !== 'design' && !profile)
    throw badRequest('The selected voice changed or was removed. Refresh voice profiles.');
  const voiceSettings = p.mode === 'design'
    ? { mode: 'design', voiceDescription: p.voiceDescription!, profileName: 'Designed voice', speed: p.speed }
    : { profileId: profile!.id, profileName: profile!.name, profileRevision: profile!.revision, speed: p.speed };
  const [inserted] = await ctx.db
    .insert(generationJobs)
    .values({
      id: p.requestId,
      orgId: ctx.orgId,
      projectId: p.projectId,
      deviceId: device.id,
      provider: VOICESTUDIO_PROVIDER,
      status: 'QUEUED',
      settings: {
        workerId: p.workerId,
        brandId,
        originalText: p.text,
        targetText: p.text,
        narrationRunId: narrationRunId ?? null,
        voiceStudio: voiceSettings,
        presetFingerprint: fingerprint,
        rightsConfirmed: true,
        progress: { phase: 'waiting', detail: 'Waiting for Windows agent and free GPU.' },
      },
      workflow: { format: 'agent', source: 'voicestudio', engine: VOICESTUDIO_ENGINE },
    })
    .onConflictDoNothing()
    .returning({ id: generationJobs.id });
  if (inserted)
    await audit(ctx, 'voicestudio.queue', { type: 'generation_job', id: inserted.id }, undefined, {
      workerId: p.workerId,
      ...(profile ? { profileId: profile.id } : { mode: 'design' }),
    });
  const saved = await existing();
  if (!saved || saved.fingerprint !== fingerprint)
    throw conflict('Request ID is already assigned to different audio.');
  return { job: { id: saved.id, status: saved.status } };
}

function waitingDetail(report: Poll) {
  if (report.blocked) return 'Windows agent is holding a safety guard; inspect the prior audio request.';
  if (!report.available) return 'VoiceStudio is offline.';
  if (report.resident) return 'Waiting for manually loaded VoiceStudio models to be unloaded.';
  return 'Waiting for sufficient free GPU memory (8192 MiB).';
}

export async function pollVoiceStudioAgent(db: Db, agent: AuthedAgent, input: Poll) {
  const report = voiceStudioPollInput.parse(input);
  if (agent.device.os?.toLowerCase() !== 'windows') return { job: null };
  await db.execute(
    sql`update devices set voice_studio=${JSON.stringify({
      report,
      reportedAt: new Date().toISOString(),
    })}::jsonb where id=${agent.deviceId} and org_id=${agent.orgId} and state<>'REVOKED'`,
  );
  const candidates = await devicesForOrg(db, agent.orgId);
  return db.transaction(async (tx) => {
    const workers = rows<Worker>(
      await tx.execute(sql`select id,base_url as "baseUrl",enabled
      from gpu_workers where org_id=${agent.orgId} and enabled order by id`),
    );
    const matches = workers.filter((w) => matchMachine(w.baseUrl, candidates)?.id === agent.deviceId);
    if (matches.length !== 1) return { job: null };
    const workerId = matches[0]!.id;
    const [worker] = rows<Worker>(
      await tx.execute(sql`select id,base_url as "baseUrl",enabled
      from gpu_workers where id=${workerId} and org_id=${agent.orgId} for update`),
    );
    if (!worker?.enabled || matchMachine(worker.baseUrl, candidates)?.id !== agent.deviceId)
      return { job: null };
    const [job] = rows<{
      id: string;
      settings: {
        targetText: string;
        narrationRunId?: string;
        voiceStudio: {
          mode?: 'saved' | 'design';
          voiceDescription?: string;
          profileId?: string;
          profileRevision?: string;
          speed: number;
        };
      };
    }>(
      await tx.execute(sql`select id,settings from generation_jobs
      where org_id=${agent.orgId} and device_id=${agent.deviceId} and provider=${VOICESTUDIO_PROVIDER}
        and settings->>'workerId'=${worker.id} and status='QUEUED'
      order by created_at,id limit 1 for update`),
    );
    if (!job) return { job: null };
    const wait = async (detail: string) => {
      await tx.execute(sql`update generation_jobs set settings=settings||
        ${JSON.stringify({ progress: { phase: 'waiting', detail } })}::jsonb,updated_at=now()
        where id=${job.id} and status='QUEUED'`);
      return { job: null };
    };
    if (
      rows(
        await tx.execute(sql`select org_id from workflow_resource_settings
      where org_id=${agent.orgId} and paused`),
      ).length
    )
      return wait('Resource Manager is paused.');
    if (job.settings.narrationRunId) {
      const [active] = rows<{ id: string }>(
        await tx.execute(sql`select r.id from agent_runs r
        join ai_gateway_connections g on g.org_id=r.org_id
        join mcp_agent_subscriptions s on s.id=r.snapshot->'config'->>'subscriptionId' and s.org_id=r.org_id
        join organization_memberships m on m.org_id=r.org_id and m.user_id=r.owner_id
        join users u on u.id=m.user_id
        where r.id::text=${job.settings.narrationRunId} and r.org_id=${agent.orgId} and r.state='ACTIVE'
          and g.enabled and g.agent_exclusive and g.mode='hosted' and g.hosted_owner=r.owner_id
          and s.owner_id=r.owner_id and s.revoked_at is null and s.expires_at>now()
          and s.credential_hash=g.hosted_hash and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'`),
      );
      if (!active) return wait('Agent run paused or authorization no longer active.');
    }
    // The same worker row lock / RUNNING checks used by H3, LTX, Qwen,
    // and local image dispatch. No provider-specific parallel GPU lane.
    if (
      rows(
        await tx.execute(sql`select id from generation_jobs
      where org_id=${agent.orgId} and status='RUNNING'
        and (settings->>'workerId'=${worker.id} or device_id=${agent.deviceId})
      union all select id from local_image_jobs where org_id=${agent.orgId} and worker_id=${worker.id}
        and state in ('SUBMITTING','RENDERING') limit 1`),
      ).length
    )
      return wait('GPU busy — waiting for the active video, image or audio job to finish.');
    if ((await readWorkerQueue(worker.baseUrl)) !== 'free')
      return wait('Waiting for the existing video queue to be reachable and idle.');
    if (!voiceStudioGpuReady(report)) return wait(waitingDetail(report));
    const voice = job.settings.voiceStudio;
    if (voice.mode === 'design' && !voiceDesignSupported(report))
      return wait(voiceDesignReason(report) ?? 'Waiting for verified voice design compatibility.');
    if (voice.mode !== 'design' && !report.profiles.some((p) => p.id === voice.profileId && p.revision === voice.profileRevision)) {
      await tx.execute(sql`update generation_jobs set status='FAILED',finished_at=now(),updated_at=now(),
        error='VoiceStudio voice changed before dispatch. Select the approved profile again.' where id=${job.id}`);
      return { job: null };
    }
    const claimToken = randomUUID();
    await tx.execute(sql`update generation_jobs set status='RUNNING',started_at=now(),updated_at=now(),
      settings=settings||${JSON.stringify({
        claimToken,
        progress: {
          phase: 'rendering',
          detail: 'Windows agent reserved the GPU for VoiceStudio.',
        },
      })}::jsonb where id=${job.id} and status='QUEUED'`);
    return { job: { id: job.id, claimToken, text: job.settings.targetText, ...voice } };
  });
}

/** Check bounded, nonempty, structurally valid mono/stereo PCM/float WAV. */
export function validateVoiceStudioWav(bytes: Buffer) {
  if (
    bytes.length < 44 ||
    bytes.length > VOICESTUDIO_MAX_AUDIO_BYTES ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WAVE' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    throw badRequest('Invalid VoiceStudio WAV container.');
  let rate = 0,
    block = 0,
    audioBytes = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4);
    const n = bytes.readUInt32LE(at + 4);
    const start = at + 8;
    if (start + n > bytes.length) throw badRequest('Truncated VoiceStudio WAV.');
    if (id === 'fmt ' && n >= 16) {
      const format = bytes.readUInt16LE(start);
      const channels = bytes.readUInt16LE(start + 2);
      rate = bytes.readUInt32LE(start + 4);
      block = bytes.readUInt16LE(start + 12);
      const bits = bytes.readUInt16LE(start + 14);
      if (
        ![1, 3].includes(format) ||
        ![1, 2].includes(channels) ||
        rate < 8000 ||
        rate > 96000 ||
        (format === 1 ? ![8, 16, 24, 32].includes(bits) : ![32, 64].includes(bits)) ||
        block !== (channels * bits) / 8
      )
        throw badRequest('Unsupported VoiceStudio WAV format.');
    } else if (id === 'data') audioBytes = n;
    at = start + n + (n % 2);
  }
  const seconds = audioBytes / block / rate;
  if (!rate || !block || !audioBytes || audioBytes % block || seconds < 0.001 || seconds > 600)
    throw badRequest('Empty or invalid VoiceStudio WAV data.');
  return { durationMs: Math.round(seconds * 1000) };
}

/** CPU-only, fixed filter for every VoiceStudio output. Never edit a voice reference. */
export async function enhanceVoiceStudioWav(original: Buffer): Promise<Buffer> {
  const { durationMs } = validateVoiceStudioWav(original);
  const dir = await mkdtemp(resolve(tmpdir(), 'kemokem-voice-'));
  try {
    const source = resolve(dir, 'source.wav');
    const output = resolve(dir, 'enhanced.wav');
    await writeFile(source, original, { flag: 'wx', mode: 0o600 });
    await exec(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'wav',
        '-i',
        source,
        '-map',
        '0:a:0',
        '-map_metadata',
        '-1',
        '-vn',
        '-sn',
        '-dn',
        '-filter_threads',
        '1',
        '-af',
        VOICESTUDIO_NOISE_FILTER,
        '-threads',
        '1',
        '-c:a',
        'pcm_s16le',
        '-fflags',
        '+bitexact',
        '-flags:a',
        '+bitexact',
        '-fs',
        String(VOICESTUDIO_MAX_AUDIO_BYTES + 1),
        '-f',
        'wav',
        output,
      ],
      { timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 },
    );
    const enhanced = await readFile(output);
    if (Math.abs(validateVoiceStudioWav(enhanced).durationMs - durationMs) > 2)
      throw new Error('Noise reduction changed the audio duration.');
    return enhanced;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Immutable output storage, safe to repeat after a lost result acknowledgement. */
async function storeVoiceStudioWav(destination: string, bytes: Buffer) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = await readFile(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (createHash('sha256').update(existing).digest('hex') !== sha256)
      throw conflict('A different WAV already exists for this request.');
    return sha256;
  }
  const temp = destination + '.' + randomUUID() + '.partial';
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temp, destination);
  } finally {
    await unlink(temp).catch(() => undefined);
  }
  return sha256;
}

export async function finishVoiceStudioAgent(db: Db, env: ServiceEnv, agent: AuthedAgent, input: Result) {
  const p = voiceStudioResultInput.parse(input);
  const result = await db.transaction(async (tx) => {
    const [job] = rows<{
      id: string;
      status: string;
      projectId: string | null;
      settings: {
        claimToken?: string;
        resultFingerprint?: string;
        targetText?: string;
      };
    }>(
      await tx.execute(sql`select id,status,project_id as "projectId",settings from generation_jobs
      where id=${p.id} and org_id=${agent.orgId} and device_id=${agent.deviceId}
        and provider=${VOICESTUDIO_PROVIDER} for update`),
    );
    if (!job || job.settings.claimToken !== p.claimToken) throw forbidden('Invalid VoiceStudio job claim.');
    const fingerprint = createHash('sha256').update(JSON.stringify(p)).digest('hex');
    if (job.status !== 'RUNNING') {
      if (job.settings.resultFingerprint !== fingerprint)
        throw conflict('VoiceStudio result already finalized.');
      return { acknowledged: true, status: job.status, notify: false };
    }
    const safe =
      p.outcome === 'not_started' ||
      (p.outcome !== 'blocked' && voiceStudioCleanupVerified(p.beforeMiB, p.afterMiB, p.unloaded));
    if (!safe) {
      await tx.execute(sql`update generation_jobs set error=${p.error || 'GPU cleanup is uncertain.'},
        settings=settings||${JSON.stringify({
          progress: {
            phase: 'blocked',
            detail: 'GPU reservation retained: VoiceStudio completion or VRAM recovery is unconfirmed.',
          },
        })}::jsonb,
        updated_at=now() where id=${job.id}`);
      return { acknowledged: false, status: 'RUNNING', notify: false };
    }
    let failure = p.outcome === 'completed' ? '' : p.error || 'VoiceStudio did not produce audio.';
    let bytes: Buffer | undefined;
    let original: Buffer | undefined;
    let durationMs = 0;
    if (!failure) {
      try {
        if (!p.base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.base64))
          throw badRequest('Missing VoiceStudio audio.');
        bytes = Buffer.from(p.base64, 'base64');
        if (bytes.toString('base64') !== p.base64) throw badRequest('Invalid VoiceStudio audio encoding.');
        validateVoiceStudioWav(bytes);
        original = bytes;
      } catch {
        failure = 'VoiceStudio finished and unloaded, but the WAV failed validation.';
      }
    }
    if (!failure && original) {
      try {
        bytes = await enhanceVoiceStudioWav(original);
        durationMs = validateVoiceStudioWav(bytes).durationMs;
      } catch {
        // Do not publish raw audio as enhanced, and do not retain a verified-free GPU.
        failure =
          'VoiceStudio finished and unloaded, but automatic noise reduction failed. Check API FFmpeg and retry.';
      }
    }
    if (failure || !bytes || !original) {
      await tx.execute(sql`update generation_jobs set status='FAILED',finished_at=now(),updated_at=now(),
        error=${failure || 'Missing WAV'},
        settings=settings||${JSON.stringify({
          resultFingerprint: fingerprint,
          progress: { phase: 'failed', detail: 'No GPU work remains active.' },
        })}::jsonb where id=${job.id}`);
      return { acknowledged: true, status: 'FAILED', notify: false };
    }
    const rel = 'voices/' + agent.orgId + '/' + job.id + '.denoise-v1.wav';
    const originalRel = 'voices/' + agent.orgId + '/' + job.id + '.original.wav';
    const dir = resolve(env.attachmentsDir, 'voices', agent.orgId);
    await mkdir(dir, { recursive: true });
    const originalSha256 = await storeVoiceStudioWav(resolve(dir, job.id + '.original.wav'), original);
    const sha256 = await storeVoiceStudioWav(resolve(dir, job.id + '.denoise-v1.wav'), bytes);
    await tx.insert(generationOutputs).values({
      orgId: agent.orgId,
      jobId: job.id,
      node: 'voicestudio-agent',
      outputRole: 'voice',
      sha256,
    });
    let attachmentId: string | null = null;
    if (
      job.projectId &&
      rows(
        await tx.execute(sql`select id from creative_projects
      where id=${job.projectId} and org_id=${agent.orgId} and deleted_at is null`),
      ).length
    ) {
      const [attachment] = await tx
        .insert(projectAttachments)
        .values({
          orgId: agent.orgId,
          projectId: job.projectId,
          label: 'VoiceStudio narration — ' + job.id + '.wav',
          purpose: 'narration',
          storedPath: rel,
          mime: 'audio/wav',
          sizeBytes: bytes.length,
        })
        .returning({ id: projectAttachments.id });
      attachmentId = attachment!.id;
    }
    await tx.execute(sql`update generation_jobs set status='SUCCEEDED',finished_at=now(),updated_at=now(),error=null,
      settings=settings||${JSON.stringify({
        resultFingerprint: fingerprint,
        localAudio: rel,
        voiceLibraryState: job.projectId ? 'PENDING' : 'NOT_PROJECT_LINKED',
        audioSha256: sha256,
        originalAudio: originalRel,
        originalAudioSha256: originalSha256,
        noiseReduction: VOICESTUDIO_NOISE_REDUCTION,
        audioBytes: bytes.length,
        audioDurationMs: durationMs,
        attachmentId,
        beforeMiB: p.beforeMiB,
        afterMiB: p.afterMiB,
        progress: {
          phase: 'done',
          detail: 'Noise reduction applied; WAV saved, model unloaded and GPU memory recovered.',
        },
      })}::jsonb where id=${job.id}`);
    return { acknowledged: true, status: 'SUCCEEDED', notify: true };
  });
  if (result.notify)
    await notifyGenerationReady(db, { id: p.id, orgId: agent.orgId, provider: VOICESTUDIO_PROVIDER }).catch(
      () => undefined,
    );
  return { acknowledged: result.acknowledged, status: result.status };
}

/** Read-only owner history exposes neither device claim tokens nor local filesystem paths. */
export async function voiceStudioJobs(ctx: Ctx, brandId: string | null, projectId?: string) {
  return rows(
    await ctx.db.execute(sql`select j.id,j.status,j.error,j.created_at as "createdAt",
    j.started_at as "startedAt",j.finished_at as "finishedAt",j.project_id as "projectId",p.title as "projectTitle",
    j.settings->>'workerId' as "workerId",j.settings->>'targetText' as text,
    j.settings->'voiceStudio'->>'profileName' as "profileName",j.settings->'voiceStudio'->>'profileId' as "profileId",
    j.settings->'voiceStudio'->'speed' as speed,
    j.settings->'voiceStudio'->>'mode' as mode,
    j.settings->'voiceStudio'->>'voiceDescription' as "voiceDescription",
    j.settings->'progress' as progress,j.settings->'audioDurationMs' as "durationMs",
    j.settings->>'noiseReduction' as "noiseReduction",
    j.settings->'afterMiB' as "afterMiB",j.settings->'beforeMiB' as "beforeMiB",
    j.settings->>'narrationRunId' as "narrationRunId",
    j.settings->>'voiceLibraryState' as "voiceLibraryState",
    j.settings->>'voiceLibraryError' as "voiceLibraryError",
    j.settings->>'voiceLibraryFileId' as "voiceLibraryFileId"
    from generation_jobs j left join creative_projects p on p.id=j.project_id and p.org_id=j.org_id
    where j.org_id=${ctx.orgId} and j.provider=${VOICESTUDIO_PROVIDER}
      and ${projectId
        ? sql`p.id=${projectId} and p.deleted_at is null`
        : sql`coalesce(j.settings->>'brandId',p.brand_id::text) is not distinct from ${brandId}::text
          and (${brandId}::text is not null or j.settings->'voiceStudio'->>'mode'='design')`}
    order by case when j.status in ('QUEUED','RUNNING') then 0 else 1 end,j.created_at desc limit 100`),
  );
}

export async function cancelQueuedVoiceStudio(ctx: Ctx, id: string) {
  const cancelled = rows(
    await ctx.db.execute(sql`update generation_jobs set status='CANCELLED',
    finished_at=now(),updated_at=now(),error='Cancelled before GPU dispatch'
    where id=${id} and org_id=${ctx.orgId} and provider=${VOICESTUDIO_PROVIDER}
      and status='QUEUED' and settings->>'narrationRunId' is null returning id`),
  );
  if (!cancelled.length)
    throw conflict(
      'Only queued manual speech can be cancelled here. Stop an automated run from Agent Studio; a running GPU reservation cannot be forcibly released.',
    );
  await audit(ctx, 'voicestudio.cancel', { type: 'generation_job', id });
  return { id, status: 'CANCELLED' };
}
