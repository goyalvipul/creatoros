import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import { agentConfigSchema, defaultWorkflowStages, type AgentConfig } from './agent-studio-contract';
import { previewAgentDefinition, saveAgentDefinition } from './agent-studio';
import { audit } from './audit';
import { agentTaskInput, validateAgentResult } from './agent-task-contract';
import { badRequest, conflict, notFound, type Ctx } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
export const reusableStage = z.enum([
  'RESEARCH',
  'REFERENCE_INGESTION',
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'PRODUCTION_PLANNING',
  'ASSET_PLANNING',
  'IMAGE_GENERATION',
  'IMAGE_REVIEW',
  'AUDIO_PREPARATION',
  'RENDER',
  'VIDEO_REVIEW',
  'SEO_GENERATION',
  'THUMBNAIL',
  'FINALIZE',
  'ANALYTICS_REVIEW',
]);
export const reusableAgentInput = z
  .object({
    name: z.string().trim().min(1).max(100),
    stage: reusableStage,
    instructions: z.string().trim().max(2000),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      ['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'].includes(v.stage) &&
      v.instructions
    )
      ctx.addIssue({ code: 'custom', message: 'Native operations do not accept AI instructions.' });
  });
export const reusableAgentEnvelope = z
  .object({ schemaVersion: z.literal(1), kind: z.literal('reusable-agent'), agent: reusableAgentInput })
  .strict();
export const composedWorkflowInput = z
  .object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    kind: z.literal('workflow'),
    config: agentConfigSchema,
    bindings: z
      .array(
        z
          .object({
            stage: reusableStage,
            agentId: z.uuid(),
            revision: z.number().int().positive(),
          })
          .strict(),
      )
      .max(14),
  })
  .strict();
export type ComposedWorkflow = z.infer<typeof composedWorkflowInput>;
type Role = z.infer<typeof reusableAgentInput>;
type RoleVersion = Role & { id: string; revision: number };
type WorkflowRow = { id: string; executor_id: string; revision: number; definition: ComposedWorkflow };

async function lock(ctx: Ctx) {
  await ctx.db.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
}

export async function listReusableAgents(ctx: Ctx) {
  return rows<RoleVersion>(
    await ctx.db.execute(sql`
      select a.id,v.revision,v.config->>'name' as name,a.stage,v.config->>'instructions' as instructions
      from reusable_agents a join reusable_agent_versions v on v.agent_id=a.id
      where a.org_id=${ctx.orgId} and a.owner_id=${ctx.userId} order by a.name,v.revision desc
    `),
  );
}

export async function saveReusableAgent(ctx: Ctx, input: Role, id?: string) {
  const c = reusableAgentInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lock(scoped);
    let saved: { id: string; revision: number } | undefined;
    if (id) {
      const [old] = rows<{ stage: string }>(
        await tx.execute(sql`
          select stage from reusable_agents where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
        `),
      );
      if (!old) throw notFound('Reusable agent');
      if (old.stage !== c.stage) throw badRequest('A reusable agent capability cannot change.');
      [saved] = rows<{ id: string; revision: number }>(
        await tx.execute(sql`
          update reusable_agents set name=${c.name},revision=revision+1,updated_at=now()
          where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} returning id,revision
        `),
      );
    } else {
      [saved] = rows<{ id: string; revision: number }>(
        await tx.execute(sql`
          insert into reusable_agents(org_id,owner_id,name,stage)
          values(${ctx.orgId},${ctx.userId},${c.name},${c.stage}) returning id,revision
        `),
      );
    }
    await tx.execute(sql`
      insert into reusable_agent_versions(agent_id,revision,config)
      values(${saved!.id},${saved!.revision},${JSON.stringify(c)}::jsonb)
    `);
    await audit(scoped, 'agent.reusable.save', { type: 'agent', id: saved!.id }, undefined, {
      revision: saved!.revision,
    });
    return { ...saved!, ...c };
  });
}

export async function listComposedWorkflows(ctx: Ctx) {
  return rows(
    await ctx.db.execute(sql`
      select w.id,w.executor_id as "executorId",w.revision,w.definition,a.name,a.enabled,
        a.last_error as "lastError"
      from composed_workflows w join agent_definitions a on a.id=w.executor_id
      where w.org_id=${ctx.orgId} and w.owner_id=${ctx.userId} and a.org_id=w.org_id and a.owner_id=w.owner_id and a.archived_at is null
      order by a.name
    `),
  );
}

export async function composedExecutor(ctx: Ctx, id: string) {
  const [w] = rows<WorkflowRow>(
    await ctx.db.execute(sql`
      select w.* from composed_workflows w join agent_definitions a on a.id=w.executor_id
      where w.id=${id} and w.org_id=${ctx.orgId} and w.owner_id=${ctx.userId}
        and a.org_id=w.org_id and a.owner_id=w.owner_id and a.archived_at is null
    `),
  );
  if (!w) throw notFound('Workflow');
  return w;
}

/** Archive instead of cascading through immutable runs, tasks and project history. */
export async function archiveComposedWorkflow(ctx: Ctx, id: string) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lock(scoped);
    const w = await composedExecutor(scoped, id);
    const [a] = rows<{ enabled: boolean }>(
      await tx.execute(
        sql`select enabled from agent_definitions where id=${w.executor_id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and archived_at is null for update`,
      ),
    );
    if (!a) throw notFound('Workflow');
    if (a.enabled) throw conflict('Disable the workflow schedule before deleting.');
    if (
      rows(
        await tx.execute(
          sql`select id from agent_runs where agent_id=${w.executor_id} and state in ('ACTIVE','PAUSED','QUEUED','BLOCKED','FAILED') limit 1`,
        ),
      ).length
    )
      throw conflict('Stop or finish unresolved runs before deleting the workflow.');
    if (
      rows(
        await tx.execute(
          sql`select id from agent_definitions where org_id=${ctx.orgId} and archived_at is null and config->'schedule'->>'sourceAgentId'=${w.executor_id}::text limit 1`,
        ),
      ).length
    )
      throw conflict('Remove dependent workflow event triggers before deleting.');
    await tx.execute(
      sql`update agent_definitions set enabled=false,archived_at=now(),updated_at=now() where id=${w.executor_id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
    );
    await audit(scoped, 'agent.workflow.archive', { type: 'workflow', id }, undefined, {
      executorId: w.executor_id,
    });
    return { id, archived: true };
  });
}

/** Compile immutable role revisions into the existing protected production graph. */
export function compileComposedWorkflow(input: ComposedWorkflow, roles: RoleVersion[]): AgentConfig {
  const w = composedWorkflowInput.parse(input);
  if (w.schemaVersion === 2) {
    if (!w.config.dag) throw badRequest('V2 workflow requires a DAG.');
    if (w.bindings.length !== (w.config.assetQuality ? 1 : 0))
      throw badRequest('V2 binds roles on nodes; only the scene image review binding is separate.');
    const dag = w.config.dag.map((node) => {
      const role = roles.find(
        (r) => r.id === node.agentId && r.revision === node.revision && r.stage === node.stage,
      );
      if (!role) throw badRequest('Missing or incompatible pinned role for ' + node.id);
      return { ...node, instructions: [role.instructions, node.instructions].filter(Boolean).join('\n\n') };
    });
    const review = w.config.assetQuality
      ? roles.find(
          (r) =>
            w.bindings.some(
              (b) => b.stage === 'IMAGE_REVIEW' && b.agentId === r.id && b.revision === r.revision,
            ) && r.stage === 'IMAGE_REVIEW',
        )
      : undefined;
    if (w.config.assetQuality && !review) throw badRequest('Bind the mandatory image review role.');
    return agentConfigSchema.parse({
      ...w.config,
      dag,
      imageReviewInstructions: review
        ? [review.instructions, w.config.imageReviewInstructions].filter(Boolean).join('\n\n')
        : undefined,
    });
  }
  if (w.config.dag) throw badRequest('V2 DAG requires schemaVersion 2.');
  const graph =
    w.config.graph ??
    defaultWorkflowStages(w.config).map((stage, i, all) => ({
      stage,
      dependsOn: i ? [all[i - 1]!] : [],
      instructions: '',
    }));
  const count = graph.length + (w.config.assetQuality ? 1 : 0);
  if (w.bindings.length !== count || new Set(w.bindings.map((b) => b.stage)).size !== count)
    throw badRequest('Bind exactly one reusable agent revision to every workflow stage and required review.');
  const boundRole = (stage: z.infer<typeof reusableStage>) => {
    const binding = w.bindings.find((b) => b.stage === stage);
    const role = roles.find((a) => a.id === binding?.agentId && a.revision === binding?.revision);
    if (!binding || !role || role.stage !== stage)
      throw badRequest('Missing or incompatible reusable agent for ' + stage + '.');
    return role;
  };
  const compiled = graph.map((node) => {
    const role = boundRole(node.stage);
    return {
      ...node,
      instructions: [role.instructions, node.instructions].filter(Boolean).join('\n\n'),
    };
  });
  const imageReviewInstructions = w.config.assetQuality
    ? [boundRole('IMAGE_REVIEW').instructions, w.config.imageReviewInstructions].filter(Boolean).join('\n\n')
    : undefined;
  return agentConfigSchema.parse({ ...w.config, graph: compiled, imageReviewInstructions });
}

export async function previewComposedWorkflow(ctx: Ctx, input: ComposedWorkflow) {
  const w = composedWorkflowInput.parse(input);
  const compiled = compileComposedWorkflow(w, await listReusableAgents(ctx));
  return previewAgentDefinition(ctx, compiled);
}

export async function saveComposedWorkflow(
  ctx: Ctx,
  input: ComposedWorkflow,
  id?: string,
  adoptExecutorId?: string,
) {
  const w = composedWorkflowInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lock(scoped);
    const compiled = await previewComposedWorkflow(scoped, w);
    const old = id ? await composedExecutor(scoped, id) : undefined;
    if (id && adoptExecutorId) throw badRequest('Cannot edit and adopt a legacy profile together.');
    const executorId = old?.executor_id ?? adoptExecutorId;
    if (adoptExecutorId) {
      const [legacy] = rows<{ id: string }>(
        await tx.execute(sql`
          select a.id from agent_definitions a
          where a.id=${adoptExecutorId} and a.org_id=${ctx.orgId} and a.owner_id=${ctx.userId}
            and a.archived_at is null and not exists(select 1 from composed_workflows w where w.executor_id=a.id)
        `),
      );
      if (!legacy) throw notFound('Legacy agent profile');
    }
    if (executorId) {
      const running = rows(
        await tx.execute(sql`
          select id from agent_runs where agent_id=${executorId} and state in ('ACTIVE','PAUSED')
        `),
      );
      if (running.length) throw conflict('Finish or stop the active workflow before editing.');
    }
    const executor = await saveAgentDefinition(scoped, compiled, executorId, true);
    let saved: WorkflowRow | undefined;
    if (old) {
      [saved] = rows<WorkflowRow>(
        await tx.execute(sql`
          update composed_workflows set revision=${executor.revision},definition=${JSON.stringify(w)}::jsonb,
            updated_at=now() where id=${old.id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} returning *
        `),
      );
    } else {
      [saved] = rows<WorkflowRow>(
        await tx.execute(sql`
          insert into composed_workflows(org_id,owner_id,executor_id,revision,definition)
          values(${ctx.orgId},${ctx.userId},${executor.id},${executor.revision},${JSON.stringify(w)}::jsonb) returning *
        `),
      );
    }
    await tx.execute(sql`
      insert into composed_workflow_versions(workflow_id,revision,definition)
      values(${saved!.id},${saved!.revision},${JSON.stringify(w)}::jsonb)
    `);
    await audit(scoped, 'agent.workflow.save', { type: 'workflow', id: saved!.id }, undefined, {
      revision: saved!.revision,
    });
    return saved!;
  });
}

const bundleRole = z.object({ key: z.string().trim().min(1).max(80), agent: reusableAgentInput }).strict();
const bundleBinding = z.union([
  z
    .object({
      stage: reusableStage,
      nodeId: z.string().max(64).optional(),
      agentKey: z.string().trim().min(1).max(80),
    })
    .strict(),
  z
    .object({
      stage: reusableStage,
      nodeId: z.string().max(64).optional(),
      agentId: z.uuid(),
      revision: z.number().int().positive(),
    })
    .strict(),
]);
export const workflowBundleInput = z
  .object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    kind: z.literal('workflow-bundle'),
    agents: z.array(bundleRole).max(33),
    workflow: z
      .object({ config: agentConfigSchema, bindings: z.array(bundleBinding).min(1).max(33) })
      .strict(),
  })
  .strict();
type Bundle = z.infer<typeof workflowBundleInput>;

function resolveBundle(input: Bundle, local: Map<string, RoleVersion>): ComposedWorkflow {
  if (local.size !== input.agents.length) throw badRequest('Duplicate reusable agent key in bundle.');
  const bindings = input.workflow.bindings.map((binding) => {
    if (!('agentKey' in binding)) return binding;
    const role = local.get(binding.agentKey);
    if (!role) throw badRequest('Unknown reusable agent key: ' + binding.agentKey);
    return { stage: binding.stage, nodeId: binding.nodeId, agentId: role.id, revision: role.revision };
  });
  if (input.schemaVersion === 2) {
    const dag = input.workflow.config.dag;
    if (!dag) throw badRequest('V2 bundle requires a DAG.');
    const nodeBindings = bindings.filter((b) => b.nodeId !== undefined);
    if (nodeBindings.length !== dag.length || new Set(nodeBindings.map((b) => b.nodeId)).size !== dag.length)
      throw badRequest('Bind exactly one role to each DAG node.');
    return composedWorkflowInput.parse({
      schemaVersion: 2,
      kind: 'workflow',
      config: {
        ...input.workflow.config,
        dag: dag.map((n) => {
          const binding = nodeBindings.find((b) => b.nodeId === n.id && b.stage === n.stage);
          if (!binding) throw badRequest('Missing node binding: ' + n.id);
          return { ...n, agentId: binding.agentId, revision: binding.revision };
        }),
      },
      bindings: bindings
        .filter((b) => b.nodeId === undefined)
        .map((b) => ({ stage: b.stage, agentId: b.agentId, revision: b.revision })),
    });
  }
  if (bindings.some((b) => b.nodeId !== undefined)) throw badRequest('Node bindings require a V2 bundle.');
  return composedWorkflowInput.parse({
    schemaVersion: 1,
    kind: 'workflow',
    config: input.workflow.config,
    bindings: bindings.map((b) => ({ stage: b.stage, agentId: b.agentId, revision: b.revision })),
  });
}

export async function previewWorkflowBundle(ctx: Ctx, raw: Bundle) {
  const input = workflowBundleInput.parse(raw);
  const local = new Map(
    input.agents.map((entry) => [entry.key, { ...entry.agent, id: randomUUID(), revision: 1 }]),
  );
  const w = resolveBundle(input, local);
  const compiled = compileComposedWorkflow(w, [...(await listReusableAgents(ctx)), ...local.values()]);
  await previewAgentDefinition(ctx, compiled);
  return {
    name: input.workflow.config.name,
    roles: input.agents.length,
    stages: (w.config.dag?.length ?? 0) + w.bindings.length,
  };
}

export async function saveWorkflowBundle(ctx: Ctx, raw: Bundle) {
  const input = workflowBundleInput.parse(raw);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lock(scoped);
    await previewWorkflowBundle(scoped, input);
    const local = new Map<string, RoleVersion>();
    for (const entry of input.agents) local.set(entry.key, await saveReusableAgent(scoped, entry.agent));
    return saveComposedWorkflow(scoped, resolveBundle(input, local));
  });
}

/** Portable import resolves workspace resources without trusting external IDs or
 * changing existing role revisions. The returned ordinary bundle is the exact
 * review/save payload; the existing transactional importer validates it again. */
export const smartWorkflowImportInput = z
  .object({
    file: z.record(z.string(), z.unknown()),
    creatorId: z.uuid().optional(),
    workerId: z.uuid().optional(),
  })
  .strict();

export async function previewSmartWorkflowImport(ctx: Ctx, raw: z.infer<typeof smartWorkflowImportInput>) {
  const { file, creatorId, workerId } = smartWorkflowImportInput.parse(raw);
  const { creatorName, workerName, ...document } = file;
  if (creatorName !== undefined) z.string().trim().min(1).max(100).parse(creatorName);
  if (workerName !== undefined) z.string().trim().min(1).max(100).parse(workerName);
  const envelope = z
    .object({
      schemaVersion: z.union([z.literal(1), z.literal(2)]),
      kind: z.literal('workflow'),
      config: z.record(z.string(), z.unknown()),
      bindings: z.array(z.unknown()),
    })
    .strict();
  const portableBundle = z
    .object({
      schemaVersion: z.union([z.literal(1), z.literal(2)]),
      kind: z.literal('workflow-bundle'),
      agents: z.array(bundleRole).max(33),
      workflow: z
        .object({ config: z.record(z.string(), z.unknown()), bindings: z.array(bundleBinding) })
        .strict(),
    })
    .strict();
  const incoming =
    document.kind === 'workflow-bundle' ? portableBundle.parse(document) : envelope.parse(document);
  const originalConfig = incoming.kind === 'workflow-bundle' ? incoming.workflow.config : incoming.config;
  const config: Record<string, unknown> = { subscriptionId: '', ...originalConfig };
  const name = z.string().trim().min(1).max(100).parse(config.name);
  const creators = rows<{ id: string; name: string }>(
    await ctx.db.execute(sql`select id,name from brands where org_id=${ctx.orgId}
      and active and deleted_at is null order by name`),
  );
  const explicitName = typeof creatorName === 'string' ? creatorName.trim() : undefined;
  const inferredName = name.split(' | ')[0]!.trim();
  const matchingCreators = creators.filter((c) =>
    creatorId
      ? c.id === creatorId
      : explicitName
        ? c.name.trim().toLowerCase() === explicitName.toLowerCase()
        : config.brandId
          ? c.id === config.brandId
          : c.name.trim().toLowerCase() === inferredName.toLowerCase(),
  );
  if (matchingCreators.length !== 1)
    throw badRequest('Choose the destination creator by name. No unique active creator matched this file.');
  const creator = matchingCreators[0]!;
  config.brandId = creator.id;

  if (config.workflow === 'H3_SHORT' || config.workflow === 'LTX_SHORT') {
    const workers = rows<{ id: string; name: string }>(
      await ctx.db.execute(
        sql`select id,label as name from gpu_workers where org_id=${ctx.orgId} and enabled`,
      ),
    );
    if (workerId || workerName || config.workerMode !== 'AUTO') {
      const selected = workers.filter((w) =>
        workerId
          ? w.id === workerId
          : typeof workerName === 'string'
            ? w.name.trim().toLowerCase() === workerName.trim().toLowerCase()
            : config.workerId
              ? w.id === config.workerId
              : true,
      );
      if (selected.length !== 1) throw badRequest('Choose an enabled GPU worker by name.');
      config.workerId = selected[0]!.id;
      config.workerMode = 'PINNED';
    }
  }
  const subscriptions = rows<{ id: string }>(
    await ctx.db.execute(sql`select s.id from mcp_agent_subscriptions s
      join ai_gateway_connections g on g.org_id=s.org_id and g.hosted_hash=s.credential_hash
      where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null
        and s.expires_at>now() and s.callback_enc is not null and g.enabled
        and g.mode='hosted' and g.hosted_owner=s.owner_id`),
  );
  if (!config.subscriptionId && subscriptions.length === 1) config.subscriptionId = subscriptions[0]!.id;
  if (config.subscriptionId && !subscriptions.some((s) => s.id === config.subscriptionId))
    throw badRequest('The selected execution subscription is not active in this workspace.');

  const library = await listReusableAgents(ctx);
  const pinnedForStage = (stage: z.infer<typeof reusableStage>) => {
    const candidates = library.filter((r) => r.stage === stage);
    const ids = new Set(candidates.map((r) => r.id));
    if (ids.size !== 1)
      throw badRequest(
        ids.size
          ? 'Multiple reusable roles for ' + stage + '. Import a named bundle or explicitly pin a role.'
          : 'Missing reusable role for ' + stage + '. Import a self-contained workflow bundle.',
      );
    return candidates.reduce((best, r) => (r.revision > best.revision ? r : best));
  };
  let bundle: Bundle;
  if (incoming.kind === 'workflow-bundle') {
    bundle = workflowBundleInput.parse({ ...incoming, workflow: { ...incoming.workflow, config } });
    if (new Set(bundle.agents.map((entry) => entry.key)).size !== bundle.agents.length)
      throw badRequest('Duplicate reusable agent key in bundle.');
    const reused = new Map<string, RoleVersion>();
    const newRoles = bundle.agents.filter((entry) => {
      const sameName = library.filter((r) => r.name.trim().toLowerCase() === entry.agent.name.toLowerCase());
      const exact = sameName.filter(
        (r) => r.stage === entry.agent.stage && r.instructions === entry.agent.instructions,
      );
      if (new Set(exact.map((r) => r.id)).size > 1)
        throw badRequest('Multiple identical reusable roles: ' + entry.agent.name);
      if (!exact.length) {
        if (sameName.length)
          throw badRequest(
            'Existing role has different instructions or capability: ' +
              entry.agent.name +
              '. Export a pinned workflow or rename the imported role.',
          );
        return true;
      }
      reused.set(
        entry.key,
        exact.reduce((best, r) => (r.revision > best.revision ? r : best)),
      );
      return false;
    });
    bundle = workflowBundleInput.parse({
      ...bundle,
      agents: newRoles,
      workflow: {
        ...bundle.workflow,
        bindings: bundle.workflow.bindings.map((b) => {
          if (!('agentKey' in b)) return b;
          const role = reused.get(b.agentKey);
          return role ? { stage: b.stage, nodeId: b.nodeId, agentId: role.id, revision: role.revision } : b;
        }),
      },
    });
  } else {
    const parsed = agentConfigSchema.parse(config);
    const existing = composedWorkflowInput.shape.bindings.parse(incoming.bindings);
    const pin = (stage: z.infer<typeof reusableStage>, binding?: { agentId?: string; revision?: number }) => {
      if (binding?.agentId && binding.revision)
        return { stage, agentId: binding.agentId, revision: binding.revision };
      const role = pinnedForStage(stage);
      return { stage, agentId: role.id, revision: role.revision };
    };
    const legacyStages: z.infer<typeof reusableStage>[] =
      parsed.graph?.map((n) => n.stage) ?? defaultWorkflowStages(parsed);
    if (parsed.assetQuality) legacyStages.push('IMAGE_REVIEW');
    const bindings =
      incoming.schemaVersion === 2
        ? [
            ...(parsed.dag ?? []).map((n) => ({ ...pin(n.stage, n), nodeId: n.id })),
            ...(parsed.assetQuality
              ? [
                  pin(
                    'IMAGE_REVIEW',
                    existing.find((b) => b.stage === 'IMAGE_REVIEW'),
                  ),
                ]
              : []),
          ]
        : legacyStages.map((stage) =>
            pin(
              stage,
              existing.find((b) => b.stage === stage),
            ),
          );
    bundle = workflowBundleInput.parse({
      schemaVersion: incoming.schemaVersion,
      kind: 'workflow-bundle',
      agents: [],
      workflow: { config: parsed, bindings },
    });
  }
  const preview = await previewWorkflowBundle(ctx, bundle);
  const reusedRoles = new Set(bundle.workflow.bindings.flatMap((b) => ('agentId' in b ? [b.agentId] : [])))
    .size;
  return {
    ...preview,
    raw: bundle,
    creatorName: creator.name,
    reusedRoles,
    subscriptionAssigned: !!bundle.workflow.config.subscriptionId,
  };
}

/** A smart preview contains only new roles and explicit existing pins. Recheck
 * collisions inside the same organization lock used by ordinary role creation. */
export async function saveSmartWorkflowImport(ctx: Ctx, raw: Bundle) {
  const input = workflowBundleInput.parse(raw);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lock(scoped);
    const library = await listReusableAgents(scoped);
    for (const entry of input.agents) {
      if (library.some((r) => r.name.trim().toLowerCase() === entry.agent.name.toLowerCase()))
        throw conflict('Reusable role library changed after preview. Resolve the import again.');
    }
    if (new Set(input.agents.map((entry) => entry.agent.name.toLowerCase())).size !== input.agents.length)
      throw badRequest('Portable bundle contains duplicate new role names.');
    return saveWorkflowBundle(scoped, input);
  });
}

export const reusableAgentTestInput = z
  .object({
    revision: z.number().int().positive(),
    input: z.unknown(),
    expectedResult: z.unknown().optional(),
  })
  .strict();
export async function testReusableAgent(ctx: Ctx, id: string, raw: z.infer<typeof reusableAgentTestInput>) {
  const p = reusableAgentTestInput.parse(raw);
  const role = (await listReusableAgents(ctx)).find((r) => r.id === id && r.revision === p.revision);
  if (!role) throw notFound('Reusable agent revision');
  const input = agentTaskInput.parse(p.input);
  const expectedType = role.stage === 'THUMBNAIL' ? 'IMAGE_GENERATION' : role.stage;
  if (input.taskType !== expectedType)
    throw badRequest('Fixture task type is incompatible with this reusable agent.');
  const instructions = [role.instructions, input.instructions].filter(Boolean).join('\n\n');
  const resolved = agentTaskInput.parse({ ...input, instructions });
  let result: ReturnType<typeof validateAgentResult> | null = null;
  try {
    result = p.expectedResult === undefined ? null : validateAgentResult(resolved, p.expectedResult);
  } catch {
    throw badRequest('Fixture result does not match the assigned task contract.');
  }
  return { mode: 'FIXTURE_VALIDATION', input: resolved, result, providerCalled: false };
}
