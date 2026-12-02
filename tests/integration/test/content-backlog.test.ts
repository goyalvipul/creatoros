import { createHmac, randomUUID } from 'node:crypto';
import { brands, sql } from '@creatoros/db';
import {
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  dispatchMcpAgentTasks,
  runDueAgentStudio,
  listContentBacklog,
} from '@creatoros/services';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freshDb, makeApi, makeOrg } from '../src/helpers';

const callbacks = vi.hoisted(() => ({ verify: vi.fn(), send: vi.fn() }));
vi.mock('../../../packages/services/src/mcp-event-webhook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/services/src/mcp-event-webhook')>()),
  verifyMcpCallback: callbacks.verify,
  sendMcpWebhook: callbacks.send,
}));
const siteKey = '8'.repeat(64);
const principal = 'backlog-test-owner';
const admin = '/api/v1/integrations/ai-gateway';
const backlog = '/api/v1/content/backlog';
const claimToken = 'b'.repeat(64);
let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Awaited<ReturnType<typeof makeApi>>;
let cookie: string;
let token: string;
let brandId: string;
let otherBrandId: string;
beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url, { KEMOKEM_MCP_EVENTS_KEY: siteKey });
  const owner = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'backlog@test.local',
      password: 'violet harbor lantern quartz',
      name: 'Owner',
      orgName: 'Backlog test',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(owner.status).toBe(201);
  cookie = owner.cookie!;
  token = (
    await api.call('POST', admin + '/credential', { cookie, body: { mode: 'hosted', action: 'rotate' } })
  ).body.data.token;
  const [org] = (
    await fresh.handle.db.execute(
      sql`select org_id from ai_gateway_connections where hosted_hash is not null`,
    )
  ).rows as { org_id: string }[];
  const [a, b] = await fresh.handle.db
    .insert(brands)
    .values([
      { orgId: org!.org_id, name: 'Creator A' },
      { orgId: org!.org_id, name: 'Creator B' },
    ])
    .returning({ id: brands.id });
  brandId = a!.id;
  otherBrandId = b!.id;
});
afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});
function site(action: string, body: object) {
  const time = String(Math.floor(Date.now() / 1000)),
    nonce = randomUUID();
  const sig = createHmac('sha256', siteKey)
    .update([time, nonce, 'agent.' + action, JSON.stringify(body)].join('.'))
    .digest('hex');
  return api.call('POST', '/api/v1/ai-gateway/agent-events/' + action, {
    body,
    headers: {
      authorization: 'Bearer ' + token,
      'x-kemokem-event-time': time,
      'x-kemokem-event-nonce': nonce,
      'x-kemokem-event-signature': sig,
    },
  });
}
it('captures isolated owner ideas and atomically reserves the correct one for a real workflow admission', async () => {
  const get = () => api.call('GET', backlog + '?brandId=' + brandId, { cookie });
  const fields = {
    concept: 'Quiet confidence',
    details: 'Compassionate and poised',
    imageDetails: 'Red blazer, microphone',
    dialogueExplanation: 'Elaborate the topic. "I believe in you."',
  };
  expect((await api.call('POST', backlog, { cookie, body: { brandId, concept: '   ' } })).status).toBe(400);
  const captured = await api.call('POST', backlog, { cookie, body: { brandId, ...fields } });
  expect(captured.status).toBe(201);
  const id = captured.body.data.id;
  expect(
    (
      await api.call('POST', backlog, {
        cookie,
        body: { brandId: otherBrandId, concept: 'Other creator only' },
      })
    ).status,
  ).toBe(201);
  const archived = (await api.call('POST', backlog, { cookie, body: { brandId, concept: 'Archive me' } }))
    .body.data.id;
  expect((await api.call('POST', backlog + '/' + archived + '/archive', { cookie, body: {} })).status).toBe(
    200,
  );
  const outsider = await makeOrg(fresh.handle);
  await expect(listContentBacklog(outsider.ctx, brandId)).rejects.toThrow();
  expect((await get()).body.data.map((row: { status: string }) => row.status).sort()).toEqual([
    'ARCHIVED',
    'PENDING',
  ]);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  expect(
    (
      await api.call('POST', admin + '/settings', {
        cookie,
        body: { enabled: true, mode: 'hosted', hostedScopes: [AGENT_SUBSCRIBE, AGENT_EXECUTE] },
      })
    ).status,
  ).toBe(200);
  const sub = await site('subscribe', {
    principal,
    url: 'https://receiver.example.com/agents',
    secret: 'whsec_' + Buffer.alloc(32, 42).toString('base64'),
  });
  expect(sub.status).toBe(200);
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const created = await post('/agents', {
    name: 'Backlog video',
    brandId,
    subscriptionId: sub.body.data.id,
    workflow: 'H3_SHORT',
    workerMode: 'AUTO',
    workerId: null,
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Original creative work',
    skills: [],
    memory: [],
    projectId: null,
    aspect: '9:16',
    durationSec: 16,
    research: 'BACKLOG',
    dailyTasks: 7,
    dailyImages: 2,
    vidiqCredits: 0,
  });
  expect(created.status).toBe(200);
  const agent = created.body.data.id;
  const started = await post('/agents/' + agent + '/run');
  expect(started.status).toBe(200);
  const run = started.body.data.id;
  const selected = (await get()).body.data.find((r: { id: string }) => r.id === id);
  expect(selected.runId).toBe(run);
  expect(selected.projectId).toBeTruthy();
  expect((await post('/agents/' + agent + '/run')).status).toBe(409);
  expect(
    (await api.call('PATCH', backlog + '/' + id, { cookie, body: { ...fields, concept: 'Changed' } })).status,
  ).toBe(409);
  const projects = (
    await fresh.handle.db.execute(
      sql`select count(*)::int as n from creative_projects where brand_id=${brandId}`,
    )
  ).rows as { n: number }[];
  expect(projects[0]!.n).toBe(1);
  await runDueAgentStudio(fresh.handle.db, api.config.env);
  await runDueAgentStudio(fresh.handle.db, api.config.env);
  const tasks = (
    await fresh.handle.db.execute(
      sql`select id,task_type,creator_context from agent_tasks where agent_run_id=${run}`,
    )
  ).rows as { id: string; task_type: string; creator_context: Record<string, unknown> }[];
  expect(tasks).toHaveLength(1);
  expect(tasks[0]!.task_type).toBe('CONTENT_STRATEGY');
  expect(tasks[0]!.creator_context.contentBacklog).toEqual({
    id,
    ...fields,
    optionalExactDialogue: ['I believe in you.'],
  });
  await dispatchMcpAgentTasks(fresh.handle.db, api.config.env.encryptionKey);
  const bound = { principal, requestId: tasks[0]!.id, claimToken };
  expect((await site('claim', bound)).body.data.claimed).toBe(true);
  expect(
    (
      await site('complete', {
        ...bound,
        result: {
          taskType: 'CONTENT_STRATEGY',
          concepts: [
            { title: 'Quiet confidence', rationale: 'Owner direction', brief: 'Original creative brief' },
          ],
          limitations: [],
        },
      })
    ).status,
  ).toBe(200);
  for (let i = 0; i < 3; i++) await runDueAgentStudio(fresh.handle.db, api.config.env);
  const scripts = (
    await fresh.handle.db.execute(
      sql`select task_type,creator_context from agent_tasks where agent_run_id=${run} and task_type='SCRIPT_GENERATION'`,
    )
  ).rows as { task_type: string; creator_context: Record<string, unknown> }[];
  expect(scripts).toHaveLength(1);
  expect(scripts[0]!.creator_context.contentBacklog).toEqual(tasks[0]!.creator_context.contentBacklog);
  expect((await post('/runs/' + run + '/control', { action: 'stop' })).status).toBe(200);
  expect((await get()).body.data.find((r: { id: string }) => r.id === id).status).toBe('STOPPED');
  expect((await post('/agents/' + agent + '/run')).status).toBe(409);
});
