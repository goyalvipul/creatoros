import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat, rename, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sql, type Db } from '@creatoros/db';
import { getDeviceSigningKey, signAgentFetch } from './devices';
import { reachableScannerEndpoint, scannerEndpoints } from './scanner-endpoints';
import { badRequest, type ServiceEnv } from './types';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX = 4 * 1024 ** 3;
type Root = { id: string; deviceId: string; path: string; os: string; urls: string[]; hint: string | null };
export type FaceAgentBinding = { inputRoot: string; outputRoot: string };
export type FaceAgent = { input: Root; output: Root; base: string; key: string };
type Result = { ok: true; name: string; sha256: string; size: number };
type Recipe = {
  action: 'source' | 'prepare' | 'part' | 'assemble' | 'inspect' | 'cleanup';
  job: string;
  root: string;
  sourceRoot?: string;
  sourcePath?: string;
  sha?: string;
  index?: number;
  start?: number;
  count?: number;
  padded?: number;
  fps?: string;
  rate?: number;
  audio?: boolean;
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
      !result.name.startsWith('kk_face_' + recipe.job.toLowerCase() + '_'))
  )
    throw badRequest('Invalid local face media receipt.');
  return result;
}
function signedFile(agent: FaceAgent, route: 'upload' | 'stream', name: string) {
  const path = faceAgentPath(agent.input, name);
  const exp = Math.floor(Date.now() / 1000) + 300;
  const url = new URL('/v1/' + route, agent.base);
  url.search = new URLSearchParams({
    root: agent.input.id,
    path,
    exp: String(exp),
    sig: signAgentFetch(agent.key, agent.input.id, path, exp),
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
  const size = (await stat(local)).size;
  if (size <= 0 || size > MAX) throw badRequest('Source is outside the agent transfer size limit.');
  // Original bytes only; never transfer a lossless-expanded intermediate.
  const response = await fetch(signedFile(agent, 'upload', name), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) },
    body: Readable.toWeb(createReadStream(local)) as unknown as BodyInit,
    duplex: 'half',
    redirect: 'error',
    signal: AbortSignal.timeout(10 * 60_000),
  } as RequestInit);
  if (!response.ok)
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
