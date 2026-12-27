import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { badRequest, conflict, notFound, type Ctx, type Db } from './types';
import { createAgentTask } from './mcp-agent-tasks';
import { workflowResourceSettings } from './workflow-resource-manager';
import {
  projectSeoFiles,
  projectSeoAccounts,
  requireProjectSeoFile,
  seoEvidenceInstructions,
} from './project-seo-data';
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
async function project(ctx: Ctx, projectId: string) {
  const [p] = rows<{ brandId: string | null; title: string }>(
    await ctx.db.execute(sql`select brand_id as "brandId",title from creative_projects
    where org_id=${ctx.orgId} and id=${projectId} and deleted_at is null`),
  );
  if (!p) throw notFound('Project');
  if (!p.brandId) throw badRequest('Assign a creator to this project first.');
  return { ...p, brandId: p.brandId };
}
export async function projectSeoStatus(ctx: Ctx, projectId: string) {
  const p = await project(ctx, projectId);
  const files = await projectSeoFiles(ctx.db, ctx.orgId, projectId);
  const accounts = await projectSeoAccounts(ctx.db, ctx.orgId, p.brandId);
  const allTasks = rows<{
    requestId: string;
    fileId: string;
    state: string;
    errorCode: string | null;
    progress: string | null;
    audio: string | null;
    result: unknown;
    timings: Record<string, unknown>;
  }>(
    await ctx.db.execute(sql`
    select id as "requestId",input->>'fileId' as "fileId",state,error_code as "errorCode",progress,creator_context->'seoEvidence'->>'audio' as audio,
      case when state='COMPLETED' and row_number() over(partition by input->>'fileId' order by created_at desc,id desc)=1 then result else null end as result,
      jsonb_build_object('queuedAt',created_at,'preparingAt',creator_context->'seoPreparationStartedAt',
        'preparedAt',creator_context->'seoPreparedAt','dispatchedAt',dispatched_at,'deliveredAt',delivered_at,
        'claimedAt',claimed_at,'finishedAt',terminal_at,'deliveryAttempts',attempts,
        'preparation',creator_context->'seoTiming','draftSaveMs',creator_context->'seoDraftSaveMs') as timings
    from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId} and project_id=${projectId}
      and task_type='SEO_GENERATION' and input->>'projectSeo'='true'
    order by input->>'fileId',created_at desc,id desc`),
  );
  const seen = new Set<string>();
  const tasks = allTasks.filter((t) => {
    if (seen.has(t.fileId)) return false;
    seen.add(t.fileId);
    return true;
  });
  const previousAttempts = allTasks.filter((t) => !tasks.includes(t));
  const { mcpConcurrency, paused } = await workflowResourceSettings(ctx);
  return { files, accounts, tasks, previousAttempts, capacity: { mcpConcurrency, paused } };
}
export async function startProjectSeo(
  ctx: Ctx,
  projectId: string,
  fileId: string,
  requestId: string = randomUUID(),
) {
  const p = await project(ctx, projectId);
  const file = await requireProjectSeoFile(ctx.db, ctx.orgId, projectId, fileId);
  const accounts = await projectSeoAccounts(ctx.db, ctx.orgId, p.brandId);
  if (!accounts.length) throw badRequest('Connect a social account for this creator first.');
  const subs = rows<{ id: string }>(
    await ctx.db.execute(sql`
    select s.id from mcp_agent_subscriptions s join ai_gateway_connections g on g.org_id=s.org_id
    where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null and s.expires_at>now()
      and s.callback_enc is not null and g.enabled and g.mode='hosted' and g.hosted_hash=s.credential_hash
      and g.hosted_owner=s.owner_id and 'frames.read'=any(g.hosted_scopes)
      and 'agents.subscribe'=any(g.hosted_scopes) and 'agents.execute'=any(g.hosted_scopes)
    order by s.id`),
  );
  if (subs.length !== 1)
    throw conflict(
      subs.length
        ? 'Multiple production subscriptions are active. Keep one executor registered.'
        : 'Connect the ChatGPT production executor with frame permission first.',
    );
  return createAgentTask(ctx, subs[0]!.id, requestId, {
    taskType: 'SEO_GENERATION',
    brandId: p.brandId,
    projectId,
    projectSeo: true,
    preparedEvidence: true,
    fileId,
    accounts,
    frameSeconds: [0],
    instructions: seoEvidenceInstructions + '\nProject: ' + p.title + '\nVideo: ' + file.fileName,
  });
}

// Batch admission is atomic: validate every selected video and reserve its configured daily budget.
export async function startProjectSeoBatch(
  ctx: Ctx,
  projectId: string,
  videos: { fileId: string; requestId: string }[],
) {
  if (
    !videos.length ||
    new Set(videos.map((v) => v.fileId)).size !== videos.length ||
    new Set(videos.map((v) => v.requestId)).size !== videos.length
  )
    throw badRequest('Select distinct project videos and request IDs.');
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const tasks = [];
    for (const video of videos) {
      const task = await startProjectSeo(
        { ...ctx, db: tx as unknown as Db },
        projectId,
        video.fileId,
        video.requestId,
      );
      tasks.push({ fileId: video.fileId, ...task });
    }
    return { tasks };
  });
}
