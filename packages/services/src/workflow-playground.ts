import { sql, type Db } from '@creatoros/db';
import { z } from 'zod';
import { agentTaskInput, type AgentTaskInput } from './agent-task-contract';
import { testReusableAgent } from './composed-agent-workflows';
import { createAgentTask } from './mcp-agent-tasks';
import { AppError, badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const playgroundInput = z
  .object({
    revision: z.number().int().positive(),
    subscriptionId: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.uuid(),
    input: agentTaskInput,
    confirmLive: z.literal(true),
    acceptResearch: z.boolean().default(false),
  })
  .strict();
type Input = z.infer<typeof playgroundInput>;
export async function queuePlayground(ctx: Ctx, id: string, raw: Input) {
  const p = playgroundInput.parse(raw);
  const resolved = await testReusableAgent(ctx, id, { revision: p.revision, input: p.input });
  if (resolved.input.taskType === 'RESEARCH' && !p.acceptResearch)
    throw badRequest('Explicitly authorize the reserved vidIQ credits for this test.');
  if (resolved.input.taskType === 'IMAGE_GENERATION' && !resolved.input.projectId)
    throw badRequest('Select a dedicated draft test project.');
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const [existing] = rows<{ id: string }>(
      await tx.execute(sql`
      select id from workflow_playground_runs where id=${p.requestId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
      and agent_id=${id} and revision=${p.revision} and subscription_id=${p.subscriptionId} and input=${JSON.stringify(resolved.input)}::jsonb
    `),
    );
    if (existing) return { id: existing.id };
    if (
      !rows(
        await tx.execute(sql`select s.id from mcp_agent_subscriptions s join ai_gateway_connections g on g.org_id=s.org_id
      where s.id=${p.subscriptionId} and s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null and s.expires_at>now()
      and s.callback_enc is not null and g.enabled and g.agent_exclusive and g.mode='hosted' and g.hosted_owner=s.owner_id and g.hosted_hash=s.credential_hash`),
      ).length
    )
      throw conflict('Connect an active isolated ChatGPT subscription first.');
    if (
      !rows(
        await tx.execute(
          sql`select id from brands where id=${resolved.input.brandId} and org_id=${ctx.orgId} and active and deleted_at is null`,
        ),
      ).length
    )
      throw notFound('Creator');
    if (
      resolved.input.projectId &&
      !rows(
        await tx.execute(
          sql`select id from creative_projects where id=${resolved.input.projectId} and org_id=${ctx.orgId} and brand_id=${resolved.input.brandId} and stage in ('DRAFT','IN_PROGRESS') and deleted_at is null`,
        ),
      ).length
    )
      throw badRequest('Choose an available test project belonging to the creator.');
    const [saved] = rows<{ id: string }>(
      await tx.execute(sql`insert into workflow_playground_runs(id,org_id,owner_id,agent_id,revision,subscription_id,input,accept_research)
      values(${p.requestId},${ctx.orgId},${ctx.userId},${id},${p.revision},${p.subscriptionId},${JSON.stringify(resolved.input)}::jsonb,${p.acceptResearch})
      on conflict do nothing returning id`),
    );
    if (!saved) throw conflict('Playground request ID is already used.');
    return saved;
  });
}
export async function listPlayground(ctx: Ctx) {
  return rows(
    await ctx.db
      .execute(sql`select p.id,p.agent_id as "agentId",a.name,p.revision,p.input,coalesce(t.state,p.state) as state,p.detail,t.progress,t.error_code as "errorCode",t.result,t.creator_context as "creatorContext",p.created_at as "createdAt",t.dispatched_at as "dispatchedAt",t.delivered_at as "deliveredAt",t.claimed_at as "claimedAt",t.completed_at as "completedAt",t.terminal_at as "terminalAt"
    from workflow_playground_runs p join reusable_agents a on a.id=p.agent_id and a.org_id=p.org_id
    left join agent_tasks t on t.id=p.task_id and t.org_id=p.org_id and t.owner_id=p.owner_id
    where p.org_id=${ctx.orgId} and p.owner_id=${ctx.userId} order by p.created_at desc limit 100`),
  );
}
export async function cancelPlayground(ctx: Ctx, id: string) {
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const [p] = rows<{ taskId: string | null; state: string }>(
      await tx.execute(
        sql`select task_id as "taskId",state from workflow_playground_runs where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`,
      ),
    );
    if (!p) throw notFound('Playground run');
    if (p.taskId) {
      const result = rows(
        await tx.execute(
          sql`update agent_tasks set state='CANCELLED',terminal_at=now(),lease_until=null,error_code='owner_cancelled' where id=${p.taskId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING') returning id`,
        ),
      );
      if (!result.length) throw conflict('Test is already terminal.');
    } else if (p.state !== 'QUEUED') throw conflict('Test is already terminal.');
    await tx.execute(
      sql`update workflow_playground_runs set state='CANCELLED',updated_at=now() where id=${id}`,
    );
    return { id, state: 'CANCELLED' };
  });
}
export async function runDuePlayground(db: Db, env: ServiceEnv) {
  const pending = rows<{ id: string; org_id: string; owner_id: string }>(
    await db.execute(
      sql`select id,org_id,owner_id from workflow_playground_runs where state='QUEUED' order by created_at,id limit 30`,
    ),
  );
  for (const p of pending) {
    const ctx: Ctx = {
      db,
      env,
      orgId: p.org_id,
      userId: p.owner_id,
      actor: { type: 'system' },
      now: () => new Date(),
    };
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
      const [q] = rows<{ subscription_id: string; input: AgentTaskInput; accept_research: boolean }>(
        await tx.execute(
          sql`select subscription_id,input,accept_research from workflow_playground_runs where id=${p.id} and org_id=${p.org_id} and owner_id=${p.owner_id} and state='QUEUED' for update`,
        ),
      );
      if (!q) return;
      try {
        const task = await createAgentTask({ ...ctx, db: tx }, q.subscription_id, p.id, q.input, undefined, {
          acceptResearch: q.accept_research,
        });
        await tx.execute(
          sql`update workflow_playground_runs set state='ADMITTED',task_id=${task.requestId},detail=null,updated_at=now() where id=${p.id}`,
        );
      } catch (e) {
        if (e instanceof AppError && e.code === 'AGENT_ACTIVE_CAPACITY') return;
        await tx.execute(
          sql`update workflow_playground_runs set state='BLOCKED',detail=${e instanceof AppError ? e.message : 'Test admission failed. Inspect worker logs.'},updated_at=now() where id=${p.id}`,
        );
      }
    });
  }
}
