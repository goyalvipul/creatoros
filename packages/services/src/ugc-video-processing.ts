import { createHash } from 'node:crypto';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { getDeviceSigningKey, signAgentFetch } from './devices';
import { reachableScannerEndpoint, scannerEndpoints } from './scanner-endpoints';
import { faceAgentPath } from './face-agent-media';
import { readAgentFileBytes } from './agent-file';
import { referenceAssemblyBody } from './reference-clip-assembly';
import { badRequest, AppError, type Ctx } from './types';
import { readUgcMedia, ugcMediaNames, validateUgcMedia } from './ugc-assembly';
import type { UgcAssembly, SmartAssemblyOptions } from './ugc-media-core';
import type { SmartPlan, SmartReport } from '@creatoros/domain/ugc-model';
import {
  creativeCompositionSchema,
  type CreativeComposition,
  type CreativeRecipe,
} from '@creatoros/domain/ugc-creative';
import { creativeMediaNames } from './ugc-creative-core';
import { readCreativeMedia } from './ugc-creative-media';
import type { VideoManifest } from './ugc-video-worker';

export const videoProcessingInput = z
  .object({
    worker: z.enum(['ubuntu', 'windows', 'auto']),
    rootId: z.uuid().nullable(),
    encoder: z.enum(['auto', 'cpu', 'nvenc']),
    cacheGB: z.number().int().min(5).max(500),
    retentionDays: z.number().int().min(1).max(90),
    reuseLocalMedia: z.boolean(),
    ubuntuFallback: z.boolean(),
    concurrency: z.literal(1),
  })
  .strict()
  .refine((v) => v.worker === 'ubuntu' || !!v.rootId, 'Choose an indexed Windows processing root.');
export type VideoProcessingSettings = z.infer<typeof videoProcessingInput>;
const defaults: VideoProcessingSettings = {
  worker: 'ubuntu',
  rootId: null,
  encoder: 'auto',
  cacheGB: 100,
  retentionDays: 7,
  reuseLocalMedia: true,
  ubuntuFallback: false,
  concurrency: 1,
};
type Root = {
  id: string;
  deviceId: string;
  path: string;
  os: string;
  urls: string[];
  hint: string | null;
  label: string;
  state: string;
};
type Agent = { root: Root; base: string; key: string };
type Receipt = {
  state: 'MISSING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'STOPPED';
  stage: string;
  name?: string;
  error?: string;
  result?: {
    sha: string;
    size: number;
    encoder: 'cpu' | 'nvenc';
    plan?: SmartPlan;
    report?: SmartReport;
    creative?: CreativeComposition;
    transcriptOnly?: boolean;
    depthPreviewOnly?: boolean;
  };
};
export type ProcessingRun = {
  jobId: string;
  target: 'ubuntu' | 'windows';
  label: string;
  stage: string;
  config: VideoProcessingSettings;
  startedAt: string;
  files: VideoManifest['files'];
  phase: 'prepare' | 'stage' | 'dispatch' | 'poll' | 'retrieve' | 'done';
  transferredBytes: number;
  reusedBytes: number;
  encoder?: 'cpu' | 'nvenc';
};
async function roots(ctx: Ctx): Promise<Root[]> {
  const r = await ctx.db.execute(
    sql`select r.id,r.device_id as "deviceId",r.display_path as path,r.path_os as os,d.listen_urls as urls,d.tailscale_hint as hint,d.display_name as label,d.state from storage_roots r join devices d on d.id=r.device_id and d.org_id=r.org_id where r.org_id=${ctx.orgId} and r.state='ACTIVE' and r.retired_at is null and r.path_os='windows' and d.revoked_at is null`,
  );
  return (r.rows as Root[]).filter(
    (r) =>
      r.path
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .at(-1)
        ?.toLowerCase() === 'kemokemprocessing',
  );
}
export async function getVideoProcessingSettings(ctx: Ctx) {
  const r = await ctx.db.execute(
    sql`select settings->'videoProcessing' as value from organizations where id=${ctx.orgId}`,
  );
  const value = videoProcessingInput.safeParse(r.rows[0]?.value);
  const choices = await roots(ctx);
  return {
    settings: value.success
      ? value.data
      : { ...defaults, rootId: choices.length === 1 ? choices[0]!.id : null },
    roots: choices.map(({ id, path, label, state }) => ({ id, path, label, state })),
  };
}
export async function saveVideoProcessingSettings(ctx: Ctx, settings: VideoProcessingSettings) {
  if (settings.rootId && !(await roots(ctx)).some((r) => r.id === settings.rootId))
    throw badRequest('Choose an active KemokemProcessing root in your library.');
  await ctx.db.execute(
    sql`update organizations set settings=jsonb_set(settings,'{videoProcessing}',${JSON.stringify(settings)}::jsonb,true),updated_at=now() where id=${ctx.orgId}`,
  );
  return getVideoProcessingSettings(ctx);
}
async function resolveAgent(ctx: Ctx, rootId: string | null): Promise<Agent> {
  const root = (await roots(ctx)).find((r) => r.id === rootId && r.state === 'ONLINE');
  if (!root)
    throw new AppError(
      503,
      'VIDEO_WORKER_OFFLINE',
      'Selected video processing worker is offline or its root is inactive.',
    );
  const key = await getDeviceSigningKey(ctx.env, root.deviceId, ctx.db);
  const base = await reachableScannerEndpoint(
    scannerEndpoints(root.urls, root.hint, ctx.env.processEnv.AGENT_LOOPBACK_HOST),
  );
  if (!key || !base)
    throw new AppError(
      503,
      'VIDEO_WORKER_OFFLINE',
      'Selected video processing worker is not reachable or paired.',
    );
  return { root, base, key };
}
async function call<T>(agent: Agent, payload: Record<string, unknown>): Promise<T> {
  const body = JSON.stringify({ ...payload, root: agent.root.id });
  const exp = Math.floor(Date.now() / 1000) + 240;
  const url = new URL('/v1/video-processing', agent.base);
  url.search = new URLSearchParams({
    exp: String(exp),
    sig: signAgentFetch(
      agent.key,
      'video-processing-v1',
      createHash('sha256').update(body).digest('hex'),
      exp,
    ),
  }).toString();
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new AppError(503, 'VIDEO_WORKER_OFFLINE', 'Processing worker connection interrupted.');
  }
  if (!response.ok)
    throw new AppError(
      response.status,
      'VIDEO_WORKER',
      (await response.text()).slice(0, 300) || 'Video processing worker request failed.',
    );
  return (await response.json()) as T;
}
async function transfer(url: URL, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch {
    throw new AppError(503, 'VIDEO_WORKER_OFFLINE', 'Video transfer interrupted; retrying the file.');
  }
}
function signedFile(agent: Agent, route: 'upload' | 'stream', name: string) {
  const path = faceAgentPath(agent.root, name);
  const exp = Math.floor(Date.now() / 1000) + 300;
  const url = new URL('/v1/' + route, agent.base);
  url.search = new URLSearchParams({
    root: agent.root.id,
    path,
    exp: String(exp),
    sig: signAgentFetch(agent.key, agent.root.id, path, exp),
  }).toString();
  return url;
}
export async function beginVideoProcessing(ctx: Ctx, jobId: string): Promise<ProcessingRun> {
  const { settings, roots: choices } = await getVideoProcessingSettings(ctx);
  const target = settings.worker === 'ubuntu' ? 'ubuntu' : 'windows';
  return {
    jobId,
    target,
    label:
      target === 'ubuntu'
        ? 'Ubuntu — CPU'
        : (choices.find((r) => r.id === settings.rootId)?.label ?? 'Windows worker'),
    stage: 'Selecting processing worker',
    config: settings,
    startedAt: new Date().toISOString(),
    files: {},
    phase: 'prepare',
    transferredBytes: 0,
    reusedBytes: 0,
  };
}
async function stageOne(
  ctx: Ctx,
  agent: Agent,
  p: ProcessingRun,
  body: UgcAssembly | CreativeRecipe,
  name: string,
) {
  const bytes =
    'composition' in body ? await readCreativeMedia(ctx, body, name) : await readUgcMedia(ctx, body, name);
  if (!bytes.length) throw badRequest('Empty media: ' + name);
  const sha = createHash('sha256').update(bytes).digest('hex'),
    size = bytes.length;
  let local: { rootId: string; path: string } | undefined;
  if (p.config.reuseLocalMedia) {
    const r = await ctx.db.execute(
      sql`select f.root_id as "rootId",f.display_path as path from file_instances f join storage_roots r on r.id=f.root_id and r.org_id=f.org_id where f.org_id=${ctx.orgId} and f.device_id=${agent.root.deviceId} and f.full_hash=${sha} and f.hash_alg='sha256' and f.size=${size} and f.availability='AVAILABLE' and f.archived_at is null and r.state='ACTIVE' and r.retired_at is null limit 1`,
    );
    local = r.rows[0] as typeof local;
  }
  const query = {
    action: 'cache',
    sha,
    size,
    ...(local ? { sourceRoot: local.rootId, sourcePath: local.path } : {}),
  };
  let hit = await call<{ hit: boolean }>(agent, query);
  if (hit.hit) {
    p.reusedBytes += size;
  } else {
    const response = await transfer(signedFile(agent, 'upload', '.kemokem-processing/cache/' + sha), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
      body: new Uint8Array(bytes),
      redirect: 'error',
      signal: AbortSignal.timeout(300000),
    });
    if (!response.ok && response.status !== 409)
      throw badRequest('Video cache upload failed (' + response.status + ').');
    hit = await call<{ hit: boolean }>(agent, { action: 'cache', sha, size });
    if (!hit.hit) throw badRequest('Transferred video input failed checksum validation.');
    p.transferredBytes += size;
  }
  p.files[name] = { sha, size };
}
export async function advanceVideoProcessing(
  ctx: Ctx,
  p: ProcessingRun,
  body: UgcAssembly | CreativeRecipe,
  smart: Omit<SmartAssemblyOptions, 'onPlan' | 'onReport'>,
): Promise<{ bytes: Buffer; plan?: SmartPlan; report?: SmartReport; creative?: CreativeComposition } | null> {
  if (p.target !== 'windows') throw badRequest('Remote processing not selected.');
  let agent: Agent;
  try {
    agent = await resolveAgent(ctx, p.config.rootId);
    if (p.phase === 'prepare') {
      if (!('composition' in body)) await validateUgcMedia(ctx, body);
      await call(agent, {
        action: 'prepare',
        cacheGB: p.config.cacheGB,
        retentionDays: p.config.retentionDays,
      });
      p.phase = 'stage';
      p.stage = 'Preparing source media';
      return null;
    }
  } catch (e) {
    if (
      p.phase === 'prepare' &&
      p.config.ubuntuFallback &&
      e instanceof AppError &&
      [404, 503].includes(e.status)
    ) {
      p.target = 'ubuntu';
      p.label = 'Ubuntu — CPU fallback';
      p.stage = 'Selected Windows worker unavailable; fallback enabled';
      return null;
    }
    if (
      e instanceof AppError &&
      [409, 503].includes(e.status) &&
      Date.now() - Date.parse(p.startedAt) < 30 * 60_000
    ) {
      p.stage = e.status === 409 ? 'Waiting for worker capacity' : 'Waiting for processing worker connection';
      return null;
    }
    throw e;
  }
  try {
    if (p.phase === 'stage') {
      const names = 'composition' in body ? creativeMediaNames(body) : ugcMediaNames(body),
        next = names.find((n) => !p.files[n]);
      if (next) {
        p.stage = 'Staging media ' + (Object.keys(p.files).length + 1) + '/' + names.length;
        await stageOne(ctx, agent, p, body, next);
        p.stage = 'Staged ' + Object.keys(p.files).length + '/' + names.length + ' media files';
        return null;
      }
      p.phase = 'dispatch';
      p.stage = 'Submitting edit recipe';
      return null;
    }
    if (p.phase === 'dispatch') {
      const manifest: VideoManifest = {
        version: 1,
        job: p.jobId,
        body,
        files: p.files,
        smart,
        encoder: p.config.encoder,
      };
      await call<Receipt>(agent, { action: 'start', job: p.jobId, manifest });
      p.phase = 'poll';
      p.stage = 'Remote processing started';
      return null;
    }
    const status = await call<Receipt>(agent, { action: 'status', job: p.jobId });
    if (status.state === 'MISSING')
      throw badRequest('Remote processing receipt missing; retry as a new job.');
    if (status.state === 'FAILED' || status.state === 'STOPPED')
      throw badRequest(status.error ?? status.stage);
    p.stage = status.stage;
    if (status.state === 'RUNNING') return null;
    if ('composition' in body && body.transcriptOnly) {
      if (status.state !== 'SUCCEEDED' || !status.result?.transcriptOnly || status.name)
        throw badRequest('Invalid transcript-only receipt. Upgrade the Windows processing agent and bundle.');
      const creative = creativeCompositionSchema.parse(status.result.creative);
      if (
        creative.autoTranscribe ||
        creative.captionAnalyzeSpeakers ||
        creative.sourceExportId !== body.composition.sourceExportId ||
        creative.durationFrames !== body.composition.durationFrames
      )
        throw badRequest('Transcript receipt source mismatch.');
      p.phase = 'done';
      p.stage = 'Word timestamps returned; no video encoded';
      p.encoder = 'cpu';
      return { bytes: Buffer.alloc(0), creative };
    }
    const matteOnly = 'composition' in body && body.depthPreviewOnly === true;
    const expectedName = matteOnly
      ? '.kemokem-processing/jobs/' + p.jobId + '/result.mp4'
      : 'ugc-' + p.jobId + '.mp4';
    if (
      status.state !== 'SUCCEEDED' ||
      !status.result ||
      status.name !== expectedName ||
      !!status.result.depthPreviewOnly !== matteOnly
    )
      throw badRequest('Invalid processing receipt; verify the selected agent and worker versions.');
    if (p.phase !== 'retrieve') {
      p.phase = 'retrieve';
      p.stage = 'Retrieving verified MP4 from ' + p.label;
      return null;
    }
    const result = status.result;
    if (
      !/^[a-f0-9]{64}$/.test(result.sha) ||
      !Number.isSafeInteger(result.size) ||
      result.size <= 0 ||
      result.size > (matteOnly ? 64 : 200) * 1024 * 1024
    )
      throw badRequest('Invalid remote output size or checksum.');
    const response = await transfer(signedFile(agent, 'stream', status.name), {
      redirect: 'error',
      signal: AbortSignal.timeout(300000),
    });
    if (!response.ok || !response.body) throw badRequest('Cannot retrieve completed MP4.');
    const reader = response.body.getReader(),
      chunks: Buffer[] = [],
      hash = createHash('sha256');
    let size = 0;
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        size += r.value.length;
        if (size > result.size) throw badRequest('Remote output exceeds receipt.');
        hash.update(r.value);
        chunks.push(Buffer.from(r.value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (size !== result.size || hash.digest('hex') !== result.sha)
      throw badRequest('Remote output checksum mismatch.');
    if (smart.mode === 'analyze' && !result.plan)
      throw badRequest('Remote analysis did not produce a cut plan.');
    if (!result.report && !('composition' in body && body.depthPreviewOnly))
      throw badRequest('Remote output missing quality report.');
    const creative = 'composition' in body ? creativeCompositionSchema.parse(result.creative) : undefined;
    if (
      creative &&
      'composition' in body &&
      (creative.sourceExportId !== body.composition.sourceExportId ||
        creative.durationFrames !== body.composition.durationFrames)
    )
      throw badRequest('Creative receipt source mismatch.');
    if (!matteOnly)
      await ctx.db.execute(
        sql`update storage_roots set scan_requested_at=now(),updated_at=now() where id=${agent.root.id} and org_id=${ctx.orgId} and state='ACTIVE' and retired_at is null`,
      );
    p.phase = 'done';
    p.stage = 'Verified MP4 returned to Ubuntu';
    p.encoder = result.encoder;
    return { bytes: Buffer.concat(chunks), plan: result.plan, report: result.report, creative };
  } catch (e) {
    if (
      e instanceof AppError &&
      [409, 503].includes(e.status) &&
      Date.now() - Date.parse(p.startedAt) < 30 * 60_000
    ) {
      p.stage =
        e.status === 409 ? 'Waiting for worker capacity' : 'Worker connection interrupted; will retry';
      return null;
    }
    throw e;
  }
}
export async function cancelVideoProcessing(ctx: Ctx, p: ProcessingRun) {
  if (p.target !== 'windows' || ['prepare', 'stage', 'done'].includes(p.phase)) return true;
  const agent = await resolveAgent(ctx, p.config.rootId);
  await call(agent, { action: 'cancel', job: p.jobId });
  const status = await call<Receipt>(agent, { action: 'status', job: p.jobId });
  return status.state !== 'RUNNING';
}

/** Reference analysis shares the signed Windows video worker and its checksum cache. */
export async function runReferenceAnalysis(
  ctx: Ctx,
  rootId: string,
  job: string,
  bytes: Buffer,
  options: { personDetection?: boolean; sam2MaskTrackIds?: string[] } = {},
) {
  const { analysisManifestSchema } = await import('./telegram-video-analysis');
  const { attachPersonTracks } = await import('./reference-person-tracking');
  if (!z.uuid().safeParse(job).success || !bytes.length || bytes.length > 20 * 1024 * 1024)
    throw badRequest('Invalid reference analysis input.');
  const agent = await resolveAgent(ctx, rootId);
  const sha = createHash('sha256').update(bytes).digest('hex'),
    size = bytes.length;
  await call(agent, { action: 'capabilities' });
  let cached = await call<{ hit: boolean }>(agent, { action: 'cache', sha, size });
  if (!cached.hit) {
    const response = await transfer(signedFile(agent, 'upload', '.kemokem-processing/cache/' + sha), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(300000),
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
      body: new Uint8Array(bytes),
    });
    if (!response.ok && response.status !== 409) throw badRequest('Reference cache upload failed.');
    cached = await call(agent, { action: 'cache', sha, size });
    if (!cached.hit) throw badRequest('Reference cache checksum failed.');
  }
  const receipt = await call<{ state: string; result?: { referenceOnly?: boolean; manifest?: unknown } }>(
    agent,
    {
      action: 'start',
      job,
      manifest: {
        version: 1,
        job,
        body: {
          referenceOnly: true,
          ...(options.personDetection ? { personDetection: true } : {}),
          ...(options.sam2MaskTrackIds?.length
            ? { sam2Mask: { selectedTrackIds: options.sam2MaskTrackIds } }
            : {}),
        },
        files: { 'source-0': { sha, size } },
      },
    },
  );
  let current = receipt;
  const deadline = Date.now() + 31 * 60_000;
  while (current.state === 'RUNNING' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    current = await call(agent, { action: 'status', job });
  }
  if (current.state !== 'SUCCEEDED' || !current.result?.referenceOnly)
    throw badRequest('Reference worker did not complete. Inspect the processing job before retrying.');
  const manifest = analysisManifestSchema.parse(current.result.manifest);
  if (
    manifest.sha256 !== sha ||
    !manifest.artifacts ||
    (options.personDetection && !manifest.personAnalysis) ||
    (options.sam2MaskTrackIds?.length && !manifest.sam2Mask)
  )
    throw badRequest('Reference receipt checksum mismatch.');
  return {
    ...manifest,
    personAnalysis: manifest.personAnalysis
      ? attachPersonTracks(manifest.personAnalysis, manifest.candidateCuts)
      : undefined,
    storageRootId: rootId,
  };
}

export async function readRemoteReferencePage(
  ctx: Ctx,
  rootId: string,
  job: string,
  manifest: import('./telegram-video-analysis').AnalysisManifest,
  index: number,
) {
  if (!z.uuid().safeParse(job).success || !Number.isInteger(index) || index < 0)
    throw badRequest('Invalid reference page.');
  const page = manifest.pages[index];
  if (!page || !manifest.artifacts) throw badRequest('Reference page is unavailable.');
  const agent = await resolveAgent(ctx, rootId);
  const prefix = 'page-' + String(index).padStart(3, '0') + '-';
  async function read(name: string) {
    const expected = manifest.artifacts?.[prefix + name + '.jpg'];
    if (!expected) throw badRequest('Reference artifact is unavailable.');
    const response = await transfer(
      signedFile(agent, 'stream', '.kemokem-processing/jobs/' + job + '/analysis/' + prefix + name + '.jpg'),
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok || Number(response.headers.get('content-length')) > 500000)
      throw badRequest('Reference artifact could not be retrieved.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== expected.size || createHash('sha256').update(bytes).digest('hex') !== expected.sha)
      throw badRequest('Reference artifact checksum mismatch.');
    return bytes.toString('base64');
  }
  const sheets = [];
  for (let i = 1; i <= page.sheets; i++) sheets.push(await read(String(i)));
  return {
    ...page,
    sheets,
    detail: await read('detail'),
    pose: manifest.pose?.filter((p) => p.second >= page.start && p.second < page.end),
  };
}

export async function referenceWorkerStatus(ctx: Ctx, rootId: string) {
  const agent = await resolveAgent(ctx, rootId);
  return call<{ version: number; referenceAnalysis: boolean; referenceAssembly?: boolean }>(agent, {
    action: 'capabilities',
  });
}

export type ReferenceAssemblyProgress = {
  job: string;
  phase: 'STAGE' | 'DISPATCH' | 'POLL';
  files: Record<string, { sha: string; size: number }>;
};

/** Advance one durable, idempotent step on the selected processing worker. */
export async function advanceReferenceAssembly(
  ctx: Ctx,
  rootId: string,
  progress: ReferenceAssemblyProgress,
  input: { original: string; replacement: string; durations: number[]; index: number },
): Promise<{
  progress: ReferenceAssemblyProgress;
  stage: string;
  result?: { sha: string; size: number; name: string };
}> {
  const body = referenceAssemblyBody.parse({
    referenceAssembly: true,
    durations: input.durations,
    index: input.index,
  });
  if (!z.uuid().safeParse(progress.job).success) throw badRequest('Invalid assembly job.');
  const p = structuredClone(progress);
  try {
    const agent = await resolveAgent(ctx, rootId);
    if (p.phase === 'STAGE') {
      const ids = [input.original, input.replacement];
      const index = ids.findIndex((_, i) => !p.files['source-' + i]);
      if (index >= 0) {
        const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, ids[index]!, 160 * 1024 * 1024);
        const sha = createHash('sha256').update(media.bytes).digest('hex'),
          size = media.bytes.length;
        if (!size) throw badRequest('Empty assembly input.');
        let hit = await call<{ hit: boolean }>(agent, { action: 'cache', sha, size });
        if (!hit.hit) {
          const response = await transfer(signedFile(agent, 'upload', '.kemokem-processing/cache/' + sha), {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(300000),
            headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
            body: new Uint8Array(media.bytes),
          });
          if (!response.ok && response.status !== 409) throw badRequest('Assembly input upload failed.');
          hit = await call<{ hit: boolean }>(agent, { action: 'cache', sha, size });
          if (!hit.hit) throw badRequest('Assembly input checksum failed.');
        }
        p.files['source-' + index] = { sha, size };
        return { progress: p, stage: 'Staged assembly input ' + (index + 1) + '/2' };
      }
      p.phase = 'DISPATCH';
    }
    if (p.phase === 'DISPATCH') {
      await call(agent, {
        action: 'start',
        job: p.job,
        manifest: { version: 1, job: p.job, body, files: p.files },
      });
      p.phase = 'POLL';
      return { progress: p, stage: 'Assembly queued' };
    }
    const receipt = await call<
      Receipt & { result?: { sha: string; size: number; referenceAssembly?: boolean } }
    >(agent, {
      action: 'status',
      job: p.job,
    });
    if (receipt.state === 'MISSING') {
      p.phase = 'DISPATCH';
      return { progress: p, stage: 'Restoring assembly dispatch' };
    }
    if (receipt.state === 'RUNNING') return { progress: p, stage: receipt.stage };
    if (
      receipt.state !== 'SUCCEEDED' ||
      !receipt.result ||
      !('referenceAssembly' in receipt.result) ||
      receipt.result.referenceAssembly !== true ||
      receipt.name !== 'ugc-' + p.job + '.mp4' ||
      !/^[a-f0-9]{64}$/.test(receipt.result.sha) ||
      !Number.isSafeInteger(receipt.result.size) ||
      receipt.result.size <= 0 ||
      receipt.result.size > 200 * 1024 * 1024
    )
      throw badRequest('Assembly failed or returned an invalid receipt. Inspect the processing job.');
    await ctx.db.execute(sql`update storage_roots set scan_requested_at=now(),updated_at=now()
      where id=${rootId} and org_id=${ctx.orgId} and state='ACTIVE' and retired_at is null`);
    return {
      progress: p,
      stage: 'Waiting for indexed assembly',
      result: {
        sha: receipt.result.sha,
        size: receipt.result.size,
        name: receipt.name,
      },
    };
  } catch (error) {
    if (error instanceof AppError && [409, 503].includes(error.status))
      return { progress: p, stage: 'Waiting for processing worker' };
    throw error;
  }
}
