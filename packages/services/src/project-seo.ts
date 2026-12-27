import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { badRequest, conflict, notFound, type Ctx } from './types';
import { createAgentTask } from './mcp-agent-tasks';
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
  const tasks = rows<{
    requestId: string;
    fileId: string;
    state: string;
    errorCode: string | null;
    progress: string | null;
    audio: string | null;
    result: unknown;
  }>(
    await ctx.db.execute(sql`
    select distinct on (input->>'fileId') id as "requestId",input->>'fileId' as "fileId",state,error_code as "errorCode",progress,creator_context->'seoEvidence'->>'audio' as audio,
      case when state='COMPLETED' then result else null end as result
    from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId} and project_id=${projectId}
      and task_type='SEO_GENERATION' and input->>'projectSeo'='true'
    order by input->>'fileId',created_at desc,id desc`),
  );
  return { files, accounts, tasks };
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
