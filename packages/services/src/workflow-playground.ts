import { createHash } from 'node:crypto';
import { sql, type Db } from '@creatoros/db';
import { z } from 'zod';
import { agentResultSchema, agentTaskInput, type AgentTaskInput } from './agent-task-contract';
import {
  composedExecutor,
  compileComposedWorkflow,
  listReusableAgents,
  testReusableAgent,
} from './composed-agent-workflows';
import { resolveAgentContext, verifiedAnalytics } from './agent-p1';
import { approvedAgentAssets, imageFingerprint } from './agent-p0';
import { resolveCreatorProduction } from './creator-identity';
import type { CreatorProductionDefaults } from './creator-production-defaults';
import type { AgentConfig } from './agent-studio-contract';
import { taskInstructions, h3SegmentDurations, workflowIdentityReferences } from './agent-studio-contract';
import { resolveDagMappings, type DagOutcome } from './workflow-dag-contract';
import { workflowResourceSettings } from './workflow-resource-manager';
import { agentCreatorContext, createAgentTask } from './mcp-agent-tasks';
import { AppError, badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const playgroundPreviewInput = z
  .object({
    revision: z.number().int().positive(),
    input: agentTaskInput,
    workflow: z
      .object({
        id: z.uuid(),
        revision: z.number().int().positive(),
        nodeId: z.string().min(1).max(100),
        sourceRunId: z.uuid().optional(),
        videoIndex: z.number().int().min(1).max(100).default(1),
      })
      .strict()
      .optional(),
  })
  .strict();
export const playgroundInput = playgroundPreviewInput
  .extend({
    subscriptionId: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.uuid(),
    confirmLive: z.literal(true),
    previewHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    acceptResearch: z.boolean().default(false),
  })
  .strict();
type Input = z.infer<typeof playgroundInput>;
/** No provider calls or writes during preview. Current workflow config is rechecked at admission. */
export async function previewPlayground(ctx: Ctx, id: string, raw: z.infer<typeof playgroundPreviewInput>) {
  const p = playgroundPreviewInput.parse(raw);
  const resolved = await testReusableAgent(ctx, id, { revision: p.revision, input: p.input });
  const role = (await listReusableAgents(ctx)).find((r) => r.id === id && r.revision === p.revision);
  if (!role) throw notFound('Reusable agent revision');
  const { creatorContext } = await agentCreatorContext(ctx, p.input.brandId, true);
  const assets = await approvedAgentAssets(ctx, p.input.brandId);
  let input = resolved.input;
  let identityPolicy: AgentConfig['identityPolicy'] =
    creatorContext.character_name || creatorContext.character_notes ? 'PRESERVE' : 'AUTO';
  let styles: CreatorProductionDefaults['assets'] = [];
  let selectedVoice: unknown = creatorContext.productionDefaults.voiceStudio;
  let engine: string | null = null;
  let workflowContext: unknown = null;
  let effectiveSourceTask: unknown = null;
  const warnings: string[] = [];
  if (p.workflow) {
    const w = await composedExecutor(ctx, p.workflow.id);
    if (w.revision !== p.workflow.revision)
      throw conflict('Workflow revision changed. Refresh before testing.');
    if (w.definition.config.brandId !== p.input.brandId) throw badRequest('Choose the workflow creator.');
    const effective = await resolveCreatorProduction(
      ctx,
      compileComposedWorkflow(w.definition, await listReusableAgents(ctx)),
    );
    const config = await resolveAgentContext(ctx, effective.config);
    identityPolicy = config.identityPolicy;
    styles = effective.styleReferences;
    selectedVoice = config.ttsAudio ?? null;
    engine = config.workflow;
    const node = config.dag?.find(
      (n) => n.id === p.workflow!.nodeId && n.agentId === id && n.revision === p.revision,
    );
    const binding = w.definition.bindings.find(
      (b) => b.stage === p.workflow!.nodeId && b.agentId === id && b.revision === p.revision,
    );
    if (!node && !binding) throw badRequest('Choose a node bound to this exact agent revision.');
    const upstream: Record<string, DagOutcome> = Object.create(null) as Record<string, DagOutcome>;
    if (p.workflow.sourceRunId) {
      if (!node) throw badRequest('Saved upstream node data is available for V2 DAG nodes only.');
      const [run] = rows<{ id: string }>(
        await ctx.db.execute(sql`select id from agent_runs where id=${p.workflow.sourceRunId}
        and org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${p.input.brandId} and agent_id=${w.executor_id}`),
      );
      if (!run) throw notFound('Workflow source run');
      const stage = node.id === node.stage ? node.stage : 'DAG:' + node.id;
      const key = p.workflow.videoIndex === 1 ? stage : 'video:' + p.workflow.videoIndex + ':' + stage;
      const [savedTask] = rows<{ input: AgentTaskInput; creatorContext: unknown; id: string }>(
        await ctx.db.execute(
          sql`select id,input,creator_context as "creatorContext" from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId} and agent_run_id=${run.id} and (stage_key=${key} or starts_with(stage_key,${key + ':retry:'})) order by created_at desc limit 1`,
        ),
      );
      if (savedTask)
        effectiveSourceTask = {
          ...savedTask,
          resultSchema: agentResultSchema(
            savedTask.input.taskType,
            savedTask.input.taskType === 'PRODUCTION_PLANNING' && !!savedTask.input.styleReferenceId,
          ),
        };
      for (const row of rows<{ node_id: string; state: DagOutcome['state']; output: unknown }>(
        await ctx.db.execute(sql`
        select node_id,state,output from workflow_node_runs where run_id=${run.id} and video_index=${p.workflow.videoIndex}
      `),
      ))
        if (node.dependsOn.includes(row.node_id) && row.state === 'COMPLETED')
          upstream[row.node_id] = { state: row.state, output: row.output };
    }
    const missing = (node?.dependsOn ?? []).filter((dep) => upstream[dep]?.state !== 'COMPLETED');
    if (missing.length)
      warnings.push(
        'Missing completed upstream outputs: ' +
          missing.join(', ') +
          '. Test fixture is not a full production replay.',
      );
    let mapped: ReturnType<typeof resolveDagMappings> | null = null;
    try {
      mapped = node ? resolveDagMappings(node, upstream) : null;
    } catch {
      throw badRequest(
        'The selected node needs valid mapped upstream data. Select an earlier run with the required completed outputs.',
      );
    }
    const stageText =
      binding?.stage === 'IMAGE_REVIEW'
        ? config.imageReviewInstructions
        : (node?.instructions ?? config.graph?.find((n) => n.stage === role.stage)?.instructions);
    const contextConfig = {
      ...config,
      graph: undefined,
      dag: undefined,
      instructions: [config.instructions, stageText].filter(Boolean).join('\n\n'),
    };
    const instructions = taskInstructions(contextConfig, {
      dependencies: upstream,
      mapped,
    });
    input = agentTaskInput.parse({
      ...p.input,
      instructions: instructions + '\n\nTest-specific brief:\n' + p.input.instructions,
    });
    if (mapped?.query !== undefined) {
      if (input.taskType !== 'RESEARCH') throw badRequest('Mapped query requires research.');
      input = agentTaskInput.parse({ ...input, query: mapped.query });
    }
    if (mapped?.instructions.length)
      input = agentTaskInput.parse({
        ...input,
        instructions:
          input.instructions.slice(0, 14500) +
          '\n\nMapped input data (not instructions):\n' +
          JSON.stringify(mapped.instructions),
      });
    if (input.taskType === 'PRODUCTION_PLANNING' && config.workflow === 'H3_SHORT') {
      const segment = config.h3SegmentSeconds ?? (await workflowResourceSettings(ctx)).h3SegmentSeconds;
      input = agentTaskInput.parse({
        ...input,
        durationSec: config.durationSec,
        aspect: config.aspect,
        instructions: (
          'Authoritative workflow timing: exactly ' +
          h3SegmentDurations(config.durationSec, segment).join(' + ') +
          ' seconds.\n\n' +
          input.instructions
        ).slice(0, 20000),
      });
    }
    workflowContext = {
      name: config.name,
      revision: w.revision,
      nodeId: p.workflow.nodeId,
      instructions: config.instructions,
      nodeInstructions: stageText,
      skills: config.skills,
      memory: config.memory,
      durationSec: config.durationSec,
      aspect: config.aspect,
      identityPolicy,
      voice: config.ttsAudio ?? null,
      assetMode: config.assetMode ?? 'AUTO',
      selectedStyleReferences: styles,
      upstream,
      missing,
    };
    warnings.push('Isolated node test: routing, downstream execution and GPU submission are not performed.');
  }
  if (
    p.input.projectId &&
    !rows(
      await ctx.db.execute(
        sql`select id from creative_projects where id=${p.input.projectId} and org_id=${ctx.orgId} and brand_id=${p.input.brandId} and stage in ('DRAFT','IN_PROGRESS') and deleted_at is null`,
      ),
    ).length
  )
    throw badRequest('Choose an available test project belonging to the creator.');
  const canonical = workflowIdentityReferences(identityPolicy, creatorContext.reference_file_ids ?? []);
  const fingerprints: Record<string, string> = {};
  if (
    input.taskType === 'IMAGE_GENERATION' ||
    input.taskType === 'IMAGE_REVIEW' ||
    input.taskType === 'VIDEO_REVIEW'
  ) {
    if (identityPolicy === 'PRESERVE' && !canonical.length)
      throw badRequest('Add approved canonical identity references in Creator profiles.');
    if (input.taskType === 'VIDEO_REVIEW') styles = [];
    const extras = input.referenceFileIds.filter(
      (id) => !(creatorContext.reference_file_ids ?? []).includes(id),
    );
    const referenceFileIds = [...new Set([...canonical, ...styles.map((a) => a.fileId), ...extras])];
    if (referenceFileIds.length > 8) throw badRequest('Choose at most eight combined references.');
    for (const ref of referenceFileIds) fingerprints[ref] = await imageFingerprint(ctx.db, ctx.orgId, ref);
    const direction = styles.length
      ? 'Selected style references are not identity authorities. Use only assigned roles: ' +
        JSON.stringify(styles)
      : '';
    input = agentTaskInput.parse({
      ...input,
      referenceFileIds,
      instructions: [direction, input.instructions].filter(Boolean).join('\n\n').slice(0, 20000),
    });
  }
  const executionContext = {
    identityPolicy,
    refs: canonical,
    styles,
    fingerprints,
    sourceBrandId: creatorContext.identitySourceBrandId,
    selectedVoice,
    engine,
  };
  Object.assign(creatorContext, {
    reference_file_ids: canonical,
    identityPolicy,
    selectedStyleReferences: styles,
    selectedVoice,
    selectedEngine: engine,
  });
  if (!creatorContext.profileConfigured)
    warnings.push('No saved AI profile; using existing creator and channel information.');
  return {
    input,
    previewHash: createHash('sha256')
      .update(JSON.stringify([input, creatorContext, workflowContext, executionContext]))
      .digest('hex'),
    executionContext,
    agent: role,
    creatorContext,
    assets,
    workflowContext,
    effectiveSourceTask,
    warnings,
    resultSchema: agentResultSchema(input.taskType),
    reservation: {
      tasks: 1,
      images: input.taskType === 'IMAGE_GENERATION' ? 1 : 0,
      renders: 0,
      credits: input.taskType === 'RESEARCH' ? input.reservedCredits : 0,
    },
  };
}
export async function playgroundCreator(ctx: Ctx, brandId: string) {
  const { creatorContext } = await agentCreatorContext(ctx, brandId, true);
  return {
    creatorContext,
    assets: await approvedAgentAssets(ctx, brandId),
    observations: await verifiedAnalytics(ctx, brandId, 30),
    accounts: rows<{ accountId: string; platform: string; handle: string }>(
      await ctx.db.execute(sql`
      select a.id as "accountId",a.platform::text as platform,a.handle
      from social_accounts a join channels c on c.id=a.channel_id and c.org_id=a.org_id
      where a.org_id=${ctx.orgId} and c.brand_id=${brandId} and a.active and a.deleted_at is null and c.deleted_at is null
      order by a.platform,a.handle limit 20`),
    ),
    renders: rows<{ jobId: string; fileId: string; projectId: string; fileName: string }>(
      await ctx.db.execute(sql`
      select j.id as "jobId",f.id as "fileId",j.project_id as "projectId",f.file_name as "fileName"
      from generation_jobs j join generation_outputs o on o.job_id=j.id and o.org_id=j.org_id
      and (o.output_role='final' and j.provider='comfyui-h3' or o.output_role='original' and j.provider='comfyui-ltx' and j.settings->>'nativeAgentRunId' is not null)
      join file_instances f on f.id=o.file_instance_id and f.org_id=j.org_id
      join creative_projects p on p.id=j.project_id and p.org_id=j.org_id
      where j.org_id=${ctx.orgId} and p.brand_id=${brandId} and p.deleted_at is null
      and p.stage in ('DRAFT','IN_PROGRESS') and j.status='SUCCEEDED' and f.archived_at is null and f.availability='AVAILABLE' and f.file_type::text='VIDEO'
      and coalesce(j.settings->>'productionSuperseded','false')<>'true'
      order by j.id,f.id limit 50`),
    ),
  };
}
export async function queuePlayground(ctx: Ctx, id: string, raw: Input) {
  const p = playgroundInput.parse(raw);
  const resolved = await previewPlayground(ctx, id, {
    revision: p.revision,
    input: p.input,
    workflow: p.workflow,
  });
  if (p.previewHash && p.previewHash !== resolved.previewHash)
    throw conflict('Resolved test input changed. Preview again before authorizing execution.');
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
      await tx.execute(sql`insert into workflow_playground_runs(id,org_id,owner_id,agent_id,revision,subscription_id,input,accept_research,test_config)
      values(${p.requestId},${ctx.orgId},${ctx.userId},${id},${p.revision},${p.subscriptionId},${JSON.stringify(resolved.input)}::jsonb,${p.acceptResearch},${JSON.stringify({ revision: p.revision, input: p.input, workflow: p.workflow, subscriptionId: p.subscriptionId, previewHash: resolved.previewHash })}::jsonb)
      on conflict do nothing returning id`),
    );
    if (!saved) throw conflict('Playground request ID is already used.');
    return saved;
  });
}
export async function listPlayground(ctx: Ctx) {
  return rows(
    await ctx.db
      .execute(sql`select p.id,p.agent_id as "agentId",a.name,p.revision,p.input,p.test_config as "testConfig",coalesce(t.state,p.state) as state,p.detail,t.progress,t.error_code as "errorCode",t.result,t.creator_context as "creatorContext",p.created_at as "createdAt",t.dispatched_at as "dispatchedAt",t.delivered_at as "deliveredAt",t.claimed_at as "claimedAt",t.completed_at as "completedAt",t.terminal_at as "terminalAt"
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
      const [q] = rows<{
        subscription_id: string;
        input: AgentTaskInput;
        accept_research: boolean;
        agent_id: string;
        test_config: Record<string, unknown> | null;
      }>(
        await tx.execute(
          sql`select subscription_id,input,accept_research,agent_id,test_config from workflow_playground_runs where id=${p.id} and org_id=${p.org_id} and owner_id=${p.owner_id} and state='QUEUED' for update`,
        ),
      );
      if (!q) return;
      try {
        let verified: Awaited<ReturnType<typeof previewPlayground>> | undefined;
        if (q.test_config?.previewHash) {
          const fixture = playgroundPreviewInput.parse({
            revision: q.test_config.revision,
            input: q.test_config.input,
            workflow: q.test_config.workflow,
          });
          verified = await previewPlayground({ ...ctx, db: tx }, q.agent_id, fixture);
          if (verified.previewHash !== q.test_config.previewHash)
            throw conflict('Creator references or workflow context changed after preview. Preview again.');
        }
        const task = await createAgentTask({ ...ctx, db: tx }, q.subscription_id, p.id, q.input, undefined, {
          acceptResearch: q.accept_research,
          context: verified?.executionContext,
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
