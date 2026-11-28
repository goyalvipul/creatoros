import { randomUUID } from 'node:crypto';
import { brands, sql } from '@creatoros/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { freshDb, makeApi } from '../src/helpers';

const base = '/api/v1/integrations/ai-gateway/agent-studio';
let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Awaited<ReturnType<typeof makeApi>>;
let cookie: string;
let creators: string[];
beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url);
  const owner = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'reusable-workflow@test.local',
      password: randomUUID(),
      name: 'Workflow owner',
      orgName: 'Workflow tests',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(owner.status).toBe(201);
  cookie = owner.cookie!;
  const [org] = (await fresh.handle.db.execute(sql`select id from organizations limit 1`)).rows as {
    id: string;
  }[];
  creators = (
    await fresh.handle.db
      .insert(brands)
      .values(['First creator', 'Second creator'].map((name) => ({ orgId: org!.id, name })))
      .returning({ id: brands.id })
  ).map((b) => b.id);
});
afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});
const config = (brandId: string, name: string) => ({
  name,
  brandId,
  subscriptionId: '',
  workflow: 'STRATEGY',
  schedule: { kind: 'MANUAL', time: '01:00' },
  instructions: 'Original strategy.',
  skills: [],
  memory: [],
  projectId: null,
  workerId: null,
  aspect: '9:16',
  durationSec: 12,
  research: 'NONE',
  dailyTasks: 1,
  dailyImages: 0,
  vidiqCredits: 0,
});
const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
const board = async () => (await api.call('GET', base, { cookie })).body.data;
const role = (instructions: string) => ({
  schemaVersion: 1,
  kind: 'reusable-agent',
  agent: { name: 'Shared researcher', stage: 'CONTENT_STRATEGY', instructions },
});

it('reuses one role across creators, pins revisions and preserves legacy execution history', async () => {
  const first = await post('/reusable-agents', role('First role revision'));
  expect(first.status).toBe(200);
  const agentId = first.body.data.id;
  const definition = (brandId: string, name: string) => ({
    schemaVersion: 1,
    kind: 'workflow',
    config: config(brandId, name),
    bindings: [{ stage: 'CONTENT_STRATEGY', agentId, revision: 1 }],
  });
  const before = await board();
  expect((await post('/workflows/import-preview', definition(creators[0]!, 'Preview'))).status).toBe(200);
  expect((await board()).composedWorkflows).toHaveLength(before.composedWorkflows.length);
  const a = await post('/workflows', definition(creators[0]!, 'First workflow'));
  expect(a.status).toBe(200);
  const b = await post('/workflows', definition(creators[1]!, 'Second workflow'));
  expect(b.status).toBe(200);
  expect(a.body.data.executor_id).not.toBe(b.body.data.executor_id);
  expect((await post('/reusable-agents/' + agentId, role('New role revision'))).body.data.revision).toBe(2);
  const current = await board();
  for (const id of [a.body.data.executor_id, b.body.data.executor_id]) {
    const executor = current.agents.find((x: { id: string }) => x.id === id);
    expect(executor.enabled).toBe(false);
    expect(executor.config.graph[0].instructions).toBe('First role revision');
  }
  expect((await post('/agents/' + a.body.data.executor_id, config(creators[0]!, 'Bypass'))).status).toBe(409);
  expect((await post('/workflows/' + a.body.data.id + '/run')).status).toBe(409);
  const legacy = await post('/agents', config(creators[0]!, 'Legacy'));
  expect(legacy.status).toBe(200);
  const adopted = await post(
    '/workflows/adopt/' + legacy.body.data.id,
    definition(creators[0]!, 'Converted'),
  );
  expect(adopted.status).toBe(200);
  expect(adopted.body.data.executor_id).toBe(legacy.body.data.id);
  expect(adopted.body.data.revision).toBe(2);
  expect(
    (await post('/workflows/adopt/' + legacy.body.data.id, definition(creators[0]!, 'Duplicate'))).status,
  ).toBe(404);
});

it('previews a bundle without writes, saves atomically and rejects unknown or invalid bindings', async () => {
  const bundle = {
    schemaVersion: 1,
    kind: 'workflow-bundle',
    agents: [{ key: 'strategy', agent: role('Bundle role').agent }],
    workflow: {
      config: config(creators[0]!, 'Bundled workflow'),
      bindings: [{ stage: 'CONTENT_STRATEGY', agentKey: 'strategy' }],
    },
  };
  const before = await board();
  expect((await post('/workflow-bundles/import-preview', bundle)).status).toBe(200);
  expect((await board()).reusableAgents).toHaveLength(before.reusableAgents.length);
  const invalid = {
    ...bundle,
    workflow: { ...bundle.workflow, bindings: [{ stage: 'CONTENT_STRATEGY', agentKey: 'missing' }] },
  };
  expect((await post('/workflow-bundles', invalid)).status).toBe(400);
  expect((await board()).reusableAgents).toHaveLength(before.reusableAgents.length);
  const saved = await post('/workflow-bundles', bundle);
  expect(saved.status).toBe(200);
  const after = await board();
  expect(after.reusableAgents).toHaveLength(before.reusableAgents.length + 1);
  expect(after.composedWorkflows).toHaveLength(before.composedWorkflows.length + 1);
  expect(after.runs).toHaveLength(before.runs.length);
});
