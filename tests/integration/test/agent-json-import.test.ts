import { randomUUID } from 'node:crypto';
import { brands, sql } from '@creatoros/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { freshDb, makeApi } from '../src/helpers';

const base = '/api/v1/integrations/ai-gateway/agent-studio';
let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Awaited<ReturnType<typeof makeApi>>;
let cookie: string;
let brandId: string;
beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url);
  const owner = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'agent-import@test.local',
      password: randomUUID(),
      name: 'Import owner',
      orgName: 'Import test',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(owner.status).toBe(201);
  cookie = owner.cookie!;
  const [org] = (await fresh.handle.db.execute(sql`select id from organizations limit 1`)).rows as {
    id: string;
  }[];
  const [brand] = await fresh.handle.db
    .insert(brands)
    .values({ orgId: org!.id, name: 'Import creator' })
    .returning({ id: brands.id });
  brandId = brand!.id;
});
afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});

it('validates JSON without writes and saves only a disabled revision on explicit confirmation', async () => {
  const config = {
    name: 'Imported script agent',
    workflow: 'SCRIPT',
    schedule: { kind: 'MANUAL', time: '01:00' },
    graph: [
      { stage: 'CONTENT_STRATEGY', dependsOn: [] },
      { stage: 'SCRIPT_GENERATION', dependsOn: ['CONTENT_STRATEGY'], instructions: 'Write a hook.' },
    ],
    instructions: 'Create original content.',
    skills: [],
    memory: [],
    projectId: null,
    workerId: null,
    aspect: '9:16',
    durationSec: 12,
    research: 'NONE',
    dailyTasks: 2,
    dailyImages: 0,
    vidiqCredits: 0,
  };
  const envelope = { schemaVersion: 1, creatorName: 'Import creator', config };
  const preview = (body: object) => api.call('POST', base + '/agents/import-preview', { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  const before = await get();
  const result = await preview(envelope);
  expect(result.status).toBe(200);
  expect(result.body.data.brandId).toBe(brandId);
  expect(result.body.data.subscriptionId).toBe('');
  expect(result.body.data.graph).toEqual(config.graph);
  expect((await get()).agents).toHaveLength(before.agents.length);
  expect((await get()).runs).toHaveLength(before.runs.length);
  expect((await preview({ ...envelope, schemaVersion: 2 })).status).toBe(400);
  expect((await preview({ ...envelope, creatorName: 'Nonexistent creator' })).status).toBe(400);
  expect(
    (await preview({ ...envelope, config: { ...config, brandId: randomUUID() } })).status,
  ).toBe(400);
  expect(
    (await preview({ ...envelope, config: { ...config, graph: [config.graph[1]] } })).status,
  ).toBe(400);
  expect((await preview({ ...envelope, config: { ...config, dailyTasks: 1 } })).status).toBe(400);
  const saved = await api.call('POST', base + '/agents', { cookie, body: result.body.data });
  expect(saved.status).toBe(200);
  expect(saved.body.data.enabled).toBe(false);
  expect(saved.body.data.revision).toBe(1);
  expect((await get()).runs).toHaveLength(before.runs.length);
});
