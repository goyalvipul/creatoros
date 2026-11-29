import { createHmac, randomUUID } from 'node:crypto';
import { brands, sql } from '@creatoros/db';
import {
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  dispatchMcpAgentTasks,
  runDueAgentStudio,
} from '@creatoros/services';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freshDb, makeApi } from '../src/helpers';

const callbacks = vi.hoisted(() => ({ verify: vi.fn(), send: vi.fn() }));
vi.mock('../../../packages/services/src/mcp-event-webhook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/services/src/mcp-event-webhook')>()),
  verifyMcpCallback: callbacks.verify,
  sendMcpWebhook: callbacks.send,
}));
const gateway = '/api/v1/ai-gateway/agent-events/';
const admin = '/api/v1/integrations/ai-gateway';
const siteKey = '4'.repeat(64);
const principal = 'agent-test-owner';
const url = 'https://receiver.example.com/agents';
const secret = 'whsec_' + Buffer.alloc(32, 42).toString('base64');
const claimToken = 'a'.repeat(64);
let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Awaited<ReturnType<typeof makeApi>>;
let cookie: string;
let token: string;
let brandId: string;
beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url, { KEMOKEM_MCP_EVENTS_KEY: siteKey });
  const owner = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'agents@test.local',
      password: 'violet harbor lantern quartz',
      name: 'Agent owner',
      orgName: 'Agent tasks',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(owner.status).toBe(201);
  cookie = owner.cookie!;
  const credential = await api.call('POST', admin + '/credential', {
    cookie,
    body: { mode: 'hosted', action: 'rotate' },
  });
  token = credential.body.data.token;
  const [org] = (
    await fresh.handle.db.execute(
      sql`select org_id from ai_gateway_connections where hosted_hash is not null`,
    )
  ).rows as { org_id: string }[];
  const [brand] = await fresh.handle.db
    .insert(brands)
    .values({ orgId: org!.org_id, name: 'Task test creator' })
    .returning({ id: brands.id });
  brandId = brand!.id;
});
afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});
function sendSite(action: string, body: object, nonce = randomUUID(), key = siteKey) {
  const time = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', key)
    .update([time, nonce, 'agent.' + action, JSON.stringify(body)].join('.'))
    .digest('hex');
  return api.call('POST', gateway + action, {
    body,
    headers: {
      authorization: 'Bearer ' + token,
      'x-kemokem-event-time': time,
      'x-kemokem-event-nonce': nonce,
      'x-kemokem-event-signature': sig,
    },
  });
}
const settings = (scopes: string[]) =>
  api.call('POST', admin + '/settings', {
    cookie,
    body: { enabled: true, mode: 'hosted', hostedScopes: scopes },
  });
const subscribe = () => sendSite('subscribe', { principal, url, secret });
const bound = (requestId: string, extra: object = {}) => ({ principal, requestId, claimToken, ...extra });
const script = {
  taskType: 'SCRIPT_GENERATION',
  title: 'A title',
  script: 'An original script.',
  limitations: [],
};
const dispatch = () => dispatchMcpAgentTasks(fresh.handle.db, api.config.env.encryptionKey);

it('runs independent repeated nodes, joins their outputs, skips a conditional node and runs a live playground fixture', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  const sub = await subscribe();
  expect(sub.status).toBe(200);
  const subscriptionId = sub.body.data.id;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const role = async (stage: string) => {
    const res = await post('/reusable-agents', {
      schemaVersion: 1,
      kind: 'reusable-agent',
      agent: { name: stage, stage, instructions: 'Original creative work.' },
    });
    expect(res.status).toBe(200);
    return res.body.data.id;
  };
  const strategyId = await role('CONTENT_STRATEGY');
  const scriptId = await role('SCRIPT_GENERATION');
  const graph = [
    { id: 'CONTENT_STRATEGY', stage: 'CONTENT_STRATEGY', dependsOn: [], agentId: strategyId, revision: 1 },
    { id: 'alternative', stage: 'CONTENT_STRATEGY', dependsOn: [], agentId: strategyId, revision: 1 },
    {
      id: 'skipped',
      stage: 'CONTENT_STRATEGY',
      dependsOn: ['CONTENT_STRATEGY'],
      agentId: strategyId,
      revision: 1,
      condition: {
        expression: { op: 'MISSING', source: { nodeId: 'CONTENT_STRATEGY', path: 'concepts' } },
        onFalse: 'SKIP',
      },
    },
    {
      id: 'SCRIPT_GENERATION',
      stage: 'SCRIPT_GENERATION',
      dependsOn: ['CONTENT_STRATEGY', 'alternative', 'skipped'],
      agentId: scriptId,
      revision: 1,
      mappings: [
        { nodeId: 'alternative', path: 'concepts.0.title', name: 'alternativeTopic', target: 'context' },
      ],
    },
  ];
  const config = {
    name: 'Independent DAG',
    brandId,
    subscriptionId,
    workflow: 'SCRIPT',
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Original scripts.',
    skills: [],
    memory: [],
    projectId: null,
    workerId: null,
    aspect: '9:16',
    durationSec: 12,
    research: 'NONE',
    dailyTasks: 4,
    dailyImages: 0,
    vidiqCredits: 0,
    dag: graph,
  };
  const saved = await post('/workflows', { schemaVersion: 2, kind: 'workflow', config, bindings: [] });
  expect(saved.status).toBe(200);
  const started = await post('/workflows/' + saved.body.data.id + '/run');
  expect(started.status).toBe(200);
  const runId = started.body.data.id;
  const tick = () => runDueAgentStudio(fresh.handle.db, api.config.env);
  await tick();
  await tick();
  let tasks = (await get()).tasks.filter((t: { runId: string }) => t.runId === runId);
  expect(tasks).toHaveLength(2);
  const complete = async (id: string, result: object) => {
    await dispatch();
    expect((await sendSite('claim', bound(id))).body.data.claimed).toBe(true);
    expect((await sendSite('complete', bound(id, { result }))).status).toBe(200);
  };
  // Dispatch all admitted tasks before claiming so delivery order is irrelevant.
  await dispatch();
  await dispatch();
  for (const t of tasks) {
    expect((await sendSite('claim', bound(t.id))).body.data.claimed).toBe(true);
    expect(
      (
        await sendSite(
          'complete',
          bound(t.id, {
            result: {
              taskType: 'CONTENT_STRATEGY',
              concepts: [
                {
                  title: t.stageKey === 'CONTENT_STRATEGY' ? 'Primary' : 'Alternative',
                  rationale: 'Original',
                  brief: 'Brief',
                },
              ],
              limitations: [],
            },
          }),
        )
      ).status,
    ).toBe(200);
  }
  for (let i = 0; i < 5; i++) await tick();
  tasks = (await get()).tasks.filter((t: { runId: string }) => t.runId === runId);
  expect(tasks).toHaveLength(3);
  const final = tasks.find((t: { stageKey: string }) => t.stageKey === 'SCRIPT_GENERATION');
  expect(final).toBeTruthy();
  await dispatch();
  expect((await sendSite('claim', bound(final.id))).body.data.claimed).toBe(true);
  expect((await sendSite('get', bound(final.id))).body.data.input.instructions).toContain('Alternative');
  expect((await sendSite('complete', bound(final.id, { result: script }))).status).toBe(200);
  await tick();
  await tick();
  expect((await get()).runs.find((r: { id: string }) => r.id === runId).state).toBe('COMPLETED');
  const nodes = (
    await fresh.handle.db.execute(sql`select node_id,state from workflow_node_runs where run_id=${runId}`)
  ).rows;
  expect(nodes).toHaveLength(4);
  expect(nodes).toContainEqual({ node_id: 'skipped', state: 'SKIPPED' });
  const testId = randomUUID();
  const test = await post('/playground/' + strategyId, {
    requestId: testId,
    revision: 1,
    subscriptionId,
    confirmLive: true,
    input: { taskType: 'CONTENT_STRATEGY', brandId, projectId: null, instructions: 'Fixture' },
  });
  expect(test.status).toBe(200);
  await tick();
  await complete(testId, {
    taskType: 'CONTENT_STRATEGY',
    concepts: [{ title: 'Fixture result', rationale: 'Original', brief: 'Brief' }],
    limitations: [],
  });
  const playground = (await api.call('GET', base + '/playground', { cookie })).body.data;
  expect(playground.find((p: { id: string }) => p.id === testId)).toMatchObject({
    state: 'COMPLETED',
    creatorContext: { profileConfigured: false, brandName: expect.any(String) },
    claimedAt: expect.any(String),
    completedAt: expect.any(String),
  });
});
