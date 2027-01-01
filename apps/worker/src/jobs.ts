import { backupRuns, desc, eq, organizations, publishDrafts, sql, type Db } from '@creatoros/db';
import {
  createBackup,
  detectNearDuplicates,
  executePublish,
  dispatchAutogen,
  processProjectDriveSync,
  pollRunningLtx,
  submitQueuedLtx,
  evictPreviews,
  linkPendingGenerationOutputs,
  listConnectionsForSync,
  markStaleDevicesOffline,
  probeDueScanners,
  notify,
  scanReminders,
  deliverQueuedPushes,
  processFacebookWebhookEvents,
  processMetaWebhookEvents,
  processTikTokWebhookEvents,
  processOutbox,
  pruneBackups,
  pruneRetentionRows,
  recordHeartbeat,
  refreshInvoiceStatuses,
  renewInstagramTokens,
  restoreTest,
  runActionsEngine,
  runSync,
  snapshotAnalytics,
  reconcileWorkspaceTasks,
  syncDueTaskLinks,
  syncSocialAccount,
  systemCtx,
  verifyBackup,
  advanceLiveSessions,
  type ConnectorOverrides,
  type Runner,
  type ServiceEnv,
} from '@creatoros/services';

export interface WorkerDeps {
  db: Db;
  env: ServiceEnv;
  now?: () => Date;
  overrides?: ConnectorOverrides;
  /** Injectable process runner (tests route pg_dump through `docker exec`). */
  runner?: Runner;
  log?: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
}

const rowsOf = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;
const nowOf = (d: WorkerDeps) => (d.now ?? (() => new Date()))();
const log = (
  d: WorkerDeps,
  level: 'info' | 'warn' | 'error',
  msg: string,
  extra: Record<string, unknown> = {},
) => (d.log ?? (() => {}))(level, msg, extra);

export async function orgIds(db: Db): Promise<string[]> {
  return (await db.select({ id: organizations.id }).from(organizations)).map((o) => o.id);
}

/** Each job isolates failures per organization / connection so one bad record never stalls the rest. */
async function each<T>(d: WorkerDeps, items: T[], name: string, fn: (item: T) => Promise<unknown>) {
  let ok = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await fn(item);
      ok++;
    } catch (e) {
      failed++;
      log(d, 'error', `${name} failed`, {
        err: String(e),
        item: typeof item === 'string' ? item : undefined,
      });
    }
  }
  return { ok, failed };
}

export async function jobLtx(d: WorkerDeps) {
  try {
    await dispatchAutogen(d.db, d.env);
  } catch (e) {
    log(d, 'warn', 'autogen skipped', { err: String(e) });
  }
  const queued = await submitQueuedLtx(d.db, d.env);
  const running = await pollRunningLtx(d.db, d.env);
  const { pollRunningH3, pollRunningQwen, submitQueuedH3, submitQueuedQwen } =
    await import('@creatoros/services');
  const qwenQueued = await submitQueuedQwen(d.db, d.env);
  const qwen = await pollRunningQwen(d.db, d.env);
  const h3Queued = await submitQueuedH3(d.db, d.env);
  const h3 = await pollRunningH3(d.db, d.env);
  const { reconcileLongVideos, runDueAiJobs, expireFaceScratch } = await import('@creatoros/services');
  await reconcileLongVideos(d.db, d.env);
  await expireFaceScratch(d.db, d.env);
  try {
    await runDueAiJobs(d.db, d.env);
  } catch (e) {
    log(d, 'warn', 'ai job skipped', { err: String(e) });
  }
  let trimsExpired = 0;
  let trims = 0;
  try {
    const { expireStaleVideoEdits, runServerVideoTrims } = await import('@creatoros/services');
    trimsExpired = await expireStaleVideoEdits(d.db);
    trims = await runServerVideoTrims(d.db, d.env);
  } catch (e) {
    log(d, 'warn', 'trim skipped', { err: String(e) });
  }
  return {
    queued: queued.length,
    ...running,
    qwenQueued: qwenQueued.length,
    qwen,
    h3Queued: h3Queued.length,
    h3,
    trimsExpired,
    trims,
  };
}

export async function jobDriveSync(d: WorkerDeps) {
  return processProjectDriveSync(d.db, d.env);
}

export async function jobHeartbeat(d: WorkerDeps) {
  await recordHeartbeat(d.db, 'worker', {
    pid: process.pid,
    uptimeS: Math.round(process.uptime()),
    node: process.version,
  });
  return { ok: true };
}

/** Outbox delivery + device liveness: the "something changed" loop. Runs every ~15s. */
export async function jobEvents(d: WorkerDeps) {
  const now = nowOf(d);
  const outbox = await processOutbox(d.db, { now });
  const offline = await markStaleDevicesOffline(d.db, d.env, now);
  let scannerChecks = 0;
  try {
    scannerChecks = await probeDueScanners(d.db, d.env, now);
  } catch (e) {
    log(d, 'warn', 'scanner connectivity diagnostics skipped', { err: String(e) });
  }
  return { outbox, devicesMarkedOffline: offline.length, scannerChecks };
}

/** Follow-up rules, invoice status, generation output linking. Runs every minute. */
export async function jobActions(d: WorkerDeps) {
  const now = nowOf(d);
  const ids = await orgIds(d.db);
  let created = 0;
  let resolved = 0;
  const r = await each(d, ids, 'actions engine', async (orgId) => {
    await refreshInvoiceStatuses(d.db, orgId, now);
    const out = await runActionsEngine(d.db, orgId, now);
    created += out.created;
    resolved += out.resolved;
    await linkPendingGenerationOutputs(d.db, orgId);
  });
  let reminders = { created: 0 };
  let push: { sent: number; failed: number; skipped?: string } = { sent: 0, failed: 0 };
  try {
    reminders = await scanReminders(d.db, now);
  } catch (e) {
    log(d, 'error', 'notification scan failed', { err: String(e) });
  }
  try {
    push = await deliverQueuedPushes(d.db, d.env);
  } catch (e) {
    log(d, 'error', 'push delivery failed', { err: String(e) });
  }
  return { orgs: ids.length, created, resolved, reminders: reminders.created, push, ...r };
}

/** Provider syncs. `fast` = mailbox/Todo (every 5 minutes), `slow` = platform imports (every 30 minutes). */
export async function jobSync(d: WorkerDeps, scope: 'fast' | 'slow' | 'all' = 'all') {
  if (scope !== 'fast')
    await renewInstagramTokens(d.db, d.env, d.overrides).catch((e) =>
      log(d, 'error', 'instagram token renewal failed', { err: String(e) }),
    );
  const conns = await listConnectionsForSync(d.db);
  const fastProviders = new Set(['gmail']);
  const picked = conns.filter((c) =>
    scope === 'all'
      ? true
      : scope === 'fast'
        ? fastProviders.has(c.provider)
        : !fastProviders.has(c.provider),
  );
  const r = await each(d, picked, 'connection sync', (c) => runSync(d.db, d.env, c.id, {}, d.overrides));
  let todo: unknown = null;
  if (scope !== 'slow')
    todo = await syncDueTaskLinks(d.db, d.env, { now: nowOf(d), overrides: d.overrides })
      .then(async (pushed) => ({ ...pushed, ...(await reconcileWorkspaceTasks(d.db, d.env, d.overrides)) }))
      .catch((e) => {
        log(d, 'error', 'todo sync failed', { err: String(e) });
        return null;
      });
  return { connections: picked.length, ...r, todo };
}

/** Once a day at 03:15 America/Vancouver. A second scheduled run the same day is skipped. */
export async function jobBackup(d: WorkerDeps, kind: 'manual' | 'scheduled' = 'scheduled') {
  if (kind === 'scheduled') {
    const recent = (await d.db.execute(sql`
        select 1 as n from backup_runs
        where kind = 'scheduled'
          and state in ('SUCCEEDED', 'VERIFIED', 'RESTORED_TEST')
          and started_at > now() - interval '20 hours'
        limit 1`)) as { rows: { n: number }[] };
    if (recent.rows.length) {
      log(d, 'info', 'scheduled backup skipped; one already succeeded in the last 20 hours');
      return { skipped: true };
    }
  }
  const b = await createBackup(d.db, d.env, { kind, runner: d.runner });
  const v = await verifyBackup(d.db, d.env, b.file, { runner: d.runner, backupRunId: b.id });
  const pruned = await pruneBackups(d.env);
  log(d, 'info', 'backup complete', {
    file: b.file,
    verified: v.ok,
    removed: pruned.removed.length,
    attachmentsRemoved: pruned.attachmentsRemoved.length,
  });
  return {
    file: b.file,
    verified: v.ok,
    pruned: pruned.removed.length,
    attachmentsPruned: pruned.attachmentsRemoved.length,
  };
}

/**
 * Weekly (and on demand): restore the newest backup into a throw-away database and compare rows + relationships.
 * The outcome is recorded on the backup run and a failure raises a CRITICAL notification, so a backup that cannot be
 * restored never goes unnoticed.
 */
export async function jobRestoreTest(d: WorkerDeps) {
  const { listBackupFiles } = await import('./backupFiles');
  const latest = await listBackupFiles(d.env.backupDir);
  if (!latest.length) return { skipped: 'no backups yet' };
  const file = latest[0]!;
  const [run] = await d.db
    .select({ id: backupRuns.id })
    .from(backupRuns)
    .where(eq(backupRuns.target, file))
    .orderBy(desc(backupRuns.startedAt))
    .limit(1);
  try {
    const out = await restoreTest(d.db, d.env, file, { runner: d.runner, backupRunId: run?.id });
    return { file, ...out };
  } catch (e) {
    const message = `Restore test failed: ${(e as Error).message}`.slice(0, 1000);
    if (run) await d.db.update(backupRuns).set({ error: message }).where(eq(backupRuns.id, run.id));
    await each(d, await orgIds(d.db), 'restore-test notification', (orgId) =>
      notify(d.db, {
        orgId,
        type: 'backup.restore_test.failed',
        dedupeKey: `restore-test:${file}`,
        title: 'A backup could not be restored',
        body: message,
        severity: 'CRITICAL',
        deepLink: '/settings?tab=backups',
      }),
    );
    throw e;
  }
}

/** Housekeeping: preview cache LRU, expired rows, daily analytics snapshot and near-duplicate scan. */
export async function jobMaintenance(d: WorkerDeps) {
  const evicted = await evictPreviews(d.db, d.env);
  await d.db.execute(sql`delete from api_idempotency_keys where expires_at < now()`);
  await d.db.execute(sql`delete from oauth_states where expires_at < now() - interval '1 day'`);
  await d.db.execute(
    sql`delete from sessions where expires_at < now() - interval '7 days' or revoked_at < now() - interval '30 days'`,
  );
  await d.db.execute(sql`delete from webhook_receipts where received_at < now() - interval '30 days'`);
  await d.db
    .execute(
      sql`delete from background_jobs where type not like 'heartbeat:%' and created_at < now() - interval '60 days'`,
    )
    .catch(() => null);
  const retention = await pruneRetentionRows(d.db);
  const ids = await orgIds(d.db);
  const now = nowOf(d);
  await each(d, ids, 'analytics snapshot', (orgId) => snapshotAnalytics(d.db, orgId, now));
  const { syncAnalytics } = await import('@creatoros/services');
  const { systemCtx } = await import('@creatoros/services');
  await each(d, ids, 'analytics sync', async (orgId) => {
    try {
      await syncAnalytics(systemCtx({ db: d.db, env: d.env }, orgId), { scheduled: true });
    } catch (e) {
      if (!/does not exist/i.test(String((e as Error).message ?? e))) throw e;
    }
  });
  await each(d, ids, 'near duplicates', (orgId) =>
    detectNearDuplicates({ ...systemCtx({ db: d.db, env: d.env }, orgId), now: () => now }),
  );
  return { evicted, ...retention };
}

/** Incremental, read-only Instagram sync for every healthy account. Historical imports never trigger workflows. */
export async function jobSocialSync(d: WorkerDeps) {
  const rows = rowsOf<{ id: string; org_id: string }>(
    await d.db.execute(
      sql`select id, org_id from provider_connections where provider in ('instagram','facebook','youtube') and state in ('ACTIVE','PARTIAL_SYNC') and encrypted_token_ref is not null and (provider <> 'youtube' or 'https://www.googleapis.com/auth/youtube.force-ssl' = any(scopes))`,
    ),
  );
  const out = { accounts: rows.length, ok: 0, failed: 0 };
  for (const r of rows) {
    try {
      await syncSocialAccount(systemCtx({ db: d.db, env: d.env }, r.org_id), r.id, d.overrides);
      out.ok += 1;
    } catch {
      out.failed += 1;
    }
  }
  return out;
}

/** Turns due schedules into the same upload Publish uses. */
export async function jobDuePublishes(d: WorkerDeps) {
  const { claimDuePublishes, executePublish } = await import('@creatoros/services');
  const due = await claimDuePublishes(d.db);
  for (const row of due) {
    await executePublish(systemCtx({ db: d.db, env: d.env }, row.orgId), row.id, {
      fetch: d.overrides?.fetch as typeof fetch | undefined,
    });
  }
  return { due: due.length };
}

/** One explicit Publish. The draft row is claimed from QUEUED, so a second delivery does not upload again. */
export async function jobPublish(d: WorkerDeps, draftId: string) {
  const [row] = await d.db
    .select({ orgId: publishDrafts.orgId })
    .from(publishDrafts)
    .where(eq(publishDrafts.id, draftId));
  if (!row) return { skipped: true };
  return executePublish(systemCtx({ db: d.db, env: d.env }, row.orgId), draftId, {
    fetch: d.overrides?.fetch as typeof fetch | undefined,
  });
}

export async function jobLive(d: WorkerDeps) {
  const fetchImpl = (d.overrides?.fetch as typeof fetch | undefined) ?? fetch;
  return advanceLiveSessions(d.db, d.env, nowOf(d), fetchImpl);
}

export const JOB_TABLE = {
  'telegram-workflows': async (d: WorkerDeps) => {
    const { runTelegramIntegration } = await import('@creatoros/services');
    return runTelegramIntegration(d.db, d.env, d.overrides?.fetch as typeof fetch | undefined);
  },
  'seo-evidence': async (d: WorkerDeps) => {
    const { prepareQueuedSeoEvidence } = await import('@creatoros/services');
    return prepareQueuedSeoEvidence(d.db, d.env);
  },
  'mcp-diagnostics': async (d: WorkerDeps) => {
    const { dispatchMcpDiagnostics, dispatchMcpAgentTasks, agentLimit } = await import('@creatoros/services');
    const diagnostics = await dispatchMcpDiagnostics(d.db, d.env.encryptionKey);
    const agents = await dispatchMcpAgentTasks(
      d.db,
      d.env.encryptionKey,
      agentLimit(d.env.processEnv.AI_GATEWAY_AGENT_ACTIVE_TASK_LIMIT, 2),
    );
    return { diagnostics, agents };
  },
  'agent-studio': async (d: WorkerDeps) => {
    const { runDueAgentStudio } = await import('@creatoros/services');
    return runDueAgentStudio(d.db, d.env);
  },
  heartbeat: jobHeartbeat,
  'drive-sync': jobDriveSync,
  'publish-due': jobDuePublishes,
  ltx: jobLtx,
  'comfy-idle-memory': async (d: WorkerDeps) => {
    const { sweepIdleComfyMemory, idleUnloadSeconds } = await import('@creatoros/services');
    return sweepIdleComfyMemory(d.db, idleUnloadSeconds(d.env.processEnv.COMFY_IDLE_UNLOAD_SECONDS));
  },
  ugc: async (d: WorkerDeps) => {
    const { runDueUgc, runDueAnimations, runDueUgcAssetJobs } = await import('@creatoros/services');
    const ugc = await runDueUgc(d.db, d.env);
    const animations = await runDueAnimations(d.db, d.env);
    const assets = await runDueUgcAssetJobs(d.db, d.env);
    return { ugc, animations, assets };
  },
  production: async (d: WorkerDeps) => {
    const services = await import('@creatoros/services');
    await services.runDueLocalImages(d.db, d.env);
    await services.runDueProductionPlans(d.db, d.env);
    await services.runDueReferenceClipEdits(d.db, d.env);
    return services.runDueProduction(d.db, d.env);
  },
  live: jobLive,
  events: jobEvents,
  actions: jobActions,
  'social-sync': jobSocialSync,
  'social-events': async (d: WorkerDeps) => ({
    instagram: await processMetaWebhookEvents(d.db, d.env, d.overrides),
    facebook: await processFacebookWebhookEvents(d.db, d.env, d.overrides),
    tiktok: await processTikTokWebhookEvents(d.db),
  }),
  'sync-fast': (d: WorkerDeps) => jobSync(d, 'fast'),
  'sync-slow': (d: WorkerDeps) => jobSync(d, 'slow'),
  backup: (d: WorkerDeps) => jobBackup(d, 'scheduled'),
  'restore-test': jobRestoreTest,
  maintenance: jobMaintenance,
} as const;
export type JobName = keyof typeof JOB_TABLE;

void rowsOf;
