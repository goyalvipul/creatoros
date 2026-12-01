import { randomUUID } from 'node:crypto';
import { brands, gpuWorkers, sql } from '@creatoros/db';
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
  const beforePreflight = await board();
  const readiness = await post('/workflows/' + a.body.data.id + '/preflight');
  expect(readiness.status).toBe(200);
  expect(readiness.body.data.canStart).toBe(false);
  expect(readiness.body.data.checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ stage: 'Execution provider', status: 'BLOCKED' }),
      expect.objectContaining({ stage: 'Agent context', status: 'PASS' }),
    ]),
  );
  const afterPreflight = await board();
  expect(afterPreflight.runs).toHaveLength(beforePreflight.runs.length);
  expect(afterPreflight.tasks).toHaveLength(beforePreflight.tasks.length);
  expect(afterPreflight.reservations).toHaveLength(beforePreflight.reservations.length);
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

it('tests a pinned reusable role with fixtures without submitting a provider task', async () => {
  const saved = await post('/reusable-agents', role('Fixture instructions'));
  expect(saved.status).toBe(200);
  const path = '/reusable-agents/' + saved.body.data.id + '/test';
  const before = await board();
  const input = {
    taskType: 'CONTENT_STRATEGY',
    brandId: creators[0],
    projectId: null,
    instructions: 'Owner fixture',
  };
  const expectedResult = {
    taskType: 'CONTENT_STRATEGY',
    concepts: [{ title: 'Core', rationale: 'Original', brief: 'Workout' }],
    limitations: [],
  };
  const r = await post(path, { revision: 1, input, expectedResult });
  expect(r.status).toBe(200);
  expect(r.body.data.providerCalled).toBe(false);
  expect(r.body.data.input.instructions).toBe('Fixture instructions\n\nOwner fixture');
  expect(r.body.data.result).toEqual(expectedResult);
  expect(
    (await post(path, { revision: 1, input, expectedResult: { taskType: 'SCRIPT_GENERATION' } })).status,
  ).toBe(400);
  expect((await post(path, { revision: 2, input })).status).toBe(404);
  expect((await board()).runs).toHaveLength(before.runs.length);
  expect((await board()).tasks).toHaveLength(before.tasks.length);
});

it('rejects arbitrary reference URLs and returns only creator-owned media', async () => {
  const result = await post('/reference-media/import', {
    brandId: creators[0],
    projectId: null,
    requestId: randomUUID(),
    path: 'https://example.com/reference.mp4',
    rightsConfirmed: true,
  });
  expect(result.status).toBe(400);
  const list = await api.call('GET', base + '/reference-media/' + creators[1], { cookie });
  expect(list.status).toBe(200);
  expect(list.body.data).toEqual([]);
});

it('imports an unchanged video bundle despite a conflicting GPU policy and keeps the shared roles immutable', async () => {
  const [org] = (await fresh.handle.db.execute(sql`select id from organizations limit 1`)).rows as {
    id: string;
  }[];
  const [gpu] = await fresh.handle.db
    .insert(gpuWorkers)
    .values({
      orgId: org!.id,
      label: 'Import worker',
      role: 'secondary',
      baseUrl: 'http://100.64.1.9:8188',
      enabled: true,
    })
    .returning({ id: gpuWorkers.id });
  expect(
    (await post('/queue/workers/' + gpu!.id, { priority: 2, h3MaxSeconds: 5, ltxEnabled: false })).status,
  ).toBe(200);
  const stages = [
    'PRODUCTION_PLANNING',
    'IMAGE_GENERATION',
    'RENDER',
    'VIDEO_REVIEW',
    'SEO_GENERATION',
    'THUMBNAIL',
    'FINALIZE',
  ];
  const bundle = {
    schemaVersion: 2,
    kind: 'workflow-bundle',
    agents: stages.map((stage) => ({
      key: stage,
      agent: {
        name: 'Import ' + stage,
        stage,
        instructions: ['RENDER', 'FINALIZE'].includes(stage) ? '' : 'Reusable creative task.',
      },
    })),
    workflow: {
      config: {
        ...config(creators[0]!, 'Video bundle'),
        workflow: 'H3_SHORT',
        workerId: gpu!.id,
        durationSec: 24,
        dailyTasks: 5,
        dailyImages: 2,
        dag: stages.map((stage, i) => ({
          id: stage,
          stage,
          dependsOn: i ? [stages[i - 1]] : [],
          join: 'ALL_SETTLED',
        })),
      },
      bindings: stages.map((stage) => ({ stage, nodeId: stage, agentKey: stage })),
    },
  };
  const before = await board();
  const preview = await post('/workflow-bundles/import-preview', bundle);
  expect(preview.status).toBe(200);
  expect((await board()).reusableAgents).toHaveLength(before.reusableAgents.length);
  const saved = await post('/workflow-bundles', bundle);
  expect(saved.status).toBe(200);
  const after = await board();
  expect(after.reusableAgents).toHaveLength(before.reusableAgents.length + stages.length);
  const workflow = after.composedWorkflows.find((w: { id: string }) => w.id === saved.body.data.id);
  expect(workflow.definition.config.h3SegmentSeconds).toBeUndefined();
  const changed = {
    ...workflow.definition,
    config: { ...workflow.definition.config, durationSec: 16, h3SegmentSeconds: 8 },
  };
  expect((await post('/workflows/' + workflow.id, changed)).status).toBe(200);
  expect((await board()).reusableAgents).toEqual(after.reusableAgents);
  expect((await board()).runs).toHaveLength(before.runs.length);
  expect(
    (await post('/queue/workers/' + gpu!.id, { priority: 2, h3MaxSeconds: 8, ltxEnabled: false })).status,
  ).toBe(200);
  expect(
    (
      await post('/queue/settings', {
        mcpConcurrency: 2,
        nativeConcurrency: 2,
        paused: false,
        h3SegmentSeconds: 8,
      })
    ).status,
  ).toBe(200);
});

it('previews actual pinned role, creator and workflow context without admitting a task', async () => {
  const a = await post('/reusable-agents', role('Actual role instructions for preview'));
  const id = a.body.data.id;
  const definition = {
    schemaVersion: 1,
    kind: 'workflow',
    config: {
      ...config(creators[0]!, 'Preview workflow context'),
      skills: [{ name: 'Shared test skill', instructions: 'Follow the approved creative direction.' }],
      memory: [{ key: 'style', value: 'Close-ups' }],
    },
    bindings: [{ stage: 'CONTENT_STRATEGY', agentId: id, revision: 1 }],
  };
  const saved = await post('/workflows', definition);
  expect(saved.status).toBe(200);
  const before = await board();
  const input = {
    brandId: creators[0],
    projectId: null,
    taskType: 'CONTENT_STRATEGY',
    instructions: 'Owner test brief',
  };
  const path = '/playground/' + id + '/preview';
  const r = await post(path, { revision: 1, input });
  expect(r.status).toBe(200);
  expect(r.body.data.input.instructions).toContain('Actual role instructions for preview');
  expect(r.body.data.creatorContext.brandName).toBe('First creator');
  expect(r.body.data.previewHash).toMatch(/^[a-f0-9]{64}$/);
  const stale = await post('/playground/' + id, {
    revision: 1,
    input: { ...input, instructions: 'Changed brief' },
    previewHash: r.body.data.previewHash,
    subscriptionId: 'a'.repeat(64),
    requestId: randomUUID(),
    confirmLive: true,
  });
  expect(stale.status).toBe(409);
  expect(r.body.data.reservation).toEqual({ tasks: 1, images: 0, renders: 0, credits: 0 });
  const workflow = { id: saved.body.data.id, revision: 1, nodeId: 'CONTENT_STRATEGY' };
  const contextual = await post(path, { revision: 1, input, workflow });
  expect(contextual.status).toBe(200);
  expect(contextual.body.data.input.instructions).toContain('Actual role instructions for preview');
  expect(contextual.body.data.input.instructions).toContain('Follow the approved creative direction.');
  expect(contextual.body.data.input.instructions).toContain('Close-ups');
  expect(contextual.body.data.input.instructions).toContain('Owner test brief');
  expect(
    (await post(path, { revision: 1, input: { ...input, brandId: creators[1] }, workflow })).status,
  ).toBe(400);
  expect((await post(path, { revision: 1, input, workflow: { ...workflow, revision: 999 } })).status).toBe(
    409,
  );
  expect((await board()).tasks).toEqual(before.tasks);
  expect((await board()).runs).toEqual(before.runs);
});
