import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat, rename, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sql, fileInstances, logicalAssets, assetVersions, assetFileLinks, eq, type Db } from '@creatoros/db';
import { canonicalPath, type PathOs } from '@creatoros/domain';
import { getDeviceSigningKey, signAgentFetch } from './devices';
import { reachableScannerEndpoint, scannerEndpoints } from './scanner-endpoints';
import { badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX = 4 * 1024 ** 3;
type Root = { id: string; deviceId: string; path: string; os: string; urls: string[]; hint: string | null };
export type FaceAgentBinding = { inputRoot: string; outputRoot: string };
export type FaceAgent = { input: Root; output: Root; base: string; key: string };
type Result = { ok: true; name: string; sha256: string; size: number };
type Recipe = {
  action: 'source' | 'prepare' | 'part' | 'assemble' | 'inspect' | 'cleanup' | 'publish';
  job: string;
  root: string;
  sourceRoot?: string;
  destRoot?: string;
  sourcePath?: string;
  sha?: string;
  index?: number;
  start?: number;
  count?: number;
  padded?: number;
  fps?: string;
  rate?: number;
  audio?: boolean;
  reuse?: boolean;
  width?: number;
  height?: number;
  rawWidth?: number;
  rawHeight?: number;
  crf?: number;
  parts?: number;
  color?: string[];
};

export function faceAgentBinding(env: ServiceEnv, workerId: string): FaceAgentBinding | null {
  const raw = env.processEnv.FACE_AGENT_ROOTS;
  if (!raw) return null;
  let data: Record<string, FaceAgentBinding>;
  try {
    data = JSON.parse(raw);
  } catch {
    throw badRequest('Invalid FACE_AGENT_ROOTS configuration.');
  }
  const binding = data?.[workerId];
  if (!binding) return null;
  if (
    !UUID.test(binding.inputRoot) ||
    !UUID.test(binding.outputRoot) ||
    binding.inputRoot === binding.outputRoot
  )
    throw badRequest('Configure distinct ComfyUI input and output root IDs.');
  return binding;
}
async function root(db: Db, org: string, id: string) {
  const result = await db.execute(
    sql`select r.id,r.device_id as "deviceId",r.display_path as path,r.path_os as os,d.listen_urls as urls,d.tailscale_hint as hint from storage_roots r join devices d on d.id=r.device_id and d.org_id=r.org_id where r.id=${id} and r.org_id=${org} and r.state='ACTIVE' and r.retired_at is null and d.state='ONLINE'`,
  );
  const r = result.rows[0] as Root | undefined;
  if (!r) throw badRequest('The configured face media root is not active on an online agent.');
  return r;
}
export async function resolveFaceAgent(
  db: Db,
  env: ServiceEnv,
  org: string,
  binding: FaceAgentBinding,
): Promise<FaceAgent> {
  const [input, output] = await Promise.all([
    root(db, org, binding.inputRoot),
    root(db, org, binding.outputRoot),
  ]);
  if (input.deviceId !== output.deviceId)
    throw badRequest('Face media input and output roots must be on the same agent.');
  const key = await getDeviceSigningKey(env, input.deviceId, db);
  const base = await reachableScannerEndpoint(
    scannerEndpoints(input.urls, input.hint, env.processEnv.AGENT_LOOPBACK_HOST),
  );
  if (!base || !key) throw badRequest('Face media agent is not reachable or paired.');
  return { input, output, base, key };
}
export function faceAgentPath(root: Root, name: string) {
  if (
    !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) ||
    name.split('/').some((part) => part === '..' || part === '.')
  )
    throw badRequest('Invalid face media filename.');
  const sep = root.os === 'windows' ? '\\' : '/';
  return root.path.replace(/[\\/]+$/, '') + sep + name.split('/').join(sep);
}
export function faceScratch(job: string, suffix: string) {
  if (!UUID.test(job) || !/^[a-z0-9_.-]+$/.test(suffix)) throw badRequest('Invalid face media scratch name.');
  return 'kk_face_' + job.toLowerCase() + '_' + suffix;
}
export async function faceAgentCall(agent: FaceAgent, recipe: Omit<Recipe, 'root'>) {
  const body = JSON.stringify({ ...recipe, root: agent.input.id });
  const exp = Math.floor(Date.now() / 1000) + 240;
  const sig = signAgentFetch(
    agent.key,
    'face-media-v1',
    createHash('sha256').update(body).digest('hex'),
    exp,
  );
  const url = new URL('/v1/face-media', agent.base);
  url.search = new URLSearchParams({ exp: String(exp), sig }).toString();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(13 * 60_000),
  });
  if (!response.ok) throw badRequest('Local face media agent: ' + (await response.text()).slice(0, 800));
  const result = (await response.json()) as Result;
  if (result.ok !== true) throw badRequest('Local face media agent did not confirm the operation.');
  if (
    recipe.action !== 'cleanup' &&
    (!/^[a-f0-9]{64}$/.test(result.sha256) ||
      !Number.isSafeInteger(result.size) ||
      result.size <= 0 ||
      result.size > MAX ||
      (recipe.action === 'publish'
        ? result.name !== 'refined-' + recipe.job.toLowerCase() + '.mp4'
        : !result.name.startsWith('kk_face_' + recipe.job.toLowerCase() + '_')))
  )
    throw badRequest('Invalid local face media receipt.');
  return result;
}
function signedFile(agent: FaceAgent, route: 'upload' | 'stream', name: string, target = agent.input) {
  const path = faceAgentPath(target, name);
  const exp = Math.floor(Date.now() / 1000) + 300;
  const url = new URL('/v1/' + route, agent.base);
  url.search = new URLSearchParams({
    root: target.id,
    path,
    exp: String(exp),
    sig: signAgentFetch(agent.key, target.id, path, exp),
  }).toString();
  return url;
}
export async function faceStageSource(
  db: Db,
  org: string,
  agent: FaceAgent,
  job: string,
  local: string,
  expectedHash: string,
  fileId?: string,
  localOutputPath?: string,
) {
  const name = faceScratch(job, 'source.mp4');
  const dest = faceAgentPath(agent.input, name);
  const existing = await faceAgentCall(agent, { action: 'inspect', job, sourcePath: dest }).catch(() => null);
  if (existing) {
    if (existing.sha256 !== expectedHash) throw badRequest('Staged source checksum mismatch.');
    return;
  }
  if (fileId) {
    const r = await db.execute(
      sql`select f.display_path as path,f.root_id as "rootId" from file_instances f join storage_roots s on s.id=f.root_id and s.org_id=f.org_id where f.id=${fileId} and f.org_id=${org} and f.device_id=${agent.input.deviceId} and f.archived_at is null and f.availability='AVAILABLE' and s.state='ACTIVE' and s.retired_at is null`,
    );
    const source = r.rows[0] as { path: string; rootId: string } | undefined;
    if (source) {
      const copied = await faceAgentCall(agent, {
        action: 'source',
        job,
        sourceRoot: source.rootId,
        sourcePath: source.path,
        sha: expectedHash,
      });
      if (copied.sha256 !== expectedHash) throw badRequest('Local source checksum mismatch.');
      return;
    }
  }
  if (localOutputPath) {
    const sourcePath = (() => {
      try {
        return faceAgentPath(agent.output, localOutputPath);
      } catch {
        return null;
      }
    })();
    if (sourcePath) {
      const copied = await faceAgentCall(agent, {
        action: 'source',
        job,
        sourceRoot: agent.output.id,
        sourcePath,
        sha: expectedHash,
      }).catch(() => null);
      if (copied) {
        if (copied.sha256 !== expectedHash) throw badRequest('Local LTX output checksum mismatch.');
        return;
      }
      const recovered = await faceAgentCall(agent, { action: 'inspect', job, sourcePath: dest }).catch(
        () => null,
      );
      if (recovered) {
        if (recovered.sha256 !== expectedHash) throw badRequest('Staged LTX source checksum mismatch.');
        return;
      }
    }
  }
  const size = (await stat(local)).size;
  if (size <= 0 || size > MAX) throw badRequest('Source is outside the agent transfer size limit.');
  if ((await faceFileHash(local)) !== expectedHash) throw badRequest('Original source checksum changed.');
  // Original bytes only; never transfer a lossless-expanded intermediate.
  const response = await fetch(signedFile(agent, 'upload', name), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
    body: Readable.toWeb(createReadStream(local)) as unknown as BodyInit,
    duplex: 'half',
    redirect: 'error',
    signal: AbortSignal.timeout(10 * 60_000),
  } as RequestInit);
  if (!response.ok && response.status !== 409)
    throw badRequest(
      'Agent source transfer failed (' + response.status + '). Retry after checking the staging directory.',
    );
  const verified = await faceAgentCall(agent, { action: 'inspect', job, sourcePath: dest });
  if (verified.sha256 !== expectedHash || verified.size !== size)
    throw badRequest('Transferred source checksum mismatch.');
}
export async function retrieveFaceAgentFile(agent: FaceAgent, result: Result, dest: string) {
  const response = await fetch(signedFile(agent, 'stream', result.name), {
    redirect: 'error',
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok || !response.body) throw badRequest('Cannot retrieve verified local refinement output.');
  const temp = dest + '.agent.part';
  let size = 0;
  const hash = createHash('sha256');
  try {
    await pipeline(
      Readable.fromWeb(response.body as import('stream/web').ReadableStream),
      new Transform({
        transform(chunk: Buffer, _encoding, cb) {
          size += chunk.length;
          if (size > result.size) return cb(badRequest('Agent output exceeds verified size.'));
          hash.update(chunk);
          cb(null, chunk);
        },
      }),
      createWriteStream(temp),
    );
    if (size !== result.size || hash.digest('hex') !== result.sha256)
      throw badRequest('Agent output checksum mismatch.');
    await rename(temp, dest);
  } finally {
    await rm(temp, { force: true });
  }
}
export async function checkFaceComfyInput(origin: string, name: string) {
  const url = new URL('/view', origin);
  url.search = new URLSearchParams({ filename: name, type: 'input' }).toString();
  const response = await fetch(url, {
    headers: { range: 'bytes=0-0' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  if (!response.ok)
    throw badRequest(
      'Mapped input root is not visible to this ComfyUI worker. Verify the GPU-to-agent mapping.',
    );
}

export async function faceFileHash(file: string) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}

/** Only called after final face media validation. The final MP4 is not a user-supplied path. */
export async function saveVerifiedFaceLibrary(
  ctx: Ctx,
  job: string,
  destination: { rootId: string; brandId: string },
  file: string,
  expected: string,
  tech: { width: number; height: number; durationMs: number; hasAudio: boolean },
  binding?: FaceAgentBinding,
) {
  if (!UUID.test(job) || !/^[a-f0-9]{64}$/.test(expected))
    throw badRequest('Invalid verified output receipt.');
  const creator = await ctx.db.execute(
    sql`select id from brands where id=${destination.brandId} and org_id=${ctx.orgId} and active and deleted_at is null`,
  );
  if (!creator.rows.length) throw notFound('Creator');
  const target = await root(ctx.db, ctx.orgId, destination.rootId);
  const key = await getDeviceSigningKey(ctx.env, target.deviceId, ctx.db);
  const base = await reachableScannerEndpoint(
    scannerEndpoints(target.urls, target.hint, ctx.env.processEnv.AGENT_LOOPBACK_HOST),
  );
  if (!base || !key) throw badRequest('Destination Library agent is not reachable or paired.');
  const targetAgent: FaceAgent = { input: target, output: target, key, base };
  const name = 'refined-' + job.toLowerCase() + '.mp4';
  const displayPath = faceAgentPath(target, name);
  const canonical = canonicalPath(displayPath, (target.os === 'windows' ? 'windows' : 'posix') as PathOs);
  const size = (await stat(file)).size;
  if (size < 1 || size > MAX || (await faceFileHash(file)) !== expected)
    throw badRequest('Verified output changed or is outside the 4 GiB transfer limit.');
  // An existing deterministic filename is accepted only if its bytes are identical. This also
  // repairs an uncertain previous upload or scanner indexing race without overwriting anything.
  async function remoteVerified() {
    const response = await fetch(signedFile(targetAgent, 'stream', name), {
      redirect: 'error',
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (response.status === 404) return false;
    if (!response.ok || !response.body) throw badRequest('Could not verify the destination Library file.');
    const reader = response.body.getReader();
    const hash = createHash('sha256');
    let read = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        read += next.value.byteLength;
        if (read > size) throw conflict('Existing Library file differs from the verified refinement.');
        hash.update(next.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    if (read !== size || hash.digest('hex') !== expected)
      throw conflict('Existing Library file differs from the verified refinement.');
    return true;
  }
  let ready = false;
  if (binding) {
    const agent = await resolveFaceAgent(ctx.db, ctx.env, ctx.orgId, binding).catch(() => null);
    if (agent?.input.deviceId === target.deviceId) {
      const local = await faceAgentCall(agent, {
        action: 'inspect',
        job,
        sourcePath: faceAgentPath(agent.input, faceScratch(job, 'final.mp4')),
      }).catch(() => null);
      if (local) {
        if (local.sha256 !== expected || local.size !== size)
          throw badRequest('Local final differs from verified refinement.');
        const published = await faceAgentCall(agent, {
          action: 'publish',
          job,
          destRoot: target.id,
          sha: expected,
        });
        if (published.sha256 !== expected || published.size !== size)
          throw badRequest('Published file checksum mismatch.');
        ready = true;
      }
    }
  }
  if (!ready && !(await remoteVerified())) {
    const response = await fetch(signedFile(targetAgent, 'upload', name), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
      body: Readable.toWeb(createReadStream(file)) as unknown as BodyInit,
      duplex: 'half',
      redirect: 'error',
      signal: AbortSignal.timeout(10 * 60_000),
    } as RequestInit);
    if (!response.ok && response.status !== 409)
      throw badRequest('Library agent refused the verified output (' + response.status + ').');
    if (!(await remoteVerified()))
      throw badRequest('Library destination did not confirm the verified output.');
  }
  return ctx.db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(fileInstances)
      .values({
        orgId: ctx.orgId,
        rootId: target.id,
        deviceId: target.deviceId,
        displayPath,
        canonicalPath: canonical,
        fileName: name,
        ext: 'mp4',
        mime: 'video/mp4',
        size,
        mtime: ctx.now(),
        availability: 'AVAILABLE',
        fileType: 'VIDEO',
        probeState: 'PENDING',
        tech,
        stableObservations: 2,
      })
      .onConflictDoNothing()
      .returning({ id: fileInstances.id });
    const existing = await tx.execute(
      sql`select id from file_instances where org_id=${ctx.orgId} and root_id=${target.id} and canonical_path=${canonical} and archived_at is null and size=${size} and file_type::text='VIDEO' limit 1`,
    );
    const fileId = inserted?.id ?? (existing.rows[0] as { id: string } | undefined)?.id;
    if (!fileId) throw conflict('Verified file could not be indexed.');
    const linked = await tx.execute(
      sql`select a.id from asset_file_links l join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id where l.org_id=${ctx.orgId} and l.file_instance_id=${fileId} and a.brand_id=${destination.brandId} limit 1`,
    );
    if (!linked.rows.length) {
      const [asset] = await tx
        .insert(logicalAssets)
        .values({
          orgId: ctx.orgId,
          brandId: destination.brandId,
          kind: 'VIDEO',
          title: name,
          source: 'gateway-upload',
        })
        .returning({ id: logicalAssets.id });
      const [version] = await tx
        .insert(assetVersions)
        .values({ orgId: ctx.orgId, assetId: asset!.id, isMaster: true, createdBy: ctx.userId })
        .returning({ id: assetVersions.id });
      await tx.insert(assetFileLinks).values({
        orgId: ctx.orgId,
        assetVersionId: version!.id,
        fileInstanceId: fileId,
        primaryPreference: true,
        linkReason: 'gateway-upload',
      });
      await tx
        .update(logicalAssets)
        .set({ selectedVersionId: version!.id })
        .where(eq(logicalAssets.id, asset!.id));
    }
    return { fileId };
  });
}
