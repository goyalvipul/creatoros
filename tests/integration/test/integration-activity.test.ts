import { expect, it } from 'vitest';
import { sql } from '@creatoros/db';
import { freshDb, makeApi, makeOrg, testEnv } from '../src/helpers';

it('pages integration activity for the current owner and keeps it private', async () => {
  const fresh = await freshDb();
  const api = await makeApi(fresh.handle, fresh.url, {});
  try {
    const setup = await api.call('POST', '/api/v1/setup/bootstrap', {
      body: {
        email: 'activity-owner@test.local',
        password: 'violet harbor lantern quartz',
        name: 'Owner',
        orgName: 'Activity test',
        timezone: 'America/Vancouver',
        currency: 'CAD',
      },
    });
    expect(setup.status).toBe(201);
    const cookie = setup.cookie!;
    const other = await makeOrg(fresh.handle, testEnv(), 'Other activity owner');
    const [current] = (
      (await fresh.handle.db.execute(
        sql`select id as org_id,owner_user_id as owner_id from organizations where name='Activity test'`,
      )) as { rows: { org_id: string; owner_id: string }[] }
    ).rows;
    await fresh.handle.db
      .execute(sql`insert into telegram_workflow_inputs(bot_key,org_id,owner_id,update_id,chat_id,command,media_kind,state,detail)
      select 'test',${current!.org_id},${current!.owner_id},n,'17','workout','TEXT','UNMATCHED','test'
      from generate_series(1,51) n`);
    await fresh.handle.db
      .execute(sql`insert into telegram_workflow_inputs(bot_key,org_id,owner_id,update_id,chat_id,command,media_kind,state)
      values('other',${other.orgId},${other.userId},1,'18','private','TEXT','UNMATCHED')`);
    const path = '/api/v1/system/integration-activity?source=telegram';
    expect((await api.call('GET', path)).status).toBe(401);
    const first = await api.call('GET', path + '&offset=0', { cookie });
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(50);
    expect(first.body.data.hasMore).toBe(true);
    expect(JSON.stringify(first.body.data)).not.toContain('private');
    const second = await api.call('GET', path + '&offset=50', { cookie });
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.hasMore).toBe(false);
    expect(
      (await api.call('GET', '/api/v1/system/integration-activity?source=invalid', { cookie })).status,
    ).toBe(400);
    expect(
      (await api.call('GET', '/api/v1/system/integration-activity?source=chatgpt', { cookie })).status,
    ).toBe(200);
  } finally {
    await api.close();
    await fresh.drop();
  }
});
