import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { agentConfigSchema, type AgentConfig } from './agent-studio-contract';
import { analyticsObservation, agentTaskInput, validateAgentResult } from './agent-task-contract';
import { audit } from './audit';
import { badRequest, conflict, notFound, type Ctx } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const skillInput = z
  .object({ name: z.string().trim().min(1).max(100), instructions: z.string().trim().min(1).max(4000) })
  .strict();
export async function listAgentSkills(ctx: Ctx) {
  return rows<{ skillId: string; name: string; version: number; instructions: string }>(
    await ctx.db.execute(sql`
    select s.id as "skillId",s.name,v.version,v.instructions from agent_skills s
    join agent_skill_versions v on v.skill_id=s.id where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId}
    order by s.name,v.version desc limit 200
  `),
  );
}
export async function saveAgentSkill(ctx: Ctx, input: z.infer<typeof skillInput>, id?: string) {
  const value = skillInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const skillId = id ?? randomUUID();
    let version = 1;
    if (id) {
      const [prior] = rows<{ current_version: number }>(
        await tx.execute(sql`
        select current_version from agent_skills where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update
      `),
      );
      if (!prior) throw notFound('Skill');
      version = prior.current_version + 1;
      // Name is immutable so historical revision labels cannot drift.
      await tx.execute(
        sql`update agent_skills set current_version=${version},updated_at=now() where id=${id}`,
      );
    } else
      await tx.execute(sql`
      insert into agent_skills(id,org_id,owner_id,name) values(${skillId},${ctx.orgId},${ctx.userId},${value.name})
    `);
    await tx.execute(
      sql`insert into agent_skill_versions(skill_id,version,instructions) values(${skillId},${version},${value.instructions})`,
    );
    await audit({ ...ctx, db: tx }, 'agent.skill.save', { type: 'agent_skill', id: skillId }, undefined, {
      version,
    });
    return { skillId, version };
  });
}
export const feedbackInput = z
  .object({
    runId: z.uuid(),
    key: z.string().trim().min(1).max(100),
    value: z.string().trim().min(1).max(2000),
    evidence: z.string().trim().min(1).max(2000),
  })
  .strict();
export async function submitAgentFeedback(ctx: Ctx, input: z.infer<typeof feedbackInput>) {
  const v = feedbackInput.parse(input);
  const [run] = rows<{ brand_id: string }>(
    await ctx.db.execute(
      sql`select brand_id from agent_runs where id=${v.runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
    ),
  );
  if (!run) throw notFound('Agent run');
  const id = randomUUID();
  await ctx.db.execute(sql`
    insert into agent_learning(id,org_id,owner_id,brand_id,source_run_id,evidence_key,source,lesson_key,lesson_value,evidence)
    values(${id},${ctx.orgId},${ctx.userId},${run.brand_id},${v.runId},${'feedback:' + id},'OWNER_FEEDBACK',${v.key},${v.value},${v.evidence})
  `);
  await audit(ctx, 'agent.learning.propose', { type: 'agent_learning', id });
  return { id, state: 'PENDING' };
}
export async function listAgentLearning(ctx: Ctx, brandId: string) {
  return rows<{
    id: string;
    key: string;
    value: string;
    evidence: string;
    state: string;
    source: string;
    runId: string | null;
  }>(
    await ctx.db.execute(sql`
    select id,lesson_key as key,lesson_value as value,evidence,state,source,source_run_id as "runId"
    from agent_learning where org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${brandId}
    order by created_at desc limit 100
  `),
  );
}
export async function reviewAgentLearning(
  ctx: Ctx,
  id: string,
  decision: 'APPROVED' | 'REJECTED' | 'REVOKED',
) {
  const found = rows(
    await ctx.db.execute(sql`
    update agent_learning set state=${decision},reviewed_at=now() where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
    and (state='PENDING' and ${decision} in ('APPROVED','REJECTED') or state='APPROVED' and ${decision}='REVOKED') returning id
  `),
  );
  if (!found.length) throw conflict('Learning record not found or no longer reviewable.');
  await audit(ctx, 'agent.learning.review', { type: 'agent_learning', id }, undefined, { decision });
  return { id, state: decision };
}
/** Resolve immutable skill versions and currently approved memory at admission, not during a run. */
export async function resolveAgentContext(ctx: Ctx, c: AgentConfig): Promise<AgentConfig> {
  const skills = [...c.skills],
    memory = [...c.memory];
  for (const ref of c.sharedSkills) {
    const [skill] = rows<{ name: string; instructions: string }>(
      await ctx.db.execute(sql`
      select s.name,v.instructions from agent_skills s join agent_skill_versions v on v.skill_id=s.id
      where s.id=${ref.skillId} and v.version=${ref.version} and s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId}
    `),
    );
    if (!skill) throw notFound('Pinned skill version');
    skills.push({ name: skill.name, instructions: skill.instructions });
  }
  for (const id of c.learningIds) {
    const [lesson] = rows<{ key: string; value: string }>(
      await ctx.db.execute(sql`
      select lesson_key as key,lesson_value as value from agent_learning where id=${id}
      and org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${c.brandId} and state='APPROVED'
    `),
    );
    if (!lesson) throw conflict('Selected creator learning is not approved or has been revoked.');
    memory.push(lesson);
  }
  if (new Set(memory.map((m) => m.key)).size !== memory.length) throw badRequest('Duplicate memory key.');
  return agentConfigSchema.parse({ ...c, skills, memory });
}
export async function verifiedAnalytics(ctx: Ctx, brandId: string, days: number) {
  // Only latest verified provider snapshot for each real published post. Never sum cumulative snapshots.
  const data = rows<unknown>(
    await ctx.db.execute(sql`
    select m.id as "snapshotId",p.id as "publicationId",a.platform::text as platform,
      left(coalesce(p.title,p.caption,'Untitled'),300) as title,
      to_char(p.published_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as "publishedAt",
      to_char(m.snapshot_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as "observedAt",
      m.views::float8 as views,m.likes::float8 as likes,m.comments::float8 as comments,m.shares::float8 as shares,
      m.impressions::float8 as impressions,m.watch_time_seconds::float8 as "watchTimeSeconds",m.avg_view_pct as "avgViewPct"
    from publication_records p join social_accounts a on a.id=p.social_account_id and a.org_id=p.org_id
    join channels c on c.id=a.channel_id and c.org_id=a.org_id
    join lateral (select * from publication_metrics_snapshots m where m.publication_id=p.id and m.org_id=p.org_id
      and m.provenance::text='VERIFIED_PLATFORM' order by m.snapshot_at desc limit 1) m on true
    where p.org_id=${ctx.orgId} and c.brand_id=${brandId} and c.deleted_at is null and a.deleted_at is null
      and not p.is_demo and p.state::text='PUBLISHED_VERIFIED' and p.state_provenance::text='VERIFIED_PLATFORM' and p.external_post_id is not null
      and p.published_at>=now()-make_interval(days=>${days}::int) and p.published_at<=now()
      and m.snapshot_at>=p.published_at and m.snapshot_at<=now()
    order by p.published_at desc,p.id limit 30
  `),
  );
  return z.array(analyticsObservation).parse(data);
}
export async function persistAnalyticsLearning(ctx: Ctx, runId: string, taskId: string) {
  // Use only the completed task's immutable input/output. No owner memory is modified automatically.
  const [task] = rows<{ brand_id: string; input: unknown; result: unknown }>(
    await ctx.db.execute(sql`
    select t.brand_id,t.input,t.result from agent_tasks t join agent_runs r on r.id=t.agent_run_id
    where t.id=${taskId} and r.id=${runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId}
      and t.org_id=r.org_id and t.state='COMPLETED' and t.task_type='ANALYTICS_REVIEW'
  `),
  );
  if (!task) throw conflict('Completed analytics task not found.');
  const input = agentTaskInput.parse(task.input);
  const result = validateAgentResult(input, task.result);
  if (input.taskType !== 'ANALYTICS_REVIEW' || result.taskType !== 'ANALYTICS_REVIEW')
    throw conflict('Invalid analytics evidence.');
  for (const [i, p] of result.proposals.entries()) {
    await ctx.db.execute(sql`
      insert into agent_learning(org_id,owner_id,brand_id,source_run_id,source_task_id,evidence_key,source,lesson_key,lesson_value,evidence)
      values(${ctx.orgId},${ctx.userId},${task.brand_id},${runId},${taskId},${'analytics:' + taskId + ':' + i},'ANALYTICS',
        ${p.key},${p.value},${JSON.stringify({ explanation: p.evidence, observations: input.observations.filter((o) => p.snapshotIds.includes(o.snapshotId)), limitations: result.limitations })})
      on conflict(org_id,evidence_key) do nothing
    `);
  }
}
