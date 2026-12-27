import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, type DbHandle } from '@creatoros/db';
import { analyticsDetail, createBrand, createChannel, createSocialAccount } from '@creatoros/services';
import { makeOrg, openDb } from '../src/helpers';

let db: DbHandle;
beforeAll(() => {
  db = openDb();
});
afterAll(async () => {
  await db.close();
});

describe('analytics reporting', () => {
  it('keeps dated activity and account snapshots within the selected workspace and platform', async () => {
    const org = await makeOrg(db);
    const first = await createBrand(org.ctx, { name: 'First' });
    const second = await createBrand(org.ctx, { name: 'Second' });
    const firstChannel = await createChannel(org.ctx, { brandId: first.id, name: 'First channel' });
    const secondChannel = await createChannel(org.ctx, { brandId: second.id, name: 'Second channel' });
    const a = await createSocialAccount(org.ctx, {
      channelId: firstChannel.id,
      platform: 'youtube',
      handle: 'first',
    });
    const b = await createSocialAccount(org.ctx, {
      channelId: secondChannel.id,
      platform: 'youtube',
      handle: 'second',
    });
    for (const [id, value] of [
      [a.id, 10],
      [b.id, 50],
    ] as const) {
      await db.db
        .execute(sql`insert into analytics_daily_metrics (org_id, social_account_id, reporting_on, metric, value, endpoint)
        values (${org.orgId}, ${id}, '2026-12-24', 'views', ${value}, 'test')`);
      await db.db
        .execute(sql`insert into account_metric_snapshots (org_id, social_account_id, platform, metric, value, state)
        values (${org.orgId}, ${id}, 'YOUTUBE', 'subscribers', ${value}, 'VALUE')`);
    }
    const report = await analyticsDetail(
      org.ctx,
      { brandId: first.id, platform: 'youtube', from: new Date('2026-12-24'), to: new Date('2026-12-25') },
      'UTC',
    );
    expect(report.accounts.map((row) => row.id)).toEqual([a.id]);
    expect(report.followers.map((row) => row.accountId)).toEqual([a.id]);
    expect(report.daily.map((row) => row.value)).toEqual([10]);
  });
});
