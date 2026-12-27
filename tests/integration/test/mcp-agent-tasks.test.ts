import { createHash, createHmac, randomUUID } from 'node:crypto';
import { brands, creativeProjects, channels, socialAccounts, fileInstances, sql } from '@creatoros/db';
import { AGENT_EXECUTE, AGENT_SUBSCRIBE, dispatchMcpAgentTasks } from '@creatoros/services';
import { operations } from '../../../apps/api/src/routes/ai-gateway-operations';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freshDb, makeApi, makeOrg, pairTestDevice, makeRoot } from '../src/helpers';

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
const queue = (requestId = randomUUID(), creator = brandId) =>
  api.call('POST', admin + '/agent-tasks', {
    cookie,
    body: {
      subscriptionId,
      requestId,
      input: {
        taskType: 'SCRIPT_GENERATION',
        brandId: creator,
        projectId: null,
        instructions: 'Write a short original script.',
      },
    },
  });
const bound = (requestId: string, extra: object = {}) => ({ principal, requestId, claimToken, ...extra });
const script = {
  taskType: 'SCRIPT_GENERATION',
  title: 'A title',
  script: 'An original script.',
  limitations: [],
};
const dispatch = () => dispatchMcpAgentTasks(fresh.handle.db, api.config.env.encryptionKey);
const history = async (id: string) =>
  (await api.call('GET', admin + '/agent-tasks', { cookie })).body.data.tasks.find(
    (t: { id: string }) => t.id === id,
  );
it('requires explicit scopes and verifies the production callback separately from diagnostics', async () => {
  await settings([]);
  expect((await subscribe()).status).toBe(403);
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  expect((await sendSite('subscribe', { principal, url, secret }, randomUUID(), '5'.repeat(64))).status).toBe(
    403,
  );
  callbacks.verify.mockRejectedValueOnce(new Error('unsafe_callback_address'));
  expect((await subscribe()).status).toBe(400);
  callbacks.verify.mockResolvedValue(undefined);
  const result = await subscribe();
  expect(result.status).toBe(200);
  subscriptionId = result.body.data.id;
  expect((await subscribe()).body.data.id).toBe(subscriptionId);
});
it('uses stable event IDs, single claims, typed completion, and no completion on webhook delivery', async () => {
  const requestId = randomUUID();
  const added = await queue(requestId);
  expect(added.status).toBe(200);
  expect((await queue(requestId)).body.data).toEqual(added.body.data);
  expect((await sendSite('claim', bound(requestId))).body.data.claimed).toBe(false);
  callbacks.send.mockClear();
  callbacks.send
    .mockResolvedValueOnce({ status: 503, body: '' })
    .mockResolvedValueOnce({ status: 202, body: '' });
  await dispatch();
  await fresh.handle.db.execute(sql`update agent_tasks set next_attempt_at=now() where id=${requestId}`);
  await dispatch();
  expect(callbacks.send.mock.calls.map((c) => c[3])).toEqual([requestId, requestId]);
  expect(callbacks.send.mock.calls[1]![4]).toMatchObject({
    name: 'kemokem.task.requested',
    eventId: requestId,
    data: { requestId, taskType: 'SCRIPT_GENERATION', schemaVersion: 1 },
  });
  expect(await history(requestId)).toMatchObject({ state: 'DELIVERED', completedAt: null, attempts: 2 });
  expect((await sendSite('claim', bound(requestId, { principal: 'wrong-principal' }))).status).toBe(404);
  const claimed = await Promise.all([
    sendSite('claim', bound(requestId)),
    sendSite('claim', bound(requestId, { claimToken: 'b'.repeat(64) })),
  ]);
  expect(claimed.filter((r) => r.body.data?.claimed === true)).toHaveLength(1);
  const winner = claimed[0]!.body.data.claimed ? claimToken : 'b'.repeat(64);
  const winnerBody = { principal, requestId, claimToken: winner };
  expect((await sendSite('claim', winnerBody)).body.data.claimed).toBe(true);
  // Compact delivery must never grant a script task access to frames.
  expect((await sendSite('frames', { ...winnerBody, compact: true })).status).toBe(403);
  // Thumbnail tasks can read only their server-assigned finished-video evidence.
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE, 'frames.read']);
  const original = (await fresh.handle.db.execute(sql`select input from agent_tasks where id=${requestId}`))
    .rows[0] as { input: object };
  const videoId = randomUUID();
  const assigned = {
    taskType: 'IMAGE_GENERATION',
    brandId,
    projectId: randomUUID(),
    instructions: 'Cover',
    referenceFileIds: [],
    aspect: '9:16',
    videoEvidence: { jobId: randomUUID(), fileId: videoId, frameSeconds: [0.05, 6.4] },
  };
  await fresh.handle.db.execute(
    sql`update agent_tasks set input=${JSON.stringify(assigned)}::jsonb where id=${requestId}`,
  );
  const unauthorized = await api.call('POST', admin + '/agent-tasks', {
    cookie,
    body: { subscriptionId, requestId: randomUUID(), input: assigned },
  });
  expect(unauthorized.status).toBe(400);
  const extract = vi.spyOn(operations['media.keyframes']!, 'run').mockResolvedValue({ frames: [] });
  try {
    expect((await sendSite('frames', { ...winnerBody, fileId: randomUUID(), seconds: [29] })).status).toBe(
      400,
    );
    expect(extract).not.toHaveBeenCalled();
    expect((await sendSite('frames', winnerBody)).status).toBe(200);
    expect(extract).toHaveBeenCalledWith(
      expect.anything(),
      { id: videoId, seconds: [0.05, 6.4] },
      'read-only',
    );
    expect(
      (await fresh.handle.db.execute(sql`select frames_retrieved from agent_tasks where id=${requestId}`))
        .rows[0],
    ).toMatchObject({ frames_retrieved: true });
  } finally {
    extract.mockRestore();
    await fresh.handle.db.execute(
      sql`update agent_tasks set input=${JSON.stringify(original.input)}::jsonb,frames_retrieved=false where id=${requestId}`,
    );
  }
  const info = await sendSite('get', winnerBody);
  expect(info.body.data.input.brandId).toBe(brandId);
  expect(
    (
      await sendSite('complete', {
        ...winnerBody,
        result: {
          taskType: 'IMAGE_GENERATION',
          uploadRequestId: randomUUID(),
          fileId: randomUUID(),
          evidence: 'Fake',
        },
      })
    ).status,
  ).toBe(400);
  const done = await sendSite('complete', { ...winnerBody, result: script });
  expect(done.status).toBe(200);
  expect((await sendSite('complete', { ...winnerBody, result: script })).body.data).toEqual(done.body.data);
  expect(
    (await sendSite('complete', { ...winnerBody, result: { ...script, script: 'changed' } })).status,
  ).toBe(409);
  expect(await history(requestId)).toMatchObject({ state: 'COMPLETED', result: script });
});
it('rejects wrong-organization creators, late completion and expired claims without blind retry', async () => {
  const other = await makeOrg(fresh.handle);
  const [brand] = await fresh.handle.db
    .insert(brands)
    .values({ orgId: other.orgId, name: 'Other creator' })
    .returning({ id: brands.id });
  expect((await queue(randomUUID(), brand!.id)).status).toBe(404);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  const requestId = randomUUID();
  expect((await queue(requestId)).status).toBe(200);
  await dispatch();
  expect((await sendSite('claim', bound(requestId))).body.data.claimed).toBe(true);
  expect((await api.call('POST', admin + '/agent-tasks/' + requestId + '/cancel', { cookie })).status).toBe(
    200,
  );
  expect((await sendSite('complete', bound(requestId, { result: script }))).status).toBe(409);
  expect(await history(requestId)).toMatchObject({ state: 'CANCELLED' });
  const expired = randomUUID();
  expect((await queue(expired)).status).toBe(200);
  await dispatch();
  expect((await sendSite('claim', bound(expired))).body.data.claimed).toBe(true);
  await fresh.handle.db.execute(
    sql`update agent_tasks set lease_until=now()-interval '1 second' where id=${expired}`,
  );
  callbacks.send.mockClear();
  await dispatch();
  expect(callbacks.send).not.toHaveBeenCalled();
  expect(await history(expired)).toMatchObject({ state: 'TIMED_OUT' });
  expect((await sendSite('complete', bound(expired, { result: script }))).status).toBe(409);
  await settings([AGENT_SUBSCRIBE]);
  expect((await sendSite('status', { principal, requestId: expired })).status).toBe(403);
});

it('requires the exact active claim for a reserved binary upload and rejects cancellation', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE, 'media.upload.image']);
  const renewed = await subscribe();
  expect(renewed.status).toBe(200);
  subscriptionId = renewed.body.data.id;
  const requestId = randomUUID();
  const uploadId = randomUUID();
  expect((await queue(requestId)).status).toBe(200);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  await dispatch();
  expect((await sendSite('claim', bound(requestId))).body.data.claimed).toBe(true);

  // Seed a reserved upload transport fixture. Admission and scanner writes are tested separately.
  const payload = Buffer.from('fixture');
  const checksum = createHash('sha256').update(payload).digest('hex');
  const input = {
    rootId: randomUUID(),
    brandId,
    fileName: 'fixture.png',
    mime: 'image/png',
    size: payload.length,
    sha256: checksum,
  };
  const result = { uploadState: 'OPEN', expiresAt: new Date(Date.now() + 60000).toISOString() };
  await fresh.handle.db.execute(
    sql`update agent_tasks set upload_request_id=${uploadId} where id=${requestId}`,
  );
  await fresh.handle.db.execute(sql`
    insert into ai_gateway_requests(id,org_id,mode,credential_hash,operation,scope,input,status,result)
    select ${uploadId},org_id,'hosted',credential_hash,'media.prepareImageUpload','media.upload.image',
      ${JSON.stringify(input)}::jsonb,'COMPLETED',${JSON.stringify(result)}::jsonb
    from agent_tasks where id=${requestId}
  `);
  const upload = (claim?: string) =>
    api.call('PUT', '/api/v1/ai-gateway/uploads/' + uploadId, {
      raw: payload.subarray(0, 1),
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/octet-stream',
        'content-length': '1',
        ...(claim ? { 'x-kemokem-task-claim': claim } : {}),
      },
    });
  const uploadPath = '/api/v1/ai-gateway/uploads/' + uploadId;
  const uploadHeaders = { authorization: 'Bearer ' + token };
  expect((await api.call('GET', uploadPath, { headers: uploadHeaders })).status).toBe(403);
  expect((await api.call('POST', uploadPath + '/cancel', { headers: uploadHeaders })).status).toBe(403);
  const claimedHeaders = { ...uploadHeaders, 'x-kemokem-task-claim': claimToken };
  expect((await api.call('GET', uploadPath, { headers: claimedHeaders })).body.data.uploadState).toBe('OPEN');
  expect((await upload()).status).toBe(403);
  expect((await upload('b'.repeat(64))).status).toBe(403);
  // An exact claim reaches content-length validation. The fixture never writes to the scanner.
  const acceptedClaim = await upload(claimToken);
  expect(acceptedClaim.status).toBe(400);
  expect(acceptedClaim.body.error.message).toContain('exact Content-Length');
  expect((await api.call('POST', admin + '/agent-tasks/' + requestId + '/cancel', { cookie })).status).toBe(
    200,
  );
  expect((await upload(claimToken)).status).toBe(403);
  expect((await api.call('GET', uploadPath, { headers: claimedHeaders })).status).toBe(403);
  expect((await api.call('POST', uploadPath + '/cancel', { headers: claimedHeaders })).status).toBe(403);
});

it('returns a scoped creator fallback and strict result schema, then accepts a corrected strategy on the same claim', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  const renewed = await subscribe();
  expect(renewed.status).toBe(200);
  subscriptionId = renewed.body.data.id;
  const requestId = randomUUID();
  const input = {
    taskType: 'CONTENT_STRATEGY',
    brandId,
    projectId: null,
    instructions: 'Create original music video concepts.',
  };
  expect(
    (await api.call('POST', admin + '/agent-tasks', { cookie, body: { subscriptionId, requestId, input } }))
      .status,
  ).toBe(200);
  await dispatch();
  expect((await sendSite('claim', bound(requestId))).body.data.claimed).toBe(true);
  const assigned = await sendSite('get', bound(requestId));
  expect(assigned.body.data.creatorContext).toMatchObject({
    name: 'Task test creator',
    brandName: 'Task test creator',
    profileConfigured: false,
    approvedMemory: [],
  });
  expect(assigned.body.data.resultSchema.properties.concepts.items.required).toEqual([
    'title',
    'rationale',
    'brief',
  ]);
  const concept = {
    title: 'Sing Through the Blackout',
    rationale: 'A strong visual hook.',
    brief: 'Open in darkness, then reveal the singer.',
  };
  const result = { taskType: 'CONTENT_STRATEGY', concepts: [concept], limitations: [] };
  const invalid = await sendSite(
    'complete',
    bound(requestId, { result: { ...result, concepts: [{ ...concept, hook: 'Extra key' }] } }),
  );
  expect(invalid.status).toBe(400);
  expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  expect(invalid.body.error.details).toEqual(
    expect.arrayContaining([expect.objectContaining({ path: 'result.concepts.0' })]),
  );
  expect(await history(requestId)).toMatchObject({ state: 'CLAIMED', result: null });
  expect((await sendSite('complete', bound(requestId, { result }))).status).toBe(200);
  expect(await history(requestId)).toMatchObject({ state: 'COMPLETED', result });
});

it('queues six project SEO videos atomically, keeps waiting tasks alive and dispatches only within workspace capacity', async () => {
  await settings([AGENT_SUBSCRIBE, AGENT_EXECUTE, 'frames.read']);
  expect((await subscribe()).status).toBe(200);
  const db = fresh.handle.db;
  const [org] = (
    await db.execute(
      sql`select org_id, hosted_owner from ai_gateway_connections where hosted_hash is not null`,
    )
  ).rows as { org_id: string; hosted_owner: string }[];
  const ctx = {
    db,
    env: api.config.env,
    orgId: org!.org_id,
    userId: org!.hosted_owner,
    actor: { type: 'user' as const, id: org!.hosted_owner },
    now: () => new Date(),
  };
  const [project] = await db
    .insert(creativeProjects)
    .values({ orgId: ctx.orgId, brandId, title: 'Batch SEO' })
    .returning();
  const [channel] = await db
    .insert(channels)
    .values({ orgId: ctx.orgId, brandId, name: 'Batch channel' })
    .returning();
  await db
    .insert(socialAccounts)
    .values({ orgId: ctx.orgId, channelId: channel!.id, platform: 'youtube', handle: '@batch' });
  const device = await pairTestDevice(ctx);
  const root = await makeRoot(ctx, device.deviceId, 'D:\\SEO-batch', { projectId: project!.id });
  const files = await db
    .insert(fileInstances)
    .values(
      Array.from({ length: 6 }, (_, i) => ({
        orgId: ctx.orgId,
        rootId: root.id,
        deviceId: device.deviceId,
        displayPath: 'D:\\SEO-batch\\clip' + i + '.mp4',
        canonicalPath: 'd:/seo-batch/clip' + i + '.mp4',
        fileName: 'clip' + i + '.mp4',
        fileType: 'VIDEO' as const,
        availability: 'AVAILABLE' as const,
        size: 1234,
        mtime: new Date(),
      })),
    )
    .returning();
  const videos = files.map((f) => ({ fileId: f.id, requestId: randomUUID() }));
  const path = '/api/v1/projects/' + project!.id + '/seo';
  const enqueue = (v: typeof videos) => api.call('POST', path, { cookie, body: { videos: v } });
  const status = async () =>
    (await api.call('GET', path, { cookie })).body.data.tasks as {
      requestId: string;
      state: string;
      timings: { queuedAt: string; dispatchedAt?: string };
    }[];
  expect((await enqueue([videos[0]!, { fileId: randomUUID(), requestId: randomUUID() }])).status).toBe(400);
  expect(await status()).toHaveLength(0);
  await db.execute(
    sql`insert into workflow_resource_settings(org_id,mcp_concurrency,paused) values(${ctx.orgId},2,true) on conflict(org_id) do update set mcp_concurrency=2,paused=true`,
  );
  expect((await enqueue(videos)).status).toBe(202);
  expect((await enqueue(videos)).status).toBe(202);
  expect(await status()).toHaveLength(6);
  await db.execute(sql`update agent_tasks set deadline_at=now()-interval '1 minute',
    creator_context=creator_context||'{"seoEvidence":{}}'::jsonb where project_id=${project!.id}`);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  await dispatch();
  expect((await status()).every((t) => t.state === 'QUEUED')).toBe(true);
  await db.execute(sql`update workflow_resource_settings set paused=false where org_id=${ctx.orgId}`);
  await dispatch();
  await dispatch();
  await dispatch();
  let tasks = await status();
  expect(tasks.filter((t) => t.state === 'DELIVERED')).toHaveLength(2);
  expect(tasks.filter((t) => t.state === 'QUEUED')).toHaveLength(4);
  expect(tasks.every((t) => t.timings.queuedAt)).toBe(true);
  const delivered = tasks.find((t) => t.state === 'DELIVERED')!;
  expect(delivered.timings.dispatchedAt).toBeTruthy();
  expect(
    (await api.call('POST', admin + '/agent-tasks/' + delivered.requestId + '/cancel', { cookie })).status,
  ).toBe(200);
  await dispatch();
  tasks = await status();
  expect(tasks.filter((t) => t.state === 'DELIVERED')).toHaveLength(2);
  expect(tasks.filter((t) => t.state === 'QUEUED')).toHaveLength(3);
});
