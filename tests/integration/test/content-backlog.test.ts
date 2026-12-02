import { createHmac, randomUUID } from 'node:crypto';
import { brands, sql } from '@creatoros/db';
import {
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  dispatchMcpAgentTasks,
  runDueAgentStudio,
  listContentBacklog,
  readBacklogStyle,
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
  const image={fileName:'reference.png',mime:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII='};
  const captured = await api.call('POST', backlog, { cookie, body: { brandId, ...fields,styleImage:image } });
  expect(captured.status).toBe(201);
  const id = captured.body.data.id;
  const ref=(await get()).body.data.find((row:{id:string})=>row.id===id).styleReferenceId;
  expect(ref).toBeTruthy();
  expect((await api.call('GET',backlog+'/style/'+ref,{cookie})).body.data).toMatchObject(image);
  expect((await api.call('POST',backlog,{cookie,body:{brandId:otherBrandId,concept:'Wrong creator attachment',styleReferenceId:ref}})).status).toBe(404);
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
  await expect(readBacklogStyle(outsider.ctx,ref)).rejects.toThrow();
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
        body: { enabled: true, mode: 'hosted', hostedScopes: [AGENT_SUBSCRIBE, AGENT_EXECUTE, 'references.read'] },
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
  const [script]=(await fresh.handle.db.execute(sql`select id from agent_tasks where agent_run_id=${run} and task_type='SCRIPT_GENERATION'`)).rows as {id:string}[];
  await dispatchMcpAgentTasks(fresh.handle.db,api.config.env.encryptionKey);
  const scriptBound={...bound,requestId:script!.id};
  expect((await site('claim',scriptBound)).body.data.claimed).toBe(true);
  expect((await site('reference',{...scriptBound,fileId:ref})).status).toBe(403);
  expect((await site('complete',{...scriptBound,result:{taskType:'SCRIPT_GENERATION',title:'Quiet confidence',script:'I believe in you.',limitations:[]}})).status).toBe(200);
  for(let i=0;i<4;i++) await runDueAgentStudio(fresh.handle.db,api.config.env);
  const [plan]=(await fresh.handle.db.execute(sql`select id,input,creator_context from agent_tasks where agent_run_id=${run} and task_type='PRODUCTION_PLANNING'`)).rows as {id:string;input:Record<string,unknown>;creator_context:Record<string,unknown>}[];
  expect(plan!.input.styleReferenceId).toBe(ref);
  expect(plan!.creator_context.contentBacklog).toMatchObject({styleReference:{fileId:ref,role:'STYLE_REFERENCE'}});
  await dispatchMcpAgentTasks(fresh.handle.db,api.config.env.encryptionKey);
  const planBound={...bound,requestId:plan!.id};
  expect((await site('claim',planBound)).body.data.claimed).toBe(true);
  const result={taskType:'PRODUCTION_PLANNING',title:'Quiet confidence',brief:'Quiet confidence',imagePrompt:'Canonical creator wearing red blazer',styleBrief:'Red blazer and microphone',masterPrompt:'Speak naturally',segments:[{prompt:'Natural speech',durationSec:8,continuity:'shot'},{prompt:'Continue',durationSec:8,continuity:'context'}]};
  expect((await site('complete',{...planBound,result})).status).toBe(409);
  expect((await site('reference',{...planBound,fileId:ref})).body.data).toMatchObject({mime:image.mime,base64:image.base64});
  expect((await site('complete',{...planBound,result})).status).toBe(200);
  expect((await api.call('GET','/api/v1/projects/'+selected.projectId,{cookie})).body.data.backlogSource).toMatchObject({id,styleReferenceId:ref});
  expect((await post('/runs/' + run + '/control', { action: 'stop' })).status).toBe(200);
  expect((await get()).body.data.find((r: { id: string }) => r.id === id).status).toBe('STOPPED');
  expect((await post('/agents/' + agent + '/run')).status).toBe(409);
});
