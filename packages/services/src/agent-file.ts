import { sql, type Db } from '@creatoros/db';
import { AppError, type ServiceEnv } from './types';
import { getDeviceSigningKey, signAgentFetch } from './devices';
import { scannerEndpoints } from './scanner-endpoints';
import { boundedScannerBody, fetchScannerMedia, retryScannerRead } from './scanner-transport';

const rowsOf = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

export interface AgentFile {
  body: ReadableStream<Uint8Array>;
  size: number;
  mime: string;
  name: string;
}

/** Reads one file from the owning agent. The original is not modified. The machine must be online. */
export async function openAgentFile(
  db: Db,
  env: ServiceEnv,
  orgId: string,
  fileInstanceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentFile> {
  const [f] = rowsOf<{
    id: string;
    rootId: string;
    displayPath: string;
    fileName: string;
    mime: string | null;
    size: number;
    availability: string;
    deviceId: string;
    deviceState: string;
    listenUrls: string[];
    tailscaleHint: string | null;
    rootState: string;
  }>(
    await db.execute(sql`
      select f.id, f.root_id as "rootId", f.display_path as "displayPath", f.file_name as "fileName", f.mime, f.size::float8 as size,
             f.availability, d.id as "deviceId", d.state as "deviceState", d.listen_urls as "listenUrls", d.tailscale_hint as "tailscaleHint", r.state as "rootState"
      from file_instances f join devices d on d.id = f.device_id join storage_roots r on r.id = f.root_id
      where f.id = ${fileInstanceId} and f.org_id = ${orgId} and f.archived_at is null`),
  );
  if (!f) throw new AppError(404, 'NOT_FOUND', 'File not found');
  if (f.rootState === 'RETIRED' || f.availability === 'PERMISSION_DENIED')
    throw new AppError(403, 'FILE_ACCESS_DENIED', 'Storage access is disabled for this file.');
  if (f.deviceState !== 'ONLINE' || f.rootState === 'UNREACHABLE')
    throw new AppError(
      503,
      'DEVICE_OFFLINE',
      'The machine that holds this file is offline right now. It is not missing; publish again when it is back.',
    );
  if (['CONFIRMED_MISSING', 'MISSING_CANDIDATE'].includes(f.availability))
    throw new AppError(410, 'FILE_MISSING', 'This file was not found on its machine during the last scan.');
  const key = await getDeviceSigningKey(env, f.deviceId, db);
  if (!key) throw new AppError(503, 'NO_KEY', 'Device cannot serve files.');
  const exp = Math.floor(Date.now() / 1000) + 120;
  const sig = signAgentFetch(key, f.rootId, f.displayPath, exp);
  const loopback = env.processEnv.AGENT_LOOPBACK_HOST;
  const urls = scannerEndpoints(f.listenUrls, f.tailscaleHint, loopback);
  const upstream = await fetchScannerMedia(
    urls,
    { rootId: f.rootId, displayPath: f.displayPath, exp, sig, deviceId: f.deviceId },
    fetchImpl,
  );
  if (!upstream.ok || !upstream.body) {
    void upstream.body?.cancel().catch(() => {});
    throw new AppError(502, 'AGENT_ERROR', 'Scanner returned an invalid media response.');
  }
  const size = Number(upstream.headers.get('content-length') ?? f.size);
  return {
    body: boundedScannerBody(upstream.body, undefined, Number.isFinite(size) && size >= 0 ? size : undefined),
    size: Number.isFinite(size) && size > 0 ? size : f.size,
    mime: f.mime || upstream.headers.get('content-type') || 'application/octet-stream',
    name: f.fileName,
  };
}

/** Read and validate the entire media file before passing it to another system.
 * A transient failure discards partial bytes and restarts the authorized read once. */
export async function readAgentFileBytes(
  db: Db,
  env: ServiceEnv,
  orgId: string,
  fileId: string,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
) {
  return retryScannerRead(async () => {
    const file = await openAgentFile(db, env, orgId, fileId, fetchImpl);
    if (file.size > maxBytes) {
      await file.body.cancel().catch(() => {});
      throw new AppError(413, 'MEDIA_TOO_LARGE', 'The original file exceeds the media size limit.');
    }
    const reader = file.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > maxBytes)
          throw new AppError(413, 'MEDIA_TOO_LARGE', 'The original file exceeds the media size limit.');
        chunks.push(Buffer.from(part.value));
      }
      return { bytes: Buffer.concat(chunks), name: file.name, mime: file.mime };
    } finally {
      await reader.cancel().catch(() => {});
    }
  });
}
