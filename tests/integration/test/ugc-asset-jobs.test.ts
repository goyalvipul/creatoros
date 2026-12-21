import { afterAll, beforeAll, expect, it } from 'vitest';
import { brands, devices, fileInstances, generationJobs, sql } from '@creatoros/db';
import { randomUUID } from 'node:crypto';
import {
  getUgcWorkspace,
  saveUgcWorkspace,
  startUgcRun,
  queueUgcAssets,
  runDueUgcAssetJobs,
  ugcAssetJobs,
  controlUgcAsset,
} from '@creatoros/services';
import { ugcImagePlanSchema, type Campaign } from '@creatoros/domain/ugc-model';
import { freshDb, makeOrg, pairTestDevice, makeRoot } from '../src/helpers';
let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});
it('queues a dependency-aware UGC asset, creates assigned generation and review tasks, and binds only the matching verified candidate', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db
    .insert(brands)
    .values({ orgId: ctx.orgId, name: 'UGC asset fixture' })
    .returning();
  const brandId = brand!.id;
  const device = await pairTestDevice(ctx);
  const root = await makeRoot(ctx, device.deviceId);
  await ctx.db
    .update(devices)
    .set({ state: 'ONLINE' })
    .where(sql`id=${device.deviceId}`);
  ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID = root.id;
  const hash = 'fixture-' + randomUUID(),
    sub = 'fixture-' + randomUUID();
  await ctx.db
    .execute(sql`insert into ai_gateway_connections(org_id,enabled,mode,hosted_hash,hosted_owner,hosted_scopes,agent_exclusive)
 values(${ctx.orgId},true,'hosted',${hash},${ctx.userId},ARRAY['agents.subscribe','agents.execute','media.upload.image','references.read']::text[],true)
 on conflict(org_id) do update set enabled=true,mode='hosted',hosted_hash=excluded.hosted_hash,hosted_owner=excluded.hosted_owner,hosted_scopes=excluded.hosted_scopes,agent_exclusive=true`);
  await ctx.db
    .execute(sql`insert into mcp_agent_subscriptions(id,org_id,owner_id,credential_hash,principal,callback_hash,callback_enc,secret_enc,verified_at,expires_at)
 values(${sub},${ctx.orgId},${ctx.userId},${hash},'fixture','fixture','fixture','fixture',now(),now()+interval '1 hour')`);
  async function photo(name: string) {
    const [f] = await ctx.db
      .insert(fileInstances)
      .values({
        orgId: ctx.orgId,
        deviceId: device.deviceId,
        rootId: root.id,
        canonicalPath: 'd:/media/' + name,
        displayPath: 'D:\\Media\\' + name,
        fileName: name,
        ext: 'png',
        size: 200,
        fileType: 'IMAGE',
        mime: 'image/png',
      })
      .returning();
    return f!.id;
  }
  const original = await photo('original.png'),
    candidate = await photo('candidate.png'),
    priorImage = await photo('prior.png'),
    fixedImage = await photo('fixed.png');
  const c: Campaign = {
    id: 'fixture',
    brand: 'Product',
    product: 'Cream',
    creator: 'Mehak',
    duration: 5,
    rightsConfirmed: false,
    source: {},
    assets: [
      {
        id: 'P',
        kind: 'original_product_photo',
        path: 'original.png',
        approved: false,
        imagePlan: ugcImagePlanSchema.parse({
          action: 'original',
          prompt: 'Use original product',
          role: 'product',
        }),
      },
      {
        id: 'S01',
        kind: 'generated_scene',
        path: 'scene.png',
        fileId: priorImage,
        imagePlan: ugcImagePlanSchema.parse({
          action: 'generate',
          prompt: 'Show product only on counter',
          role: 'detail',
          references: ['P'],
        }),
      },
    ],
    shots: [
      {
        id: 'S01',
        startSec: 0,
        endSec: 5,
        durationSec: 5,
        type: 'h3',
        mode: 'nat',
        script: '',
        prompt: 'Product scene',
        references: [],
        firstFrame: 'S01',
      },
    ],
  };
  const initial = await saveUgcWorkspace(ctx, brandId, { revision: 0, campaignsJson: JSON.stringify([c]) });
  const queued = await queueUgcAssets(ctx, brandId, {
    revision: initial.revision,
    campaignId: c.id,
    assetId: 'S01',
    maxImages: 1,
    correction: '',
  });
  expect(queued.queued).toHaveLength(1);
  let w = await getUgcWorkspace(ctx, brandId);
  const historicalCampaign = JSON.parse(w.campaignsJson)[0] as Campaign;
  const [historical] = await ctx.db
    .insert(generationJobs)
    .values({
      orgId: ctx.orgId,
      projectId: historicalCampaign.projectId!,
      provider: 'comfyui-h3',
      status: 'SUCCEEDED',
      settings: {},
      workflow: {},
    })
    .returning();
  historicalCampaign.shots[0]!.job = historical!.id;
  historicalCampaign.shots[0]!.references = [
    { asset_id: 'S01', role: 'start', target: 'start_frame', order: 1 },
  ];
  historicalCampaign.shots[0]!.binding = 'i2v';
  w = await saveUgcWorkspace(ctx, brandId, {
    revision: w.revision,
    campaignsJson: JSON.stringify([historicalCampaign]),
  });

  await expect(
    startUgcRun(ctx, brandId, { revision: w.revision, campaignId: c.id, mode: 'audio' }),
  ).rejects.toThrow('pending image generation');
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  let board = await ugcAssetJobs(ctx, brandId);
  expect(board.jobs[0]).toMatchObject({ state: 'WAITING', detail: expect.stringContaining('P') });
  let current = JSON.parse(w.campaignsJson)[0] as Campaign;
  // Already-linked legacy images must work without a provenance or approval action.
  current.assets[0]!.fileId = original;
  expect(current.assets[0]!.approved).toBe(false);
  expect(current.assets[0]!.provenance).toBeUndefined();
  w = await saveUgcWorkspace(ctx, brandId, {
    revision: w.revision,
    campaignsJson: JSON.stringify([current]),
  });
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  board = await ugcAssetJobs(ctx, brandId);
  const job = board.jobs[0] as {
    id: string;
    state: string;
    taskId: string;
    reviewTaskId: string;
    fileId?: string;
    detail: string;
  };
  expect(job).toMatchObject({ state: 'GENERATING', taskId: expect.any(String) });
  const tasks = await ctx.db.execute(
    sql`select input,upload_request_id from agent_tasks where id=${job.taskId}`,
  );
  expect(tasks.rows[0]?.input).toMatchObject({
    taskType: 'IMAGE_GENERATION',
    referenceFileIds: [original],
    instructions: expect.stringContaining('opening still of S01'),
  });
  // Simulate an already verified external host receipt. Native gateway upload proof has its own tests;
  // no live ChatGPT request or real upload is performed in this isolated database.
  await ctx.db.execute(
    sql`update agent_tasks set state='COMPLETED',result=${JSON.stringify({ taskType: 'IMAGE_GENERATION', fileId: candidate, uploadRequestId: tasks.rows[0]?.upload_request_id, evidence: 'fixture receipt' })}::jsonb where id=${job.taskId}`,
  );
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  board = await ugcAssetJobs(ctx, brandId);
  const reviewed = board.jobs[0] as typeof job;
  expect(reviewed).toMatchObject({ state: 'REVIEWING', fileId: candidate, reviewTaskId: expect.any(String) });
  const review = await ctx.db.execute(sql`select input from agent_tasks where id=${reviewed.reviewTaskId}`);
  expect(review.rows[0]?.input).toMatchObject({
    taskType: 'IMAGE_REVIEW',
    fileId: candidate,
    referenceFileIds: [original],
  });
  const checks = ['identity', 'wardrobe', 'equipment', 'setting', 'anatomy', 'artifacts'].map(
    (criterion) => ({
      criterion,
      status: ['equipment', 'setting', 'artifacts'].includes(criterion) ? 'PASS' : 'NOT_APPLICABLE',
      evidence: 'fixture',
    }),
  );
  const badChecks = checks.map((k) =>
    k.criterion === 'equipment' ? { ...k, status: 'FAIL', evidence: 'Label has the wrong spelling' } : k,
  );
  await ctx.db.execute(
    sql`update agent_tasks set state='COMPLETED',result=${JSON.stringify({ taskType: 'IMAGE_REVIEW', fileId: candidate, checks: badChecks, correction: 'Match the original product label exactly.' })}::jsonb where id=${reviewed.reviewTaskId}`,
  );
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  board = await ugcAssetJobs(ctx, brandId);
  expect(board.jobs[0]).toMatchObject({
    state: 'REJECTED',
    fileId: candidate,
    detail: expect.stringContaining('Label has the wrong spelling'),
  });
  w = await getUgcWorkspace(ctx, brandId);
  expect(JSON.parse(w.campaignsJson)[0].assets[1].fileId).toBe(priorImage);
  // A one-click retry uses persisted review feedback, even if the user supplies no correction.
  const regenerated = await queueUgcAssets(ctx, brandId, {
    revision: w.revision,
    campaignId: c.id,
    assetId: 'S01',
    maxImages: 1,
    correction: '',
  });
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  board = await ugcAssetJobs(ctx, brandId);
  const next = board.jobs.find((j) => (j as { id: string }).id === regenerated.queued[0]) as typeof job;
  expect(next).toMatchObject({ state: 'GENERATING', taskId: expect.any(String) });
  const nextTask = await ctx.db.execute(
    sql`select input,upload_request_id from agent_tasks where id=${next.taskId}`,
  );
  expect(nextTask.rows[0]?.input).toMatchObject({
    instructions: expect.stringContaining('Match the original product label exactly.'),
    referenceFileIds: [original],
  });
  await ctx.db.execute(
    sql`update agent_tasks set state='COMPLETED',result=${JSON.stringify({ taskType: 'IMAGE_GENERATION', fileId: fixedImage, uploadRequestId: nextTask.rows[0]?.upload_request_id, evidence: 'fixture receipt' })}::jsonb where id=${next.taskId}`,
  );
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  const nextReview = (await ugcAssetJobs(ctx, brandId)).jobs[0] as typeof job;
  expect(nextReview).toMatchObject({
    state: 'REVIEWING',
    fileId: fixedImage,
    reviewTaskId: expect.any(String),
  });
  await ctx.db.execute(
    sql`update agent_tasks set state='COMPLETED',result=${JSON.stringify({ taskType: 'IMAGE_REVIEW', fileId: fixedImage, checks, correction: '' })}::jsonb where id=${nextReview.reviewTaskId}`,
  );
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  board = await ugcAssetJobs(ctx, brandId);
  expect(board.jobs[0], JSON.stringify(board.jobs[0])).toMatchObject({ state: 'READY', fileId: fixedImage });
  w = await getUgcWorkspace(ctx, brandId);
  current = JSON.parse(w.campaignsJson)[0] as Campaign;
  expect(current.assets[1]).toMatchObject({
    id: 'S01',
    fileId: fixedImage,
    approved: true,
    versions: [priorImage],
  });
  expect(current.assets[0]?.fileId).toBe(original);
  expect(current.assets[0]?.provenance).toBeUndefined();
  expect(current.rightsConfirmed).toBe(false);
  expect(current.shots[0]).toMatchObject({
    job: historical!.id,
    imageDirty: true,
    binding: 'i2v',
    accepted: false,
  });
  const priorJob = await ctx.db.execute(sql`select status from generation_jobs where id=${historical!.id}`);
  expect(priorJob.rows[0]?.status).toBe('SUCCEEDED');

  // User can queue a corrected take, cancel, and retain the selected file.
  const retry = await queueUgcAssets(ctx, brandId, {
    revision: w.revision,
    campaignId: c.id,
    assetId: 'S01',
    maxImages: 1,
    correction: 'Fix label angle',
  });
  await controlUgcAsset(ctx, brandId, { jobId: retry.queued[0]!, action: 'cancel' });
  expect((await ugcAssetJobs(ctx, brandId)).jobs[0]).toMatchObject({ state: 'CANCELLED' });
  expect(JSON.parse((await getUgcWorkspace(ctx, brandId)).campaignsJson)[0].assets[1].fileId).toBe(
    fixedImage,
  );

  // A waiting scene can recover an original reference without a manual upload.
  const pending: Campaign = structuredClone(c);
  pending.id = 'source-recovery';
  pending.assets[0]!.imagePlan!.sources = ['https://127.0.0.1/product.jpg'];
  delete pending.assets[1]!.fileId;
  w = await getUgcWorkspace(ctx, brandId);
  w = await saveUgcWorkspace(ctx, brandId, {
    revision: w.revision,
    campaignsJson: JSON.stringify([...JSON.parse(w.campaignsJson), pending]),
  });
  await queueUgcAssets(ctx, brandId, {
    revision: w.revision,
    campaignId: pending.id,
    assetId: 'S01',
    maxImages: 1,
    correction: '',
  });
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  const recoveryJobs = async () =>
    (await ugcAssetJobs(ctx, brandId)).jobs.filter(
      (j) => (j as { campaignId: string }).campaignId === pending.id,
    ) as Array<{ assetId: string; state: string; detail: string }>;
  expect(await recoveryJobs()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ assetId: 'P', state: 'WAITING' }),
      expect.objectContaining({ assetId: 'S01', state: 'WAITING' }),
    ]),
  );
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  await runDueUgcAssetJobs(ctx.db, ctx.env);
  const recovered = await recoveryJobs();
  expect(recovered.filter((j) => j.assetId === 'P')).toEqual([
    expect.objectContaining({ state: 'FAILED', detail: expect.stringContaining('No supplied source') }),
  ]);
  expect(recovered.find((j) => j.assetId === 'S01')?.state).toBe('WAITING');
  const saved = JSON.parse((await getUgcWorkspace(ctx, brandId)).campaignsJson).find(
    (x: Campaign) => x.id === pending.id,
  );
  expect(saved.assets[0].fileId).toBeUndefined();
  expect(saved.rightsConfirmed).toBe(false);
}, 60000);
