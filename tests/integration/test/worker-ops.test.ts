import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq, sql, devices } from '@creatoros/db';
import {
  JOB_TABLE,
  jobActions,
  jobBackup,
  jobEvents,
  jobHeartbeat,
  jobMaintenance,
  jobRestoreTest,
  jobSync,
  type WorkerDeps,
} from '@creatoros/worker';
import {
  completeAction,
  createInvoice,
  ingestMessage,
  issueInvoice,
  listActions,
  recordPayment,
  systemHealth,
  createDeal,
  seedDemo,
  pruneBackups,
  listBackups,
  requestBackup,
} from '@creatoros/services';
import { dockerRunner, freshDb, makeOrg, openDb, pairTestDevice, testEnv } from '../src/helpers';

const h = openDb();
afterAll(() => h.close());
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const HOUR = 3600_000;

/** Every notification the org was sent, including ones held back by quiet hours (so tests do not depend on the time of day). */
const sentNotifications = async (orgId: string) =>
  rows<{ type: string; severity: string }>(
    await h.db.execute(sql`select type, severity from notifications where org_id = ${orgId}`),
  );

const deps = (env = testEnv()): WorkerDeps => ({ db: h.db, env, runner: dockerRunner() });

describe('worker jobs', () => {
  it('actions engine: unanswered inbound creates ONE action, never recreates a closed one', async () => {
    const org = await makeOrg(h);
    const d = deps(org.env);
    await ingestMessage(org.ctx, {
      source: 'MANUAL',
      direction: 'INBOUND',
      receivedAt: new Date(Date.now() - 50 * HOUR),
      fromEmail: 'pr@brand.test',
      fromName: 'Brand',
      subject: 'Collab proposal',
      body: 'We would love to work with you. Budget 1000 USD.',
    });
    await jobActions(d);
    await jobActions(d); // second run must not duplicate
    const open = (await listActions(org.ctx, { state: 'OPEN' })).filter((a: any) =>
      /Collab proposal/.test(a.title),
    );
    expect(open).toHaveLength(1);
    await completeAction(org.ctx, open[0]!.id, 'replied by email');
    await jobActions(d);
    const again = (await listActions(org.ctx, {})).filter(
      (a: any) => /Collab proposal/.test(a.title) && a.state === 'OPEN',
    );
    expect(again).toHaveLength(0);
  });

  it('actions engine resolves actions whose condition cleared by itself (reply logged)', async () => {
    const org = await makeOrg(h);
    const d = deps(org.env);
    await ingestMessage(org.ctx, {
      source: 'MANUAL',
      direction: 'INBOUND',
      receivedAt: new Date(Date.now() - 40 * HOUR),
      fromEmail: 'x@brand.test',
      subject: 'Please reply',
      providerThreadId: 'thr-28',
      body: 'We would love to work with you on a sponsored video. Budget 1000 USD.',
    });
    await jobActions(d);
    expect(
      (await listActions(org.ctx, { state: 'OPEN' })).some((a: any) => /Please reply/.test(a.title)),
    ).toBe(true);
    await ingestMessage(org.ctx, {
      source: 'MANUAL',
      direction: 'OUTBOUND',
      receivedAt: new Date(),
      subject: 'Re: Please reply',
      body: 'Yes, happy to!',
      providerThreadId: 'thr-28',
    });
    await jobActions(d);
    expect(
      (await listActions(org.ctx, { state: 'OPEN' })).some((a: any) => /Please reply/.test(a.title)),
    ).toBe(false);
  });

  it('overdue invoices are refreshed and notified once; payment emits invoice.paid', async () => {
    const org = await makeOrg(h);
    const d = deps(org.env);
    const deal = await createDeal(org.ctx, { title: 'Overdue deal', currency: 'CAD' } as any);
    const inv = await createInvoice(org.ctx, {
      dealId: deal.id,
      amountMinor: 50000,
      currency: 'CAD',
      draft: true,
    });
    await issueInvoice(org.ctx, inv.id, new Date(Date.now() - 3 * 86400_000));
    await jobActions(d);
    await jobEvents(d);
    await jobActions(d);
    await jobEvents(d);
    const st = rows<{ status: string }>(
      await h.db.execute(sql`select status from invoices where id = ${inv.id}`),
    )[0]!.status;
    expect(st).toBe('OVERDUE');
    const overdue = (await sentNotifications(org.orgId)).filter((n) => n.type === 'invoice.overdue');
    expect(overdue.length).toBe(1);
    await recordPayment(org.ctx, inv.id, { amountMinor: 50000 });
    await jobEvents(d);
    expect((await sentNotifications(org.orgId)).some((n) => n.type === 'invoice.paid')).toBe(true);
  });

  it('stale devices are marked OFFLINE with one notification, not MISSING', async () => {
    const org = await makeOrg(h);
    const dev = await pairTestDevice(org.ctx);
    await h.db
      .update(devices)
      .set({ state: 'ONLINE', lastSeenAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(devices.id, dev.deviceId));
    const d = deps(org.env);
    const out = await jobEvents(d);
    expect(out.devicesMarkedOffline).toBeGreaterThanOrEqual(1);
    await jobEvents(d);
    await jobEvents(d);
    const [row] = await h.db
      .select()
      .from(devices)
      .where(and(eq(devices.id, dev.deviceId)));
    expect(row!.state).toBe('OFFLINE');
    const n = (await sentNotifications(org.orgId)).filter((x) => x.type === 'agent.offline');
    expect(n).toHaveLength(1);
  });

  it('heartbeat makes system health report the worker as alive', async () => {
    const d = deps();
    await jobHeartbeat(d);
    const health = await systemHealth(h.db, d.env);
    expect(health.checks.worker!.ok).toBe(true);
    expect(health.checks.database!.ok).toBe(true);
  });

  it('sync with nothing configured is a no-op, and maintenance runs cleanly', async () => {
    const fixture = await freshDb();
    try {
      const d = { ...deps(), db: fixture.handle.db };
      const s = await jobSync(d, 'all');
      expect(s).toMatchObject({ connections: 0, failed: 0 });
      await jobMaintenance(d);
    } finally {
      await fixture.drop();
    }
    expect(Object.keys(JOB_TABLE)).toEqual(
      expect.arrayContaining(['events', 'actions', 'backup', 'restore-test']),
    );
  });

  it('maintenance prunes aged scan observations and terminal webhooks without deleting active ones', async () => {
    const org = await makeOrg(h);
    const dev = await pairTestDevice(org.ctx);
    const [root] = rows<{ id: string }>(
      await h.db.execute(sql`
        insert into storage_roots (org_id, device_id, display_path, canonical_path, path_os, access_method, state, read_only)
        values (${org.orgId}, ${dev.deviceId}, 'D:\\Media', 'd:\\media', 'WINDOWS', 'AGENT_LOCAL', 'ACTIVE', true)
        returning id`),
    );
    const rootId = root!.id;
    await h.db.execute(sql`
      insert into scan_observations (org_id, root_id, agent_event_id, sequence, kind, path, received_at)
      values
        (${org.orgId}, ${rootId}, 'old-obs', 1, 'FILE', 'a.mp4', now() - interval '35 days'),
        (${org.orgId}, ${rootId}, 'new-obs', 2, 'FILE', 'b.mp4', now() - interval '2 days')`);
    await h.db.execute(sql`
      insert into provider_webhook_events (provider, dedupe_key, payload, status, received_at)
      values
        ('facebook', 'old-ignored', '{}'::jsonb, 'IGNORED', now() - interval '10 days'),
        ('facebook', 'new-ignored', '{}'::jsonb, 'IGNORED', now() - interval '2 days'),
        ('instagram', 'old-processed', '{}'::jsonb, 'PROCESSED', now() - interval '35 days'),
        ('instagram', 'new-processed', '{}'::jsonb, 'PROCESSED', now() - interval '10 days'),
        ('instagram', 'old-failed', '{}'::jsonb, 'FAILED', now() - interval '45 days'),
        ('instagram', 'old-pending', '{}'::jsonb, 'PENDING', now() - interval '45 days')`);

    const res = await jobMaintenance(deps(org.env));
    expect(res.scanObservationsDeleted).toBeGreaterThanOrEqual(1);
    expect(res.webhookEventsDeleted).toBeGreaterThanOrEqual(2);

    const obs = rows<{ agent_event_id: string }>(
      await h.db.execute(
        sql`select agent_event_id from scan_observations where root_id = ${rootId} order by agent_event_id`,
      ),
    ).map((r) => r.agent_event_id);
    expect(obs).toEqual(['new-obs']);

    const wh = rows<{ dedupe_key: string }>(
      await h.db.execute(
        sql`select dedupe_key from provider_webhook_events where dedupe_key in ('old-ignored','new-ignored','old-processed','new-processed','old-failed','old-pending') order by dedupe_key`,
      ),
    ).map((r) => r.dedupe_key);
    expect(wh).toEqual(['new-ignored', 'new-processed', 'old-failed', 'old-pending']);
  });
});

describe('backup and restore', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'creatoros-bk-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it.skipIf(!process.env.TEST_PG_CONTAINER)(
    'creates a verified backup, restores it into a scratch database and prunes by retention',
    async () => {
      const org = await makeOrg(h);
      await createDeal(org.ctx, { title: 'Backup canary deal' } as any);
      await seedDemo(org.ctx); // a realistic web of projects, assets, publications, deals, invoices and threads
      const env = testEnv({
        backupDir: path.join(tmp, 'backups'),
        attachmentsDir: path.join(tmp, 'attachments'),
      });
      fs.mkdirSync(env.attachmentsDir, { recursive: true });
      fs.writeFileSync(path.join(env.attachmentsDir, 'note.txt'), 'attachment');
      const d = deps(env);
      const out = await jobBackup(d, 'manual');
      expect(out.verified).toBe(true);
      const files = fs.readdirSync(env.backupDir);
      expect(files.some((f) => f.endsWith('.dump'))).toBe(true);
      expect(files.some((f) => f.endsWith('.manifest.json'))).toBe(true);
      expect(files.some((f) => f.endsWith('attachments.tar.gz'))).toBe(true);
      const rt = (await jobRestoreTest(d)) as any;
      expect(rt.ok).toBe(true);
      expect(rt.counts.deals?.restored ?? rt.counts.deals).toBeTruthy();
      // relationships (not just row counts) survive the round trip
      const manifestFile = path.join(
        env.backupDir,
        files.find((f) => f.endsWith('.manifest.json'))!,
      );
      const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      for (const k of [
        'publication_variant_asset',
        'deliverable_in_deal',
        'invoice_in_deal',
        'message_in_thread',
      ])
        expect([k, manifest.relationCounts[k] > 0]).toEqual([k, true]);
      expect(rt.relations).toEqual(manifest.relationCounts);
      // the passing restore test is recorded on the backup run, visible in Settings -> Backups
      expect((await listBackups(org.ctx)).some((b) => b.state === 'RESTORED_TEST')).toBe(true);
      // corruption is detected
      const dump = path.join(
        env.backupDir,
        files.find((f) => f.endsWith('.dump'))!,
      );
      const bytes = fs.readFileSync(dump);
      bytes[bytes.length - 10] ^= 0xff;
      fs.writeFileSync(dump, bytes);
      const { verifyBackup } = await import('@creatoros/services');
      await expect(verifyBackup(h.db, env, dump, { runner: dockerRunner() })).rejects.toThrow(
        /Checksum mismatch/,
      );
      // retention keeps 7 daily / 4 weekly / 6 monthly
      const base = Date.now();
      for (let i = 0; i < 12; i++) {
        const f = path.join(env.backupDir, `creatoros-fake-${i}.dump`);
        fs.writeFileSync(f, 'x'.repeat(2000));
        fs.writeFileSync(f + '.manifest.json', '{}');
        const t = new Date(base - i * 86400_000 * 3);
        fs.utimesSync(f, t, t);
      }
      // a backup that cannot be restored is loud: the job fails and a CRITICAL notification is raised
      await expect(jobRestoreTest(d)).rejects.toThrow();
      const note = (await h.db.execute(
        sql`select severity from notifications where org_id = ${org.orgId} and type = 'backup.restore_test.failed'`,
      )) as unknown as { rows: { severity: string }[] };
      expect(note.rows.map((r) => r.severity)).toEqual(['CRITICAL']);
      const pruned = await pruneBackups(env, { daily: 7, weekly: 4, monthly: 6 });
      expect(pruned.kept.length).toBeLessThan(13);
      expect(pruned.removed.length).toBeGreaterThan(0);
      expect((await listBackups(org.ctx)).length).toBeGreaterThan(0);
      void requestBackup;
    },
  );
});
