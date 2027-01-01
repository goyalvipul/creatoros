import type { FastifyInstance } from 'fastify';
import { sql } from '@creatoros/db';
import {
  agentConfigSchema,
  creatorIdentityDirectory,
  reusableAgentEnvelope,
  composedWorkflowInput,
  listReusableAgents,
  saveReusableAgent,
  listComposedWorkflows,
  previewComposedWorkflow,
  saveComposedWorkflow,
  composedExecutor,
  archiveComposedWorkflow,
  reusableAgentTestInput,
  testReusableAgent,
  referenceImportInput,
  ingestAuthorizedReference,
  referenceSourceInput,
  saveReferenceSource,
  listReferenceSources,
  revokeReferenceSource,
  workflowQueue,
  gpuPolicyInput,
  saveWorkflowWorkerPolicy,
  workflowResourceSettingsInput,
  saveWorkflowResourceSettings,
  playgroundInput,
  playgroundPreviewInput,
  previewPlayground,
  playgroundCreator,
  queuePlayground,
  listPlayground,
  cancelPlayground,
  workflowBundleInput,
  previewWorkflowBundle,
  saveWorkflowBundle,
  smartWorkflowImportInput,
  previewSmartWorkflowImport,
  saveSmartWorkflowImport,
  saveAgentDefinition,
  previewAgentDefinition,
  badRequest,
  enableAgentDefinition,
  startAgentRun,
  preflightAgentRun,
  controlAgentRun,
  recoverAgentSavedH3Shot,
  retryAgentStage,
  decideAgentScene,
  getBlockedAgentScene,
  rerunAgentFromStart,
  retryNativeWorkflowStep,
  acceptImperfectAgentVideo,
  acceptAgentVideoAndContinue,
  referenceClipInput,
  listReferenceClipPlans,
  createReferenceClipEdit,
  retryReferenceClipAssembly,
  approveAgentAsset,
  approvedAgentAssets,
  agentAssetLibrary,
  resourceHeadroom,
  effectiveAgentResourceLimits,
  verifiedAnalytics,
  listAgentSkills,
  saveAgentSkill,
  skillInput,
  feedbackInput,
  submitAgentFeedback,
  listAgentLearning,
  reviewAgentLearning,
  conflict,
  notFound,
  audit,
} from '@creatoros/services';
import { z } from 'zod';
import { makeRouter, type AppDeps } from '../http';
import { readAgyFallbackConfig } from './ai-gateway-agy-fallback';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
export function registerAgentStudio(app: FastifyInstance, deps: AppDeps) {
  const route = makeRouter(app, deps),
    base = '/integrations/ai-gateway/agent-studio';
  const params = z.object({ id: z.uuid() });
  route(
    { method: 'GET', url: base, tag: 'AI Gateway', summary: 'Agent Studio dashboard', role: 'OWNER' },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      const [connection] = rows<{
        exclusive: boolean;
        parallelReads: boolean;
        parallelControl: boolean;
        agyPrimary: boolean;
        agyFallback: boolean;
      }>(
        await ctx.db.execute(
          sql`select agent_exclusive as exclusive,agent_parallel_reads as "parallelReads",agent_parallel_control as "parallelControl",agy_primary as "agyPrimary",agy_fallback as "agyFallback" from ai_gateway_connections where org_id=${ctx.orgId}`,
        ),
      );
      const [provider] = rows<{
        gatewayEnabled: boolean;
        gatewayMode: string;
        scopesReady: boolean;
        expiredSubscriptions: number;
        callbacksMissing: number;
      }>(
        await ctx.db.execute(sql`
          select g.enabled as "gatewayEnabled",
            g.mode as "gatewayMode",
            ('agents.subscribe'=any(g.hosted_scopes) and 'agents.execute'=any(g.hosted_scopes)) as "scopesReady",
            (select count(*)::int from mcp_agent_subscriptions s where s.org_id=g.org_id
              and s.owner_id=${ctx.userId} and s.revoked_at is null and s.expires_at<=now()) as "expiredSubscriptions",
            (select count(*)::int from mcp_agent_subscriptions s where s.org_id=g.org_id
              and s.owner_id=${ctx.userId} and s.revoked_at is null and s.callback_enc is null) as "callbacksMissing"
          from ai_gateway_connections g where g.org_id=${ctx.orgId}
        `),
      );
      return {
        connectionReadiness: provider ?? {
          gatewayEnabled: false,
          gatewayMode: 'none',
          scopesReady: false,
          expiredSubscriptions: 0,
          callbacksMissing: 0,
        },
        exclusive: connection?.exclusive === true,
        parallelReads: connection?.parallelReads === true,
        parallelControl: connection?.parallelControl === true,
        agyPrimary: connection?.agyPrimary === true,
        agyFallback: connection?.agyFallback === true,
        agyConfigured: Boolean(readAgyFallbackConfig(ctx.env.processEnv ?? {})),
        skills: await listAgentSkills(ctx),
        reusableAgents: await listReusableAgents(ctx),
        composedWorkflows: await listComposedWorkflows(ctx),
        agents: rows(
          await ctx.db
            .execute(sql`select id,name,brand_id as "brandId",enabled,revision,config,last_error as "lastError",updated_at as "updatedAt",archived_at as "archivedAt" from agent_definitions
    where org_id=${ctx.orgId} and owner_id=${ctx.userId} order by name`),
        ),
        runs: rows(
          await ctx.db
            .execute(sql`select id,agent_id as "agentId",slot,revision,state,stage,detail,trigger_run_id as "triggerRunId",project_id as "projectId",
    production_run_id as "productionRunId",plan_id as "planId",job_id as "jobId",file_id as "fileId",created_at as "createdAt",updated_at as "updatedAt",jsonb_path_query_array(snapshot, '$.config.dag[*].id') as "stageOrder",
    case when snapshot->'telegramSource' is not null then jsonb_build_object(
      'sourceFileId',snapshot->'telegramSource'->>'sourceFileId',
      'duration',snapshot->'telegramSource'->'duration',
      'frameCount',snapshot->'telegramSource'->'frameCount',
      'motionFileId',snapshot->'telegramSource'->'anonymizedMotion'->>'motionFileId',
      'maskMode',snapshot->'telegramSource'->'anonymizedMotion'->>'mode',
      'coveragePercent',snapshot->'telegramSource'->'anonymizedMotion'->'coveragePercent',
      'trackingGapCount',case when jsonb_typeof(snapshot->'telegramSource'->'anonymizedMotion'->'trackingGaps')='array' then jsonb_array_length(snapshot->'telegramSource'->'anonymizedMotion'->'trackingGaps') else null end
    ) else null end as "sourceEvidence"
    from agent_runs where org_id=${ctx.orgId} and owner_id=${ctx.userId} order by created_at desc limit 100`),
        ),
        referenceClipPlans: await listReferenceClipPlans(ctx),
        telegramRequests: rows(
          await ctx.db.execute(sql`select i.id,i.command,i.media_kind as "mediaKind",i.state,i.detail,
            i.run_id as "runId",i.created_at as "createdAt",a.name as "workflowName",
            r.state as "runState",r.detail as "runDetail"
            from telegram_workflow_inputs i
            left join composed_workflows w on w.id=i.workflow_id and w.org_id=i.org_id and w.owner_id=i.owner_id
            left join agent_definitions a on a.id=w.executor_id and a.org_id=i.org_id and a.owner_id=i.owner_id
            left join agent_runs r on r.id=i.run_id and r.org_id=i.org_id and r.owner_id=i.owner_id
            where i.org_id=${ctx.orgId} and i.owner_id=${ctx.userId} and i.workflow_id is not null
            order by i.created_at desc limit 50`),
        ),
        usage: rows(
          await ctx.db
            .execute(sql`select r.agent_id as "agentId",count(*)::int as tasks,count(*) filter(where t.task_type='IMAGE_GENERATION')::int as images,
    coalesce(sum((t.input->>'reservedCredits')::int) filter(where t.task_type='RESEARCH'),0)::int as "vidiqReserved"
    from agent_tasks t join agent_runs r on r.id=t.agent_run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId}
    and t.created_at>=date_trunc('day',now() at time zone 'America/Vancouver') at time zone 'America/Vancouver' group by r.agent_id`),
        ),
        tasks: rows(
          await ctx.db
            .execute(sql`select t.id,t.agent_run_id as "runId",t.stage_key as "stageKey",t.state,t.progress,t.error_code as "errorCode",t.result
    from agent_tasks t join agent_runs r on r.id=t.agent_run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by t.created_at desc limit 100`),
        ),
        nodeRuns: rows(
          await ctx.db.execute(
            sql`select n.run_id as "runId",n.video_index as "videoIndex",n.node_id as "nodeId",n.capability,n.state,n.detail from workflow_node_runs n join agent_runs r on r.id=n.run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by n.updated_at desc limit 300`,
          ),
        ),
        nativeRuns: rows(
          await ctx.db.execute(
            sql`select n.id,n.run_id as "runId",n.node_id as "nodeId",n.kind,n.state,n.detail from workflow_native_jobs n join agent_runs r on r.id=n.run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by n.updated_at desc limit 150`,
          ),
        ),
        runGpuJobs: rows(
          await ctx.db.execute(
            sql`select j.id,r.id as "runId",j.provider,j.status,j.error,case when j.provider='comfyui-ltx' then j.settings->>'imageFileId' end as "startingImageFileId",j.settings->'voiceStudio'->>'profileId' as "voiceProfileId",
              (select f.id from generation_outputs o join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
                where o.job_id=j.id and o.org_id=j.org_id and o.output_role in ('final','original')
                and f.file_type='VIDEO' and f.availability='AVAILABLE' and f.archived_at is null
                order by case when o.output_role='final' then 0 else 1 end,o.created_at desc limit 1) as "outputVideoFileId",
              j.settings->'ownerDisposition'->>'status' as "ownerDisposition",
              case when j.provider='comfyui-h3' and (j.settings->>'productionRunId'=r.production_run_id::text or j.id=r.job_id or exists(select 1 from production_plans pp where pp.id=r.plan_id and pp.org_id=r.org_id and pp.job_id=j.id)) and jsonb_typeof(j.settings->'segmentExecution'->'index')='number'
                then j.settings->'segmentExecution'->'index' end as "segmentIndex",
              case when j.provider='comfyui-h3' and (j.settings->>'productionRunId'=r.production_run_id::text or j.id=r.job_id or exists(select 1 from production_plans pp where pp.id=r.plan_id and pp.org_id=r.org_id and pp.job_id=j.id)) and jsonb_typeof(j.settings->'segmentExecution'->'built')='array'
                then jsonb_array_length(j.settings->'segmentExecution'->'built') end as "segmentCount"
              from generation_jobs j join agent_runs r on r.project_id=j.project_id and r.org_id=j.org_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and j.provider in ('comfyui-qwen-tts','comfyui-voicestudio-tts','comfyui-h3','comfyui-ltx') order by j.created_at desc limit 150`,
          ),
        ),
        events: rows(
          await ctx.db.execute(
            sql`select e.id::text,e.run_id as "runId",e.state,e.stage,e.detail,e.created_at as "createdAt" from agent_run_events e join agent_runs r on r.id=e.run_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by e.id desc limit 300`,
          ),
        ),
        brands: await creatorIdentityDirectory(ctx),
        projects: rows(
          await ctx.db.execute(
            sql`select id,title,brand_id as "brandId" from creative_projects where org_id=${ctx.orgId} and deleted_at is null and stage in ('DRAFT','IN_PROGRESS') order by created_at desc limit 100`,
          ),
        ),
        workers: rows(
          await ctx.db.execute(
            sql`select id,label as name from gpu_workers where org_id=${ctx.orgId} and enabled order by label`,
          ),
        ),
        subscriptions: rows(
          await ctx.db.execute(sql`select s.id,s.expires_at as "expiresAt" from mcp_agent_subscriptions s
    join ai_gateway_connections g on g.org_id=s.org_id and g.hosted_owner=s.owner_id and g.hosted_hash=s.credential_hash
    join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
    join users u on u.id=m.user_id
    where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId}
    and s.revoked_at is null and s.expires_at>now() and s.callback_enc is not null and s.secret_enc is not null
    and g.enabled and g.mode='hosted' and 'agents.execute'=any(g.hosted_scopes) and 'agents.subscribe'=any(g.hosted_scopes)
    and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE' order by s.expires_at desc`),
        ),
        budgetHeadroom: await resourceHeadroom(ctx),
        capacity: await effectiveAgentResourceLimits(ctx),
        readyProjects: rows(
          await ctx.db.execute(
            sql`select distinct p.id,p.title,p.brand_id as "brandId" from agent_runs r join creative_projects p on p.id=r.project_id and p.org_id=r.org_id where r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and p.deleted_at is null and p.stage='READY' order by p.title`,
          ),
        ),
        reservations: rows(
          await ctx.db.execute(sql`
          select b.run_id as "runId",b.planned,b.tasks_left as "tasksLeft",b.images_left as "imagesLeft",
            b.renders_left as "rendersLeft",b.credits_left as "creditsLeft",b.local_day::text as "localDay"
          from agent_run_budgets b join agent_runs r on r.id=b.run_id
          where b.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} order by b.local_day desc limit 100
        `),
        ),
        capabilityEvidence: rows(
          await ctx.db.execute(sql`
          select s.id as "subscriptionId",e.capability,e.status,e.observed_at as "observedAt",
            e.observed_at>=now()-interval '7 days' and s.expires_at>now() and s.revoked_at is null as fresh
          from agent_capability_evidence e join mcp_agent_subscriptions s on s.id=e.subscription_id
          where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} order by e.observed_at desc limit 100
        `),
        ),
        provider: {
          vidiq: 'HOST_REPORTED_OPT_IN_ONLY',
          ltx: 'OWNER_AUDIO_AND_LIVE_ACCEPTANCE_REQUIRED',
          paidFallback: false,
          scheduledActivationRequiresCompletedRun: true,
        },
      };
    },
  );

  route(
    {
      method: 'POST',
      url: base + '/reconnect-workflows',
      tag: 'AI Gateway',
      summary: 'Rebind owner workflows from revoked or expired execution subscriptions',
      role: 'OWNER',
      body: z.object({}).strict(),
    },
    async ({ ctx }) =>
      ctx.db.transaction(async (tx) => {
        // Serialize this rebind with credential/mode changes.
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        const [connection] = rows<{ hosted_hash: string; hosted_owner: string }>(
          await tx.execute(sql`
            select hosted_hash,hosted_owner from ai_gateway_connections
            where org_id=${ctx.orgId} and enabled and mode='hosted'
              and agent_exclusive
              and hosted_owner=${ctx.userId}
              and 'agents.subscribe'=any(hosted_scopes)
              and 'agents.execute'=any(hosted_scopes)
            for update`),
        );
        if (!connection) throw conflict('Enable verified hosted production execution first.');
        const [active] = rows<{ id: string }>(
          await tx.execute(sql`
            select id from mcp_agent_subscriptions
            where org_id=${ctx.orgId} and owner_id=${ctx.userId}
              and credential_hash=${connection.hosted_hash}
              and revoked_at is null and expires_at>now()
              and callback_enc is not null and verified_at is not null
            order by expires_at desc limit 1 for update`),
        );
        if (!active) throw conflict('A verified, unexpired production subscription is required.');

        // Only replace a stale ID previously assigned to the same owner.
        // Empty subscriptions and other owners' subscriptions remain untouched.
        const changed = rows<{ id: string; name: string; oldId: string; enabled: boolean }>(
          await tx.execute(sql`
            update agent_definitions a
            set config=jsonb_set(a.config,'{subscriptionId}',to_jsonb(${active.id}::text),true),
                updated_at=now()
            from mcp_agent_subscriptions previous
            where a.org_id=${ctx.orgId} and a.owner_id=${ctx.userId}
              and a.archived_at is null
              and previous.id=a.config->>'subscriptionId'
              and previous.org_id=a.org_id and previous.owner_id=a.owner_id
              and (previous.revoked_at is not null or previous.expires_at<=now() or previous.callback_enc is null)
              and previous.id<>${active.id}
            returning a.id,a.name,previous.id as "oldId",a.enabled`),
        );
        await audit(
          { ...ctx, db: tx },
          'agent.subscription_rebound',
          { type: 'organization', id: ctx.orgId },
          undefined,
          {
            newSubscriptionId: active.id,
            workflows: changed.map(({ id, oldId }) => ({ id, previousSubscriptionId: oldId })),
            preservedSchedulesAndEnabledStates: true,
          },
        );
        return {
          subscriptionId: active.id,
          updated: changed.length,
          workflows: changed.map(({ id, name, enabled }) => ({ id, name, enabled })),
        };
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/exclusive',
      tag: 'AI Gateway',
      summary: 'Select mutually exclusive hosted execution mode',
      role: 'OWNER',
      body: z.object({ enabled: z.boolean() }).strict(),
    },
    async ({ ctx, body }) =>
      ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        const [g] = rows<{
          enabled: boolean;
          mode: string;
          hosted_owner: string;
          agent_exclusive: boolean;
          hosted_scopes: string[];
        }>(
          await tx.execute(sql`
     select enabled,mode,hosted_owner,agent_exclusive,hosted_scopes from ai_gateway_connections where org_id=${ctx.orgId} for update`),
        );
        if (!g || g.hosted_owner !== ctx.userId) throw notFound('Hosted connector');
        if (body.enabled === g.agent_exclusive) return { exclusive: body.enabled };
        if (body.enabled) {
          if (
            !g.enabled ||
            g.mode !== 'hosted' ||
            !g.hosted_scopes.includes('agents.subscribe') ||
            !g.hosted_scopes.includes('agents.execute')
          )
            throw conflict('Enable the hosted agent scopes first.');
          if (
            rows(
              await tx.execute(sql`select id from ai_gateway_requests where org_id=${ctx.orgId} and mode='hosted' and
     (status='RUNNING' or (operation in ('media.prepareImageUpload','media.prepareAudioUpload') and status='COMPLETED'
      and result->>'uploadState' in ('OPEN','RECEIVING') and (result->>'expiresAt')::timestamptz>now())) limit 1`),
            ).length
          )
            throw conflict(
              'Resolve active interactive requests and uploads before switching execution mode.',
            );
          await tx.execute(
            sql`update ai_gateway_requests set status='REJECTED',finished_at=now() where org_id=${ctx.orgId} and mode='hosted' and status='PENDING'`,
          );
        } else {
          if (
            rows(
              await tx.execute(
                sql`select id from agent_runs where org_id=${ctx.orgId} and state in ('ACTIVE','PAUSED') limit 1`,
              ),
            ).length
          )
            throw conflict('Stop or finish active agent runs before restoring interactive access.');
          if (
            rows(
              await tx.execute(
                sql`select id from agent_tasks where org_id=${ctx.orgId} and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING') limit 1`,
              ),
            ).length
          )
            throw conflict('Resolve active agent tasks before restoring interactive access.');
          await tx.execute(
            sql`update agent_definitions set enabled=false,updated_at=now() where org_id=${ctx.orgId}`,
          );
        }
        await tx.execute(
          sql`update ai_gateway_connections set agent_exclusive=${body.enabled},agent_parallel_reads=false,agent_parallel_control=false where org_id=${ctx.orgId}`,
        );
        await audit(
          { ...ctx, db: tx },
          'agent.exclusive',
          { type: 'organization', id: ctx.orgId },
          undefined,
          { enabled: body.enabled },
        );
        return { exclusive: body.enabled };
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/parallel-reads',
      tag: 'AI Gateway',
      summary: 'Allow separately scoped local read-only access alongside hosted mode',
      role: 'OWNER',
      body: z.object({ enabled: z.boolean() }).strict(),
    },
    async ({ ctx, body }) =>
      ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        const found = rows(
          await tx.execute(sql`
        update ai_gateway_connections set agent_parallel_reads=${body.enabled} where org_id=${ctx.orgId}
        and hosted_owner=${ctx.userId} and not agent_parallel_control and (not ${body.enabled} or (enabled and mode='hosted'
          and local_hash is not null and local_owner=${ctx.userId})) returning org_id
      `),
        );
        if (!found.length)
          throw conflict(
            'Hosted connection and a separately configured local credential owned by you are required.',
          );
        await audit(
          { ...ctx, db: tx },
          'agent.parallel_reads',
          { type: 'organization', id: ctx.orgId },
          undefined,
          body,
        );
        return body;
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/parallel-control',
      tag: 'AI Gateway',
      summary: 'Allow separately scoped interactive production alongside hosted execution',
      role: 'OWNER',
      body: z.object({ enabled: z.boolean() }).strict(),
    },
    async ({ ctx, body }) =>
      ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        const found = rows(
          await tx.execute(sql`
            update ai_gateway_connections
            set agent_parallel_control=${body.enabled},agent_parallel_reads=false
            where org_id=${ctx.orgId} and hosted_owner=${ctx.userId}
            and (not ${body.enabled} or (enabled and mode='hosted'
              and local_hash is not null and local_owner=${ctx.userId}))
            returning org_id
          `),
        );
        if (!found.length)
          throw conflict(
            'Hosted connection and a separately configured local credential owned by you are required.',
          );
        if (!body.enabled)
          await tx.execute(sql`
            update ai_gateway_requests set status='REJECTED',finished_at=now()
            where org_id=${ctx.orgId} and mode='local' and status='PENDING'
          `);
        await audit(
          { ...ctx, db: tx },
          'agent.parallel_control',
          { type: 'organization', id: ctx.orgId },
          undefined,
          body,
        );
        return body;
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/gemini-mode',
      tag: 'AI Gateway',
      summary: 'Configure Gemini (agy) primary and fallback workflow execution modes',
      role: 'OWNER',
      body: z.object({ agyPrimary: z.boolean(), agyFallback: z.boolean() }).strict(),
    },
    async ({ ctx, body }) =>
      ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        const found = rows(
          await tx.execute(sql`
            update ai_gateway_connections
            set agy_primary=${body.agyPrimary}, agy_fallback=${body.agyFallback}
            where org_id=${ctx.orgId}
            returning org_id
          `),
        );
        if (!found.length) throw conflict('Configure the production gateway connection first.');
        await audit(
          { ...ctx, db: tx },
          'agent.gemini_mode',
          { type: 'organization', id: ctx.orgId },
          undefined,
          body,
        );
        return body;
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/skills',
      tag: 'AI Gateway',
      summary: 'Create shared skill',
      role: 'OWNER',
      body: skillInput,
    },
    async ({ ctx, body }) => saveAgentSkill(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/skills/:id',
      tag: 'AI Gateway',
      summary: 'Create immutable skill version',
      role: 'OWNER',
      params,
      body: skillInput,
    },
    async ({ ctx, params, body }) => saveAgentSkill(ctx, body, params.id),
  );
  route(
    {
      method: 'GET',
      url: base + '/learning/:id',
      tag: 'AI Gateway',
      summary: 'Creator learning records',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => listAgentLearning(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/feedback',
      tag: 'AI Gateway',
      summary: 'Propose a lesson from an existing run',
      role: 'OWNER',
      body: feedbackInput,
    },
    async ({ ctx, body }) => submitAgentFeedback(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/learning/:id/review',
      tag: 'AI Gateway',
      summary: 'Approve, reject or revoke a lesson',
      role: 'OWNER',
      params,
      body: z.object({ decision: z.enum(['APPROVED', 'REJECTED', 'REVOKED']) }).strict(),
    },
    async ({ ctx, params, body }) => reviewAgentLearning(ctx, params.id, body.decision),
  );
  route(
    {
      method: 'GET',
      url: base + '/queue',
      tag: 'AI Gateway',
      summary: 'Resource queues and durable workflow nodes',
      role: 'OWNER',
    },
    async ({ ctx }) => workflowQueue(ctx),
  );
  route(
    {
      method: 'POST',
      url: base + '/queue/settings',
      tag: 'AI Gateway',
      summary: 'Configure execution pool capacity',
      role: 'OWNER',
      body: workflowResourceSettingsInput,
    },
    async ({ ctx, body }) => saveWorkflowResourceSettings(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/queue/workers/:id',
      tag: 'AI Gateway',
      summary: 'Configure GPU priority and compatible duration',
      role: 'OWNER',
      params,
      body: gpuPolicyInput,
    },
    async ({ ctx, params, body }) => saveWorkflowWorkerPolicy(ctx, params.id, body),
  );
  route(
    {
      method: 'GET',
      url: base + '/reference-sources/:id',
      tag: 'AI Gateway',
      summary: 'List owner-approved research media sources',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => listReferenceSources(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/reference-sources',
      tag: 'AI Gateway',
      summary: 'Approve research video media',
      role: 'OWNER',
      body: referenceSourceInput,
    },
    async ({ ctx, body }) => saveReferenceSource(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/reference-sources/:id/revoke',
      tag: 'AI Gateway',
      summary: 'Revoke research media source',
      role: 'OWNER',
      params,
      body: z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
    },
    async ({ ctx, params, body }) => revokeReferenceSource(ctx, params.id, body.videoId),
  );
  route(
    {
      method: 'GET',
      url: base + '/playground',
      tag: 'AI Gateway',
      summary: 'Live agent test history',
      role: 'OWNER',
    },
    async ({ ctx }) => listPlayground(ctx),
  );
  route(
    {
      method: 'GET',
      url: base + '/playground/creator/:id',
      tag: 'AI Gateway',
      summary: 'Scoped test creator context',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => playgroundCreator(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/playground/:id/preview',
      tag: 'AI Gateway',
      summary: 'Resolve test input without provider execution',
      role: 'OWNER',
      params,
      body: playgroundPreviewInput,
    },
    async ({ ctx, params, body }) => previewPlayground(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/playground/:id',
      tag: 'AI Gateway',
      summary: 'Queue live reusable agent test',
      role: 'OWNER',
      params,
      body: playgroundInput,
    },
    async ({ ctx, params, body }) => queuePlayground(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/playground/:id/cancel',
      tag: 'AI Gateway',
      summary: 'Cancel isolated live agent test',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => cancelPlayground(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/reusable-agents/:id/test',
      tag: 'AI Gateway',
      summary: 'Validate reusable agent fixtures without execution',
      role: 'OWNER',
      params,
      body: reusableAgentTestInput,
    },
    async ({ ctx, params, body }) => testReusableAgent(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/reference-media/import',
      tag: 'AI Gateway',
      summary: 'Import authorized direct MP4 from configured media origin',
      role: 'OWNER',
      body: referenceImportInput,
    },
    async ({ ctx, body }) => ingestAuthorizedReference(ctx, body),
  );
  route(
    {
      method: 'GET',
      url: base + '/reference-media/:id',
      tag: 'AI Gateway',
      summary: 'List creator-owned indexed MP4 references',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) =>
      rows(
        await ctx.db.execute(sql`
      select distinct f.id as "fileId", f.file_name as "fileName", nullif(f.tech->>'durationMs','')::float8 as "durationMs"
      from file_instances f join asset_file_links l on l.file_instance_id=f.id and l.org_id=f.org_id
      join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id
      join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id
      where f.org_id=${ctx.orgId} and a.brand_id=${params.id} and not a.is_archived
        and f.archived_at is null and f.file_type='VIDEO' and lower(f.ext)='mp4' and f.availability='AVAILABLE'
        and f.size>0 and f.size<=52428800 and nullif(f.tech->>'durationMs','')::float8>0
      order by f.file_name,f.id limit 100
    `),
      ),
  );
  route(
    {
      method: 'POST',
      url: base + '/reusable-agents',
      tag: 'AI Gateway',
      summary: 'Create reusable agent role',
      role: 'OWNER',
      body: reusableAgentEnvelope,
    },
    async ({ ctx, body }) => saveReusableAgent(ctx, body.agent),
  );
  route(
    {
      method: 'POST',
      url: base + '/reusable-agents/:id',
      tag: 'AI Gateway',
      summary: 'Save reusable agent revision',
      role: 'OWNER',
      params,
      body: reusableAgentEnvelope,
    },
    async ({ ctx, body, params }) => saveReusableAgent(ctx, body.agent, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/smart-import-preview',
      tag: 'AI Gateway',
      summary: 'Resolve portable workflow names and reusable roles without writes',
      role: 'OWNER',
      body: smartWorkflowImportInput,
    },
    ({ ctx, body }) => previewSmartWorkflowImport(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/smart-import',
      tag: 'AI Gateway',
      summary: 'Save a resolved portable workflow without duplicate role creation',
      role: 'OWNER',
      body: workflowBundleInput,
    },
    ({ ctx, body }) => saveSmartWorkflowImport(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflow-bundles/import-preview',
      tag: 'AI Gateway',
      summary: 'Validate workflow and reusable agent bundle without writes',
      role: 'OWNER',
      body: workflowBundleInput,
    },
    async ({ ctx, body }) => previewWorkflowBundle(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflow-bundles',
      tag: 'AI Gateway',
      summary: 'Create workflow and reusable agents atomically',
      role: 'OWNER',
      body: workflowBundleInput,
    },
    async ({ ctx, body }) => saveWorkflowBundle(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/import-preview',
      tag: 'AI Gateway',
      summary: 'Validate independent workflow and pinned agents',
      role: 'OWNER',
      body: composedWorkflowInput,
    },
    async ({ ctx, body }) => previewComposedWorkflow(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows',
      tag: 'AI Gateway',
      summary: 'Create independent workflow',
      role: 'OWNER',
      body: composedWorkflowInput,
    },
    async ({ ctx, body }) => saveComposedWorkflow(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/adopt/:id',
      tag: 'AI Gateway',
      summary: 'Adopt disabled legacy agent as independent workflow',
      role: 'OWNER',
      params,
      body: composedWorkflowInput,
    },
    async ({ ctx, params, body }) => saveComposedWorkflow(ctx, body, undefined, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/:id',
      tag: 'AI Gateway',
      summary: 'Save independent workflow revision',
      role: 'OWNER',
      params,
      body: composedWorkflowInput,
    },
    async ({ ctx, body, params }) => saveComposedWorkflow(ctx, body, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/:id/delete',
      tag: 'AI Gateway',
      summary: 'Delete a disabled workflow while preserving historical executions',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => archiveComposedWorkflow(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/:id/preflight',
      tag: 'AI Gateway',
      summary: 'Inspect workflow admission and future dependency requirements without starting it',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => preflightAgentRun(ctx, (await composedExecutor(ctx, params.id)).executor_id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/:id/run',
      tag: 'AI Gateway',
      summary: 'Run independent workflow',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => startAgentRun(ctx, (await composedExecutor(ctx, params.id)).executor_id),
  );
  route(
    {
      method: 'POST',
      url: base + '/workflows/:id/enable',
      tag: 'AI Gateway',
      summary: 'Enable independent workflow schedule',
      role: 'OWNER',
      params,
      body: z.object({ enabled: z.boolean() }).strict(),
    },
    async ({ ctx, params, body }) =>
      enableAgentDefinition(ctx, (await composedExecutor(ctx, params.id)).executor_id, body.enabled),
  );
  route(
    {
      method: 'POST',
      url: base + '/agents/import-preview',
      tag: 'AI Gateway',
      summary: 'Validate versioned agent JSON without saving',
      role: 'OWNER',
      body: z
        .object({
          schemaVersion: z.literal(1),
          creatorName: z.string().trim().min(1).max(100).optional(),
          workerName: z.string().trim().min(1).max(100).optional(),
          config: z.record(z.string(), z.unknown()),
        })
        .strict(),
    },
    async ({ ctx, body }) => {
      const config: Record<string, unknown> = { subscriptionId: '', ...body.config };
      if (body.creatorName) {
        const matches = rows<{ id: string }>(
          await ctx.db.execute(
            sql`select id from brands where org_id=${ctx.orgId} and active and deleted_at is null and lower(name)=lower(${body.creatorName}) limit 2`,
          ),
        );
        if (matches.length !== 1) throw badRequest('Creator name must match exactly one active creator.');
        if (config.brandId && config.brandId !== matches[0]!.id)
          throw badRequest('Creator name and ID do not match.');
        config.brandId = matches[0]!.id;
      }
      if (body.workerName) {
        const matches = rows<{ id: string }>(
          await ctx.db.execute(
            sql`select id from gpu_workers where org_id=${ctx.orgId} and enabled and lower(label)=lower(${body.workerName}) limit 2`,
          ),
        );
        if (matches.length !== 1) throw badRequest('Worker name must match exactly one enabled GPU worker.');
        if (config.workerId && config.workerId !== matches[0]!.id)
          throw badRequest('Worker name and ID do not match.');
        config.workerId = matches[0]!.id;
      }
      return previewAgentDefinition(ctx, config);
    },
  );
  route(
    {
      method: 'POST',
      url: base + '/agents',
      tag: 'AI Gateway',
      summary: 'Create disabled agent',
      role: 'OWNER',
      body: agentConfigSchema,
    },
    async ({ ctx, body }) => saveAgentDefinition(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/agents/:id',
      tag: 'AI Gateway',
      summary: 'Save immutable agent configuration revision',
      role: 'OWNER',
      params,
      body: agentConfigSchema,
    },
    async ({ ctx, params, body }) => saveAgentDefinition(ctx, body, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/agents/:id/enable',
      tag: 'AI Gateway',
      summary: 'Enable or disable future agent schedules',
      role: 'OWNER',
      params,
      body: z.object({ enabled: z.boolean() }).strict(),
    },
    async ({ ctx, params, body }) => enableAgentDefinition(ctx, params.id, body.enabled),
  );
  route(
    {
      method: 'POST',
      url: base + '/agents/:id/run',
      tag: 'AI Gateway',
      summary: 'Start one native run for today',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => startAgentRun(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: base + '/analytics/:id',
      tag: 'AI Gateway',
      summary: 'Verified creator publication observations',
      role: 'OWNER',
      params,
      query: z.object({ days: z.coerce.number().int().min(7).max(90).default(30) }),
    },
    async ({ ctx, params, query }) => verifiedAnalytics(ctx, params.id, query.days),
  );
  route(
    {
      method: 'GET',
      url: base + '/audio/:id',
      tag: 'AI Gateway',
      summary: 'Available creator-owned measured audio',
      role: 'OWNER',
      params,
      query: z.object({ search: z.string().max(200).optional().default('') }),
    },
    async ({ ctx, params, query }) =>
      rows(
        await ctx.db.execute(sql`
      select distinct f.id as "fileId",f.file_name as "fileName",nullif(f.tech->>'durationMs','')::float8 as "durationMs"
      from file_instances f join asset_file_links l on l.file_instance_id=f.id and l.org_id=f.org_id
      join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id join logical_assets a on a.id=v.asset_id and a.org_id=v.org_id
      where f.org_id=${ctx.orgId} and a.brand_id=${params.id} and not a.is_archived and f.archived_at is null
      and f.file_type='AUDIO' and f.availability='AVAILABLE' and f.size>0
      and nullif(f.tech->>'durationMs','')::float8>0 and position(lower(${query.search}) in lower(f.file_name))>0
      order by f.file_name,f.id limit 100
    `),
      ),
  );
  route(
    {
      method: 'GET',
      url: base + '/assets/:id',
      tag: 'AI Gateway',
      summary: 'Search creator images and approved asset catalogue',
      role: 'OWNER',
      params,
      query: z.object({ search: z.string().max(200).optional().default('') }),
    },
    async ({ ctx, params, query }) => ({
      approved: await approvedAgentAssets(ctx, params.id),
      library: await agentAssetLibrary(ctx, params.id, query.search),
      categories: rows(
        await ctx.db.execute(
          sql`select file_id as "fileId",category from agent_approved_assets where org_id=${ctx.orgId} and brand_id=${params.id}`,
        ),
      ),
    }),
  );
  route(
    {
      method: 'POST',
      url: base + '/assets/:id',
      tag: 'AI Gateway',
      summary: 'Approve or revoke a creator image for reuse',
      role: 'OWNER',
      params,
      body: z
        .object({
          fileId: z.uuid(),
          description: z.string().trim().min(1).max(1000),
          approved: z.boolean(),
          category: z
            .enum(['UNCATEGORIZED', 'SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT', 'CHARACTER'])
            .optional(),
        })
        .strict(),
    },
    async ({ ctx, params, body }) =>
      ctx.db.transaction(async (tx) => {
        await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
        if (body.approved) {
          await approveAgentAsset({ ...ctx, db: tx }, params.id, body.fileId, body.description);
          if (body.category)
            await tx.execute(
              sql`update agent_approved_assets set category=${body.category} where org_id=${ctx.orgId} and brand_id=${params.id} and file_id=${body.fileId}`,
            );
        } else
          await tx.execute(
            sql`delete from agent_approved_assets where org_id=${ctx.orgId} and brand_id=${params.id} and file_id=${body.fileId}`,
          );
        await audit(
          { ...ctx, db: tx },
          'agent.asset.approval',
          { type: 'file', id: body.fileId },
          undefined,
          { brandId: params.id, approved: body.approved },
        );
        return { fileId: body.fileId, approved: body.approved };
      }),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/retry-native',
      tag: 'AI Gateway',
      summary: 'Retry one inspected blocked native step',
      role: 'OWNER',
      params,
      body: z.object({ jobId: z.uuid(), inspected: z.literal(true) }).strict(),
    },
    async ({ ctx, params, body }) => retryNativeWorkflowStep(ctx, params.id, body.jobId),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/rerun',
      tag: 'AI Gateway',
      summary: 'Start a new run from the current saved workflow',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => rerunAgentFromStart(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: base + '/runs/:id/scene-decision',
      tag: 'AI Gateway',
      summary: 'Get the current blocked scene for owner review',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => getBlockedAgentScene(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/scene-decision',
      tag: 'AI Gateway',
      summary: 'Accept or regenerate the current reviewed scene',
      role: 'OWNER',
      params,
      body: z
        .object({
          reviewTaskId: z.uuid(),
          fingerprint: z.string().min(1).max(2000),
          action: z.enum(['accept', 'regenerate']),
          instructions: z.string().trim().min(1).max(3000).optional(),
        })
        .strict(),
    },
    async ({ ctx, params, body }) =>
      decideAgentScene(ctx, params.id, body.reviewTaskId, body.action, body.instructions, body.fingerprint),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/recover-saved-h3-shot',
      tag: 'AI Gateway',
      summary: 'Resume an H3 render from an existing verified shot and reviewed images',
      role: 'OWNER',
      params,
      body: z.object({ jobId: z.uuid() }).strict(),
    },
    async ({ ctx, params, body }) => recoverAgentSavedH3Shot(ctx, params.id, body.jobId),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/recover',
      tag: 'AI Gateway',
      summary: 'Recover original upload or retry one terminal stage',
      role: 'OWNER',
      params,
      body: z.object({ taskId: z.uuid() }).strict(),
    },
    async ({ ctx, params, body }) => retryAgentStage(ctx, params.id, body.taskId),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/reference-clips',
      tag: 'AI Gateway',
      summary: 'Regenerate and assemble one reference clip',
      role: 'OWNER',
      params,
      body: referenceClipInput,
    },
    async ({ ctx, params, body }) => createReferenceClipEdit(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/reference-clips/:id/retry-assembly',
      tag: 'AI Gateway',
      summary: 'Retry assembly using the existing generated clip',
      role: 'OWNER',
      params,
    },
    async ({ ctx, params }) => retryReferenceClipAssembly(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/accept-imperfect',
      tag: 'AI Gateway',
      summary: 'Keep a selected successful video and skip SEO and publishing',
      role: 'OWNER',
      params,
      body: z.object({ jobId: z.uuid(), fileId: z.uuid() }).strict(),
    },
    async ({ ctx, params, body }) => acceptImperfectAgentVideo(ctx, params.id, body.jobId, body.fileId),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/accept-and-continue',
      tag: 'AI Gateway',
      summary: 'Owner accepts an indexed H3 video and continues to SEO and publishing drafts',
      role: 'OWNER',
      params,
      body: z.object({ jobId: z.uuid(), fileId: z.uuid() }).strict(),
    },
    async ({ ctx, params, body }) => acceptAgentVideoAndContinue(ctx, params.id, body.jobId, body.fileId),
  );
  route(
    {
      method: 'POST',
      url: base + '/runs/:id/control',
      tag: 'AI Gateway',
      summary: 'Control native run',
      role: 'OWNER',
      params,
      body: z.object({ action: z.enum(['pause', 'resume', 'stop']) }).strict(),
    },
    async ({ ctx, params, body }) => controlAgentRun(ctx, params.id, body.action),
  );
}
