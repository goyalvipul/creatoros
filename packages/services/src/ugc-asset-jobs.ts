import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import {
  type Campaign,
  type Asset,
  type ImagePlan,
  campaignAssetUsage,
  hydrateImagePlans,
  imageDependencies,
  imageDependencyReady,
  imageAssetSnapshot,
  imagePlanTarget,
  replaceAssetFile,
  validateImageDependencies,
} from '@creatoros/domain/ugc-model';
import { type Ctx, type Db, type ServiceEnv, systemCtx, badRequest, conflict, notFound } from './types';
import { createDraftProject } from './projects';
import { createAgentTask, agentCreatorContext } from './mcp-agent-tasks';
import { agentTaskInput, agentTaskResult, imageReviewAccepted } from './agent-task-contract';
import { resourceHeadroom, imageFingerprint } from './agent-p0';
import { readAgentFileBytes } from './agent-file';
import { importBinaryMedia } from './gateway-media';
import { productCutout, productComposite } from './ugc-asset-cutout';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const active = ['WAITING', 'GENERATING', 'REVIEWING'];
const id = z.string().min(1).max(120);
export const ugcAssetQueueInput = z
  .object({
    revision: z.number().int().positive(),
    campaignId: id,
    assetId: id.optional(),
    correction: z.string().max(2000).default(''),
    maxImages: z.number().int().min(1).max(20).default(10),
  })
  .strict();
export const ugcAssetControlInput = z
  .object({ jobId: z.uuid(), action: z.enum(['cancel', 'select']) })
  .strict();
type Workspace = { revision: number; campaigns: Campaign[]; run: { status: string } | null };
type Job = {
  id: string;
  org_id: string;
  brand_id: string;
  owner_id: string;
  campaign_id: string;
  asset_id: string;
  state: string;
  plan: { imagePlan: ImagePlan; target: string };
  correction: string;
  snapshot: string | null;
  task_id: string | null;
  review_task_id: string | null;
  file_id: string | null;
  detail: string;
  created_at: Date;
};
type Task = {
  state: string;
  input: unknown;
  result: unknown;
  error_code: string | null;
  progress: string | null;
};
async function lockedWorkspace(ctx: Ctx, brandId: string, skip = false) {
  return rows<Workspace>(
    await ctx.db.execute(
      sql`select revision,campaigns,run from ugc_workspaces where org_id=${ctx.orgId} and brand_id=${brandId} for update ${skip ? sql`skip locked` : sql``}`,
    ),
  )[0];
}
async function persist(ctx: Ctx, brandId: string, w: Workspace) {
  await ctx.db.execute(
    sql`update ugc_workspaces set campaigns=${JSON.stringify(w.campaigns)}::jsonb,revision=revision+1,updated_at=now() where org_id=${ctx.orgId} and brand_id=${brandId}`,
  );
}
async function subscription(ctx: Ctx) {
  const s = rows<{ id: string }>(
    await ctx.db
      .execute(sql`select s.id from mcp_agent_subscriptions s join ai_gateway_connections g on g.org_id=s.org_id
 where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null and s.expires_at>now() and s.verified_at is not null
 and s.callback_enc is not null and g.enabled and g.mode='hosted' and g.agent_exclusive and g.hosted_owner=s.owner_id and g.hosted_hash=s.credential_hash
 and 'agents.subscribe'=any(g.hosted_scopes) and 'agents.execute'=any(g.hosted_scopes) and 'media.upload.image'=any(g.hosted_scopes) and 'references.read'=any(g.hosted_scopes)
 order by s.expires_at desc limit 1`),
  )[0];
  if (!s)
    throw conflict(
      'Connect an active verified ChatGPT production task subscription in Integrations. No API fallback will be used.',
    );
  return s.id;
}
async function readyRoot(ctx: Ctx) {
  const root = ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID;
  if (!z.uuid().safeParse(root).success) throw conflict('Configure the dedicated ChatGPT image upload root.');
  if (
    !rows(
      await ctx.db.execute(
        sql`select r.id from storage_roots r join devices d on d.id=r.device_id and d.org_id=r.org_id where r.id=${root} and r.org_id=${ctx.orgId} and r.retired_at is null and r.state='ACTIVE' and d.state='ONLINE'`,
      ),
    ).length
  )
    throw conflict('ChatGPT image Library destination is offline.');
  return root!;
}
export async function ugcAssetJobs(ctx: Ctx, brandId: string) {
  const jobs = rows(
    await ctx.db
      .execute(sql`select j.id,j.campaign_id as "campaignId",j.asset_id as "assetId",j.state,j.detail,j.file_id as "fileId",j.task_id as "taskId",j.review_task_id as "reviewTaskId",j.created_at as "createdAt",t.state as "taskState",coalesce(t.progress,'') as progress,r.result as review
 from ugc_asset_jobs j left join agent_tasks t on t.id=j.task_id left join agent_tasks r on r.id=j.review_task_id
 where j.org_id=${ctx.orgId} and j.brand_id=${brandId} and j.owner_id=${ctx.userId} order by j.created_at desc limit 200`),
  );
  return { jobs, headroom: await resourceHeadroom(ctx) };
}
export async function queueUgcAssets(ctx: Ctx, brandId: string, input: z.infer<typeof ugcAssetQueueInput>) {
  if (!ctx.userId) throw badRequest('Owner authorization required.');
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    const w = await lockedWorkspace(scoped, brandId);
    if (!w || w.revision !== input.revision || ['QUEUED', 'RUNNING'].includes(w.run?.status ?? ''))
      throw conflict('Reload the campaign or finish production before generating images.');
    const index = w.campaigns.findIndex((c) => c.id === input.campaignId);
    if (index < 0) throw notFound('Campaign');
    const c = hydrateImagePlans(w.campaigns[index]!);
    w.campaigns[index] = c;
    if (!c.rightsConfirmed) throw badRequest('Confirm campaign usage rights first.');
    const locked = campaignAssetUsage(c).locked;
    const targets = c.assets.filter((a) =>
      input.assetId
        ? a.id === input.assetId
        : !a.fileId && ['generate', 'cutout', 'composite'].includes(a.imagePlan?.action ?? ''),
    );
    if (!targets.length) throw badRequest('No eligible missing images. Choose a generated asset or cutout.');
    if (targets.length > input.maxImages)
      throw badRequest(
        'Batch exceeds selected image limit. Increase the explicit limit or select one asset.',
      );
    for (const a of targets) {
      if (
        !a.imagePlan ||
        !['generate', 'cutout', 'composite'].includes(a.imagePlan.action) ||
        locked.has(a.id)
      )
        throw badRequest('Cannot generate or replace locked/original asset: ' + a.id);
      if (a.imagePlan.action === 'generate' && !a.imagePlan.prompt.trim())
        throw badRequest('Enter an image prompt: ' + a.id);
    }
    if (targets.some((a) => a.imagePlan?.action === 'generate')) {
      await subscription(scoped);
      const need = targets.filter((a) => a.imagePlan?.action === 'generate').length;
      const free = await resourceHeadroom(scoped);
      if (free.images < need || free.tasks < need * 2)
        throw conflict(
          'Not enough daily image/task capacity for this batch (one generation and one review per image).',
        );
    }
    await readyRoot(scoped);
    if (!c.projectId) {
      const p = await createDraftProject(tx, scoped, {
        title: (c.brand + ' — ' + c.product + ' [' + c.id + ']').slice(0, 200),
        type: 'OTHER',
        brandId,
      });
      c.projectId = p.id;
      c.projectPending = false;
    }
    const queued: string[] = [];
    for (const a of targets) {
      const jobId = randomUUID();
      const result =
        await tx.execute(sql`insert into ugc_asset_jobs(id,org_id,brand_id,owner_id,campaign_id,asset_id,state,plan,correction,detail)
   values(${jobId},${ctx.orgId},${brandId},${ctx.userId},${c.id},${a.id},'WAITING',${JSON.stringify({ imagePlan: a.imagePlan, target: imagePlanTarget(a) })}::jsonb,${input.correction},'Waiting for approved dependencies')
   on conflict do nothing returning id`);
      if (result.rows.length) queued.push(jobId);
    }
    if (!queued.length) throw conflict('These assets already have active requests.');
    await persist(scoped, brandId, w);
    return { queued, revision: w.revision + 1 };
  });
}
async function status(ctx: Ctx, j: Job, state: string, detail: string) {
  await ctx.db.execute(
    sql`update ugc_asset_jobs set state=${state},detail=${detail.slice(0, 1500)},updated_at=now() where id=${j.id} and org_id=${ctx.orgId}`,
  );
}
async function task(ctx: Ctx, j: Job, requestId: string) {
  const t = rows<Task>(
    await ctx.db.execute(
      sql`select state,input,result,error_code,progress from agent_tasks where id=${requestId} and org_id=${ctx.orgId} and owner_id=${j.owner_id} and brand_id=${j.brand_id}`,
    ),
  )[0];
  if (!t) throw Error('Assigned agent task is missing.');
  return t;
}
const taskActive = (s: string) => ['QUEUED', 'DISPATCHED', 'DELIVERED', 'CLAIMED', 'RUNNING'].includes(s);
async function bindCandidate(ctx: Ctx, j: Job, w: Workspace, c: Campaign, a: Asset, fileId: string) {
  if (
    !j.snapshot ||
    j.snapshot !== imageAssetSnapshot(c, a) ||
    campaignAssetUsage(c).locked.has(a.id) ||
    !imageDependencyReady(c, a)
  ) {
    await status(
      ctx,
      j,
      'STALE',
      'Result retained as a candidate. Target or reference changed. Review before selecting.',
    );
    return;
  }
  await imageFingerprint(ctx.db, ctx.orgId, fileId);
  for (const dep of imageDependencies(c, a)) await imageFingerprint(ctx.db, ctx.orgId, dep.fileId!);
  c.assets = c.assets.map((x) => (x.id === a.id ? { ...replaceAssetFile(x, fileId), approved: false } : x));
  c.review = [];
  await persist(ctx, j.brand_id, w);
  await status(ctx, j, 'READY', 'Image linked to exact asset. Inspect and approve before use.');
}
async function advance(ctx: Ctx, w: Workspace, j: Job) {
  const c = w.campaigns.find((c) => c.id === j.campaign_id),
    a = c?.assets.find((a) => a.id === j.asset_id);
  if (!c || !a || !c.projectId) {
    await status(ctx, j, 'STALE', 'Campaign or asset removed.');
    return;
  }
  if (!c.rightsConfirmed) {
    await status(ctx, j, 'FAILED', 'Campaign rights authorization was withdrawn.');
    return;
  }
  if (['QUEUED', 'RUNNING'].includes(w.run?.status ?? '')) {
    await status(ctx, j, j.state, 'Waiting for active video production');
    return;
  }
  if (j.state === 'WAITING') {
    if (j.plan.target !== imagePlanTarget(a) || campaignAssetUsage(c).locked.has(a.id)) {
      await status(ctx, j, 'STALE', 'Image slot or prompt changed. Queue a fresh request.');
      return;
    }
    if (Date.now() - new Date(j.created_at).getTime() > 24 * 3600000) {
      await status(ctx, j, 'FAILED', 'Waiting for dependencies expired after 24 hours.');
      return;
    }
    if (!imageDependencyReady(c, a)) {
      await status(
        ctx,
        j,
        'WAITING',
        'Approve required images: ' +
          imageDependencies(c, a)
            .filter(
              (x) =>
                !x.fileId || !x.approved || (x.imagePlan?.action === 'original' && !x.provenance?.confirmed),
            )
            .map((x) => x.id)
            .join(', '),
      );
      return;
    }
    const plan = j.plan.imagePlan,
      snapshot = imageAssetSnapshot(c, a);
    if (plan.action === 'cutout' || plan.action === 'composite') {
      const source = imageDependencies(c, a)[0]!;
      const file = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, source.fileId!, 16 * 1024 * 1024);
      const bytes =
        plan.action === 'cutout'
          ? await productCutout(file.bytes, file.mime)
          : await productComposite(
              file,
              await readAgentFileBytes(
                ctx.db,
                ctx.env,
                ctx.orgId,
                imageDependencies(c, a)[1]!.fileId!,
                16 * 1024 * 1024,
              ),
            );
      const rootId = await readyRoot(ctx);
      const output = await importBinaryMedia(
        ctx,
        {
          rootId,
          brandId: j.brand_id,
          projectId: c.projectId,
          fileName: plan.action + '-' + j.id.slice(0, 8) + '.png',
          mime: 'image/png',
        },
        j.id,
        'IMAGE',
        bytes,
      );
      await ctx.db.execute(
        sql`update ugc_asset_jobs set file_id=${output.fileId},snapshot=${snapshot} where id=${j.id}`,
      );
      await bindCandidate(ctx, { ...j, snapshot }, w, c, a, output.fileId);
      return;
    }
    const sub = await subscription(ctx);
    const { profile } = await agentCreatorContext(ctx, j.brand_id, false);
    const canonical = profile?.reference_file_ids ?? [];
    if (plan.role === 'scene' && !canonical.length)
      throw badRequest('Set approved canonical creator references first.');
    const deps = imageDependencies(c, a);
    if (deps.some((x) => x.kind === 'creator_reference' && !canonical.includes(x.fileId!)))
      throw badRequest('Select the current canonical creator reference from the saved profile.');
    const refs = [...new Set([...canonical, ...deps.map((x) => x.fileId!)])];
    if (refs.length > 8)
      throw badRequest(
        'Too many reference images (maximum eight). Edit dependencies; canonical references are not dropped.',
      );
    const requestId = randomUUID();
    const instructions = [
      'Create exactly ONE still image for Kemokem UGC asset ' +
        a.id +
        ' (' +
        c.brand +
        ' ' +
        c.product +
        ').',
      plan.prompt,
      'Canonical references are identity-only. ' +
        (plan.role === 'environment'
          ? 'Do not depict any person or product.'
          : plan.role === 'detail'
            ? 'Show only the required detail or hands if requested; no unnecessary portrait.'
            : 'Prioritize useful product demonstration, not glamour.'),
      'Exact attached reference mapping: ' +
        JSON.stringify({
          canonical,
          dependencies: deps.map((x) => ({ assetId: x.id, fileId: x.fileId, role: x.kind })),
        }),
      'Do not recreate an original product packshot; preserve exact visible SKU, geometry and label from supplied reference. No collages or watermarks.',
      'Correction: ' + j.correction,
    ].join('\n');
    await createAgentTask(
      ctx,
      sub,
      requestId,
      agentTaskInput.parse({
        taskType: 'IMAGE_GENERATION',
        brandId: j.brand_id,
        projectId: c.projectId,
        instructions,
        referenceFileIds: refs,
        aspect: plan.aspect,
      }),
      undefined,
      undefined,
      j.id,
    );
    await ctx.db.execute(
      sql`update ugc_asset_jobs set state='GENERATING',task_id=${requestId},snapshot=${snapshot},detail='ChatGPT task queued',updated_at=now() where id=${j.id}`,
    );
    return;
  }
  if (j.state === 'GENERATING') {
    const t = await task(ctx, j, j.task_id!);
    if (taskActive(t.state)) {
      await status(ctx, j, j.state, 'ChatGPT task ' + t.state);
      return;
    }
    if (t.state !== 'COMPLETED') {
      await status(ctx, j, 'FAILED', 'Image task ' + t.state + ': ' + (t.error_code ?? 'See Agent Studio'));
      return;
    }
    const result = agentTaskResult.parse(t.result);
    if (result.taskType !== 'IMAGE_GENERATION') throw Error('Unexpected task receipt.');
    await ctx.db.execute(
      sql`update ugc_asset_jobs set state='REVIEWING',file_id=${result.fileId},detail='Image received; awaiting independent review',updated_at=now() where id=${j.id}`,
    );
    return;
  }
  if (j.state === 'REVIEWING') {
    if (!j.file_id) throw Error('Image receipt missing.');
    if (j.review_task_id) {
      const review = await task(ctx, j, j.review_task_id);
      if (taskActive(review.state)) {
        await status(ctx, j, j.state, 'Image review ' + review.state);
        return;
      }
      if (review.state !== 'COMPLETED') {
        await status(
          ctx,
          j,
          'REJECTED',
          'Image retained; review did not complete: ' + (review.error_code ?? review.state),
        );
        return;
      }
      const input = agentTaskInput.parse(review.input),
        result = agentTaskResult.parse(review.result);
      if (input.taskType !== 'IMAGE_REVIEW' || result.taskType !== 'IMAGE_REVIEW')
        throw Error('Review receipt mismatch.');
      if (!imageReviewAccepted(input, result)) {
        await status(ctx, j, 'REJECTED', 'Candidate needs correction: ' + result.correction);
        return;
      }
      await bindCandidate(ctx, j, w, c, a, j.file_id);
      return;
    }
    if (j.snapshot !== imageAssetSnapshot(c, a)) {
      await status(ctx, j, 'STALE', 'Reference or target changed before review. Candidate retained.');
      return;
    }
    const gen = agentTaskInput.parse((await task(ctx, j, j.task_id!)).input);
    if (gen.taskType !== 'IMAGE_GENERATION') throw Error('Missing generation inputs.');
    const sub = await subscription(ctx),
      requestId = randomUUID(),
      plan = j.plan.imagePlan;
    const role = plan.role === 'environment' ? 'LOCATION' : plan.role === 'scene' ? 'SCENE' : 'EQUIPMENT';
    const checks =
      role === 'LOCATION'
        ? ['setting', 'artifacts']
        : role === 'SCENE'
          ? ['identity', 'wardrobe', 'equipment', 'setting', 'anatomy', 'artifacts']
          : [
              'equipment',
              'setting',
              'artifacts',
              ...(plan.role === 'detail' &&
              /hands?[- ]only|hands? (?:at|holding|ready|opening|preparing|applying|support|near|on)|finger|wrist|grip|forearm/i.test(
                plan.prompt.split('Freeze BEFORE')[0] ?? '',
              )
                ? ['anatomy']
                : []),
            ];
    await createAgentTask(
      ctx,
      sub,
      requestId,
      agentTaskInput.parse({
        taskType: 'IMAGE_REVIEW',
        brandId: j.brand_id,
        projectId: c.projectId,
        fileId: j.file_id,
        referenceFileIds: gen.referenceFileIds,
        role,
        requirements: (plan.prompt + '\n' + j.correction).slice(0, 6000),
        requiredChecks: checks,
        instructions:
          'Inspect the actual candidate and every assigned image. Equipment includes exact product packaging, readable branding, geometry and action. Mark uncertain honestly. Assess environment, relevant hands/anatomy, wardrobe, identity and visual artifacts. Do not claim to verify an original photo from appearance alone.',
      }),
      undefined,
      undefined,
      j.id,
    );
    await ctx.db.execute(
      sql`update ugc_asset_jobs set review_task_id=${requestId},detail='Independent image review queued',updated_at=now() where id=${j.id}`,
    );
  }
}
export async function runDueUgcAssetJobs(db: Db, env: ServiceEnv) {
  const jobs = rows<Job>(
    await db.execute(
      sql`select * from ugc_asset_jobs where state in ('WAITING','GENERATING','REVIEWING') order by updated_at limit 10`,
    ),
  );
  for (const j of jobs) {
    const ctx = { ...systemCtx({ db, env }, j.org_id), userId: j.owner_id };
    await db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      const w = await lockedWorkspace(scoped, j.brand_id, true);
      if (!w) return;
      const current = rows<Job>(
        await tx.execute(
          sql`select * from ugc_asset_jobs where id=${j.id} and org_id=${j.org_id} for update skip locked`,
        ),
      )[0];
      if (!current || !active.includes(current.state)) return;
      if (
        !rows(
          await tx.execute(
            sql`select m.user_id from organization_memberships m join users u on u.id=m.user_id where m.org_id=${j.org_id} and m.user_id=${j.owner_id} and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'`,
          ),
        ).length
      ) {
        await status(scoped, current, 'CANCELLED', 'Owner authorization revoked.');
        return;
      }
      try {
        await tx.transaction(async (step) => advance({ ...scoped, db: step }, w, current));
      } catch (e) {
        const code = (e as { code?: string }).code;
        // Only transient capacity is automatically retried. Never replay an uncertain image upload or generation.
        if (code === 'AGENT_ACTIVE_CAPACITY') {
          await status(scoped, current, current.state, 'Waiting for agent capacity');
          return;
        }
        await status(
          scoped,
          current,
          current.state === 'REVIEWING' ? 'REJECTED' : 'FAILED',
          e instanceof Error ? e.message : 'Asset processing failed',
        );
      }
    });
  }
  return { checked: jobs.length };
}
export async function controlUgcAsset(
  ctx: Ctx,
  brandId: string,
  input: z.infer<typeof ugcAssetControlInput>,
) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    const w = await lockedWorkspace(scoped, brandId);
    const j = rows<Job>(
      await tx.execute(
        sql`select * from ugc_asset_jobs where id=${input.jobId} and org_id=${ctx.orgId} and brand_id=${brandId} and owner_id=${ctx.userId} for update`,
      ),
    )[0];
    if (!w || !j) throw notFound('Asset request');
    if (input.action === 'cancel') {
      if (active.includes(j.state)) {
        await tx.execute(
          sql`update agent_tasks set state='CANCELLED',terminal_at=now(),error_code='owner_cancelled',lease_until=null where org_id=${ctx.orgId} and owner_id=${ctx.userId} and id in (${j.task_id},${j.review_task_id}) and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')`,
        );
        await status(
          scoped,
          j,
          'CANCELLED',
          'Cancelled by owner. In-flight generation may already have consumed allowance.',
        );
      }
      return { ok: true };
    }
    if (
      rows(
        await tx.execute(
          sql`select id from ugc_asset_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and campaign_id=${j.campaign_id} and asset_id=${j.asset_id} and state in ('WAITING','GENERATING','REVIEWING') limit 1`,
        ),
      ).length
    )
      throw conflict('Finish or cancel active request before selecting a candidate.');
    if (!['READY', 'REJECTED', 'STALE'].includes(j.state) || !j.file_id)
      throw badRequest('No saved candidate to select.');
    const c = w.campaigns.find((c) => c.id === j.campaign_id),
      a = c?.assets.find((a) => a.id === j.asset_id);
    if (
      !c ||
      !a ||
      !c.rightsConfirmed ||
      ['QUEUED', 'RUNNING'].includes(w.run?.status ?? '') ||
      campaignAssetUsage(c).locked.has(a.id)
    )
      throw conflict('Asset is locked or campaign is active.');
    if (
      !rows(
        await tx.execute(
          sql`select id from file_instances where id=${j.file_id} and org_id=${ctx.orgId} and file_type='IMAGE' and archived_at is null and availability='AVAILABLE'`,
        ),
      ).length
    )
      throw badRequest('Candidate is no longer available.');
    c.assets = c.assets.map((x) =>
      x.id === a.id ? { ...replaceAssetFile(x, j.file_id!), approved: false } : x,
    );
    c.review = [];
    validateImageDependencies(c.assets);
    await persist(scoped, brandId, w);
    return { ok: true };
  });
}
