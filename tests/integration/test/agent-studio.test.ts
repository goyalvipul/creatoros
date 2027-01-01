import { createHmac, randomUUID } from 'node:crypto';
import {
  brands,
  channels,
  socialAccounts,
  publicationRecords,
  publicationMetricsSnapshots,
  sql,
} from '@creatoros/db';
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
let subscriptionId: string;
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

it('runs the persisted two-stage workflow, deduplicates ticks and prevents broad MCP calls in exclusive mode', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE, 'projects.read']);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  const sub = await subscribe();
  expect(sub.status).toBe(200);
  subscriptionId = sub.body.data.id;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  const config = {
    name: 'Native script agent',
    brandId,
    subscriptionId,
    workflow: 'SCRIPT',
    schedule: { kind: 'DAILY', time: '00:00' },
    instructions: 'Write original scripts.',
    skills: [{ name: 'Safety', instructions: 'Only original content' }],
    memory: [{ key: 'Style', value: 'Natural' }],
    projectId: null,
    workerId: null,
    aspect: '9:16',
    durationSec: 12,
    research: 'NONE',
    dailyTasks: 6,
    dailyImages: 0,
    vidiqCredits: 0,
  };
  const created = await post('/agents', config);
  expect(created.status).toBe(200);
  const agent = created.body.data.id;
  expect((await post('/agents/' + agent + '/run')).status).toBe(409);
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  expect((await post('/agents/' + agent + '/enable', { enabled: true })).status).toBe(409);
  const tools = await api.call('GET', '/api/v1/ai-gateway/tools', {
    headers: { authorization: 'Bearer ' + token },
  });
  expect(tools.body.data).toEqual([]);
  const started = await post('/agents/' + agent + '/run');
  expect(started.status).toBe(200);
  const run = started.body.data.id;
  const queued = await post('/agents/' + agent + '/run');
  expect(queued.status).toBe(200);
  expect(queued.body.data.id).not.toBe(run);
  expect(queued.body.data.state).toBe('QUEUED');
  expect((await get()).tasks.filter((t: { runId: string }) => t.runId === queued.body.data.id)).toHaveLength(
    0,
  );
  expect((await post('/runs/' + queued.body.data.id + '/control', { action: 'stop' })).status).toBe(200);
  const tick = () => runDueAgentStudio(fresh.handle.db, api.config.env);
  await tick();
  await tick();
  let board = await get();
  expect(board.tasks.filter((t: { runId: string }) => t.runId === run)).toHaveLength(1);
  const first = board.tasks.find(
    (t: { runId: string; stageKey: string }) => t.runId === run && t.stageKey === 'CONTENT_STRATEGY',
  ).id;
  const taskBinding = (
    await fresh.handle.db.execute(sql`select subscription_id from agent_tasks where id=${first}::uuid`)
  ).rows as { subscription_id: string }[];
  expect(taskBinding[0]?.subscription_id).toBe(subscriptionId);
  await dispatch();
  expect((await sendSite('claim', bound(first))).body.data.claimed).toBe(true);
  expect(
    (
      await sendSite(
        'complete',
        bound(first, {
          result: {
            taskType: 'CONTENT_STRATEGY',
            concepts: [{ title: 'Original', rationale: 'Reason', brief: 'Brief' }],
            limitations: [],
          },
        }),
      )
    ).status,
  ).toBe(200);
  await tick();
  await tick();
  await tick();
  board = await get();
  const second = board.tasks.find(
    (t: { runId: string; stageKey: string }) => t.runId === run && t.stageKey === 'SCRIPT_GENERATION',
  ).id;
  await dispatch();
  expect((await sendSite('claim', bound(second))).body.data.claimed).toBe(true);
  expect((await sendSite('complete', bound(second, { result: script }))).status).toBe(200);
  await tick();
  await tick();
  board = await get();
  expect(board.runs.find((r: { id: string }) => r.id === run).state).toBe('COMPLETED');
  expect(
    board.events.some((e: { runId: string; state: string }) => e.runId === run && e.state === 'COMPLETED'),
  ).toBe(true);
  expect((await post('/agents/' + agent + '/enable', { enabled: true })).status).toBe(200);
  await tick();
  await tick();
  const executions = (await get()).runs.filter((r: { agentId: string }) => r.agentId === agent);
  expect(executions).toHaveLength(3);
  const scheduled = executions.find((r: { slot: string }) => r.slot.length === 10);
  expect(scheduled).toBeDefined();
  expect((await post('/runs/' + scheduled.id + '/control', { action: 'stop' })).status).toBe(200);
  expect((await post('/agents/' + agent, { ...config, instructions: 'New revision' })).status).toBe(409);
  expect((await post('/agents/' + agent + '/enable', { enabled: false })).status).toBe(200);
  const edited = await post('/agents/' + agent, { ...config, instructions: 'New revision' });
  expect(edited.body.data.revision).toBe(2);
  expect((await get()).runs.find((r: { id: string }) => r.id === run).revision).toBe(1);
  expect((await post('/exclusive', { enabled: false })).status).toBe(200);
});

it('reserves the entire run, preserves failed task history and recovers only the failed stage', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  subscriptionId = (await subscribe()).body.data.id;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  const config = {
    name: 'Recovery test',
    brandId,
    subscriptionId,
    workflow: 'SCRIPT',
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Write original scripts.',
    skills: [],
    memory: [],
    projectId: null,
    workerId: null,
    aspect: '9:16',
    durationSec: 12,
    research: 'NONE',
    dailyTasks: 3,
    dailyImages: 0,
    vidiqCredits: 0,
    retrySlots: 1,
  };
  const created = await post('/agents', config);
  expect(created.status).toBe(200);
  const agent = created.body.data.id;
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const env = api.config.env.processEnv;
  const oldLimit = env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT;
  const [usage] = (await fresh.handle.db.execute(sql`select count(*)::int as n from agent_tasks`)).rows as {
    n: number;
  }[];
  try {
    env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT = String(usage!.n + 2);
    const started = await post('/agents/' + agent + '/run');
    expect(started.status).toBe(200);
    expect(started.body.data.state).toBe('QUEUED');
    const run = started.body.data.id;
    expect((await get()).tasks.filter((t: { runId: string }) => t.runId === run)).toHaveLength(0);
    expect((await get()).reservations.some((b: { runId: string }) => b.runId === run)).toBe(false);
    env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT = String(usage!.n + 3);
    await runDueAgentStudio(fresh.handle.db, api.config.env);
    let board = await get();
    expect(board.runs.find((r: { id: string }) => r.id === run).state).toBe('ACTIVE');
    expect(board.reservations.find((b: { runId: string }) => b.runId === run).tasksLeft).toBe(2);
    expect(board.budgetHeadroom.tasks).toBe(0);
    const manual = await api.call('POST', admin + '/agent-tasks', {
      cookie,
      body: {
        subscriptionId,
        requestId: randomUUID(),
        input: { taskType: 'SCRIPT_GENERATION', brandId, projectId: null, instructions: 'Unreserved' },
      },
    });
    expect(manual.status).toBe(409);
    const tick = () => runDueAgentStudio(fresh.handle.db, api.config.env);
    await tick();
    board = await get();
    const first = board.tasks.find((t: { runId: string }) => t.runId === run).id;
    expect(board.reservations.find((b: { runId: string }) => b.runId === run).tasksLeft).toBe(2);
    await dispatch();
    expect((await sendSite('claim', bound(first))).body.data.claimed).toBe(true);
    expect(
      (await sendSite('fail', bound(first, { code: 'PROVIDER_ERROR', detail: 'Fixture provider failure' })))
        .status,
    ).toBe(200);
    await tick();
    expect((await get()).runs.find((r: { id: string }) => r.id === run).state).toBe('BLOCKED');
    const retry = await post('/runs/' + run + '/recover', { taskId: first });
    expect(retry.status).toBe(200);
    expect(retry.body.data.requestId).not.toBe(first);
    let second = retry.body.data.requestId;
    expect((await post('/runs/' + run + '/recover', { taskId: first })).status).toBe(409);
    await dispatch();
    expect((await sendSite('claim', bound(second))).body.data.claimed).toBe(true);
    expect(
      (await sendSite('fail', bound(second, { code: 'PROVIDER_ERROR', detail: 'Second fixture failure' })))
        .status,
    ).toBe(200);
    await tick();
    // The retry count is unlimited, while configured workspace capacity is still enforced.
    expect((await post('/runs/' + run + '/recover', { taskId: second })).status).toBe(409);
    env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT = String(usage!.n + 4);
    const again = await post('/runs/' + run + '/recover', { taskId: second });
    expect(again.status).toBe(200);
    expect(again.body.data.requestId).not.toBe(second);
    second = again.body.data.requestId;
    await dispatch();
    expect((await sendSite('claim', bound(second))).body.data.claimed).toBe(true);

    expect(
      (
        await sendSite(
          'complete',
          bound(second, {
            result: {
              taskType: 'CONTENT_STRATEGY',
              concepts: [{ title: 'Original', rationale: 'Reason', brief: 'Brief' }],
              limitations: [],
            },
          }),
        )
      ).status,
    ).toBe(200);
    await tick();
    await tick();
    board = await get();
    const final = board.tasks.find(
      (t: { runId: string; stageKey: string }) => t.runId === run && t.stageKey === 'SCRIPT_GENERATION',
    ).id;
    await dispatch();
    expect((await sendSite('claim', bound(final))).body.data.claimed).toBe(true);
    expect((await sendSite('complete', bound(final, { result: script }))).status).toBe(200);
    await tick();
    await tick();
    board = await get();
    expect(board.runs.find((r: { id: string }) => r.id === run).state).toBe('COMPLETED');
    expect(board.tasks.find((t: { id: string }) => t.id === first).state).toBe('FAILED');
    expect(board.reservations.find((b: { runId: string }) => b.runId === run).tasksLeft).toBe(0);
    expect(
      board.capabilityEvidence.some(
        (e: { capability: string; status: string }) =>
          e.capability === 'SCRIPT_GENERATION' && e.status === 'VERIFIED',
      ),
    ).toBe(true);
    expect((await post('/exclusive', { enabled: false })).status).toBe(200);
  } finally {
    if (oldLimit === undefined) delete env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT;
    else env.AI_GATEWAY_AGENT_DAILY_TASK_LIMIT = oldLimit;
  }
});

it('pins shared skill versions, requires approval of creator lessons and rejects parallel writes', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE, 'projects.read']);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  subscriptionId = (await subscribe()).body.data.id;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  const first = await post('/skills', { name: 'Reusable hook', instructions: 'First version' });
  expect(first.status).toBe(200);
  const skillId = first.body.data.skillId;
  expect(
    (await post('/skills/' + skillId, { name: 'Reusable hook', instructions: 'Second version' })).body.data
      .version,
  ).toBe(2);
  const board = await get();
  const oldRun = board.runs.find((r: { state: string }) => r.state === 'COMPLETED').id;
  const lesson = await post('/feedback', {
    runId: oldRun,
    key: 'Movement',
    value: 'Avoid robotic motion',
    evidence: 'Owner observed robotic movement',
  });
  expect(lesson.status).toBe(200);
  const lessonId = lesson.body.data.id;
  const config = {
    name: 'Shared context',
    brandId,
    subscriptionId,
    workflow: 'STRATEGY',
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Create original strategy',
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
    sharedSkills: [{ skillId, version: 1 }],
    learningIds: [lessonId],
  };
  expect((await post('/agents', config)).status).toBe(409);
  expect((await post('/learning/' + lessonId + '/review', { decision: 'APPROVED' })).status).toBe(200);
  const agent = (await post('/agents', config)).body.data.id;
  expect(agent).toBeTruthy();
  const local = await api.call('POST', admin + '/credential', {
    cookie,
    body: { mode: 'local', action: 'rotate' },
  });
  expect(local.status).toBe(200);
  const localHeaders = { authorization: 'Bearer ' + local.body.data.token };
  await api.call('POST', admin + '/settings', {
    cookie,
    body: {
      enabled: true,
      mode: 'hosted',
      hostedScopes: [AGENT_SUBSCRIBE, AGENT_EXECUTE, 'projects.read'],
      localScopes: [
        'projects.read',
        'projects.write',
        'production.execute',
        'audio.read',
        'ugc.read',
        'ugc.write',
      ],
    },
  });
  // Hosted interactive mode must support explicit, separately scoped local access.
  expect((await api.call('GET', '/api/v1/ai-gateway/status', { headers: localHeaders })).status).toBe(401);
  expect((await post('/parallel-reads', { enabled: true })).status).toBe(200);
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/status', { headers: localHeaders })).body.data,
  ).toMatchObject({ readOnly: true, exclusive: false });
  expect((await post('/parallel-control', { enabled: true })).status).toBe(200);
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/status', { headers: localHeaders })).body.data,
  ).toMatchObject({ parallelControl: true, exclusive: false });
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/status', { headers: { authorization: 'Bearer ' + token } }))
      .body.data,
  ).toMatchObject({ mode: 'hosted', exclusive: false });
  expect((await post('/parallel-control', { enabled: false })).status).toBe(200);
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  expect((await api.call('GET', '/api/v1/ai-gateway/tools', { headers: localHeaders })).status).toBe(401);
  expect((await post('/parallel-reads', { enabled: true })).status).toBe(200);
  const catalog = await api.call('GET', '/api/v1/ai-gateway/tools', { headers: localHeaders });
  expect(catalog.status).toBe(200);
  expect(catalog.body.data.some((o: { name: string }) => o.name === 'projects.list')).toBe(true);
  expect(catalog.body.data.some((o: { name: string }) => o.name === 'projects.create')).toBe(false);
  expect(
    (
      await api.call('POST', '/api/v1/ai-gateway/invoke', {
        headers: localHeaders,
        body: { operation: 'projects.create', requestId: randomUUID(), input: { title: 'Forbidden' } },
      })
    ).status,
  ).toBe(403);
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/tools', { headers: { authorization: 'Bearer ' + token } }))
      .body.data,
  ).toEqual([]);
  const run = await post('/agents/' + agent + '/run');
  expect(run.status).toBe(200);
  const runId = run.body.data.id;
  // Concurrent interactive access is explicit, independently scoped, and must not unlock hosted calls.
  expect((await post('/parallel-control', { enabled: true })).status).toBe(200);
  const interactive = await api.call('GET', '/api/v1/ai-gateway/status', { headers: localHeaders });
  expect(interactive.body.data).toMatchObject({
    mode: 'local',
    readOnly: false,
    parallelControl: true,
    exclusive: false,
  });
  const tools = (await api.call('GET', '/api/v1/ai-gateway/tools', { headers: localHeaders })).body.data;
  expect(tools.map((o: { name: string }) => o.name)).toEqual(
    expect.arrayContaining(['projects.create', 'audio.voices', 'ugc.workspace']),
  );
  expect(tools.map((o: { name: string }) => o.name)).not.toContain('audio.voicestudio');
  const requestId = randomUUID();
  const body = {
    operation: 'projects.create',
    requestId,
    input: { title: 'Concurrent interactive project' },
  };
  const invoke = () => api.call('POST', '/api/v1/ai-gateway/invoke', { headers: localHeaders, body });
  const created = await invoke();
  expect(created.status).toBe(200);
  expect(created.body.data).toMatchObject({ id: requestId, status: 'COMPLETED' });
  expect((await invoke()).body.data).toMatchObject({ id: requestId, status: 'COMPLETED' });
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/requests/' + requestId, { headers: localHeaders })).status,
  ).toBe(200);
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/tools', { headers: { authorization: 'Bearer ' + token } }))
      .body.data,
  ).toEqual([]);
  expect(
    (await api.call('GET', '/api/v1/ai-gateway/download/library/' + randomUUID(), { headers: localHeaders }))
      .status,
  ).toBe(403);
  const pendingId = randomUUID();
  const pending = await api.call('POST', '/api/v1/ai-gateway/invoke', {
    headers: localHeaders,
    body: {
      operation: 'ugc.save',
      requestId: pendingId,
      input: { brandId, input: { revision: 0, campaignsJson: '[]' } },
    },
  });
  expect(pending.body.data).toMatchObject({ id: pendingId, status: 'PENDING' });
  expect((await post('/parallel-reads', { enabled: true })).status).toBe(409);
  expect((await post('/parallel-control', { enabled: false })).status).toBe(200);
  expect(
    (
      await api.call('POST', admin + '/requests/' + pendingId + '/review', {
        cookie,
        body: { decision: 'approve' },
      })
    ).status,
  ).toBe(409);
  expect((await api.call('GET', '/api/v1/ai-gateway/status', { headers: localHeaders })).status).toBe(401);
  expect((await post('/parallel-reads', { enabled: true })).status).toBe(200);
  expect(run.body.data.snapshot.config.skills).toEqual([
    { name: 'Reusable hook', instructions: 'First version' },
  ]);
  expect(run.body.data.snapshot.config.memory).toEqual([{ key: 'Movement', value: 'Avoid robotic motion' }]);
  expect((await post('/learning/' + lessonId + '/review', { decision: 'REVOKED' })).status).toBe(200);
  const tick = () => runDueAgentStudio(fresh.handle.db, api.config.env);
  await tick();
  const task = (await get()).tasks.find((t: { runId: string }) => t.runId === runId).id;
  await dispatch();
  expect((await sendSite('claim', bound(task))).body.data.claimed).toBe(true);
  const info = await sendSite('get', bound(task));
  expect(info.body.data.input.instructions).toContain('First version');
  expect(info.body.data.input.instructions).toContain('Avoid robotic motion');
  expect(info.body.data.input.instructions).not.toContain('Second version');
  expect(
    (
      await sendSite(
        'complete',
        bound(task, {
          result: {
            taskType: 'CONTENT_STRATEGY',
            concepts: [{ title: 'Original', rationale: 'Reason', brief: 'Brief' }],
            limitations: [],
          },
        }),
      )
    ).status,
  ).toBe(200);
  await tick();
  await tick();
  expect((await post('/agents', config)).status).toBe(409);
  expect((await post('/parallel-reads', { enabled: false })).status).toBe(200);
  expect((await api.call('GET', '/api/v1/ai-gateway/tools', { headers: localHeaders })).status).toBe(401);
  expect((await post('/exclusive', { enabled: false })).status).toBe(200);
});

it('uses verified creator publication snapshots, persists proposals and never auto-approves them', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  subscriptionId = (await subscribe()).body.data.id;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const get = async () => (await api.call('GET', base, { cookie })).body.data;
  const db = fresh.handle.db;
  const [org] = (await db.execute(sql`select org_id from brands where id=${brandId}`)).rows as {
    org_id: string;
  }[];
  const [channel] = await db
    .insert(channels)
    .values({ orgId: org!.org_id, brandId, name: 'Analytics fixture' })
    .returning();
  const [account] = await db
    .insert(socialAccounts)
    .values({ orgId: org!.org_id, channelId: channel!.id, platform: 'youtube', handle: 'analytics-fixture' })
    .returning();
  const past = new Date(Date.now() - 86400000);
  const [publication] = await db
    .insert(publicationRecords)
    .values({
      orgId: org!.org_id,
      socialAccountId: account!.id,
      provider: 'youtube',
      title: 'Real fixture post',
      externalPostId: 'fixture-verified',
      state: 'PUBLISHED_VERIFIED',
      stateProvenance: 'VERIFIED_PLATFORM',
      publishedAt: past,
    })
    .returning();
  const [verified] = await db
    .insert(publicationMetricsSnapshots)
    .values({
      orgId: org!.org_id,
      publicationId: publication!.id,
      provenance: 'VERIFIED_PLATFORM',
      views: 100,
      likes: 5,
      snapshotAt: new Date(Date.now() - 3000),
    })
    .returning();
  await db.insert(publicationMetricsSnapshots).values({
    orgId: org!.org_id,
    publicationId: publication!.id,
    provenance: 'USER_ENTERED',
    views: 999999,
    snapshotAt: new Date(Date.now() - 1000),
  });
  const config = {
    name: 'Analytics test',
    brandId,
    subscriptionId,
    workflow: 'ANALYTICS',
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Review observed evidence only',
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
  };
  const agent = (await post('/agents', config)).body.data.id;
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const run = (await post('/agents/' + agent + '/run')).body.data.id;
  const tick = () => runDueAgentStudio(db, api.config.env);
  await tick();
  const task = (await get()).tasks.find((t: { runId: string }) => t.runId === run).id;
  await dispatch();
  expect((await sendSite('claim', bound(task))).body.data.claimed).toBe(true);
  const input = (await sendSite('get', bound(task))).body.data.input;
  expect(input.observations).toHaveLength(1);
  expect(input.observations[0]).toMatchObject({ snapshotId: verified!.id, views: 100 });
  expect(
    (
      await sendSite(
        'complete',
        bound(task, {
          result: {
            taskType: 'ANALYTICS_REVIEW',
            summary: 'One observation',
            proposals: [
              {
                key: 'Test hook',
                value: 'Try similar opening',
                evidence: '100 views',
                snapshotIds: [verified!.id],
              },
            ],
            limitations: ['No comparison'],
          },
        }),
      )
    ).status,
  ).toBe(200);
  await tick();
  await tick();
  await tick();
  expect((await get()).runs.find((r: { id: string }) => r.id === run).state).toBe('COMPLETED');
  const lessons = (await api.call('GET', base + '/learning/' + brandId, { cookie })).body.data;
  const proposal = lessons.find((l: { key: string }) => l.key === 'Test hook');
  expect(proposal.state).toBe('PENDING');
  expect(proposal.evidence).toContain(verified!.id);
  expect((await post('/exclusive', { enabled: false })).status).toBe(200);
});

it('saves an unconnected draft without granting admission or enabling execution', async () => {
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  const created = await post('/agents', {
    name: 'Unconnected UX draft',
    brandId,
    subscriptionId: '',
    workflow: 'SCRIPT',
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Draft only',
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
  });
  expect(created.status).toBe(200);
  expect(created.body.data.enabled).toBe(false);
  const id = created.body.data.id;
  expect((await post('/agents/' + id + '/run')).status).toBe(409);
  expect((await post('/agents/' + id + '/enable', { enabled: true })).status).toBeGreaterThanOrEqual(400);
  const board = (await api.call('GET', base, { cookie })).body.data;
  expect(board.capacity.tasks).toBeGreaterThanOrEqual(0);
  expect(board.readyProjects).toEqual(expect.any(Array));
  expect(board.brands.find((b: { id: string }) => b.id === brandId).referenceFileIds).toEqual([]);
  expect((await api.call('GET', base + '/audio/' + brandId, { cookie })).status).toBe(200);
  expect((await api.call('GET', base + '/analytics/' + brandId + '?days=30', { cookie })).status).toBe(200);
});

it('uses the shared production subscription for all creators and keeps existing run bindings', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  callbacks.verify.mockResolvedValue(undefined);
  const sub = await subscribe();
  expect(sub.status).toBe(200);
  const current = sub.body.data.id as string;
  const base = admin + '/agent-studio';
  const post = (path: string, body: object = {}) => api.call('POST', base + path, { cookie, body });
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const [org] = (
    await fresh.handle.db.execute(
      sql`select org_id from ai_gateway_connections where hosted_hash is not null`,
    )
  ).rows as { org_id: string }[];
  const creators = await fresh.handle.db
    .insert(brands)
    .values(['Ananya', 'Mehak', 'Future creator'].map((name) => ({ orgId: org!.org_id, name })))
    .returning({ id: brands.id });
  const agents: string[] = [];
  for (const creator of creators) {
    const result = await post('/agents', {
      name: 'Shared subscription ' + creator.id,
      brandId: creator.id,
      subscriptionId: 'f'.repeat(64),
      workflow: 'SCRIPT',
      schedule: { kind: 'MANUAL', time: '00:00' },
      instructions: 'Write an original script.',
      skills: [],
      memory: [],
      projectId: null,
      workerId: null,
      aspect: '9:16',
      durationSec: 12,
      research: 'NONE',
      dailyTasks: 6,
      dailyImages: 0,
      vidiqCredits: 0,
    });
    expect(result.status).toBe(200);
    agents.push(result.body.data.id);
  }
  const runs: string[] = [];
  for (const agent of agents) {
    const started = await post('/agents/' + agent + '/run');
    expect(started.status).toBe(200);
    expect(started.body.data.snapshot.config.subscriptionId).toBe(current);
    runs.push(started.body.data.id);
    expect((await post('/runs/' + started.body.data.id + '/control', { action: 'stop' })).status).toBe(200);
  }
  const renewed = await subscribe();
  expect(renewed.status).toBe(200);
  expect(renewed.body.data.id).toBe(current);
  const replacementCallback = { principal, url: 'https://receiver.example.com/replacement', secret };
  expect((await sendSite('subscribe', replacementCallback)).status).toBe(409);
  expect((await subscribe()).body.data.id).toBe(current);
  const saved = (
    await fresh.handle.db.execute(
      sql`select snapshot->'config'->>'subscriptionId' as id from agent_runs where id=${runs[0]}::uuid`,
    )
  ).rows as { id: string }[];
  expect(saved[0]?.id).toBe(current);
  await fresh.handle.db.execute(
    sql`update mcp_agent_subscriptions set expires_at=now()-interval '1 second' where id=${current}`,
  );
  expect((await post('/agents/' + agents[0] + '/run')).status).toBe(409);
  expect((await subscribe()).status).toBe(200);
  const other = 'e'.repeat(64);
  await fresh.handle.db
    .execute(sql`insert into mcp_agent_subscriptions(id,org_id,owner_id,credential_hash,principal,callback_hash,callback_enc,secret_enc,verified_at,expires_at)
    select ${other},org_id,owner_id,credential_hash,principal,callback_hash,callback_enc,secret_enc,verified_at,expires_at from mcp_agent_subscriptions where id=${current}`);
  expect((await post('/agents/' + agents[1] + '/run')).status).toBe(409);
  await fresh.handle.db.execute(sql`delete from mcp_agent_subscriptions where id=${other}`);
  await fresh.handle.db.execute(
    sql`update mcp_agent_subscriptions set expires_at=now()-interval '1 second' where id=${current}`,
  );
  const replacement = await sendSite('subscribe', replacementCallback);
  expect(replacement.status).toBe(200);
  expect(replacement.body.data.id).not.toBe(current);
  const afterReplacement = await post('/agents/' + agents[2] + '/run');
  expect(afterReplacement.status).toBe(200);
  expect(afterReplacement.body.data.snapshot.config.subscriptionId).toBe(replacement.body.data.id);
  const oldSnapshot = (
    await fresh.handle.db.execute(
      sql`select snapshot->'config'->>'subscriptionId' as id from agent_runs where id=${runs[0]}::uuid`,
    )
  ).rows as { id: string }[];
  expect(oldSnapshot[0]?.id).toBe(current);
  expect((await post('/runs/' + afterReplacement.body.data.id + '/control', { action: 'stop' })).status).toBe(
    200,
  );
  expect((await post('/exclusive', { enabled: false })).status).toBe(200);
});
