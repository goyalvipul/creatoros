import { createHmac, randomUUID } from 'node:crypto';
import {
  brands,
  gpuWorkers,
  fileInstances,
  logicalAssets,
  assetVersions,
  assetFileLinks,
  sql,
} from '@creatoros/db';
import {
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  dispatchMcpAgentTasks,
  runDueAgentStudio,
  listContentBacklog,
  readBacklogStyle,
  type Ctx,
} from '@creatoros/services';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freshDb, makeApi, makeOrg, pairTestDevice, makeRoot } from '../src/helpers';

const callbacks = vi.hoisted(() => ({ verify: vi.fn(), send: vi.fn() }));
vi.mock('../../../packages/services/src/mcp-event-webhook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/services/src/mcp-event-webhook')>()),
  verifyMcpCallback: callbacks.verify,
  sendMcpWebhook: callbacks.send,
}));
// Only external operations are simulated. Admission, database constraints, protected DAG,
// actual audio/image ownership checks, worker selection and LTX job creation run normally.
const external = vi.hoisted(() => ({
  queue: vi.fn(async (_url: string) => 'free' as 'busy' | 'free' | 'offline'),
  loras: vi.fn(async () => ({ loras: ['ananya.safetensors'] })),
}));
vi.mock('../../../packages/services/src/comfy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/services/src/comfy')>()),
  readWorkerQueue: external.queue,
  listWorkerLoras: external.loras,
}));
vi.mock('../../../packages/services/src/workflow-native-jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/services/src/workflow-native-jobs')>()),
  runDueWorkflowNativeJobs: vi.fn(async () => 0),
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
  const image = {
    fileName: 'reference.png',
    mime: 'image/png',
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=',
  };
  const captured = await api.call('POST', backlog, {
    cookie,
    body: { brandId, ...fields, styleImage: image },
  });
  expect(captured.status).toBe(201);
  const id = captured.body.data.id;
  const ref = (await get()).body.data.find((row: { id: string }) => row.id === id).styleReferenceId;
  expect(ref).toBeTruthy();
  expect((await api.call('GET', backlog + '/style/' + ref, { cookie })).body.data).toMatchObject(image);
  expect(
    (
      await api.call('POST', backlog, {
        cookie,
        body: { brandId: otherBrandId, concept: 'Wrong creator attachment', styleReferenceId: ref },
      })
    ).status,
  ).toBe(404);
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
  await expect(readBacklogStyle(outsider.ctx, ref)).rejects.toThrow();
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
        body: {
          enabled: true,
          mode: 'hosted',
          hostedScopes: [AGENT_SUBSCRIBE, AGENT_EXECUTE, 'references.read'],
        },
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
    durationSec: 17.2,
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
  const [script] = (
    await fresh.handle.db.execute(
      sql`select id from agent_tasks where agent_run_id=${run} and task_type='SCRIPT_GENERATION'`,
    )
  ).rows as { id: string }[];
  await dispatchMcpAgentTasks(fresh.handle.db, api.config.env.encryptionKey);
  const scriptBound = { ...bound, requestId: script!.id };
  expect((await site('claim', scriptBound)).body.data.claimed).toBe(true);
  expect((await site('reference', { ...scriptBound, fileId: ref })).status).toBe(403);
  expect(
    (
      await site('complete', {
        ...scriptBound,
        result: {
          taskType: 'SCRIPT_GENERATION',
          title: 'Quiet confidence',
          script: 'I believe in you.',
          limitations: [],
        },
      })
    ).status,
  ).toBe(200);
  for (let i = 0; i < 4; i++) await runDueAgentStudio(fresh.handle.db, api.config.env);
  const [plan] = (
    await fresh.handle.db.execute(
      sql`select id,input,creator_context from agent_tasks where agent_run_id=${run} and task_type='PRODUCTION_PLANNING'`,
    )
  ).rows as { id: string; input: Record<string, unknown>; creator_context: Record<string, unknown> }[];
  expect(plan!.input.styleReferenceId).toBe(ref);
  expect(plan!.creator_context.contentBacklog).toMatchObject({
    styleReference: { fileId: ref, role: 'STYLE_REFERENCE' },
  });
  await dispatchMcpAgentTasks(fresh.handle.db, api.config.env.encryptionKey);
  const planBound = { ...bound, requestId: plan!.id };
  expect((await site('claim', planBound)).body.data.claimed).toBe(true);
  const result = {
    taskType: 'PRODUCTION_PLANNING',
    title: 'Quiet confidence',
    brief: 'Quiet confidence',
    imagePrompt: 'Canonical creator wearing red blazer',
    styleBrief: 'Red blazer and microphone',
    masterPrompt: 'Speak naturally',
    segments: [
      { prompt: 'Natural speech', durationSec: 8, continuity: 'shot' },
      { prompt: 'Continue', durationSec: 8, continuity: 'context' },
      { prompt: 'Finish', durationSec: 1.2, continuity: 'context' },
    ],
  };
  expect((await site('complete', { ...planBound, result })).status).toBe(409);
  expect((await site('reference', { ...planBound, fileId: ref })).body.data).toMatchObject({
    mime: image.mime,
    base64: image.base64,
  });
  const planCompletion = await site('complete', { ...planBound, result });
  expect(planCompletion.status, JSON.stringify(planCompletion.body.error)).toBe(200);
  // The Runs dashboard exposes only recorded source metadata; preview files remain on demand.
  const evidence = {
    sourceFileId: randomUUID(),
    duration: 17.2,
    frameCount: 516,
    anonymizedMotion: {
      motionFileId: randomUUID(),
      mode: 'EXPRESSION_PROXY',
      coveragePercent: 43.8,
      trackingGaps: [{ start: 0, end: 0.1 }],
    },
  };
  await fresh.handle.db.execute(
    sql`update agent_runs set snapshot=jsonb_set(snapshot,'{telegramSource}',${JSON.stringify(evidence)}::jsonb) where id=${run}`,
  );
  const board = await api.call('GET', base, { cookie });
  expect(board.status).toBe(200);
  expect(board.body.data.runs.find((entry: { id: string }) => entry.id === run).sourceEvidence).toEqual({
    sourceFileId: evidence.sourceFileId,
    duration: 17.2,
    frameCount: 516,
    motionFileId: evidence.anonymizedMotion.motionFileId,
    maskMode: 'EXPRESSION_PROXY',
    coveragePercent: 43.8,
    trackingGapCount: 1,
  });

  expect(
    (await api.call('GET', '/api/v1/projects/' + selected.projectId, { cookie })).body.data.backlogSource,
  ).toMatchObject({ id, styleReferenceId: ref });
  expect((await post('/runs/' + run + '/control', { action: 'stop' })).status).toBe(200);
  expect((await get()).body.data.find((r: { id: string }) => r.id === id).status).toBe('STOPPED');
  expect((await post('/agents/' + agent + '/run')).status).toBe(409);
});

it('queues LTX only after the exact VoiceStudio narration and image exist, and uses the free compatible PC', async () => {
  const db = fresh.handle.db;
  const [org] = (
    await db.execute(
      sql`select org_id,hosted_owner from ai_gateway_connections where hosted_hash is not null`,
    )
  ).rows as { org_id: string; hosted_owner: string }[];
  const ctx: Ctx = {
    db,
    env: api.config.env,
    orgId: org!.org_id,
    userId: org!.hosted_owner,
    actor: { type: 'user', id: org!.hosted_owner },
    now: () => new Date(),
  };
  const profile = {
    id: 'e17a49ab',
    name: 'AnanyaEmotional',
    kind: 'clone',
    locked: true,
    revision: 'a'.repeat(64),
  };
  const a = await pairTestDevice(ctx, 'windows', 'fixture-3090');
  const b = await pairTestDevice(ctx, 'windows', 'fixture-3060');
  const root = await makeRoot(ctx, a.deviceId, 'D:\\chatgpt_uploads');
  ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID = root.id;
  for (const [device, host, free] of [
    [a, 'fixture-3090', 22000],
    [b, 'fixture-3060', 11000],
  ] as const) {
    const report = {
      reportedAt: new Date().toISOString(),
      report: {
        operation: 'voicestudio.poll',
        available: true,
        blocked: false,
        resident: false,
        freeMiB: free,
        profiles: [profile],
      },
    };
    await db.execute(
      sql`update devices set state='ONLINE',hostname=${host},last_seen_at=now(),listen_urls=ARRAY[${'http://' + host + ':3900'}]::text[],voice_studio=${JSON.stringify(report)}::jsonb where id=${device.deviceId}`,
    );
  }
  const [primary, secondary] = await db
    .insert(gpuWorkers)
    .values([
      {
        orgId: ctx.orgId,
        label: 'RTX 3090',
        baseUrl: 'http://fixture-3090:8188',
        role: 'primary',
        expectedVramGb: 24,
      },
      {
        orgId: ctx.orgId,
        label: 'RTX 3060',
        baseUrl: 'http://fixture-3060:8188',
        role: 'secondary',
        expectedVramGb: 12,
      },
    ])
    .returning();
  for (const [worker, priority] of [
    [primary!, 2],
    [secondary!, 1],
  ] as const)
    await db.execute(
      sql`insert into workflow_gpu_policies(worker_id,org_id,priority,h3_max_seconds,ltx_enabled) values(${worker.id},${ctx.orgId},${priority},8,true)`,
    );
  callbacks.verify.mockResolvedValue(undefined);
  callbacks.send.mockResolvedValue({ status: 202, body: '' });
  expect(
    (
      await api.call('POST', admin + '/settings', {
        cookie,
        body: {
          enabled: true,
          mode: 'hosted',
          hostedScopes: [AGENT_SUBSCRIBE, AGENT_EXECUTE, 'media.upload.image'],
        },
      })
    ).status,
  ).toBe(200);
  const sub = await site('subscribe', {
    principal,
    url: 'https://receiver.example.com/agents',
    secret: 'whsec_' + Buffer.alloc(32, 42).toString('base64'),
  });
  expect(sub.status).toBe(200);
  const post = (path: string, body: object = {}) =>
    api.call('POST', admin + '/agent-studio' + path, { cookie, body });
  expect((await post('/exclusive', { enabled: true })).status).toBe(200);
  const stages = [
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
    'AUDIO_PREPARATION',
    'PRODUCTION_PLANNING',
    'IMAGE_GENERATION',
    'RENDER',
    'VIDEO_REVIEW',
    'SEO_GENERATION',
    'THUMBNAIL',
    'FINALIZE',
  ];
  const cfg = {
    name: 'Backlog LTX narration fixture',
    brandId: otherBrandId,
    subscriptionId: sub.body.data.id,
    workflow: 'LTX_SHORT',
    workerMode: 'AUTO',
    workerId: null,
    schedule: { kind: 'MANUAL', time: '00:00' },
    instructions: 'Original compassionate dialogue',
    skills: [],
    memory: [],
    projectId: null,
    aspect: '9:16',
    durationSec: 12,
    durationMode: 'NARRATION',
    research: 'BACKLOG',
    dailyTasks: 7,
    dailyImages: 2,
    vidiqCredits: 0,
    ltx: { audioStartSec: 0, loraName: 'ananya.safetensors', loraStrength: 0.75 },
    ttsAudio: {
      provider: 'VOICESTUDIO',
      workerMode: 'AUTO',
      workerId: secondary!.id,
      profileId: profile.id,
      profileRevision: profile.revision,
      creatorId: otherBrandId,
      speed: 0.8,
      rightsConfirmed: true,
    },
    dag: stages.map((stage, i) => ({ id: stage, stage, dependsOn: i ? [stages[i - 1]] : [] })),
  };
  const created = await post('/agents', cfg);
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const started = await post('/agents/' + created.body.data.id + '/run');
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  const run = started.body.data.id;
  const [assigned] = (await db.execute(sql`select project_id,plan_id from agent_runs where id=${run}`))
    .rows as { project_id: string; plan_id: string }[];
  const project = assigned!.project_id;
  expect(assigned!.plan_id).toBeTruthy();
  const tick = async () => {
    await runDueAgentStudio(db, api.config.env);
  };
  const tasks = async (stage: string) =>
    (
      await db.execute(
        sql`select id,input,upload_request_id from agent_tasks where agent_run_id=${run} and task_type=${stage}`,
      )
    ).rows as { id: string; input: Record<string, unknown>; upload_request_id: string }[];
  const renderJobs = async () =>
    (
      await db.execute(
        sql`select id,settings from generation_jobs where project_id=${project} and provider='comfyui-ltx'`,
      )
    ).rows as { id: string; settings: Record<string, unknown> }[];
  const until = async <T>(find: () => Promise<T | undefined>) => {
    for (let i = 0; i < 12; i++) {
      const v = await find();
      if (v) return v;
      await tick();
    }
    throw Error(
      'Fixture stage did not progress: ' +
        JSON.stringify((await db.execute(sql`select state,detail from agent_runs where id=${run}`)).rows),
    );
  };
  const complete = async (stage: string, result: object) => {
    const task = await until(async () => (await tasks(stage))[0]);
    await dispatchMcpAgentTasks(db, ctx.env.encryptionKey);
    const bound = { principal, requestId: task.id, claimToken };
    expect((await site('claim', bound)).body.data.claimed).toBe(true);
    expect((await site('complete', { ...bound, result })).status).toBe(200);
  };
  await complete('CONTENT_STRATEGY', {
    taskType: 'CONTENT_STRATEGY',
    concepts: [{ title: 'Other creator only', rationale: 'Owner idea', brief: 'A compassionate portrait' }],
    limitations: [],
  });
  await complete('SCRIPT_GENERATION', {
    taskType: 'SCRIPT_GENERATION',
    title: 'Quiet courage',
    script: 'I believe in you.',
    limitations: [],
  });
  const voice = await until(
    async () =>
      (
        (
          await db.execute(
            sql`select id,settings from generation_jobs where id=${assigned!.plan_id} and provider='comfyui-voicestudio-tts'`,
          )
        ).rows as { id: string; settings: Record<string, unknown> }[]
      )[0],
  );
  expect(voice.settings).toMatchObject({
    workerId: primary!.id,
    targetText: 'I believe in you.',
    voiceStudio: { profileId: profile.id, profileRevision: profile.revision, speed: 0.8 },
  });
  await tick();
  expect(await tasks('PRODUCTION_PLANNING')).toHaveLength(0);
  expect(await renderJobs()).toHaveLength(0);
  // Simulate the already validated noise-reduced VoiceStudio output and the native scanner transfer.
  await db.execute(
    sql`update generation_jobs set status='SUCCEEDED',finished_at=now(),settings=settings||'{"noiseReduction":"gentle-v1"}'::jsonb where id=${voice.id}`,
  );
  const native = await until(
    async () =>
      (
        (
          await db.execute(
            sql`select id,payload from workflow_native_jobs where run_id=${run} and node_id='AUDIO_PREPARATION'`,
          )
        ).rows as { id: string; payload: Record<string, unknown> }[]
      )[0],
  );
  expect(native.payload).toMatchObject({ ttsJobId: voice.id, duration: 12, durationMode: 'NARRATION' });
  expect(await renderJobs()).toHaveLength(0);
  expect(await tasks('PRODUCTION_PLANNING')).toHaveLength(0);
  async function fixtureFile(kind: 'AUDIO' | 'IMAGE', name: string, durationMs?: number) {
    const [file] = await db
      .insert(fileInstances)
      .values({
        orgId: ctx.orgId,
        rootId: root.id,
        deviceId: a.deviceId,
        displayPath: 'D:\\chatgpt_uploads\\' + name,
        canonicalPath: 'd:/chatgpt_uploads/' + name,
        fileName: name,
        ext: kind === 'AUDIO' ? 'flac' : 'png',
        fileType: kind,
        size: 1000,
        mtime: new Date(),
        availability: 'AVAILABLE',
        tech: durationMs ? { durationMs } : {},
      })
      .returning();
    const [asset] = await db
      .insert(logicalAssets)
      .values({ orgId: ctx.orgId, brandId: otherBrandId, projectId: project, kind, title: name })
      .returning();
    const [version] = await db
      .insert(assetVersions)
      .values({ orgId: ctx.orgId, assetId: asset!.id })
      .returning();
    await db.insert(assetFileLinks).values({
      orgId: ctx.orgId,
      assetVersionId: version!.id,
      fileInstanceId: file!.id,
      primaryPreference: true,
      linkReason: 'fixture',
    });
    return file!.id;
  }
  const audio = await fixtureFile('AUDIO', 'narration.flac', 13000);
  await db.execute(
    sql`update workflow_native_jobs set state='COMPLETED',output=${JSON.stringify({ fileId: audio, durationSec: 13 })}::jsonb,finished_at=now() where id=${native.id}`,
  );
  const plan = await until(async () => (await tasks('PRODUCTION_PLANNING'))[0]);
  expect(plan.input.durationSec).toBe(13);
  expect(String(plan.input.instructions)).toContain('I believe in you.');
  await complete('PRODUCTION_PLANNING', {
    taskType: 'PRODUCTION_PLANNING',
    title: 'Quiet courage',
    brief: 'A compassionate portrait',
    imagePrompt: 'Portrait in podcast studio',
    masterPrompt: 'Speak naturally and match audio',
    segments: [
      { prompt: 'Natural speech', durationSec: 8, continuity: 'shot' },
      { prompt: 'Continue speaking', durationSec: 5, continuity: 'context' },
    ],
  });
  const imageTask = await until(async () => (await tasks('IMAGE_GENERATION'))[0]);
  await tick();
  expect(await renderJobs()).toHaveLength(0);
  const image = await fixtureFile('IMAGE', 'portrait.png');
  await db.execute(
    sql`update agent_tasks set state='COMPLETED',result=${JSON.stringify({ taskType: 'IMAGE_GENERATION', fileId: image, uploadRequestId: imageTask.upload_request_id, evidence: 'Simulated confirmed upload' })}::jsonb where id=${imageTask.id}`,
  );
  external.queue.mockImplementation(async (url) => (url.includes('fixture-3090') ? 'busy' : 'free'));
  const job = await until(async () => (await renderJobs())[0]);
  expect(job.settings).toMatchObject({
    workerId: secondary!.id,
    imageFileId: image,
    audioFileId: audio,
    audioStartSec: 0,
    durationSec: 13,
    loraName: 'ananya.safetensors',
    nativeAgentRunId: run,
  });
  await tick();
  await tick();
  expect(await renderJobs()).toHaveLength(1);
  const [named] = (await db.execute(sql`select title,stage from creative_projects where id=${project}`)).rows;
  expect(named).toMatchObject({ title: 'Quiet courage', stage: 'IN_PROGRESS' });
  expect((await post('/runs/' + run + '/control', { action: 'stop' })).status).toBe(200);
  external.queue.mockImplementation(async () => 'free');
});
