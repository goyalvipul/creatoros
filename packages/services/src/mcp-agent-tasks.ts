import { seoFileFingerprint } from './seo-video-evidence';
import {
  applySeoDrafts,
  ensureProjectSeoItem,
  projectSeoAccounts,
  requireProjectSeoFile,
  sameSeoAccounts,
} from './project-seo-data';
import { effectiveCreatorProduction } from './creator-identity';
import {
  creatorProductionDefaultsSchema,
  type CreatorProductionDefaults,
} from './creator-production-defaults';
import { styleReferenceDirection, readBacklogStyle } from './backlog-style-reference';
import { h3SegmentDurations, validReferenceSegmentDurations } from './agent-studio-contract';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  backlogBriefForIndex,
  backlogDirection,
  backlogQuotedDialogue,
  type BacklogBrief,
} from './content-backlog';
import { sql, type Executor, type Db } from '@creatoros/db';
import { badRequest, conflict, forbidden, notFound, type Ctx } from './types';
import { decrypt } from './crypto';
import { sendMcpWebhook } from './mcp-event-webhook';
import { verifiedAnalytics } from './agent-p1';
import { workflowResourceSettings } from './workflow-resource-manager';
import {
  approvedAgentAssets,
  capabilityEvidence,
  imageFingerprint,
  matchesReferenceFingerprint,
  verifiedTelegramStyleFingerprint,
  isApprovedAgentAsset,
  isRunImage,
  spendAgentReservation,
  effectiveAgentResourceLimits,
} from './agent-p0';
import {
  AGENT_SUBSCRIBE,
  AGENT_EXECUTE,
  agentTaskInput,
  agentEventPayload,
  agentTaskSchemaVersion,
  agentResultSchema,
  validateAgentResult,
  type AgentTaskInput,
  type AgentTaskResult,
} from './agent-task-contract';

export function agentLimit(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 0)
    throw badRequest('Invalid configured agent resource limit.');
  return n;
}
const rows = <T>(result: unknown) => (result as { rows: T[] }).rows;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export type AgentAuth = { ctx: Ctx; hash: string; mode: 'hosted' | 'local'; scopes: string[] };
export type AgentTask = {
  id: string;
  task_type: AgentTaskInput['taskType'];
  input: AgentTaskInput;
  state: string;
  claim_hash: string | null;
  lease_until: Date | null;
  deadline_at: Date;
  upload_request_id: string | null;
  result: AgentTaskResult | null;
  project_id: string | null;
  brand_id: string;
  creator_context: Record<string, unknown>;
  upload_root_id: string | null;
  frames_retrieved: boolean;
  run_state: string | null;
  playground?: boolean;
  claimed_at: Date | null;
  retrieved_image_ids: string[];
  reviewed_image_fingerprint: string | null;
};

// All claim mutations are serialized against the active owner/credential. Never trust a
// task id or claim token alone, including after a connector permission change.
export async function checkAgentConnection(db: Executor, auth: AgentAuth) {
  if (
    auth.mode !== 'hosted' ||
    !auth.scopes.includes(AGENT_SUBSCRIBE) ||
    !auth.scopes.includes(AGENT_EXECUTE)
  )
    throw forbidden('Hosted agent permissions are required.');
  if (
    !rows(
      await db.execute(sql`
    select g.org_id from ai_gateway_connections g
    join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
    join users u on u.id=m.user_id
    where g.org_id=${auth.ctx.orgId} and g.enabled and g.mode='hosted'
      and g.hosted_owner=${auth.ctx.userId} and g.hosted_hash=${auth.hash}
      and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes) and ${AGENT_EXECUTE}=any(g.hosted_scopes)
      and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'
    for update of g
  `),
    ).length
  )
    throw forbidden('Agent authorization changed.');
}

/** Scoped, read-only context used for both preview and task admission. */
export async function agentCreatorContext(ctx: Ctx, brandId: string, includeApprovedMemory: boolean) {
  const [brand] = rows<{ name: string; description: string | null; contentPillars: string[] }>(
    await ctx.db
      .execute(sql`select name,left(description,6000) as description,content_pillars as "contentPillars"
      from brands where org_id=${ctx.orgId} and id=${brandId} and active and deleted_at is null`),
  );
  if (!brand) throw notFound('Active creator');
  const [localProfile] = rows<{
    name: string | null;
    reference_file_ids: string[];
    character_name: string;
    character_notes: string;
    [key: string]: unknown;
  }>(
    await ctx.db.execute(sql`
    select name,niche,languages,tone,voice,themes,visual_notes,avoid,disclosure,character_name,character_notes,reference_file_ids
    from ai_profiles where org_id=${ctx.orgId} and brand_id=${brandId}
  `),
  );
  const identity = await effectiveCreatorProduction(ctx, brandId);
  const profile = localProfile
    ? {
        ...localProfile,
        reference_file_ids: identity.referenceFileIds,
        character_name: identity.characterName,
        character_notes: identity.characterNotes,
      }
    : undefined;
  const channels = rows<{ name: string; purpose: string | null; language: string; goals: string | null }>(
    await ctx.db
      .execute(sql`select left(name,300) as name,left(purpose,1000) as purpose,language,left(goals,1000) as goals
      from channels where org_id=${ctx.orgId} and brand_id=${brandId} and active and deleted_at is null
      order by id limit 10`),
  );
  // Workflow-selected memory is already in the immutable instructions. For isolated
  // Playground tests only, include the owner's approved creator lessons.
  const approvedMemory = includeApprovedMemory
    ? rows<{ key: string; value: string }>(
        await ctx.db.execute(sql`select lesson_key as key,lesson_value as value from agent_learning
      where org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${brandId} and state='APPROVED'
      order by id limit 10`),
      )
    : [];
  const creatorContext = {
    ...profile,
    name: typeof profile?.name === 'string' && profile.name.trim() ? profile.name : brand.name,
    brandName: brand.name,
    description: brand.description,
    contentPillars: brand.contentPillars,
    channels,
    profileConfigured: !!profile,
    identitySourceBrandId: identity.sourceBrandId,
    identitySourceName: identity.sourceName,
    productionDefaults: identity.productionDefaults,
    approvedMemory,
  };
  return { profile, creatorContext };
}

export async function createAgentTask(
  ctx: Ctx,
  subscriptionId: string,
  requestId: string,
  raw: AgentTaskInput,
  binding?: {
    runId: string;
    stageKey: string;
    dailyTasks: number;
    dailyImages: number;
    vidiqCredits: number;
    /** Owner-approved retry may continue with a reference whose content changed after admission. */
    allowChangedReferences?: boolean;
    /** Only the owner recovery service sets this after reserving the attempt. */
    ownerRetry?: boolean;
  },
  playground?: {
    acceptResearch: boolean;
    context?: {
      identityPolicy: 'AUTO' | 'PRESERVE' | 'GENERATE' | 'FACELESS';
      refs: string[];
      styles: CreatorProductionDefaults['assets'];
      fingerprints: Record<string, string>;
      sourceBrandId: string;
      selectedVoice?: unknown;
      engine?: string | null;
    };
  },
  ugcAssetJobId?: string,
) {
  const input = agentTaskInput.parse(raw);
  return ctx.db.transaction(async (tx) => {
    // Lock the org row before counting and inserting task reservations.
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const [sub] = rows<{ credential_hash: string; principal: string }>(
      await tx.execute(sql`
      select s.credential_hash,s.principal from mcp_agent_subscriptions s
      join ai_gateway_connections g on g.org_id=s.org_id
      where s.id=${subscriptionId} and s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId}
        and s.revoked_at is null and s.expires_at>now() and s.callback_enc is not null
        and g.enabled and g.mode='hosted' and g.hosted_hash=s.credential_hash and g.hosted_owner=s.owner_id
        and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes) and ${AGENT_EXECUTE}=any(g.hosted_scopes)
        and (not ${!!playground} or g.agent_exclusive)
      for update of s
    `),
    );
    if (!sub) throw notFound('Active production subscription');
    const [existing] = rows<{ id: string }>(
      await tx.execute(sql`
      select id from agent_tasks where id=${requestId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
      and subscription_id=${subscriptionId} and input=${JSON.stringify(input)}::jsonb
    `),
    );
    if (existing) return { requestId: existing.id };
    if (binding) {
      const [run] = rows<{ id: string; agent_id: string }>(
        await tx.execute(sql`
        select r.id,r.agent_id from agent_runs r join ai_gateway_connections g on g.org_id=r.org_id
        where r.id=${binding.runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and r.brand_id=${input.brandId}
        and r.state='ACTIVE' and g.agent_exclusive and g.enabled and g.mode='hosted' and g.hosted_owner=r.owner_id
        and r.project_id is not distinct from ${input.projectId}::uuid for update of r
      `),
      );
      if (!run) throw conflict('Assigned agent run is inactive or execution isolation is off.');
      const [usage] = rows<{ tasks: number; images: number }>(
        await tx.execute(sql`
        select count(*)::int as tasks,count(*) filter(where t.task_type='IMAGE_GENERATION')::int as images
        from agent_tasks t where t.agent_run_id=${binding.runId}
        and not exists(select 1 from agent_task_retries x where x.new_task_id=t.id)
      `),
      );
      if (
        !binding.ownerRetry &&
        ((usage?.tasks ?? 0) >= binding.dailyTasks ||
          (input.taskType === 'IMAGE_GENERATION' && (usage?.images ?? 0) >= binding.dailyImages))
      )
        throw conflict('Workflow run task or image reservation exhausted.');
    }
    if (input.taskType === 'RESEARCH') {
      if (!binding && !playground?.acceptResearch)
        throw badRequest('vidIQ research requires an owner-authorized run or explicit live test.');
      const limit = (await effectiveAgentResourceLimits({ ...ctx, db: tx })).credits;
      const [credits] = rows<{ global: number; agent: number }>(
        await tx.execute(sql`
        select coalesce(sum((t.input->>'reservedCredits')::int),0)::int as global,
         coalesce(sum((t.input->>'reservedCredits')::int) filter(where t.agent_run_id=${binding?.runId ?? null}),0)::int as agent
        from agent_tasks t where t.org_id=${ctx.orgId} and t.task_type='RESEARCH'
        and t.created_at>=date_trunc('day',now() at time zone 'America/Vancouver') at time zone 'America/Vancouver'
      `),
      );
      if (
        (credits?.global ?? 0) + input.reservedCredits > limit ||
        (binding && (credits?.agent ?? 0) + input.reservedCredits > binding.vidiqCredits)
      )
        throw conflict('vidIQ daily reservation budget exhausted. No provider request admitted.');
    }
    const scoped = { ...ctx, db: tx };
    if (input.taskType === 'ANALYTICS_REVIEW') {
      if (!binding && !playground) throw badRequest('Analytics review requires an assigned native run.');
      const actual = await verifiedAnalytics(scoped, input.brandId, input.days);
      if (JSON.stringify(actual) !== JSON.stringify(input.observations))
        throw badRequest('Analytics observations must match current verified creator snapshots.');
    }
    if (input.taskType === 'ASSET_PLANNING') {
      if (!binding && !playground) throw badRequest('Scene asset planning requires an assigned agent run.');
      const candidates = await approvedAgentAssets(scoped, input.brandId);
      if (
        input.candidates.some(
          (c) => !candidates.some((a) => a.fileId === c.fileId && a.description === c.description),
        )
      )
        throw badRequest('Asset candidates must come from the current creator-approved catalogue.');
    }
    const ugcReview =
      ugcAssetJobId &&
      input.taskType === 'IMAGE_REVIEW' &&
      rows(
        await tx.execute(sql`
      select j.id from ugc_asset_jobs j join agent_tasks t on t.id=j.task_id and t.org_id=j.org_id
      where j.id=${ugcAssetJobId} and j.org_id=${ctx.orgId} and j.owner_id=${ctx.userId}
      and j.brand_id=${input.brandId} and j.state='REVIEWING' and j.review_task_id is null
      and j.file_id=${input.fileId} and t.state='COMPLETED' and t.task_type='IMAGE_GENERATION'
      and t.project_id=${input.projectId} and t.result->>'fileId'=${input.fileId}
    `),
      ).length > 0;
    if (input.taskType === 'IMAGE_REVIEW') {
      if (!binding && !playground && !ugcReview)
        throw badRequest('Image review requires an assigned agent run.');
      if (
        !(binding && (await isRunImage(scoped, binding.runId, input.projectId, input.fileId))) &&
        !ugcReview &&
        !(await isApprovedAgentAsset(scoped, input.brandId, input.fileId))
      )
        throw badRequest(
          'Review only an approved creator asset or completed image from this run and project.',
        );
    }
    if (input.taskType === 'IMAGE_GENERATION' && input.videoEvidence) {
      if (
        !binding ||
        !rows(
          await tx.execute(sql`
        select r.id from agent_runs r join generation_jobs j on j.id=r.job_id and j.org_id=r.org_id and j.project_id=r.project_id
        join generation_outputs o on o.job_id=j.id and o.org_id=j.org_id
        join file_instances f on f.id=o.file_instance_id and f.org_id=j.org_id
        where r.id=${binding.runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId}
        and r.brand_id=${input.brandId} and r.project_id=${input.projectId}
        and j.id=${input.videoEvidence.jobId} and j.status='SUCCEEDED'
        and f.id=${input.videoEvidence.fileId} and f.file_type='VIDEO' and f.availability='AVAILABLE' and f.archived_at is null
        and (o.output_role='final' and j.provider='comfyui-h3' or o.output_role='original' and j.provider='comfyui-ltx')
        and coalesce(j.settings->>'productionSuperseded','false')<>'true'
      `),
        ).length
      )
        throw badRequest('Thumbnail video evidence must be the current indexed render assigned to this run.');
    }
    if (input.taskType === 'VIDEO_REVIEW' || input.taskType === 'SEO_GENERATION') {
      if (input.taskType === 'SEO_GENERATION' && input.projectSeo) {
        if (binding || playground) throw badRequest('Project SEO must use the standalone project flow.');
        await requireProjectSeoFile(tx, ctx.orgId, input.projectId, input.fileId);
        const accounts = await projectSeoAccounts(tx, ctx.orgId, input.brandId);
        if (!accounts.length || !sameSeoAccounts(accounts, input.accounts))
          throw conflict('Active creator accounts changed. Reload project SEO.');
        const [active] = rows<{ id: string; manual: boolean }>(
          await tx.execute(sql`select id,coalesce(input->>'projectSeo','false')='true' as manual from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId}
          and project_id=${input.projectId} and task_type='SEO_GENERATION' and input->>'fileId'=${input.fileId}
          and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING') order by created_at desc limit 1`),
        );
        if (active) {
          if (!active.manual) throw conflict('Agent Studio is already generating SEO for this video.');
          return { requestId: active.id };
        }
      } else if (
        !rows(
          await tx.execute(sql`
        select j.id from generation_jobs j join generation_outputs o on o.job_id=j.id and o.org_id=j.org_id and (o.output_role='final' and j.provider='comfyui-h3' or o.output_role='original' and j.provider='comfyui-ltx' and j.settings->>'nativeAgentRunId' is not null)
        join file_instances f on f.id=o.file_instance_id and f.org_id=j.org_id
        where j.id=${input.jobId} and j.org_id=${ctx.orgId} and j.project_id=${input.projectId} and j.status='SUCCEEDED'
          and f.id=${input.fileId} and f.archived_at is null and f.availability='AVAILABLE' and f.file_type='VIDEO'
          and coalesce(j.settings->>'productionSuperseded','false')<>'true'
      `),
        ).length
      )
        throw badRequest('Use the exact current indexed render.');
      if (input.taskType === 'SEO_GENERATION') {
        for (const a of input.accounts) {
          if (
            !rows(
              await tx.execute(sql`select a.id from social_accounts a join channels c on c.id=a.channel_id and c.org_id=a.org_id
            where a.id=${a.accountId} and a.org_id=${ctx.orgId} and c.brand_id=${input.brandId} and a.platform::text=${a.platform}
            and a.active and a.deleted_at is null and c.deleted_at is null`),
            ).length
          )
            throw badRequest('Invalid creator account.');
        }
      }
    }
    if (
      input.projectId &&
      !rows(
        await tx.execute(sql`
      select id from creative_projects where org_id=${ctx.orgId} and id=${input.projectId}
      and brand_id=${input.brandId} and deleted_at is null and (stage in ('DRAFT','IN_PROGRESS') or ${input.taskType === 'SEO_GENERATION' && !!input.projectSeo})
    `),
      ).length
    )
      throw badRequest('Choose an active draft project belonging to the creator.');
    const { profile, creatorContext } = await agentCreatorContext(scoped, input.brandId, !!playground);
    let uploadRootId: string | null = null;
    const [runIdentity] = binding
      ? rows<{
          refs: string[];
          identitySource: { sourceBrandId: string; characterName: string; characterNotes: string } | null;
          styles: CreatorProductionDefaults['assets'] | null;
          fingerprints: Record<string, string> | null;
          policy: string | null;
          selectedVoice: unknown;
          engine: string | null;
          research: string | null;
          backlogBriefs: BacklogBrief[] | null;
          videoIndex: number | null;
        }>(
          await tx.execute(sql`
      select snapshot->'referenceFileIds' as refs,snapshot->'identitySource' as "identitySource",snapshot->'styleReferences' as styles,
        snapshot->'referenceFingerprints' as fingerprints,snapshot->'config'->>'identityPolicy' as policy,
        snapshot->'config'->'ttsAudio' as "selectedVoice",snapshot->'config'->>'workflow' as engine,
        snapshot->'config'->>'research' as research,snapshot->'backlogBriefs' as "backlogBriefs",(snapshot->>'videoIndex')::int as "videoIndex"
      from agent_runs where id=${binding.runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
    `),
        )
      : [];
    if (input.taskType === 'PRODUCTION_PLANNING' && input.referenceInputId) {
      const assigned =
        binding &&
        rows(
          await tx.execute(
            sql`select 1 from agent_runs r join telegram_workflow_inputs i on i.id=${input.referenceInputId} and i.org_id=r.org_id and i.owner_id=r.owner_id and i.brand_id=r.brand_id where r.id=${binding.runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and r.snapshot->>'telegramInputId'=i.id::text and i.source_file_id is not null and i.state in ('STARTING','STARTED')`,
          ),
        ).length;
      if (!assigned) throw forbidden('Reference input is not assigned to this run.');
    }
    if (runIdentity?.research === 'BACKLOG') {
      if (input.taskType === 'RESEARCH') throw conflict('Backlog does not authorize external research.');
      const brief = backlogBriefForIndex(runIdentity.backlogBriefs ?? undefined, runIdentity.videoIndex ?? 1);
      const { styleReferenceId, ...textBrief } = brief;
      Object.assign(creatorContext, {
        contentBacklog: {
          ...textBrief,
          optionalExactDialogue: backlogQuotedDialogue(brief.dialogueExplanation),
          ...(styleReferenceId && input.taskType === 'PRODUCTION_PLANNING'
            ? { styleReference: { fileId: styleReferenceId, role: 'STYLE_REFERENCE' } }
            : {}),
        },
        contentBacklogDirection: backlogDirection,
        ...(styleReferenceId
          ? {
              styleReferenceDirection:
                input.taskType === 'PRODUCTION_PLANNING'
                  ? styleReferenceDirection
                  : 'The backlog attachment is style-only. Use the planning task’s textual observations if provided; do not retrieve the raw attachment or adopt its person’s identity.',
            }
          : {}),
      });
      if (input.taskType === 'PRODUCTION_PLANNING') {
        if ((input.styleReferenceId ?? null) !== (styleReferenceId ?? null))
          throw conflict('Style reference must match the reserved backlog.');
        if (styleReferenceId) await readBacklogStyle(scoped, styleReferenceId, input.brandId);
      }
    }
    if (
      input.taskType === 'PRODUCTION_PLANNING' &&
      input.styleReferenceId &&
      runIdentity?.research !== 'BACKLOG'
    )
      throw forbidden('Style reference requires an assigned backlog run.');
    if (runIdentity) {
      if (
        runIdentity.identitySource &&
        runIdentity.identitySource.sourceBrandId !== creatorContext.identitySourceBrandId
      )
        throw conflict('Creator identity source changed. Start a new run.');
      Object.assign(creatorContext, {
        ...(runIdentity.identitySource
          ? {
              character_name: runIdentity.identitySource.characterName,
              character_notes: runIdentity.identitySource.characterNotes,
            }
          : {}),
        reference_file_ids: runIdentity.refs,
        identityPolicy: runIdentity.policy ?? 'AUTO',
        selectedStyleReferences: runIdentity.styles ?? [],
        selectedVoice: runIdentity.selectedVoice,
        selectedEngine: runIdentity.engine,
      });
    }
    const testContext = playground?.context;
    if (testContext) {
      if (testContext.sourceBrandId !== creatorContext.identitySourceBrandId)
        throw conflict('Creator identity source changed after preview.');
      Object.assign(creatorContext, {
        reference_file_ids: testContext.refs,
        identityPolicy: testContext.identityPolicy,
        selectedStyleReferences: testContext.styles,
        selectedVoice: testContext.selectedVoice ?? null,
        selectedEngine: testContext.engine ?? null,
      });
    }
    if (
      input.taskType === 'IMAGE_GENERATION' ||
      input.taskType === 'VIDEO_REVIEW' ||
      input.taskType === 'IMAGE_REVIEW'
    ) {
      const currentCanonical = profile?.reference_file_ids ?? [];
      const canonical = runIdentity?.refs ?? testContext?.refs ?? currentCanonical;
      if (canonical.some((id) => !currentCanonical.includes(id)))
        throw badRequest('A snapshotted canonical reference is no longer approved.');
      if (
        !canonical.length &&
        (runIdentity
          ? runIdentity.policy === 'PRESERVE'
          : testContext
            ? testContext.identityPolicy === 'PRESERVE'
            : !!(profile?.character_name || profile?.character_notes))
      )
        throw badRequest('Add approved canonical character reference images first.');
      if (canonical.some((id, i) => input.referenceFileIds[i] !== id))
        throw badRequest('Canonical creator references must appear first and in their approved order.');
      // Explicit workflow-selected style references remain scoped to this creator and
      // must still be approved and unchanged. They are never canonical identity.
      const selectedStyles =
        input.taskType === 'VIDEO_REVIEW' ? [] : (runIdentity?.styles ?? testContext?.styles ?? []);
      const approvedFingerprints = runIdentity?.fingerprints ?? testContext?.fingerprints;
      if (runIdentity?.fingerprints) {
        for (const id of canonical) {
          const expected = runIdentity.fingerprints[id];
          if (
            expected &&
            !(await matchesReferenceFingerprint(tx, ctx.orgId, id, expected)) &&
            !binding?.allowChangedReferences
          )
            throw conflict('Canonical creator reference content changed; review the creator profile.');
        }
      }
      const approvedStyleIds = new Set<string>();
      if (selectedStyles.length) {
        const [record] = rows<{ production_defaults: unknown }>(
          await tx.execute(sql`select production_defaults from ai_profiles
            where org_id=${ctx.orgId} and brand_id=${input.brandId}`),
        );
        const current = creatorProductionDefaultsSchema.parse(record?.production_defaults ?? {}).assets;
        for (const style of selectedStyles) {
          if (!input.referenceFileIds.includes(style.fileId)) continue;
          if (
            !['WARDROBE', 'LOCATION', 'PROP'].includes(style.role) ||
            !current.some(
              (asset) =>
                asset.fileId === style.fileId &&
                asset.role === style.role &&
                asset.instructions === style.instructions,
            ) ||
            (!binding?.allowChangedReferences &&
              (!approvedFingerprints?.[style.fileId] ||
                !(await matchesReferenceFingerprint(
                  tx,
                  ctx.orgId,
                  style.fileId,
                  approvedFingerprints[style.fileId]!,
                ))))
          )
            throw badRequest('A selected style reference changed or is no longer approved; start a new run.');
          approvedStyleIds.add(style.fileId);
        }
      }
      if (binding) {
        const [source] = rows<{ id: string; inputId: string; fingerprint: string }>(
          await tx.execute(
            sql`select i.source_image_id as id,i.id as "inputId",r.snapshot->'referenceFingerprints'->>i.source_image_id::text as fingerprint from agent_runs r join telegram_workflow_inputs i on i.id::text=r.snapshot->>'telegramInputId' and i.org_id=r.org_id and i.owner_id=r.owner_id and i.brand_id=r.brand_id where r.id=${binding.runId} and r.org_id=${ctx.orgId} and r.owner_id=${ctx.userId} and r.project_id is not distinct from ${input.projectId ?? null}::uuid and r.brand_id=${input.brandId} and i.state in ('STARTING','STARTED') and i.source_image_id is not null`,
          ),
        );
        if (source && input.referenceFileIds.includes(source.id)) {
          const unchanged =
            !!source.fingerprint &&
            (await matchesReferenceFingerprint(tx, ctx.orgId, source.id, source.fingerprint));
          if (
            !binding?.allowChangedReferences &&
            (!source.fingerprint ||
              (!unchanged &&
                !(await verifiedTelegramStyleFingerprint(tx, ctx.orgId, source.inputId, source.id))))
          )
            throw conflict('Telegram style reference changed; start a new run.');
          approvedStyleIds.add(source.id);
        }
      }
      // Explicit owner selection authorizes the extra scene references; all must be available.
      for (const id of input.referenceFileIds) {
        if (testContext && testContext.fingerprints[id] !== (await imageFingerprint(tx, ctx.orgId, id)))
          throw conflict('A preview reference changed. Preview the test again.');
        if (
          !rows(
            await tx.execute(sql`select id from file_instances where org_id=${ctx.orgId} and id=${id}
          and archived_at is null and availability='AVAILABLE' and file_type::text='IMAGE'`),
          ).length
        )
          throw badRequest('Reference image is unavailable.');
        if (
          (binding || playground) &&
          !canonical.includes(id) &&
          !approvedStyleIds.has(id) &&
          !(binding && input.projectId && (await isRunImage(scoped, binding.runId, input.projectId, id))) &&
          !(await isApprovedAgentAsset(scoped, input.brandId, id))
        )
          throw badRequest('Run reference is outside this creator and project.');
      }
      if (input.taskType === 'IMAGE_GENERATION') {
        const root = ctx.env.processEnv?.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID;
        if (!root || !/^[0-9a-f-]{36}$/i.test(root))
          throw badRequest('Configure the dedicated ChatGPT image upload root first.');
        uploadRootId = root;
      }
    }
    const [count] = rows<{ daily: number; active: number }>(
      await tx.execute(sql`
      select count(*) filter(where created_at>=date_trunc('day',now() at time zone 'America/Vancouver') at time zone 'America/Vancouver')::int as daily,
      count(*) filter(where state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')
      and not (state='QUEUED' and attempts=0 and coalesce(input->>'projectSeo','false')='true'))::int as active
      from agent_tasks where org_id=${ctx.orgId}
    `),
    );
    if ((count?.daily ?? 0) >= (await effectiveAgentResourceLimits(scoped)).tasks)
      throw conflict('Daily agent task safety limit reached.', undefined, 'AGENT_DAILY_LIMIT');
    const capacity = await workflowResourceSettings(scoped);
    if (
      !(input.taskType === 'SEO_GENERATION' && input.projectSeo) &&
      (capacity.paused || (count?.active ?? 0) >= capacity.mcpConcurrency)
    )
      throw conflict('Active agent task capacity is temporarily full.', undefined, 'AGENT_ACTIVE_CAPACITY');
    await spendAgentReservation(scoped, binding?.runId, {
      tasks: 1,
      images: input.taskType === 'IMAGE_GENERATION' ? 1 : 0,
      credits: input.taskType === 'RESEARCH' ? input.reservedCredits : 0,
    });
    const [inserted] = rows<{ id: string }>(
      await tx.execute(sql`
      insert into agent_tasks(id,org_id,owner_id,subscription_id,credential_hash,principal,brand_id,project_id,task_type,input,creator_context,upload_root_id,upload_request_id,agent_run_id,stage_key)
      values(${requestId},${ctx.orgId},${ctx.userId},${subscriptionId},${sub.credential_hash},${sub.principal},
        ${input.brandId},${input.projectId},${input.taskType},${JSON.stringify(input)}::jsonb,${JSON.stringify(creatorContext)}::jsonb,${uploadRootId},
        ${input.taskType === 'IMAGE_GENERATION' ? randomUUID() : null},${binding?.runId ?? null},${binding?.stageKey ?? null})
      on conflict do nothing returning id
    `),
    );
    if (!inserted) throw conflict('Task request ID is already used.');
    return { requestId: inserted.id };
  });
}

export async function withAgentTask<T>(
  auth: AgentAuth,
  principal: string,
  requestId: string,
  fn: (db: Executor, task: AgentTask) => Promise<T>,
  options: { allowInactiveRun?: boolean } = {},
) {
  return auth.ctx.db.transaction(async (tx) => {
    await checkAgentConnection(tx, auth);
    const [task] = rows<AgentTask>(
      await tx.execute(sql`
      select t.id,t.task_type,t.input,t.state,t.claim_hash,t.lease_until,t.deadline_at,t.upload_request_id,
        t.result,t.project_id,t.brand_id,t.creator_context,t.upload_root_id,t.frames_retrieved,t.claimed_at,t.retrieved_image_ids,t.reviewed_image_fingerprint,r.state as run_state,exists(select 1 from workflow_playground_runs p where p.task_id=t.id) as playground
      from agent_tasks t join mcp_agent_subscriptions s on s.id=t.subscription_id
      left join agent_runs r on r.id=t.agent_run_id
      where t.id=${requestId} and t.org_id=${auth.ctx.orgId} and t.owner_id=${auth.ctx.userId}
        and t.credential_hash=${auth.hash} and t.principal=${principal} and s.revoked_at is null
      for update of t
    `),
    );
    if (!task) throw notFound('Agent task');
    if (
      !options.allowInactiveRun &&
      task.run_state &&
      !['ACTIVE', 'PAUSED'].includes(task.run_state) &&
      task.state !== 'COMPLETED'
    )
      throw conflict('Assigned run is no longer active.');
    return fn(tx, task);
  });
}
export function assertAgentClaim(task: AgentTask, token: string) {
  if (task.claim_hash !== hash(token)) throw forbidden('Task claim does not match.');
  if (
    !['CLAIMED', 'RUNNING'].includes(task.state) ||
    !task.lease_until ||
    new Date(task.lease_until).getTime() <= Date.now() ||
    new Date(task.deadline_at).getTime() <= Date.now()
  )
    throw conflict('Task claim is no longer active.');
}
export async function claimAgentTask(auth: AgentAuth, principal: string, requestId: string, token: string) {
  return withAgentTask(auth, principal, requestId, async (db, task) => {
    if (task.claim_hash === hash(token) && ['CLAIMED', 'RUNNING'].includes(task.state)) {
      assertAgentClaim(task, token);
      return { requestId, claimed: true };
    }
    if (
      !['DISPATCHED', 'DELIVERED'].includes(task.state) ||
      task.claim_hash ||
      new Date(task.deadline_at).getTime() <= Date.now()
    )
      return { requestId, claimed: false, state: task.state };
    await db.execute(sql`
      update agent_tasks set state='CLAIMED',claim_hash=${hash(token)},claimed_at=now(),
        progress=case when input->>'projectSeo'='true' then 'ChatGPT claimed analysis request' else progress end,
        lease_until=case when task_type='SEO_GENERATION' and input->>'projectSeo'='true'
          then deadline_at else least(deadline_at,now()+interval '15 minutes') end where id=${requestId}
    `);
    return { requestId, claimed: true };
  });
}
export async function getAgentTask(auth: AgentAuth, principal: string, requestId: string, token: string) {
  return withAgentTask(auth, principal, requestId, async (_db, task) => {
    assertAgentClaim(task, token);
    return {
      requestId,
      input: task.input,
      uploadRequestId: task.upload_request_id,
      creatorContext: task.creator_context,
      uploadRootId: task.upload_root_id,
      deadlineAt: task.deadline_at,
      leaseUntil: task.lease_until,
      schemaVersion: agentTaskSchemaVersion(task.task_type),
      resultSchema: agentResultSchema(
        task.task_type,
        task.input.taskType === 'PRODUCTION_PLANNING' &&
          !!(task.input.styleReferenceId || task.input.referenceInputId),
        task.input.taskType === 'PRODUCTION_PLANNING' && !!task.input.referenceInputId,
      ),
    };
  });
}
export async function progressAgentTask(
  auth: AgentAuth,
  principal: string,
  requestId: string,
  token: string,
  detail?: string,
) {
  return withAgentTask(auth, principal, requestId, async (db, task) => {
    assertAgentClaim(task, token);
    await db.execute(sql`
      update agent_tasks set state='RUNNING',progress=coalesce(${detail ?? null},progress),
        lease_until=case when task_type='SEO_GENERATION' and input->>'projectSeo'='true'
          then deadline_at else least(deadline_at,now()+interval '15 minutes') end where id=${requestId}
    `);
    return { requestId, state: 'RUNNING' };
  });
}
export async function finishAgentTask(
  auth: AgentAuth,
  principal: string,
  requestId: string,
  token: string,
  raw: unknown,
) {
  return withAgentTask(auth, principal, requestId, async (db, task) => {
    let result: AgentTaskResult;
    try {
      result = validateAgentResult(task.input, raw);
    } catch (error) {
      // Do not echo result values, tokens or arbitrary exception messages.
      const details =
        error instanceof z.ZodError
          ? error.issues.map((issue) => ({
              path: ['result', ...issue.path].join('.'),
              message: issue.message,
            }))
          : [
              {
                path: 'result',
                message:
                  error instanceof Error && /^agent_[a-z_]+$/.test(error.message)
                    ? error.message
                    : 'Result does not match assigned input.',
              },
            ];
      throw badRequest('Result does not match the assigned task schema.', details, 'VALIDATION_ERROR');
    }
    if (task.state === 'COMPLETED' && task.claim_hash === hash(token)) {
      if (
        rows(
          await db.execute(
            sql`select id from agent_tasks where id=${requestId} and result=${JSON.stringify(result)}::jsonb`,
          ),
        ).length
      )
        return { requestId, state: 'COMPLETED' };
      throw conflict('Completed task has a different result.');
    }
    assertAgentClaim(task, token);
    if (result.taskType === 'PRODUCTION_PLANNING') {
      if (
        task.input.taskType === 'PRODUCTION_PLANNING' &&
        task.input.referenceInputId &&
        !task.frames_retrieved
      )
        throw conflict('Retrieve assigned source contact sheets before completing planning.');

      if (
        task.input.taskType === 'PRODUCTION_PLANNING' &&
        task.input.styleReferenceId &&
        !task.retrieved_image_ids.includes(task.input.styleReferenceId)
      )
        throw conflict('Inspect the assigned style reference before completing planning.');
      const [timing] = rows<{ workflow: string; duration: number; segment: number | null }>(
        await db.execute(sql`select a.snapshot->'config'->>'workflow' as workflow,
          (a.snapshot->'config'->>'durationSec')::double precision as duration,
          (a.snapshot->'config'->>'h3SegmentSeconds')::int as segment
          from agent_runs a join agent_tasks t on t.agent_run_id=a.id and t.org_id=a.org_id
          where t.id=${requestId} and a.org_id=${auth.ctx.orgId}`),
      );
      if (timing?.workflow === 'H3_SHORT' && timing.segment !== null) {
        if (task.input.taskType === 'PRODUCTION_PLANNING' && task.input.referenceInputId) {
          if (!validReferenceSegmentDurations(timing.duration, timing.segment, result.segments))
            throw badRequest(
              'Reference cuts must preserve total duration and respect the workflow segment maximum.',
            );
        } else {
          const expected = h3SegmentDurations(timing.duration, timing.segment);
          if (
            result.segments.length !== expected.length ||
            result.segments.some((s, i) => Math.abs(s.durationSec - expected[i]!) > 1e-6)
          )
            throw badRequest('Use the exact workflow segment timing: ' + expected.join(' + ') + ' seconds.');
        }
      }
    }
    if (
      result.taskType === 'RESEARCH' &&
      (!task.claimed_at ||
        result.creditEvidence.charges.some(
          (c) =>
            Date.parse(c.chargedAt) < new Date(task.claimed_at!).getTime() - 60000 ||
            Date.parse(c.chargedAt) > Date.now() + 60000,
        ))
    )
      throw conflict('Reported vidIQ charges are outside the assigned execution window.');
    if (task.input.taskType === 'IMAGE_REVIEW' && result.taskType === 'IMAGE_REVIEW') {
      const expected = [task.input.fileId, ...task.input.referenceFileIds];
      if (
        expected.some((id) => !task.retrieved_image_ids.includes(id)) ||
        task.reviewed_image_fingerprint !== (await imageFingerprint(db, auth.ctx.orgId, task.input.fileId))
      )
        throw conflict('Retrieve every assigned image; reviewed candidate must remain unchanged.');
    }
    if (task.input.taskType === 'SEO_GENERATION' && task.input.frameSeconds?.length && !task.frames_retrieved)
      throw conflict('Retrieve assigned video frames before generating SEO drafts.');
    if (task.input.taskType === 'SEO_GENERATION' && task.input.preparedEvidence) {
      const evidence = task.creator_context.seoEvidence as { fingerprint?: string } | undefined;
      if (
        !evidence?.fingerprint ||
        evidence.fingerprint !== (await seoFileFingerprint(db, auth.ctx.orgId, task.input.fileId))
      )
        throw conflict('SEO evidence no longer matches the assigned video.');
    }
    if (
      task.input.taskType === 'SEO_GENERATION' &&
      task.input.projectSeo &&
      result.taskType === 'SEO_GENERATION'
    ) {
      const accounts = await projectSeoAccounts(db, auth.ctx.orgId, task.brand_id);
      if (!sameSeoAccounts(accounts, task.input.accounts))
        throw conflict('Creator accounts changed; regenerate SEO.');
      const saveStarted = Date.now();
      const itemId = await ensureProjectSeoItem(
        db,
        auth.ctx.orgId,
        task.input.projectId,
        task.brand_id,
        task.input.fileId,
      );
      const summary = await applySeoDrafts(db, auth.ctx.orgId, itemId, accounts, result);
      await db.execute(
        sql`update agent_tasks set creator_context=creator_context||${JSON.stringify({ seoDraftSummary: summary, seoDraftSaveMs: Date.now() - saveStarted })}::jsonb,progress=${'SEO saved to ' + summary.saved + ' unsent drafts; ' + summary.protectedDrafts + ' protected drafts skipped.'} where id=${requestId}`,
      );
    }
    if (result.taskType === 'VIDEO_REVIEW' && !task.frames_retrieved)
      throw conflict('Retrieve assigned render frames before reporting review.');
    if (
      result.taskType === 'VIDEO_REVIEW' &&
      task.input.taskType === 'VIDEO_REVIEW' &&
      task.input.referenceFileIds.some((id) => !task.retrieved_image_ids.includes(id)) &&
      rows(
        await db.execute(sql`select r.id from agent_runs r join agent_tasks t on t.agent_run_id=r.id and t.org_id=r.org_id
        where t.id=${requestId} and r.org_id=${auth.ctx.orgId} and r.snapshot->>'telegramInputId' is not null`),
      ).length
    )
      throw conflict(
        'Retrieve every assigned creator and source comparison image before reference video review.',
      );
    if (task.input.taskType === 'IMAGE_GENERATION' && task.input.videoEvidence && !task.frames_retrieved)
      throw conflict('Retrieve the assigned finished-video frames before completing thumbnail generation.');
    if (result.taskType === 'IMAGE_GENERATION') {
      if (
        task.input.taskType === 'IMAGE_GENERATION' &&
        (task.run_state ||
          task.playground ||
          rows(
            await db.execute(
              sql`select id from ugc_asset_jobs where task_id=${requestId} and org_id=${auth.ctx.orgId}`,
            ),
          ).length > 0) &&
        task.input.referenceFileIds.some((id) => !task.retrieved_image_ids.includes(id))
      )
        throw conflict('Retrieve the assigned reference images before completing generation.');
      if (result.uploadRequestId !== task.upload_request_id)
        throw badRequest('Use the task-bound upload session.');
      // The existing binary importer validates the bytes, MIME, exact length, SHA-256
      // and creator/project mapping before it records COMPLETE. A guessed library ID cannot pass.
      const [proof] = rows<{ file_id: string; size: number }>(
        await db.execute(sql`
        select f.id as file_id,f.size::float8 as size
        from ai_gateway_requests q join file_instances f on f.id=${result.fileId} and f.org_id=q.org_id
        where q.id=${result.uploadRequestId} and q.org_id=${auth.ctx.orgId}
          and q.mode='hosted' and q.credential_hash=${auth.hash}
          and q.operation='media.prepareImageUpload' and q.status='COMPLETED' and q.policy_authorized
          and q.result->>'uploadState'='COMPLETE' and q.result->'output'->>'fileId'=f.id::text
          and q.input->>'brandId'=${task.brand_id} and q.input->>'projectId'=${task.project_id}
          and q.input->>'rootId'=${task.upload_root_id}
          and q.result->'output'->>'brandId'=${task.brand_id} and q.result->'output'->>'projectId'=${task.project_id}
          and q.result->'output'->>'sha256'=q.input->>'sha256'
          and f.archived_at is null and f.availability='AVAILABLE' and f.file_type::text='IMAGE'
          and f.size>0 and f.size::text=q.input->>'size'
      `),
      );
      if (!proof) throw conflict('Task image is not a verified completed upload.');
    }
    await db.execute(sql`
      update agent_tasks set state='COMPLETED',result=${JSON.stringify(result)}::jsonb,
        completed_at=now(),terminal_at=now(),lease_until=null where id=${requestId}
    `);
    await capabilityEvidence(db, requestId, task.task_type, 'VERIFIED');
    return { requestId, state: 'COMPLETED' };
  });
}
export async function failAgentTask(
  auth: AgentAuth,
  principal: string,
  requestId: string,
  token: string,
  code: string,
  detail: string,
  previewFileId?: string | null,
) {
  return withAgentTask(
    auth,
    principal,
    requestId,
    async (db, task) => {
      assertAgentClaim(task, token);
      if (previewFileId) {
        if (task.task_type !== 'IMAGE_GENERATION' || !task.upload_request_id)
          throw badRequest('Preview images are only supported for image-generation tasks.');
        const [proof] = rows<{ file_id: string }>(
          await db.execute(sql`
            select f.id as file_id
            from ai_gateway_requests q
            join file_instances f on f.id=${previewFileId} and f.org_id=q.org_id
            where q.id=${task.upload_request_id} and q.org_id=${auth.ctx.orgId}
              and q.mode='hosted' and q.credential_hash=${auth.hash}
              and q.operation='media.prepareImageUpload' and q.status='COMPLETED' and q.policy_authorized
              and q.result->>'uploadState'='COMPLETE'
              and q.result->'output'->>'fileId'=f.id::text
              and q.input->>'brandId'=${task.brand_id}
              and q.input->>'projectId'=${task.project_id}
              and q.input->>'rootId'=${task.upload_root_id}
              and f.archived_at is null and f.availability='AVAILABLE'
              and f.file_type::text='IMAGE' and f.size>0
          `),
        );
        if (!proof) throw conflict('Preview image is not a verified task upload.');
      }
      const failureResult =
        previewFileId && task.task_type === 'IMAGE_GENERATION'
          ? JSON.stringify({
              taskType: 'IMAGE_GENERATION',
              previewFileId,
              evidence: detail,
              failureCode: code,
            })
          : null;
      await db.execute(sql`
        update agent_tasks set state='FAILED',error_code=${code},progress=${detail},
          result=${failureResult}::jsonb,terminal_at=now(),lease_until=null where id=${requestId}
      `);
      if (code === 'CAPABILITY_UNAVAILABLE')
        await capabilityEvidence(db, requestId, task.task_type, 'UNAVAILABLE');
      return { requestId, state: 'FAILED' };
    },
    { allowInactiveRun: true },
  );
}

type Delivery = {
  id: string;
  subscription_id: string;
  task_type: AgentTaskInput['taskType'];
  created_at: Date;
  attempts: number;
  callback_enc: string;
  secret_enc: string;
};
export async function dispatchMcpAgentTasks(db: Db, key: Buffer, fallbackCapacity = 2) {
  // Inactive credentials invalidate the production subscription and all nonterminal work.
  await db.execute(sql`
    update mcp_agent_subscriptions s set revoked_at=now(),callback_enc=null,secret_enc=null
    where revoked_at is null and not exists (
      select 1 from ai_gateway_connections g
      join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
      join users u on u.id=m.user_id
      where g.org_id=s.org_id and g.enabled and g.mode='hosted' and g.hosted_hash=s.credential_hash
      and g.hosted_owner=s.owner_id and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes)
      and ${AGENT_EXECUTE}=any(g.hosted_scopes) and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE')
  `);
  await db.execute(sql`update mcp_agent_subscriptions set callback_enc=null,secret_enc=null
    where expires_at<=now() and secret_enc is not null`);
  await db.execute(sql`
    update agent_tasks t set state=case when s.revoked_at is not null then 'BLOCKED' else 'TIMED_OUT' end,
      error_code=case when s.revoked_at is not null then 'subscription_revoked' else 'task_timeout' end,
      progress=case when s.revoked_at is null and t.task_type='SEO_GENERATION' and t.input->>'projectSeo'='true'
        then 'ChatGPT did not complete SEO analysis before its deadline. Retry SEO to reuse the verified video frames; existing unsent drafts are protected.'
        else t.progress end,
      terminal_at=now(),lease_until=null
    from mcp_agent_subscriptions s where s.id=t.subscription_id
    and t.state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')
    and (s.revoked_at is not null or (t.deadline_at<=now() and not (t.state='QUEUED' and t.attempts=0 and coalesce(t.input->>'projectSeo','false')='true' or t.state='QUEUED' and t.attempts=0 and exists(select 1 from agent_runs r where r.id=t.agent_run_id and r.state='PAUSED') or t.state='QUEUED' and t.attempts=0 and exists(select 1 from workflow_resource_settings q where q.org_id=t.org_id and q.paused)))
      or (t.state in ('QUEUED','DISPATCHED') and s.expires_at<=now())
      or (t.state in ('CLAIMED','RUNNING') and t.lease_until<=now()))
  `);
  // Expired claims are terminal. Never automatically redo creative work whose outcome is uncertain.
  await db.execute(sql`
    update agent_tasks set state='FAILED',error_code='delivery_attempts_exhausted',terminal_at=now()
    where state in ('QUEUED','DISPATCHED') and attempts>=4 and next_attempt_at<=now()
  `);
  const eligible = sql`from agent_tasks t
      join mcp_agent_subscriptions s on s.id=t.subscription_id
      join ai_gateway_connections g on g.org_id=t.org_id
      join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
      join users u on u.id=m.user_id
      where t.state in ('QUEUED','DISPATCHED') and t.claim_hash is null
      and (t.task_type = 'RESEARCH' or not g.agy_primary)
      and (t.agent_run_id is null or exists(select 1 from agent_runs r where r.id=t.agent_run_id and r.state='ACTIVE' and g.agent_exclusive))
      and not exists(select 1 from workflow_resource_settings q where q.org_id=t.org_id and q.paused)
      and (not exists(select 1 from workflow_playground_runs p where p.task_id=t.id) or g.agent_exclusive)
      and (t.task_type<>'SEO_GENERATION' or coalesce(t.input->>'preparedEvidence','false')<>'true' or t.creator_context ? 'seoEvidence')
      and t.next_attempt_at<=now() and (t.deadline_at>now() or (t.state='QUEUED' and t.attempts=0 and coalesce(t.input->>'projectSeo','false')='true')) and t.attempts<4
      and (not (t.state='QUEUED' and t.attempts=0 and coalesce(t.input->>'projectSeo','false')='true')
        or (select count(*) from agent_tasks a where a.org_id=t.org_id
          and a.state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')
          and not (a.state='QUEUED' and a.attempts=0 and coalesce(a.input->>'projectSeo','false')='true'))
        < coalesce((select q.mcp_concurrency from workflow_resource_settings q where q.org_id=t.org_id),${fallbackCapacity}))
      and s.revoked_at is null and s.expires_at>now() and s.callback_enc is not null and s.secret_enc is not null
      and g.enabled and g.mode='hosted' and g.hosted_hash=t.credential_hash and g.hosted_owner=t.owner_id
      and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes) and ${AGENT_EXECUTE}=any(g.hosted_scopes)
      and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'
`;
  // Serialize capacity decisions with createAgentTask and other dispatchers.
  const delivery = await db.transaction(async (tx) => {
    const [org] = rows<{ id: string }>(
      await tx.execute(sql`
      select o.id from organizations o where exists(select 1 ${eligible} and t.org_id=o.id)
      order by o.id limit 1 for update of o skip locked
    `),
    );
    if (!org) return undefined;
    const [claimed] = rows<Delivery>(
      await tx.execute(sql`
      with next as (
        select t.id,s.callback_enc,s.secret_enc ${eligible} and t.org_id=${org.id}
        order by t.next_attempt_at,t.id limit 1 for update of t skip locked
      )
      update agent_tasks t set state='DISPATCHED',dispatched_at=now(),attempts=attempts+1,
        progress=case when t.input->>'projectSeo'='true' then 'Sending analysis request to ChatGPT' else t.progress end,
        deadline_at=case when t.state='QUEUED' and t.attempts=0 and coalesce(t.input->>'projectSeo','false')='true'
          then now()+interval '30 minutes' else t.deadline_at end,
        next_attempt_at=now()+interval '2 minutes' from next where next.id=t.id
      returning t.id,t.subscription_id,t.task_type,t.created_at,t.attempts,next.callback_enc,next.secret_enc
    `),
    );
    return claimed;
  });
  if (!delivery) return { dispatched: false };
  let ok = false,
    retry = false,
    error = 'callback_http_error';
  try {
    const response = await sendMcpWebhook(
      decrypt(delivery.callback_enc, key),
      delivery.subscription_id,
      decrypt(delivery.secret_enc, key),
      delivery.id,
      agentEventPayload(delivery.id, delivery.task_type, new Date(delivery.created_at)),
    );
    ok = response.status >= 200 && response.status < 300;
    retry = response.status === 429 || response.status >= 500;
  } catch {
    error = 'callback_transport_error';
    retry = true;
  }
  await db.execute(sql`
    update agent_tasks set delivered_at=case when ${ok} then now() else delivered_at end,
      progress=case when state='DISPATCHED' and input->>'projectSeo'='true' then case when ${ok} then 'ChatGPT event delivered; waiting for executor claim' else 'ChatGPT event delivery failed' end else progress end,
      state=case when state<>'DISPATCHED' then state when ${ok} then 'DELIVERED'
        when ${!retry || delivery.attempts >= 4} then 'FAILED' else state end,
      error_code=case when state<>'DISPATCHED' then error_code when ${ok} then null else ${error} end,
      terminal_at=case when state='DISPATCHED' and ${!ok && (!retry || delivery.attempts >= 4)} then now() else terminal_at end,
      next_attempt_at=now()+(${delivery.attempts}*interval '30 seconds')
    where id=${delivery.id} and attempts=${delivery.attempts}
  `);
  return { dispatched: true };
}
