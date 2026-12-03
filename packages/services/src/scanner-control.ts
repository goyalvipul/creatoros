import { randomUUID } from 'node:crypto';
import { and, devices, eq, sql, type Db } from '@creatoros/db';
import { audit } from './audit';
import type { AuthedAgent } from './devices';
import { isTailnetIp, probeScannerEndpoint, scannerEndpoints } from './scanner-endpoints';
import { conflict, notFound, type Ctx, type ServiceEnv } from './types';

const CHECK_INTERVAL_MS = 60_000;
const RESTART_WINDOW_MS = 5 * 60_000;
type ScannerDevice = Pick<
  typeof devices.$inferSelect,
  'id' | 'orgId' | 'state' | 'listenUrls' | 'tailscaleHint' | 'load'
>;

function controlObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Only fresh, owner-issued commands may be returned to the authenticated scanner. */
export function pendingScannerRestart(load: Record<string, unknown>, now = new Date()) {
  const request = controlObject(load._scannerRestart);
  if (
    request.state !== 'PENDING' ||
    typeof request.id !== 'string' ||
    typeof request.expiresAt !== 'string' ||
    Date.parse(request.expiresAt) <= now.getTime()
  )
    return {};
  return { scannerRestartId: request.id, scannerRestartUntil: request.expiresAt };
}

/** Periodic diagnostics only contact literal private addresses on the standard
 * scanner port, or the explicitly configured Docker host. No DNS resolution of
 * device-supplied names or arbitrary port probing. Custom endpoints still work
 * for the existing explicitly initiated signed media transfers. */
export function automaticProbeAllowed(base: string, loopback?: string): boolean {
  const url = new URL(base);
  if (url.port !== '7755') return false;
  const host = url.hostname;
  if (loopback && host === loopback) return true;
  if (isTailnetIp(host as string | null)) return true;
  const pieces = host.split('.');
  if (pieces.length !== 4 || pieces.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a, b] = pieces.map(Number);
  return a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168);
}

async function checkDevice(
  db: Db,
  env: ServiceEnv,
  row: ScannerDevice,
  now: Date,
  fetchImpl: typeof fetch = fetch,
) {
  const checkedAt = now.toISOString();
  const loopback = env.processEnv.AGENT_LOOPBACK_HOST;
  const endpoints = scannerEndpoints(row.listenUrls, row.tailscaleHint, loopback).slice(0, 10);
  const results = await Promise.all(
    endpoints.map(async (endpoint) => {
      const kind = isTailnetIp(new URL(endpoint).hostname) ? 'TAILSCALE' : 'LAN';
      if (!automaticProbeAllowed(endpoint, loopback))
        return { endpoint, kind, reachable: null, latencyMs: null };
      return { endpoint, kind, ...(await probeScannerEndpoint(endpoint, fetchImpl)) };
    }),
  );
  const selected = results.find((r) => r.reachable === true);
  const status = selected
    ? 'REACHABLE'
    : results.some((r) => r.reachable === false)
      ? 'UNREACHABLE'
      : 'NOT_CONFIGURED';
  const diagnostic = { status, checkedAt, selectedEndpoint: selected?.endpoint ?? null, endpoints: results };
  // Compare the endpoint snapshot, so a slow probe cannot overwrite the
  // diagnosis after a network change. Preserve last success across failures.
  await db
    .update(devices)
    .set({
      load: sql`jsonb_set(${devices.load}, '{_scannerConnectivity}',
      ${JSON.stringify(diagnostic)}::jsonb || jsonb_build_object('lastSuccessAt',
      case when ${Boolean(selected)} then ${checkedAt}::text
      else ${devices.load}->'_scannerConnectivity'->>'lastSuccessAt' end), true)`,
    })
    .where(
      and(
        eq(devices.id, row.id),
        eq(devices.orgId, row.orgId),
        eq(devices.state, 'ONLINE'),
        sql`to_jsonb(${devices.listenUrls}) = ${JSON.stringify(row.listenUrls)}::jsonb`,
        sql`${devices.tailscaleHint} is not distinct from ${row.tailscaleHint}::text`,
        sql`coalesce(${devices.load}->'_scannerConnectivity'->>'checkedAt','') <= ${checkedAt}`,
      ),
    );
  return diagnostic;
}

export async function testScannerConnection(ctx: Ctx, id: string, fetchImpl: typeof fetch = fetch) {
  const [row] = await ctx.db
    .select()
    .from(devices)
    .where(and(eq(devices.id, id), eq(devices.orgId, ctx.orgId)));
  if (!row) throw notFound('Device');
  if (row.state !== 'ONLINE') throw conflict('The scanner must be online before testing its connection.');
  return checkDevice(ctx.db, ctx.env, row, ctx.now(), fetchImpl);
}

/** Runs from the existing worker liveness job; no extra scheduler or service. */
export async function probeDueScanners(
  db: Db,
  env: ServiceEnv,
  now = new Date(),
  fetchImpl: typeof fetch = fetch,
) {
  const cutoff = new Date(now.getTime() - CHECK_INTERVAL_MS).toISOString();
  const rows = await db
    .select()
    .from(devices)
    .where(
      and(
        eq(devices.state, 'ONLINE'),
        sql`coalesce(${devices.load}->'_scannerConnectivity'->>'checkedAt','') < ${cutoff}`,
      ),
    )
    .orderBy(sql`coalesce(${devices.load}->'_scannerConnectivity'->>'checkedAt','')`)
    .limit(4);
  await Promise.all(rows.map((row) => checkDevice(db, env, row, now, fetchImpl)));
  return rows.length;
}

export async function requestScannerRestart(ctx: Ctx, id: string) {
  const now = ctx.now();
  const request = {
    id: randomUUID(),
    state: 'PENDING',
    requestedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + RESTART_WINDOW_MS).toISOString(),
  };
  const [row] = await ctx.db
    .update(devices)
    .set({
      load: sql`jsonb_set(${devices.load}, '{_scannerRestart}', ${JSON.stringify(request)}::jsonb, true)`,
    })
    .where(
      and(
        eq(devices.id, id),
        eq(devices.orgId, ctx.orgId),
        eq(devices.state, 'ONLINE'),
        sql`jsonb_typeof(${devices.load}->'scannerListenerReady') = 'boolean'`,
        sql`(coalesce(${devices.load}->'_scannerRestart'->>'state','') <> 'PENDING'
      or coalesce(${devices.load}->'_scannerRestart'->>'expiresAt','') <= ${now.toISOString()})`,
      ),
    )
    .returning({ id: devices.id });
  if (!row)
    throw conflict(
      'Scanner is offline, needs a recovery-capable agent update, or already has a pending restart.',
    );
  await audit(ctx, 'device.scanner_restart.requested', { type: 'device', id }, undefined, {
    requestId: request.id,
  });
  return request;
}

export async function completeScannerRestart(db: Db, agent: AuthedAgent, id: string) {
  const [row] = await db
    .update(devices)
    .set({
      load: sql`jsonb_set(${devices.load}, '{_scannerRestart}',
      (${devices.load}->'_scannerRestart') || jsonb_build_object('state','SUCCEEDED','completedAt',${new Date().toISOString()}::text), true)`,
    })
    .where(
      and(
        eq(devices.id, agent.deviceId),
        eq(devices.orgId, agent.orgId),
        eq(devices.state, 'ONLINE'),
        sql`${devices.load}->'_scannerRestart'->>'id' = ${id}`,
        sql`${devices.load}->'_scannerRestart'->>'state' = 'PENDING'`,
      ),
    )
    .returning({ id: devices.id });
  if (!row) {
    const [current] = await db
      .select({ load: devices.load })
      .from(devices)
      .where(and(eq(devices.id, agent.deviceId), eq(devices.orgId, agent.orgId)));
    const previous = controlObject(current?.load._scannerRestart);
    if (previous.id === id && previous.state === 'SUCCEEDED') return { ok: true };
    throw conflict('Scanner restart request no longer matches.');
  }
  await audit(
    { db, orgId: agent.orgId, actor: { type: 'agent', id: agent.deviceId }, userId: null },
    'device.scanner_restart.completed',
    { type: 'device', id: agent.deviceId },
    undefined,
    { requestId: id },
  );
  return { ok: true };
}
