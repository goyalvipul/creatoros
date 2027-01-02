import {
  nextSceneDecision,
  failedSceneCorrection,
  displacedSceneCorrection,
  sceneReviewBlockIndex,
  sceneReviewStagePattern,
  type SceneDecision,
} from './agent-scene-decision';
import {
  telegramScenePoseDirection,
  telegramH3ImageIds,
  telegramH3Prompt,
  creatorAppearanceContract,
  telegramQAReferenceIds,
  telegramQAFrameSeconds,
} from './h3-reference-policy';
import { applySeoDrafts, seoEvidenceInstructions } from './project-seo-data';
import { canRerunFromStart } from './workflow-rerun-policy';
import { sourceManifestSchema } from './telegram-reference';
import { canvasDirection, resolveVideoCanvas } from './resolution-policy';
import {
  assignCorrectionCandidate,
  correctionDirection,
  correctionPredecessor,
  correctionReferences,
} from './scene-image-correction';
import { h3ExpressionTiming, h3TelegramMotionId } from './telegram-face-anonymization';
import { defaultSourceAudioFileId } from './telegram-source-audio';
import { verifyReferenceImage } from './reference-image';
import { effectiveCreatorProduction, resolveCreatorProduction } from './creator-identity';
import type { CreatorProductionDefaults } from './creator-production-defaults';
import { styleReferenceDirection } from './backlog-style-reference';
import { randomUUID } from 'node:crypto';
import { sql, type Db } from '@creatoros/db';
import {
  agentConfigSchema,
  h3SegmentDurations,
  assertH3SegmentDurations,
  referenceH3RunBudget,
  assertSourceReferenceTiming,
  scheduleDue,
  agentRunSlot,
  workflowIdentityReferences,
  plannedResources,
  taskInstructions,
  workflowStages,
  readyParallelStages,
  evaluateWorkflowCondition,
  mappedWorkflowInputs,
  type WorkflowStage,
  type AgentConfig,
} from './agent-studio-contract';
import {
  agentTaskInput,
  agentTaskResult,
  imageReviewAccepted,
  sourceSceneReviewAccepted,
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  type AgentTaskInput,
  type AgentTaskResult,
} from './agent-task-contract';
import { createAgentTask } from './mcp-agent-tasks';
import {
  dagReady,
  dagJoinAccepted,
  evaluateDag,
  resolveDagMappings,
  type DagNode,
  type DagOutcome,
} from './workflow-dag-contract';
import { runDuePlayground } from './workflow-playground';
import { nativeWorkflowResult, runDueWorkflowNativeJobs } from './workflow-native-jobs';
import { queueQwenPreset, verifyQwenPreset } from './qwen';
import { queueVoiceStudio, verifyVoiceStudioSelection, voiceStudioWorkers } from './voicestudio';
import {
  selectWorkflowWorker,
  workflowWorkerReachable,
  workflowWorkerCompatible,
  workflowResourceSettings,
  listWorkflowWorkers,
  workflowWorkerPriority,
} from './workflow-resource-manager';
import {
  approvedAgentAssets,
  imageFingerprint,
  reviewedSceneUploadUnchanged,
  verifiedTelegramStyleFingerprint,
  referenceFingerprint,
  matchesReferenceFingerprint,
  isApprovedAgentAsset,
  isRunImage,
  missingAgentCapabilities,
  effectiveAgentResourceLimits,
  resourceHeadroom,
  reserveAgentRun,
  reserveOwnerRetry,
  renewAgentReservation,
  releaseAgentReservation,
  spendAgentReservation,
} from './agent-p0';
import { notify } from './notifications';
import { resolveAgentContext, verifiedAnalytics, persistAnalyticsLearning } from './agent-p1';
import { createDraftProject } from './projects';
import {
  selectBacklogBriefs,
  reserveBacklogBriefs,
  attachBacklogProject,
  completeBacklogBrief,
  backlogBriefForIndex,
  backlogPrompt,
  backlogDirection,
  type BacklogBrief,
} from './content-backlog';
import { productionPlanInputSchema, submitProductionPlan, recoverProductionPlan } from './production-plan';
import { inspectSavedH3ShotForRecovery } from './h3';
import { generateLtx, ltxApiWorkflow, readWorkerQueue, listWorkerLoras } from './comfy';
import { runEvent, runPrefs, controlProductionRun, setAutomatedProjectStage } from './production-run';
import {
  productionReadiness,
  submitChatGPTQualityReport,
  finalizeChatGPTProduction,
} from './production-external';
import { readSocialCover, saveSocialCoverBytes, socialCoverLimit } from './social-cover';
import { openAgentFile } from './agent-file';
import {
  extractReferenceAudio,
  verifyReferenceAudio,
  listReferenceSources,
} from './workflow-reference-media';
import { audit } from './audit';
import { AppError, badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';
import { redactSecrets } from '@creatoros/domain';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;
type Definition = {
  id: string;
  org_id: string;
  owner_id: string;
  brand_id: string;
  name: string;
  enabled: boolean;
  revision: number;
  config: AgentConfig;
};
type Snapshot = {
  config: AgentConfig;
  backlogBriefs?: BacklogBrief[];
  referenceFileIds: string[];
  referenceFingerprints?: Record<string, string>;
  styleReferences?: CreatorProductionDefaults['assets'];
  identitySource?: { sourceBrandId: string; characterName: string; characterNotes: string };
  videoIndex?: number;
  skippedStages?: string[];
  preparedAudio?: { videoIndex: number; audioFileId: string; durationSec?: number };
  preparedReference?: { videoIndex: number; videoId: string; fileId: string };
  trigger?: { runId: string; state: string; detail: string | null };
  rerunOf?: string;
  sceneDecisions?: Record<string, SceneDecision>;
  supersededSceneTaskIds?: string[];
  h3RecoveredJobId?: string;
  ownerDisposition?: {
    status: 'IMPERFECT' | 'ACCEPTED_FOR_PUBLISHING';
    jobId: string;
    fileId: string;
    acceptedBy: string;
    acceptedAt: string;
    seoSkipped: boolean;
    publicationCreated: false;
  };
  telegramInputId?: string;
  telegramSource?: {
    duration: number;
    width?: number;
    height?: number;
    frameCount: number;
    candidateCuts: number[];
    cutEvidence?: import('./telegram-reference').SourceManifest['cutEvidence'];
    sourceFileId: string;
    sourceImageId: string;
    sourceAudioFileId?: string;
    anonymizedMotion?: NonNullable<import('./telegram-reference').SourceManifest['anonymizedMotion']>;
  };
  dependencyWait?: { stage: string; reason: string; since: number };
};
type Run = {
  id: string;
  agent_id: string;
  org_id: string;
  owner_id: string;
  brand_id: string;
  slot: string;
  revision: number;
  snapshot: Snapshot;
  state: string;
  detail?: string | null;
  stage: number;
  project_id: string | null;
  production_run_id: string | null;
  plan_id: string | null;
  job_id: string | null;
  file_id: string | null;
  dagNode?: DagNode;
  dagOutcomes?: Record<string, DagOutcome>;
};
type TaskRow = {
  id: string;
  state: string;
  result: unknown;
  error_code: string | null;
  reviewed_image_fingerprint: string | null;
};
type PreparedAssets = { sceneFiles: string[][]; primary: string; all: string[] };
const active = ['QUEUED', 'DISPATCHED', 'DELIVERED', 'CLAIMED', 'RUNNING'];
const isVideo = (c: AgentConfig) => c.workflow === 'H3_SHORT' || c.workflow === 'LTX_SHORT';
function ownerCtx(db: Db, env: ServiceEnv, r: { org_id: string; owner_id: string }): Ctx {
  return { db, env, orgId: r.org_id, userId: r.owner_id, actor: { type: 'system' }, now: () => new Date() };
}
async function localClock(ctx: Ctx) {
  const [clock] = rows<{ day: string; time: string; weekday: number }>(
    await ctx.db.execute(
      sql`select to_char(now() at time zone 'America/Vancouver','YYYY-MM-DD') as day,to_char(now() at time zone 'America/Vancouver','HH24:MI') as time,extract(isodow from now() at time zone 'America/Vancouver')::int as weekday`,
    ),
  );
  return clock!;
}
async function lockOrg(ctx: Ctx) {
  await ctx.db.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
}
async function isolated(ctx: Ctx, subscriptionId: string) {
  const [s] = rows<{ ok: boolean }>(
    await ctx.db.execute(sql`
 select true as ok from mcp_agent_subscriptions s join ai_gateway_connections g on g.org_id=s.org_id
 join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
 join users u on u.id=m.user_id
 where s.id=${subscriptionId} and s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null
 and s.expires_at>now() and s.callback_enc is not null and g.enabled and g.mode='hosted' and g.agent_exclusive
 and g.hosted_hash=s.credential_hash and g.hosted_owner=s.owner_id
 and ${AGENT_EXECUTE}=any(g.hosted_scopes) and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes)
 and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'
 `),
  );
  return !!s?.ok;
}
/** Resolve once per new run; never alter an existing run or task binding. */
async function currentProductionSubscription(ctx: Ctx): Promise<string> {
  const subscriptions = rows<{ id: string }>(
    await ctx.db.execute(sql`
    select s.id from mcp_agent_subscriptions s
    join ai_gateway_connections g on g.org_id=s.org_id
    join organization_memberships m on m.org_id=g.org_id and m.user_id=g.hosted_owner
    join users u on u.id=m.user_id
    where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null
      and s.expires_at>now() and s.callback_enc is not null and s.secret_enc is not null
      and g.enabled and g.mode='hosted' and g.agent_exclusive
      and g.hosted_hash=s.credential_hash and g.hosted_owner=s.owner_id
      and ${AGENT_EXECUTE}=any(g.hosted_scopes) and ${AGENT_SUBSCRIBE}=any(g.hosted_scopes)
      and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'
    order by s.id limit 2
  `),
  );
  if (subscriptions.length === 0)
    throw conflict('No active production subscription. Check the shared connection and native renewal.');
  if (subscriptions.length !== 1)
    throw conflict(
      'Multiple active production subscriptions. Resolve the shared connection before starting.',
    );
  return subscriptions[0]!.id;
}
const podcastSceneDirection =
  'Mandatory podcast framing: one vertical seated medium close-up (mid torso to head), three-quarter angle facing an unseen conversation partner across a visible boom-mounted microphone. Keep mouth and face unobstructed. Use approved wardrobe, warm podcast studio location and microphone references only for their assigned style roles. Preserve canonical face, hair and tattoos. No tight face crop, straight-on passport portrait, collage, captions, logos or social UI. Generate a new coherent still suitable as the sole LTX starting frame.';
function ltxSceneBrief(c: AgentConfig) {
  return ltxSceneDirection + (c.ltx?.scenePreset === 'PODCAST' ? '\n\n' + podcastSceneDirection : '');
}
const ltxSceneDirection =
  'LTX accepts exactly one starting still per render. Compose one coherent scene with the creator identity, selected wardrobe, environment, lighting and props. Never create a collage, contact sheet or multiple panels. Use that one scene for every planned segment of this render.';

function sceneDetails(
  segment: Extract<AgentTaskResult, { taskType: 'PRODUCTION_PLANNING' }>['segments'][number],
  index: number,
) {
  const fields = [
    segment.sourceStartSec !== undefined && segment.sourceEndSec !== undefined
      ? 'Source evidence: ' + segment.sourceStartSec + '–' + segment.sourceEndSec + ' seconds'
      : '',
    segment.action ? 'Action: ' + segment.action : '',
    segment.facialExpression ? 'Facial expression: ' + segment.facialExpression : '',
    segment.startingPose ? 'Starting pose: ' + segment.startingPose : '',
    segment.endingPose ? 'Ending pose: ' + segment.endingPose : '',
    segment.camera ? 'Camera: ' + segment.camera : '',
    segment.wardrobe ? 'Wardrobe: ' + segment.wardrobe : '',
    segment.environment ? 'Environment: ' + segment.environment : '',
    segment.qualityCriteria?.length ? 'Quality checks: ' + segment.qualityCriteria.join('; ') : '',
  ].filter(Boolean);
  return 'Scene ' + (index + 1) + ': ' + segment.prompt + (fields.length ? '\n' + fields.join('\n') : '');
}
function productionPlanEvidence(plan: Extract<AgentTaskResult, { taskType: 'PRODUCTION_PLANNING' }>) {
  return JSON.stringify({
    title: plan.title,
    brief: plan.brief,
    imagePrompt: plan.imagePrompt,
    masterPrompt: plan.masterPrompt,
    segments: plan.segments.map((segment, index) => ({
      ...segment,
      sceneInstructions: sceneDetails(segment, index),
    })),
  });
}

function sceneReferenceIds(r: Run) {
  return [
    ...new Set([
      ...r.snapshot.referenceFileIds,
      ...(r.snapshot.styleReferences ?? []).map((a) => a.fileId),
      ...(r.snapshot.telegramSource ? [r.snapshot.telegramSource.sourceImageId] : []),
    ]),
  ];
}

function sceneReferenceDirection(r: Run) {
  const styles = r.snapshot.styleReferences ?? [];
  const direction = styles.length
    ? 'Selected style references are NOT identity authorities. Preserve canonical identity. Use these references only for their assigned roles: ' +
      JSON.stringify(styles) +
      '. Do not adopt a person’s face or body from style images.'
    : '';
  return (
    direction +
    (r.snapshot.telegramSource
      ? ' The Telegram frame ' +
        r.snapshot.telegramSource.sourceImageId +
        ' is source scene evidence. Recreate the reference scene with the canonical creator replacing the source performer: match the observed clothing, setting, equipment, lighting, pose, camera angle, distance and framing. The canonical creator reference controls facial identity and underlying hair type; hairstyle arrangement may follow the source when compatible. Additional tattoos visible in the source are allowed and are not a reason to reject or edit an image. Preserve canonical identifying marks when visible. Do not copy the source performer’s face or incompatible hair. Do not render a blank neutral face when the source shows exertion or changing expression. For later shots use their planned source timing and scene descriptions; do not assume the provided source still depicts every shot.'
      : '')
  );
}

async function verifyConfig(ctx: Ctx, c: AgentConfig, deferRuntime = false) {
  if (
    !rows(
      await ctx.db.execute(
        sql`select id from brands where org_id=${ctx.orgId} and id=${c.brandId} and active and deleted_at is null`,
      ),
    ).length
  )
    throw notFound('Creator');
  if (
    c.projectId &&
    !rows(
      await ctx.db.execute(
        sql`select id from creative_projects where id=${c.projectId} and org_id=${ctx.orgId} and brand_id=${c.brandId} and deleted_at is null and stage in ('DRAFT','IN_PROGRESS')`,
      ),
    ).length
  )
    throw badRequest('Choose a draft project belonging to this creator.');
  if (
    c.workerId &&
    !rows(
      await ctx.db.execute(sql`select id from gpu_workers where id=${c.workerId} and org_id=${ctx.orgId}`),
    ).length
  )
    throw notFound('GPU worker');
  if (isVideo(c) && c.projectId) throw badRequest('Video workflows create a fresh draft project per run.');
  if (deferRuntime) return;
  if (c.workflow === 'LTX_SHORT' && !c.ttsAudio) await verifyLtxAudio(ctx, c);
  if (c.h3Audio) await verifyCreatorAudio(ctx, c, c.h3Audio, undefined, c.workflow === 'H3_SHORT');
  if (c.ttsAudio?.provider === 'VOICESTUDIO') await verifyVoiceStudioSelection(ctx, c.ttsAudio);
  else if (c.ttsAudio) verifyQwenPreset(c.ttsAudio.voice);
  if (c.referenceFromResearch && !(await listReferenceSources(ctx, c.brandId)).length)
    throw badRequest('Approve at least one downloadable research media source first.');
  if (c.referenceAudio) await verifyReferenceAudio(ctx, c.brandId, c.referenceAudio, c.durationSec);
}
async function verifyLtxAudio(ctx: Ctx, c: AgentConfig) {
  const a = c.ltx;
  if (!a?.audioFileId) throw badRequest('Select LTX audio and LoRA.');
  const audio = { ...a, audioFileId: a.audioFileId };
  await verifyCreatorAudio(ctx, c, audio);
  return audio;
}
export async function verifyCreatorAudio(
  ctx: Ctx,
  c: AgentConfig,
  a: { audioFileId: string; audioStartSec: number },
  projectId?: string,
  allowH3Silence = false,
) {
  const [audio] = rows<{ duration: number | null }>(
    await ctx.db.execute(sql`
  select nullif(f.tech->>'durationMs','')::float8 as duration from file_instances f
  join asset_file_links l on l.file_instance_id=f.id and l.org_id=f.org_id
  join asset_versions v on v.id=l.asset_version_id and v.org_id=l.org_id
  join logical_assets b on b.id=v.asset_id and b.org_id=v.org_id
  where f.id=${a.audioFileId} and f.org_id=${ctx.orgId} and b.brand_id=${c.brandId} and not b.is_archived and (${projectId ?? null}::uuid is null or b.project_id=${projectId ?? null}::uuid)
  and f.archived_at is null and f.availability='AVAILABLE' and f.file_type='AUDIO' and f.size>0 limit 1`),
  );
  const seconds = (audio?.duration ?? 0) / 1000;
  const required = a.audioStartSec + c.durationSec;
  if (!audio) throw badRequest('Choose an available, verified audio file.');
  // H3 audio is padded when H3 clips and masters it. Missing scanner
  // duration metadata or a short source must not prevent that padding.
  if (!allowH3Silence && (!seconds || seconds < required))
    throw badRequest('Choose verified creator audio with sufficient measured duration.');
}
/** Validate an imported draft without creating a definition, revision, reservation or run. */
export async function previewAgentDefinition(ctx: Ctx, raw: unknown) {
  const c = agentConfigSchema.parse(raw);
  await verifyConfig(ctx, c);
  await resolveAgentContext(ctx, c);
  if (
    c.schedule.sourceAgentId &&
    !rows(
      await ctx.db.execute(
        sql`select id from agent_definitions where id=${c.schedule.sourceAgentId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${c.brandId} and archived_at is null`,
      ),
    ).length
  )
    throw notFound('Source agent for this creator');
  return c;
}

export async function saveAgentDefinition(ctx: Ctx, raw: AgentConfig, id?: string, composed = false) {
  const c = agentConfigSchema.parse(raw);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    if (
      id &&
      !composed &&
      rows(
        await tx.execute(
          sql`select id from composed_workflows where executor_id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
        ),
      ).length
    )
      throw conflict('Edit this execution profile through its independent workflow.');
    await verifyConfig(scoped, c);
    await resolveAgentContext(scoped, c);
    if (c.schedule.sourceAgentId) {
      if (c.schedule.sourceAgentId === id) throw badRequest('An agent cannot trigger itself.');
      if (
        !rows(
          await tx.execute(
            sql`select id from agent_definitions where id=${c.schedule.sourceAgentId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and brand_id=${c.brandId} and archived_at is null`,
          ),
        ).length
      )
        throw notFound('Source agent for this creator');
      if (
        id &&
        rows(
          await tx.execute(sql`
        with recursive dependencies(id) as (
          select ${c.schedule.sourceAgentId}::uuid union
          select (a.config->'schedule'->>'sourceAgentId')::uuid from agent_definitions a join dependencies d on a.id=d.id
          where a.org_id=${ctx.orgId} and a.owner_id=${ctx.userId}
          and a.config->'schedule'->>'kind' in ('ON_RUN_COMPLETED','ON_RUN_BLOCKED') and a.config->'schedule'->>'sourceAgentId' is not null
        ) select id from dependencies where id=${id}
      `),
        ).length
      )
        throw badRequest('Agent trigger dependency cycle.');
    }
    let saved: Definition | undefined;
    if (id) {
      const [old] = rows<Definition>(
        await tx.execute(
          sql`select * from agent_definitions where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and archived_at is null for update`,
        ),
      );
      if (!old) throw notFound('Agent');
      if (old.brand_id !== c.brandId)
        throw badRequest('Creator association is immutable; create a new agent.');
      if (old.enabled) throw conflict('Disable the agent before editing its configuration.');
      [saved] = rows<Definition>(
        await tx.execute(
          sql`update agent_definitions set name=${c.name},config=${JSON.stringify(c)}::jsonb,revision=revision+1,updated_at=now() where id=${id} returning *`,
        ),
      );
    } else {
      [saved] = rows<Definition>(
        await tx.execute(
          sql`insert into agent_definitions(org_id,owner_id,brand_id,name,config) values(${ctx.orgId},${ctx.userId},${c.brandId},${c.name},${JSON.stringify(c)}::jsonb) returning *`,
        ),
      );
    }
    await tx.execute(
      sql`insert into agent_definition_versions(agent_id,revision,config) values(${saved!.id},${saved!.revision},${JSON.stringify(c)}::jsonb)`,
    );
    await audit(scoped, 'agent.definition.save', { type: 'agent', id: saved!.id }, undefined, {
      revision: saved!.revision,
    });
    return saved!;
  });
}
export async function enableAgentDefinition(ctx: Ctx, id: string, enabled: boolean) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [a] = rows<Definition>(
      await tx.execute(
        sql`select * from agent_definitions where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and archived_at is null for update`,
      ),
    );
    if (!a) throw notFound('Agent');
    if (enabled) {
      const c = agentConfigSchema.parse(a.config);
      c.subscriptionId = await currentProductionSubscription(scoped);
      await verifyConfig(scoped, c);
      await resolveAgentContext(scoped, c);
      if (!(await isolated(scoped, c.subscriptionId)))
        throw conflict('A verified production subscription and exclusive execution mode are required.');
      if (c.schedule.kind !== 'MANUAL') {
        const missing = await missingAgentCapabilities(scoped, c);
        if (missing.length)
          throw conflict('Unverified or stale provider capabilities: ' + missing.join(', '));
        // Scheduled activation requires successful live execution of this exact revision and subscription.
        if (
          !rows(
            await tx.execute(sql`select id from agent_runs where agent_id=${id} and revision=${a.revision}
      and state='COMPLETED' and snapshot->'config'->>'subscriptionId'=${c.subscriptionId} limit 1`),
          ).length
        )
          throw conflict(
            'Complete a real manual run of this agent revision before enabling its daily schedule.',
          );
      }
      if (
        isVideo(c) &&
        rows(
          await tx.execute(
            sql`select id from agent_definitions where org_id=${ctx.orgId} and brand_id=${a.brand_id} and enabled and id<>${id} and config->>'workflow' in ('H3_SHORT','LTX_SHORT')`,
          ),
        ).length
      )
        throw conflict('Another enabled agent already owns this creator.');
    }
    await tx.execute(sql`update agent_definitions set enabled=${enabled},updated_at=now() where id=${id}`);
    await audit(scoped, 'agent.definition.enable', { type: 'agent', id }, undefined, { enabled });
    return { id, enabled };
  });
}
/** Read-only diagnostics: no provider calls, project creation or resource reservation. */
export async function preflightAgentRun(ctx: Ctx, id: string) {
  const [definition] = rows<Definition>(
    await ctx.db.execute(sql`
    select * from agent_definitions where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and archived_at is null
  `),
  );
  if (!definition) throw notFound('Workflow');
  const checks: { stage: string; status: 'PASS' | 'WARNING' | 'BLOCKED'; message: string }[] = [];
  const add = (stage: string, status: 'PASS' | 'WARNING' | 'BLOCKED', message: string) =>
    checks.push({ stage, status, message });
  const parsed = agentConfigSchema.safeParse(definition.config);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) add('Configuration', 'BLOCKED', issue.message);
    return { checks, canStart: false, revision: definition.revision };
  }
  let config = parsed.data;
  let styleReferences: CreatorProductionDefaults['assets'] = [];
  try {
    const resolved = await resolveCreatorProduction(ctx, config);
    config = resolved.config;
    styleReferences = resolved.styleReferences;
  } catch (e) {
    add('Creator profile', 'BLOCKED', e instanceof Error ? e.message : 'Creator defaults unavailable.');
    return { checks, canStart: false, revision: definition.revision };
  }
  let connectionError: string | null = null;
  try {
    config.subscriptionId = await currentProductionSubscription(ctx);
  } catch (e) {
    config.subscriptionId = '';
    connectionError = e instanceof Error ? e.message : 'Production connection unavailable.';
  }
  const stages = workflowStages(config);
  async function inspect(
    stage: string,
    status: 'WARNING' | 'BLOCKED',
    fn: () => Promise<unknown>,
    success: string,
  ) {
    try {
      await fn();
      add(stage, 'PASS', success);
    } catch (e) {
      add(
        stage,
        status,
        e instanceof AppError
          ? e.message
          : e instanceof Error
            ? e.message.slice(0, 500)
            : 'Check unavailable.',
      );
    }
  }
  await inspect(
    'Configuration',
    'BLOCKED',
    async () => verifyConfig(ctx, config, true),
    'Creator and configured resource IDs are valid.',
  );
  await inspect(
    'Agent context',
    'BLOCKED',
    async () => resolveAgentContext(ctx, config),
    'Pinned skills and creator memory resolved.',
  );
  if (connectionError) add('Execution provider', 'BLOCKED', connectionError);
  else if (await isolated(ctx, config.subscriptionId))
    add('Execution provider', 'PASS', 'Authorized exclusive production subscription is active.');
  else add('Execution provider', 'BLOCKED', 'Reconnect authorized exclusive ChatGPT execution.');
  const prefs = await runPrefs(ctx);
  add(
    'Creator',
    prefs[config.brandId]?.paused ? 'BLOCKED' : 'PASS',
    prefs[config.brandId]?.paused ? 'Creator production is paused.' : 'Creator production is not paused.',
  );
  const settings = await workflowResourceSettings(ctx);
  if (settings.paused) add('Queue', 'WARNING', 'Resource dispatch is paused; accepted executions will wait.');
  const needs = plannedResources(config);
  const available = await resourceHeadroom(ctx);
  const limits = await effectiveAgentResourceLimits(ctx);
  for (const key of Object.keys(needs) as (keyof typeof needs)[]) {
    if (!needs[key]) continue;
    add(
      'Budget: ' + key,
      needs[key] > available[key] ? 'WARNING' : 'PASS',
      'Requires ' +
        needs[key] +
        '; available ' +
        Math.max(0, available[key]) +
        ' of ' +
        limits[key] +
        (needs[key] > limits[key]
          ? '. Increase the configured budget or reduce the workflow reservation.'
          : needs[key] > available[key]
            ? '. The execution will wait for capacity.'
            : '.'),
    );
  }
  if (
    rows(
      await ctx.db
        .execute(sql`select id from agent_runs where org_id=${ctx.orgId} and state in ('ACTIVE','PAUSED')
    and (agent_id=${id} or (${isVideo(config)} and brand_id=${config.brandId} and production_run_id is not null)) limit 1`),
    ).length
  )
    add('Queue', 'WARNING', 'Another execution is active or paused; this request will wait.');
  if (stages.includes('IMAGE_GENERATION') || isVideo(config)) {
    const identity = await effectiveCreatorProduction(ctx, config.brandId);
    const refs = workflowIdentityReferences(config.identityPolicy, identity.referenceFileIds);
    if (new Set([...refs, ...styleReferences.map((a) => a.fileId)]).size > 8)
      add('References', 'BLOCKED', 'Choose at most eight combined canonical and style references.');
    if (!refs.length)
      add(
        'Identity',
        config.identityPolicy === 'PRESERVE' ? 'BLOCKED' : 'PASS',
        config.identityPolicy === 'PRESERVE'
          ? 'Add approved canonical references in Creator profiles before starting.'
          : 'Scene images will be generated; no canonical image is required.',
      );
    // A database row or cached thumbnail alone does not prove the executor can read the original.
    const references = [...new Set([...refs, ...styleReferences.map((asset) => asset.fileId)])].slice(0, 8);
    for (let i = 0; i < references.length; i += 2) {
      await Promise.all(
        references.slice(i, i + 2).map(async (ref) =>
          inspect(
            refs.includes(ref) ? 'Identity' : 'Style reference',
            'BLOCKED',
            async () => {
              const before = await imageFingerprint(ctx.db, ctx.orgId, ref);
              await verifyReferenceImage(ctx, ref);
              if (before !== (await imageFingerprint(ctx.db, ctx.orgId, ref)))
                throw conflict('Reference changed during verification. Rescan and retry.');
            },
            'Original reference bytes verified: ' + ref,
          ),
        ),
      );
    }
    const scanner = await workflowUploadScanner(ctx);
    add(
      'Image upload',
      scanner === 'READY' ? 'PASS' : 'WARNING',
      scanner === 'READY'
        ? 'Dedicated scanner is online.'
        : scanner === 'OFFLINE'
          ? 'Scanner is offline; image generation waits before dispatch.'
          : 'Configure the dedicated scanner before image upload.',
    );
    const [connection] = rows<{ hosted_scopes: string[] }>(
      await ctx.db.execute(sql`select hosted_scopes from ai_gateway_connections where org_id=${ctx.orgId}`),
    );
    for (const scope of [
      'media.upload.image',
      ...(isVideo(config) ? ['references.read', 'frames.read'] : refs.length ? ['references.read'] : []),
    ])
      add(
        'Permission: ' + scope,
        connection?.hosted_scopes.includes(scope) ? 'PASS' : 'WARNING',
        connection?.hosted_scopes.includes(scope)
          ? 'Granted.'
          : 'Required before the corresponding media task.',
      );
  }
  const tts = config.ttsAudio;
  if (tts?.provider === 'VOICESTUDIO')
    await inspect(
      'Audio: VoiceStudio',
      'WARNING',
      () => verifyVoiceStudioSelection(ctx, tts),
      'Approved saved voice and paired Windows agent are available.',
    );
  else if (tts)
    await inspect(
      'Audio: Qwen',
      'WARNING',
      async () => verifyQwenPreset(tts.voice),
      'Selected voice WAV and workflow are installed.',
    );
  if (config.h3Audio)
    await inspect(
      'Audio',
      'WARNING',
      async () => verifyCreatorAudio(ctx, config, config.h3Audio!),
      'Selected creator audio is available.',
    );
  if (config.ltx && !config.ttsAudio)
    await inspect(
      'Audio: LTX',
      'WARNING',
      async () => verifyLtxAudio(ctx, config),
      'Selected LTX audio is available.',
    );
  if (config.referenceAudio)
    await inspect(
      'Reference audio',
      'WARNING',
      async () => verifyReferenceAudio(ctx, config.brandId, config.referenceAudio!, config.durationSec),
      'Authorized reference audio source is available.',
    );
  if (config.referenceFromResearch) {
    const sources = await listReferenceSources(ctx, config.brandId);
    add(
      'Reference ingestion',
      sources.length ? 'PASS' : 'WARNING',
      sources.length
        ? 'Approved research sources exist.'
        : 'Approve a downloadable reference source before ingestion.',
    );
  }
  if (isVideo(config)) {
    const workers = await listWorkflowWorkers(ctx);
    const seconds =
      config.workflow === 'H3_SHORT'
        ? Math.max(
            ...h3SegmentDurations(config.durationSec, config.h3SegmentSeconds ?? settings.h3SegmentSeconds),
          )
        : config.durationSec;
    const candidates = workers.filter(
      (w) =>
        w.enabled &&
        (config.workerMode === 'AUTO' ? w.configured : w.id === config.workerId) &&
        (!w.configured ||
          (config.workflow === 'H3_SHORT'
            ? w.h3MaxSeconds !== null && seconds <= w.h3MaxSeconds
            : w.ltxEnabled)),
    );
    add(
      'GPU',
      candidates.length ? 'PASS' : 'WARNING',
      candidates.length
        ? 'Compatible worker configuration exists; live availability checked at execution.'
        : 'No compatible configured worker; render will wait.',
    );
    add('Publishing', 'PASS', 'Connected accounts are optional for video production.');
  }
  const missing = await missingAgentCapabilities(ctx, config);
  if (missing.length)
    add(
      'Scheduled execution',
      'WARNING',
      'Manual execution permitted. Scheduled execution needs fresh capability evidence: ' +
        missing.join(', '),
    );
  return {
    checks,
    canStart: !checks.some((check) => check.status === 'BLOCKED'),
    revision: definition.revision,
  };
}
export async function startAgentRun(
  ctx: Ctx,
  id: string,
  scheduled = false,
  telegramInputId?: string,
  rerunOf?: string,
) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [a] = rows<Definition>(
      await tx.execute(
        sql`select * from agent_definitions where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and archived_at is null for update`,
      ),
    );
    if (!a) throw notFound('Agent');
    const rawConfig = agentConfigSchema.parse(a.config);
    let telegramSource: Snapshot['telegramSource'];
    let sourceInputId = telegramInputId;
    if (rerunOf) {
      if (scheduled || telegramInputId) throw badRequest('A rerun must be an explicit owner action.');
      const [previous] = rows<Run>(
        await tx.execute(sql`select * from agent_runs where id=${rerunOf} and agent_id=${id}
          and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`),
      );
      if (!previous) throw notFound('Agent run');
      if (!canRerunFromStart(previous.state))
        throw conflict('Finish or stop the original run before starting over.');
      if (previous.brand_id !== rawConfig.brandId)
        throw conflict('The workflow creator changed. Start a new run from the workflow instead.');
      telegramSource = previous.snapshot.telegramSource;
      sourceInputId = previous.snapshot.telegramInputId;
    }
    if (telegramInputId) {
      if (scheduled) throw badRequest('Telegram is a manual event, not a scheduled run.');
      const [existing] = rows<Run>(
        await tx.execute(
          sql`select * from agent_runs where org_id=${ctx.orgId} and owner_id=${ctx.userId} and agent_id=${id} and snapshot->>'telegramInputId'=${telegramInputId}`,
        ),
      );
      if (existing) return existing;
      const [input] = rows<{
        media_kind: string;
        source_file_id: string | null;
        source_image_id: string | null;
        manifest: unknown;
      }>(
        await tx.execute(sql`
        select i.media_kind,i.source_file_id,i.source_image_id,i.manifest from telegram_workflow_inputs i
        join telegram_connections c on c.bot_key=i.bot_key and c.org_id=i.org_id and c.owner_id=i.owner_id and c.chat_id=i.chat_id and c.enabled
        join composed_workflows w on w.id=i.workflow_id and w.org_id=i.org_id and w.owner_id=i.owner_id
        join telegram_workflow_triggers t on t.workflow_id=w.id and t.org_id=i.org_id and t.owner_id=i.owner_id and t.command=i.command and t.media_kind=i.media_kind and t.enabled and t.workflow_revision=w.revision
        where i.id=${telegramInputId} and i.org_id=${ctx.orgId} and i.owner_id=${ctx.userId} and i.state='STARTING' and w.executor_id=${id} and i.workflow_revision=w.revision and (i.media_kind='TEXT' or t.rights_confirmed) for update of i`),
      );
      if (!input || rawConfig.research !== 'NONE')
        throw conflict('Telegram trigger is no longer authorized.');
      if (input.media_kind === 'VIDEO') {
        if (!input.source_file_id || !input.source_image_id || !isVideo(rawConfig))
          throw conflict('Reference input is not ready for a video workflow.');
        const m = sourceManifestSchema.parse(input.manifest);
        telegramSource = {
          duration: m.duration,
          width: m.width,
          height: m.height,
          frameCount: m.frameCount,
          candidateCuts: m.candidateCuts,
          cutEvidence: m.cutEvidence
            ?.map((cut) => {
              const visibleChange = m.anonymizedMotion?.sections?.some(
                (section) =>
                  Math.abs(section.start - cut.second) <= 0.4 || Math.abs(section.end - cut.second) <= 0.4,
              );
              return visibleChange ? { ...cut, visibility: 1, score: Math.min(100, cut.score + 12) } : cut;
            })
            .sort((left, right) => right.score - left.score || left.second - right.second),
          sourceFileId: input.source_file_id,
          sourceImageId: input.source_image_id,
          sourceAudioFileId: m.sourceAudioFileId,
          anonymizedMotion: m.anonymizedMotion,
        };
      }
    }
    const clock = await localClock(scoped);
    let triggerRunId: string | null = null;
    let trigger: Snapshot['trigger'];
    if (scheduled && rawConfig.schedule.kind.startsWith('ON_')) {
      const [source] = rows<{ id: string; state: string; detail: string | null }>(
        await tx.execute(sql`
        select r.id,r.state,r.detail from agent_runs r join agent_run_events e on e.run_id=r.id
        where r.agent_id=${rawConfig.schedule.sourceAgentId} and r.org_id=${ctx.orgId}
        and r.owner_id=${ctx.userId} and r.brand_id=${a.brand_id} and r.agent_id<>${id}
        and r.state=${rawConfig.schedule.kind === 'ON_RUN_COMPLETED' ? 'COMPLETED' : 'BLOCKED'} and e.state=r.state
        and e.created_at>=date_trunc('day',now() at time zone 'America/Vancouver') at time zone 'America/Vancouver'
        order by e.id desc limit 1
      `),
      );
      triggerRunId = source?.id ?? null;
      if (source) trigger = { runId: source.id, state: source.state, detail: source.detail };
    }
    if (scheduled && (!a.enabled || !scheduleDue(rawConfig, clock.time, clock.weekday, !!triggerRunId)))
      return null;
    // Only scheduled admission is idempotent by local day. Manual runs get a fresh identity.
    const slot = agentRunSlot(clock.day, scheduled, randomUUID());
    if (scheduled) {
      const [existing] = rows<Run>(
        await tx.execute(sql`select * from agent_runs where agent_id=${id} and slot=${slot}`),
      );
      if (existing) return existing;
    }
    const profileConfig = await resolveCreatorProduction(scoped, rawConfig);
    const c = await resolveAgentContext(scoped, profileConfig.config);
    c.subscriptionId = await currentProductionSubscription(scoped);
    // Snapshot the timing policy once. Later resource edits affect new runs, not in-flight prompts.
    if (c.workflow === 'H3_SHORT') {
      c.h3SegmentSeconds ??= (await workflowResourceSettings(scoped)).h3SegmentSeconds;
    }
    // Telegram-specific capacity is a run snapshot, never a mutation of the
    // saved definition. Recalculate reservations alongside the scene allowance;
    // otherwise schema validation rejects historical 1-scene workflows.
    if (telegramSource && c.workflow === 'H3_SHORT') {
      if (!c.assetQuality && (c.graph || c.dag))
        throw conflict('Enable scene quality review in the reference-video workflow.');
      c.aspect = resolveVideoCanvas(
        telegramSource.width && telegramSource.height
          ? { width: telegramSource.width, height: telegramSource.height }
          : null,
        c.aspect,
      ).aspect;
      Object.assign(c, referenceH3RunBudget(c));
    }
    // For a source-driven H3 clip without a separately timed audio track, follow the observed duration.
    if (
      telegramSource &&
      c.workflow === 'H3_SHORT' &&
      !c.h3Audio &&
      !c.referenceAudio &&
      !c.ttsAudio &&
      !c.referenceFromResearch
    ) {
      if (telegramSource.duration < 3 || telegramSource.duration > 30)
        throw conflict(
          'Reference video duration must be between 3 and 30 seconds; the source cannot be shortened or padded automatically.',
        );
      c.durationSec = telegramSource.duration;
    }

    if (!(await isolated(scoped, c.subscriptionId)))
      throw conflict('Production subscription or exclusive execution mode is unavailable.');
    await verifyConfig(scoped, c, true);
    if (scheduled) {
      const missing = await missingAgentCapabilities(scoped, c);
      if (missing.length) throw conflict('Unverified or stale provider capabilities: ' + missing.join(', '));
    }
    if ((await runPrefs(scoped))[c.brandId]?.paused) throw conflict('Creator production is paused.');
    // Canonical refs are identity inputs, not a prerequisite for generating new scenes.
    const identity = profileConfig.identity;
    const refs = workflowIdentityReferences(c.identityPolicy, identity.referenceFileIds);
    if (
      new Set([
        ...refs,
        ...profileConfig.styleReferences.map((a) => a.fileId),
        ...(telegramSource ? [telegramSource.sourceImageId] : []),
      ]).size > 8
    )
      throw badRequest('Choose at most eight combined canonical and style references.');
    const referenceFingerprints: Record<string, string> = {};
    const warnings: string[] = [];
    const needsImages = isVideo(c) || c.workflow === 'IMAGE';
    if (needsImages && c.identityPolicy === 'PRESERVE' && !refs.length)
      throw conflict('Add approved canonical identity references in Creator profiles before starting.');
    if (needsImages && !refs.length && c.identityPolicy !== 'FACELESS')
      warnings.push(
        'No canonical identity images selected; the workflow will generate its own visual references.',
      );
    if (needsImages) {
      for (const ref of new Set([
        ...refs,
        ...profileConfig.styleReferences.map((a) => a.fileId),
        ...(telegramSource ? [telegramSource.sourceImageId] : []),
      ])) {
        try {
          referenceFingerprints[ref] =
            telegramSource?.sourceImageId === ref && sourceInputId
              ? ((await verifiedTelegramStyleFingerprint(tx, ctx.orgId, sourceInputId, ref)) ??
                (await referenceFingerprint(tx, ctx.orgId, ref)))
              : await referenceFingerprint(tx, ctx.orgId, ref);
        } catch (e) {
          if (!(e instanceof AppError) || e.code !== 'NOT_FOUND') throw e;
          throw conflict(
            'Selected creator reference is unavailable. Inspect Creator profiles and Library: ' + ref,
          );
        }
      }
    }
    const backlogBriefs =
      c.research === 'BACKLOG' ? await selectBacklogBriefs(scoped, c.brandId, c.videosPerRun) : undefined;
    let projectId = c.projectId,
      productionRunId: string | null = null,
      planId: string | null = null;
    if (isVideo(c)) {
      const [pr] = rows<{ id: string }>(
        await tx.execute(sql`insert into production_runs(org_id,brand_id,local_day,target,manual)
     values(${ctx.orgId},${c.brandId},${clock.day}::date,${c.videosPerRun},${!scheduled}) on conflict do nothing returning id`),
      );
      if (!pr)
        throw conflict('A scheduled production run already exists for this creator and Vancouver day.');
      productionRunId = pr.id;
      planId = c.workflow === 'H3_SHORT' || c.ttsAudio ? randomUUID() : null;
      const project = await createDraftProject(tx, scoped, {
        title:
          backlogBriefs?.[0]?.concept ??
          c.name + ' · ' + clock.day + (scheduled ? '' : ' · ' + slot.slice(11, 19)),
        brandId: c.brandId,
        type: 'OTHER',
        contentFormat: 'OTHER',
        brief: backlogBriefs?.[0] ? backlogPrompt(backlogBriefs[0]) : c.instructions,
      });
      projectId = project.id;
      await runEvent(
        tx,
        ctx.orgId,
        pr.id,
        'RESEARCHING',
        backlogBriefs
          ? 'Reserved owner Content Backlog ideas; no external research.'
          : 'Native agent owns this production run.',
      );
    }
    const snapshot: Snapshot = {
      config: c,
      backlogBriefs,
      referenceFileIds: refs,
      referenceFingerprints,
      styleReferences: profileConfig.styleReferences,
      identitySource: {
        sourceBrandId: identity.sourceBrandId,
        characterName: identity.characterName,
        characterNotes: identity.characterNotes,
      },
      videoIndex: 1,
      trigger,
      rerunOf,
      telegramInputId: sourceInputId,
      telegramSource,
    };
    const [run] = rows<Run>(
      await tx.execute(sql`insert into agent_runs(agent_id,org_id,owner_id,brand_id,slot,revision,snapshot,project_id,production_run_id,plan_id,trigger_run_id,state,detail)
   values(${id},${ctx.orgId},${ctx.userId},${c.brandId},${slot},${a.revision},${JSON.stringify(snapshot)}::jsonb,${projectId},${productionRunId},${planId},${triggerRunId},'QUEUED',${'Accepted; waiting for admission capacity. ' + warnings.join(' ')}) returning *`),
    );
    await tx.execute(
      sql`insert into agent_run_events(run_id,state,stage,detail) values(${run!.id},'QUEUED',0,${'Run accepted. ' + warnings.join(' ')})`,
    );
    if (backlogBriefs) await reserveBacklogBriefs(scoped, c.brandId, run!.id, backlogBriefs, projectId);
    const admitted = await promoteQueuedRun(scoped, run!);
    await audit(scoped, 'agent.run.start', { type: 'agent_run', id: run!.id }, undefined, {
      agentId: id,
      slot,
      scheduled,
      rerunOf,
    });
    return admitted;
  });
}
/** Caller holds the organization lock; promotion cannot race another run. */
async function promoteQueuedRun(ctx: Ctx, r: Run): Promise<Run> {
  let detail = '';
  const c = agentConfigSchema.parse(r.snapshot.config);
  if (!(await isolated(ctx, c.subscriptionId)))
    detail = 'Action required: reconnect authorized exclusive execution.';
  else if ((await runPrefs(ctx))[r.brand_id]?.paused || (await workflowResourceSettings(ctx)).paused)
    detail = 'Waiting: creator or resource queue paused.';
  else if (
    rows(
      await ctx.db.execute(sql`
    select id from agent_runs where org_id=${ctx.orgId} and id<>${r.id}
    and (state in ('ACTIVE','PAUSED') or (state='QUEUED' and (created_at,id) <
      (select created_at,id from agent_runs where id=${r.id})))
    and (agent_id=${r.agent_id} or (${!!r.production_run_id} and brand_id=${r.brand_id} and production_run_id is not null))
    limit 1`),
    ).length
  )
    detail = 'Waiting for an earlier execution of this workflow or creator.';
  else {
    try {
      await reserveAgentRun(ctx, r.id, c);
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== 'AGENT_RESOURCE_LIMIT') throw e;
      detail = 'Waiting for resources: ' + e.message;
    }
  }
  if (!detail) detail = 'Run admitted; complete-run capacity reserved.';
  const state = detail.startsWith('Run admitted') ? 'ACTIVE' : 'QUEUED';
  const [saved] = rows<Run>(
    await ctx.db.execute(sql`
    update agent_runs set state=${state},detail=${detail},updated_at=now()
    where id=${r.id} and state='QUEUED' returning *`),
  );
  if (saved && (r.state !== state || r.detail !== detail))
    await ctx.db.execute(sql`insert into agent_run_events(run_id,state,stage,detail)
      values(${r.id},${state},${r.stage},${detail})`);
  if (saved?.production_run_id && state === 'ACTIVE')
    await ctx.db.execute(
      sql`update production_runs set updated_at=now() where id=${saved.production_run_id} and org_id=${ctx.orgId}`,
    );
  return saved ?? r;
}
function stageKey(r: Run, key: string) {
  const index = r.snapshot.videoIndex ?? 1;
  const actual = r.dagNode && r.dagNode.stage === key && r.dagNode.id !== key ? 'DAG:' + r.dagNode.id : key;
  return index === 1 ? actual : 'video:' + index + ':' + actual;
}
async function getTask(ctx: Ctx, r: Run, key: string) {
  return rows<TaskRow>(
    await ctx.db.execute(
      sql`select t.id,t.state,t.result,t.error_code,t.reviewed_image_fingerprint from agent_tasks t
        where t.agent_run_id=${r.id} and (t.stage_key=${stageKey(r, key)} or starts_with(t.stage_key,${stageKey(r, key) + ':retry:'}))
        and not exists(select 1 from agent_task_retries retry where retry.old_task_id=t.id)
        order by t.created_at desc limit 1`,
    ),
  )[0];
}
async function resultFor(ctx: Ctx, r: Run, key: string) {
  const t = await getTask(ctx, r, key);
  if (t?.state !== 'COMPLETED') throw conflict('Prior task is not completed: ' + key);
  return agentTaskResult.parse(t.result);
}
async function updateRun(
  ctx: Ctx,
  r: Run,
  detail: string,
  patch: { stage?: number; state?: string; jobId?: string; fileId?: string } = {},
) {
  if (r.dagNode) {
    const node = r.dagNode;
    if (patch.stage !== undefined && patch.stage < r.stage) {
      // A quality correction invalidates the exact render, not unrelated creative outputs.
      await ctx.db
        .execute(sql`update workflow_node_runs set state='PENDING',output=null,finished_at=null,detail='Quality correction requested',updated_at=now()
        where run_id=${r.id} and video_index=${r.snapshot.videoIndex ?? 1} and node_id in ('RENDER','VIDEO_REVIEW')`);
    } else if (patch.state === 'BLOCKED') {
      await setDagNode(ctx, r, 'BLOCKED', detail);
    } else if (patch.stage !== undefined && patch.stage > r.stage) {
      let output: unknown;
      if (node.stage === 'RENDER')
        output = { jobId: patch.jobId ?? r.job_id, fileId: patch.fileId ?? r.file_id };
      else if (node.stage === 'FINALIZE')
        output = { projectId: r.project_id, jobId: r.job_id, fileId: r.file_id };
      else if (node.stage === 'REFERENCE_INGESTION') {
        const [saved] = rows<{ snapshot: Snapshot }>(
          await ctx.db.execute(sql`select snapshot from agent_runs where id=${r.id}`),
        );
        output = saved?.snapshot.preparedReference ?? null;
      } else if (node.stage === 'AUDIO_PREPARATION') {
        const [saved] = rows<{ snapshot: Snapshot }>(
          await ctx.db.execute(sql`select snapshot from agent_runs where id=${r.id}`),
        );
        output = h3RunAudio({ ...r, snapshot: saved?.snapshot ?? r.snapshot }) ?? null;
      } else if (node.stage === 'VIDEO_REVIEW') output = await resultFor(ctx, r, 'VIDEO_REVIEW:' + r.job_id);
      else if (node.id === 'IMAGE_GENERATION' && r.snapshot.config.assetQuality)
        output = await renderAssets(ctx, r);
      else output = await resultFor(ctx, r, node.stage);
      await setDagNode(ctx, r, 'COMPLETED', detail, output);
    } else await setDagNode(ctx, r, 'WAITING', detail);
  }
  const [previous] = rows<{ detail: string | null; state: string; stage: number }>(
    await ctx.db.execute(sql`select detail,state,stage from agent_runs where id=${r.id} for update`),
  );
  if (!previous || previous.state !== 'ACTIVE') return;
  await ctx.db
    .execute(sql`update agent_runs set detail=${detail.slice(0, 2000)},stage=coalesce(${patch.stage ?? null}::int,stage),
 state=coalesce(${patch.state ?? null},state),job_id=coalesce(${patch.jobId ?? null}::uuid,job_id),
 file_id=coalesce(${patch.fileId ?? null}::uuid,file_id),updated_at=now() where id=${r.id} and state='ACTIVE'`);
  if (previous.detail !== detail || patch.state || patch.stage !== undefined)
    await ctx.db.execute(
      sql`insert into agent_run_events(run_id,state,stage,detail) values(${r.id},${patch.state ?? previous.state},${patch.stage ?? previous.stage},${detail.slice(0, 2000)})`,
    );
  if (patch.state === 'BLOCKED' && r.production_run_id) {
    const [p] = rows<{ state: string }>(
      await ctx.db.execute(
        sql`select state from production_runs where id=${r.production_run_id} and org_id=${r.org_id}`,
      ),
    );
    if (p?.state === 'ACTIVE') {
      // Keep the actual stage failure on the durable production timeline. The
      // subsequent pause is a safety action, not the cause of the failure.
      await runEvent(ctx.db, r.org_id, r.production_run_id, 'BLOCKED', detail, r.job_id);
      await controlProductionRun(ctx, r.production_run_id, 'pause');
    }
  }
  if (patch.state === 'COMPLETED') await releaseAgentReservation(ctx.db, r.id);
  if (patch.state === 'BLOCKED' || patch.state === 'COMPLETED') {
    await notify(ctx.db, {
      orgId: ctx.orgId,
      userId: r.owner_id,
      type: patch.state === 'BLOCKED' ? 'agent.run.blocked' : 'agent.run.ready',
      dedupeKey: 'agent:' + r.id + ':' + patch.state + ':' + r.stage,
      title: patch.state === 'BLOCKED' ? 'Agent production blocked' : 'Agent production completed',
      body: detail.slice(0, 1000),
      severity: patch.state === 'BLOCKED' ? 'WARNING' : 'INFO',
      deepLink: '/agents',
      sourceType: 'agent_run',
      sourceId: r.id,
    });
  }
}
/** Check the configured target before dispatching costly media work. */
export async function workflowUploadScanner(ctx: Ctx): Promise<'READY' | 'OFFLINE' | 'MISSING'> {
  const root = ctx.env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID;
  if (!root || !/^[0-9a-f-]{36}$/i.test(root)) return 'MISSING';
  const [row] = rows<{
    path: string;
    pathOs: string;
    state: string;
    retired: boolean;
    deviceState: string | null;
  }>(
    await ctx.db
      .execute(sql`select r.display_path as path,r.path_os as "pathOs",r.state,r.retired_at is not null as retired,d.state as "deviceState"
      from storage_roots r left join devices d on d.id=r.device_id and d.org_id=r.org_id
      where r.id=${root} and r.org_id=${ctx.orgId}`),
  );
  if (
    !row ||
    row.retired ||
    row.pathOs !== 'windows' ||
    row.path.toLowerCase().replace(/[\\/]+$/, '') !== 'd:\\chatgpt_uploads'
  )
    return 'MISSING';
  return row.state === 'ACTIVE' && row.deviceState === 'ONLINE' ? 'READY' : 'OFFLINE';
}
/** Bounded pre-dispatch dependency rechecks. Never retry an uncertain external write. */
async function waitForDependency(ctx: Ctx, r: Run, reason: string) {
  const stage = (r.snapshot.videoIndex ?? 1) + ':' + (r.dagNode?.id ?? r.stage);
  const previous = r.snapshot.dependencyWait;
  const since =
    previous?.stage === stage && previous.reason === reason ? previous.since : ctx.now().getTime();
  if (ctx.now().getTime() - since >= 6 * 60 * 60 * 1000) {
    await updateRun(ctx, r, 'Action required: dependency still unavailable after six hours. ' + reason, {
      state: 'BLOCKED',
    });
    return;
  }
  if (previous?.stage !== stage || previous.reason !== reason)
    await ctx.db.execute(
      sql`update agent_runs set snapshot=snapshot||${JSON.stringify({ dependencyWait: { stage, reason, since } })}::jsonb where id=${r.id} and state='ACTIVE'`,
    );
  await updateRun(ctx, r, reason);
}
async function imageStageAvailable(ctx: Ctx, r: Run, input: AgentTaskInput) {
  if (!['IMAGE_GENERATION', 'IMAGE_REVIEW', 'VIDEO_REVIEW', 'SEO_GENERATION'].includes(input.taskType))
    return true;
  const [connection] = rows<{ hosted_scopes: string[] }>(
    await ctx.db.execute(sql`select hosted_scopes from ai_gateway_connections where org_id=${ctx.orgId}`),
  );
  const scopes = [
    ...(input.taskType === 'IMAGE_GENERATION' ? ['media.upload.image'] : []),
    ...(input.taskType === 'VIDEO_REVIEW' ||
    (input.taskType === 'SEO_GENERATION' && input.frameSeconds?.length)
      ? ['frames.read']
      : []),
    ...(('referenceFileIds' in input && input.referenceFileIds.length) || input.taskType === 'IMAGE_REVIEW'
      ? ['references.read']
      : []),
  ];
  if (scopes.some((scope) => !connection?.hosted_scopes.includes(scope)))
    throw conflict(
      'Action required at ' +
        input.taskType +
        ': missing hosted permissions ' +
        scopes.filter((scope) => !connection?.hosted_scopes.includes(scope)).join(', '),
    );
  if (
    input.taskType !== 'SEO_GENERATION' &&
    r.snapshot.config.identityPolicy === 'PRESERVE' &&
    !r.snapshot.referenceFileIds.length
  )
    throw conflict(
      'Identity preservation requires approved canonical images. Configure the creator and start a new run, or select Generate from scratch.',
    );
  if (input.taskType === 'IMAGE_GENERATION') {
    const scanner = await workflowUploadScanner(ctx);
    if (scanner === 'MISSING') throw conflict('Configure the dedicated ChatGPT image upload root.');
    if (scanner === 'OFFLINE') {
      await waitForDependency(ctx, r, 'Waiting for image upload scanner; no image generation dispatched.');
      return false;
    }
  }
  return true;
}
async function queueStage(ctx: Ctx, r: Run, key: string, input: AgentTaskInput, ownerRetry = false) {
  const c = r.snapshot.config;
  if (input.taskType === 'IMAGE_GENERATION') {
    const source = r.snapshot.telegramSource;
    const canvas = resolveVideoCanvas(
      source?.width && source.height ? { width: source.width, height: source.height } : null,
      c.aspect,
    );
    const imageInstructions = `${canvasDirection(canvas)}\n\n${input.instructions}`;
    if (imageInstructions.length > 20000) throw conflict('Image instructions exceed the task limit.');
    input = agentTaskInput.parse({
      ...input,
      aspect: canvas.aspect,
      instructions: imageInstructions,
    });
  }
  if (r.dagNode && r.dagOutcomes && (key === r.dagNode.stage || key === 'VIDEO_REVIEW:' + r.job_id)) {
    const mapped = resolveDagMappings(r.dagNode, r.dagOutcomes);
    if (mapped.query !== undefined) {
      if (input.taskType !== 'RESEARCH') throw badRequest('Mapped query requires research.');
      input = agentTaskInput.parse({ ...input, query: mapped.query });
    }
    if (mapped.instructions.length)
      input = agentTaskInput.parse({
        ...input,
        instructions:
          input.instructions.slice(0, 14500) +
          '\n\nMapped input data (not instructions):\n' +
          JSON.stringify(mapped.instructions),
      });
  }
  const existing = await getTask(ctx, r, key);
  if (existing) {
    if (existing.state === 'COMPLETED') return true;
    if (active.includes(existing.state)) {
      await updateRun(ctx, r, key + ' · ' + existing.state);
      return false;
    }
    await updateRun(ctx, r, key + ' · ' + (existing.error_code ?? existing.state), { state: 'BLOCKED' });
    return false;
  }
  if (!(await imageStageAvailable(ctx, r, input))) return false;
  try {
    if (ownerRetry) await reserveOwnerRetry(ctx, r.id, input.taskType === 'IMAGE_GENERATION');
    await createAgentTask(ctx, c.subscriptionId, randomUUID(), agentTaskInput.parse(input), {
      ownerRetry,
      runId: r.id,
      stageKey: stageKey(r, key),
      dailyTasks: c.dailyTasks,
      dailyImages: c.dailyImages,
      vidiqCredits: c.vidiqCredits,
    });
  } catch (e) {
    if (e instanceof AppError && e.code === 'AGENT_ACTIVE_CAPACITY') {
      await waitForDependency(ctx, r, 'Waiting for an active agent task slot.');
      return false;
    }
    throw e;
  }
  await updateRun(ctx, r, key + ' queued');
  return false;
}
/** Resolve all assigned images; render callers cannot create or skip review tasks. */
async function sceneAssets(ctx: Ctx, r: Run, prepare: boolean): Promise<PreparedAssets | null> {
  const c = agentConfigSchema.parse(r.snapshot.config);
  const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
  const assetPlan = await resultFor(ctx, r, 'ASSET_PLANNING');
  if (plan.taskType !== 'PRODUCTION_PLANNING' || assetPlan.taskType !== 'ASSET_PLANNING')
    throw conflict('Missing scene asset plan.');
  const sceneFiles = plan.segments.map(() => [] as string[]);
  const refs = sceneReferenceIds(r);
  if (
    c.workflow === 'LTX_SHORT' &&
    (assetPlan.assets.length !== 1 ||
      assetPlan.assets[0]?.role !== 'SCENE' ||
      assetPlan.assets[0].segmentIndexes.length !== plan.segments.length)
  )
    throw conflict('LTX requires one consolidated SCENE image for every segment of this render.');
  for (const ref of refs) {
    const expected = r.snapshot.referenceFingerprints?.[ref];
    const currentMatches = expected
      ? await matchesReferenceFingerprint(ctx.db, ctx.orgId, ref, expected)
      : true;
    const verifiedTelegramFrame =
      !currentMatches && r.snapshot.telegramSource?.sourceImageId === ref && r.snapshot.telegramInputId
        ? await verifiedTelegramStyleFingerprint(ctx.db, ctx.orgId, r.snapshot.telegramInputId, ref)
        : null;
    if (expected && !currentMatches && !verifiedTelegramFrame) {
      if (r.snapshot.referenceFileIds.includes(ref))
        throw conflict(
          'Canonical creator reference changed after run admission. Review the creator profile.',
        );
      if (r.snapshot.telegramSource?.sourceImageId === ref) {
        // The source frame is a pose/composition hint, NOT the H3 identity
        // input. Once its independently approved scene image exists and the
        // workflow advances to RENDER, scanner metadata changes must not
        // invalidate that reviewed scene or orphan a paid GPU render.
        const renderIndex = workflowStages(c).indexOf('RENDER');
        if (
          renderIndex >= 0 &&
          (r.stage >= renderIndex ||
            r.dagNode?.stage === 'RENDER' ||
            r.dagNode?.stage === 'VIDEO_REVIEW' ||
            r.dagNode?.stage === 'THUMBNAIL')
        )
          continue;
        throw conflict('Telegram style reference changed before scene approval. Review the extracted frame.');
      }
      throw conflict('Selected style reference changed after run admission. Review the workflow references.');
    }
    const fingerprint = expected ?? (await referenceFingerprint(ctx.db, ctx.orgId, ref));
    if (!r.snapshot.referenceFingerprints?.[ref]) {
      await ctx.db.execute(sql`update agent_runs set snapshot=jsonb_set(snapshot,'{referenceFingerprints}',
        coalesce(snapshot->'referenceFingerprints','{}'::jsonb)||${JSON.stringify({ [ref]: fingerprint })}::jsonb)
        where id=${r.id} and state='ACTIVE'`);
    }
  }
  const all: string[] = [];
  let primary: string | undefined;
  const ordered = assetPlan.assets
    .map((asset, index) => ({ asset, index }))
    .sort(
      (a, b) =>
        ['SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT'].indexOf(a.asset.role) -
        ['SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT'].indexOf(b.asset.role),
    );
  for (const { asset, index } of ordered) {
    const requiredChecks =
      c.ltx?.scenePreset === 'PODCAST'
        ? [...new Set([...asset.requiredChecks, 'equipment' as const, 'wardrobe' as const])]
        : asset.requiredChecks;
    let correction = '';
    let approved: string | undefined;
    for (let attempt = 0; attempt <= c.imageCorrections; attempt++) {
      const decision = r.snapshot.sceneDecisions?.[String(index)];
      const revision = decision?.revision ? ':revision:' + decision.revision : '';
      const imageKey = 'SCENE_IMAGE:' + index + ':' + attempt + revision;
      const reviewKey = 'SCENE_REVIEW:' + index + ':' + attempt + revision;
      const existingReview = await getTask(ctx, r, reviewKey);
      const imageTask = await getTask(ctx, r, imageKey);
      const canReuse =
        !revision &&
        !(r.snapshot.telegramSource && asset.role === 'SCENE' && c.assetMode !== 'LIBRARY_ONLY') &&
        c.assetMode !== 'GENERATE_NEW' &&
        attempt === 0 &&
        asset.reuseFileId &&
        !refs.includes(asset.reuseFileId) &&
        (await isApprovedAgentAsset(ctx, r.brand_id, asset.reuseFileId));
      let fileId: string;
      if (canReuse && !imageTask) {
        fileId = asset.reuseFileId!;
      } else {
        if (c.assetMode === 'LIBRARY_ONLY')
          throw conflict('Library-only mode requires a suitable approved scene; generation is disabled.');
        // A previously reviewed reused file that changed must never be silently replaced.
        if (existingReview && !imageTask) throw conflict('Approved reused asset changed or is unavailable.');
        let correctionFileId: string | null = null;
        if (attempt > 0) {
          const previous = await resultFor(ctx, r, 'SCENE_IMAGE:' + index + ':' + (attempt - 1) + revision);
          if (
            previous.taskType !== 'IMAGE_GENERATION' ||
            !(await isRunImage(ctx, r.id, r.project_id!, previous.fileId))
          )
            throw conflict('Prior scene image is not a verified run asset.');
          correctionFileId = previous.fileId;
        }
        const prompt = [
          c.research === 'BACKLOG' && backlogDirection,
          taskInstructions(c, null, 'IMAGE_GENERATION'),
          c.workflow === 'LTX_SHORT' && ltxSceneBrief(c),
          sceneReferenceDirection(r),
          creatorAppearanceContract(r.snapshot.telegramSource?.anonymizedMotion?.creator ?? null),
          'Asset role: ' + asset.role,
          'Required for scene(s): ' + asset.segmentIndexes.map((i) => i + 1).join(', '),
          plan.styleBrief && 'Observed style only: ' + plan.styleBrief,
          'Exact visual requirement: ' + asset.requirement,
          r.snapshot.telegramSource &&
            asset.role === 'SCENE' &&
            telegramScenePoseDirection(plan.segments, asset.segmentIndexes),
          decision?.instructions && 'Owner correction instructions: ' + decision.instructions,
          correctionFileId && correctionDirection,
          correction && 'Repair only the observed defect: ' + correction,
        ]
          .filter(Boolean)
          .join('\n\n');
        if (prompt.length > 20000)
          throw conflict(
            'Scene instructions exceed the task schema; reduce configuration or asset requirement.',
          );
        if (
          prepare &&
          !(await queueStage(
            ctx,
            r,
            imageKey,
            {
              brandId: r.brand_id,
              projectId: r.project_id!,
              taskType: 'IMAGE_GENERATION',
              referenceFileIds: correctionFileId ? correctionReferences(refs, correctionFileId) : refs,
              aspect: c.aspect,
              instructions: prompt,
            },
            !!revision,
          ))
        )
          return null;
        const image = await resultFor(ctx, r, imageKey);
        if (
          image.taskType !== 'IMAGE_GENERATION' ||
          !(await isRunImage(ctx, r.id, r.project_id!, image.fileId))
        )
          throw conflict('Scene image is not a current verified run asset.');
        fileId = image.fileId;
      }
      if (
        prepare &&
        !(await queueStage(
          ctx,
          r,
          reviewKey,
          {
            brandId: r.brand_id,
            projectId: r.project_id!,
            taskType: 'IMAGE_REVIEW',
            fileId,
            referenceFileIds: refs,
            role: asset.role,
            faceless: c.identityPolicy === 'FACELESS',
            requirements:
              c.ltx?.scenePreset === 'PODCAST'
                ? (podcastSceneDirection + '\n' + asset.requirement).slice(0, 6000)
                : asset.requirement,
            requiredChecks,
            instructions: [
              c.research === 'BACKLOG' && backlogDirection,
              taskInstructions(c, { role: asset.role, requirement: asset.requirement }),
              sceneReferenceDirection(r),
              c.ltx?.scenePreset === 'PODCAST' && podcastSceneDirection,
              r.snapshot.telegramSource &&
                asset.role === 'SCENE' &&
                'Verify canonical creator identity where visible and compare the planned opening pose, framing and background. Mark identity FAIL only for an observed mismatch. Use UNCERTAIN when the source crop or angle obscures the face. Hair type and natural texture should match the creator, while hairstyle may follow the source. Match source clothing, setting and camera angle. Additional tattoos from the source are allowed; do not fail or request removal for them alone. Do not fail solely for an obscured face or a compatible hairstyle. Never approve an observed source-performer identity.',
              c.imageReviewInstructions,
            ]
              .filter(Boolean)
              .join('\n\n')
              .slice(0, 20000),
          },
          !!revision,
        ))
      )
        return null;
      const review = await resultFor(ctx, r, reviewKey);
      const record = await getTask(ctx, r, reviewKey);
      const fingerprint = await imageFingerprint(ctx.db, ctx.orgId, fileId);
      const legacyOwnerApproval =
        !record?.reviewed_image_fingerprint &&
        decision?.acceptedReviewId === record?.id &&
        decision?.acceptedFingerprint === fingerprint;
      const sameReviewedUpload =
        record?.reviewed_image_fingerprint !== fingerprint &&
        record?.id &&
        (await reviewedSceneUploadUnchanged(ctx.db, ctx.orgId, r.id, record.id, fileId));
      if (
        review.taskType !== 'IMAGE_REVIEW' ||
        review.fileId !== fileId ||
        (record?.reviewed_image_fingerprint !== fingerprint && !legacyOwnerApproval && !sameReviewedUpload)
      )
        throw conflict('Reviewed image changed. Do not render.');
      const sourceScene = Boolean(r.snapshot.telegramSource && asset.role === 'SCENE');
      const failed = review.checks.some(
        (ch) => ch.status === 'FAIL' || (!sourceScene && ch.status === 'UNCERTAIN'),
      );
      const accepted = sourceScene
        ? sourceSceneReviewAccepted({ requiredChecks }, review)
        : imageReviewAccepted(
            { ...asset, requiredChecks, faceless: c.identityPolicy === 'FACELESS' },
            review,
          );
      if (accepted || (decision?.acceptedReviewId && decision.acceptedReviewId === record?.id)) {
        // Preserve the original review, including any uncertainty, for owner inspection.
        approved = fileId;
        break;
      }
      const repair =
        review.correction ||
        (r.snapshot.telegramSource && asset.role === 'SCENE' && failed
          ? 'Restore the canonical creator identity and match the planned opening pose and framing. Keep the source performer identity out of the scene.'
          : '');
      if (!failed || attempt >= c.imageCorrections || !repair) {
        throw conflict('Scene asset ' + (index + 1) + ' did not pass review. Owner review is required.');
      }
      correction = repair;
    }
    if (!approved) throw conflict('Scene asset did not pass review.');
    if (!primary && asset.role === 'SCENE' && asset.segmentIndexes.includes(0)) primary = approved;
    all.push(approved);
    for (const i of asset.segmentIndexes) sceneFiles[i]!.push(approved);
  }
  if (!primary || sceneFiles.some((s) => !s.length)) throw conflict('Missing approved scene reference.');
  return { sceneFiles, primary, all: [...new Set(all)] };
}
async function renderAssets(ctx: Ctx, r: Run): Promise<PreparedAssets> {
  if (r.snapshot.config.assetQuality) {
    const prepared = await sceneAssets(ctx, r, false);
    if (!prepared) throw conflict('Scene reference review is incomplete.');
    return prepared;
  }
  const image = await resultFor(ctx, r, 'IMAGE_GENERATION');
  const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
  if (image.taskType !== 'IMAGE_GENERATION' || plan.taskType !== 'PRODUCTION_PLANNING')
    throw conflict('Missing verified render inputs.');
  if (!(await isRunImage(ctx, r.id, r.project_id!, image.fileId)))
    throw conflict('Generated reference image is unavailable or outside this run.');
  return { primary: image.fileId, all: [image.fileId], sceneFiles: plan.segments.map(() => [image.fileId]) };
}

/**
 * Review the exact references persisted with the indexed H3 job.  Re-running the
 * earlier image-task parser here made the QA handoff fragile after a schema or
 * fingerprint change, even though the render itself was already valid.
 */
async function indexedReviewReferences(ctx: Ctx, r: Run, canonical: string[]) {
  const [job] = rows<{ segments: unknown }>(
    await ctx.db.execute(
      sql`select settings->'segments' as segments from generation_jobs
        where id=${r.job_id} and org_id=${ctx.orgId} and project_id=${r.project_id} and provider='comfyui-h3' and status='SUCCEEDED'`,
    ),
  );
  if (!job && r.snapshot.telegramSource) return null;
  const extra: string[] = [];
  if (Array.isArray(job?.segments)) {
    for (const segment of job.segments) {
      if (!segment || typeof segment !== 'object' || !Array.isArray((segment as { images?: unknown }).images))
        continue;
      for (const image of (segment as { images: unknown[] }).images) {
        if (image && typeof image === 'object' && typeof (image as { fileId?: unknown }).fileId === 'string')
          extra.push((image as { fileId: string }).fileId);
      }
    }
  }
  const references = r.snapshot.telegramSource
    ? telegramQAReferenceIds(canonical, extra, r.snapshot.telegramSource.sourceImageId)
    : [...new Set([...canonical, ...extra])].slice(0, 8);
  return references.length ? references : null;
}
async function optionalStageResult(ctx: Ctx, r: Run, key: WorkflowStage) {
  if (r.snapshot.skippedStages?.includes(stageKey(r, key))) return null;
  return resultFor(ctx, r, key);
}

function h3RunAudio(r: Run) {
  if (r.snapshot.config.h3Audio) return r.snapshot.config.h3Audio;
  const prepared = r.snapshot.preparedAudio;
  if (prepared && prepared.videoIndex === (r.snapshot.videoIndex ?? 1))
    return { audioFileId: prepared.audioFileId, audioStartSec: 0, rightsConfirmed: true as const };
  const sourceFileId = defaultSourceAudioFileId({
    sourceAudioFileId: r.snapshot.telegramSource?.sourceAudioFileId,
    h3Audio: r.snapshot.config.h3Audio,
    referenceAudio: r.snapshot.config.referenceAudio,
    referenceFromResearch: r.snapshot.config.referenceFromResearch,
    ttsAudio: r.snapshot.config.ttsAudio,
    preparedAudio: r.snapshot.preparedAudio,
  });
  return sourceFileId
    ? { audioFileId: sourceFileId, audioStartSec: 0, rightsConfirmed: true as const }
    : undefined;
}
async function dependencyOutput(ctx: Ctx, r: Run, stage: WorkflowStage) {
  if (r.snapshot.skippedStages?.includes(stageKey(r, stage))) return null;
  if (stage === 'RENDER') return { jobId: r.job_id, fileId: r.file_id };
  if (stage === 'VIDEO_REVIEW') return resultFor(ctx, r, stage + ':' + r.job_id);
  if (stage === 'AUDIO_PREPARATION') return h3RunAudio(r) ?? null;
  if (stage === 'IMAGE_GENERATION' && r.snapshot.config.assetQuality) return renderAssets(ctx, r);
  return resultFor(ctx, r, stage);
}

async function skipWorkflowStage(ctx: Ctx, r: Run, key: WorkflowStage, detail: string) {
  if (r.dagNode) {
    await setDagNode(ctx, r, 'SKIPPED', detail, null);
    await updateRun(ctx, { ...r, dagNode: undefined }, detail, { stage: r.stage + 1 });
    return;
  }
  const snapshot = {
    ...r.snapshot,
    skippedStages: [...(r.snapshot.skippedStages ?? []), stageKey(r, key)],
  };
  await ctx.db.execute(
    sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb where id=${r.id} and state='ACTIVE'`,
  );
  await updateRun(ctx, r, detail, { stage: r.stage + 1 });
}

async function advance(ctx: Ctx, r: Run, prequeue?: WorkflowStage) {
  const c = agentConfigSchema.parse(r.snapshot.config),
    refs = r.snapshot.referenceFileIds;
  const preparedDuration = r.snapshot.preparedAudio;
  if (
    c.durationMode === 'NARRATION' &&
    preparedDuration?.videoIndex === (r.snapshot.videoIndex ?? 1) &&
    preparedDuration.durationSec
  )
    c.durationSec = preparedDuration.durationSec;
  const stages = workflowStages(c),
    key = r.dagNode?.stage ?? prequeue ?? stages[r.stage];
  if (!key) {
    await updateRun(ctx, r, 'Workflow complete.', { state: 'COMPLETED' });
    return;
  }
  if (!prequeue && !r.dagNode) {
    for (const candidate of readyParallelStages(c, r.stage)) {
      if (!(await getTask(ctx, r, candidate))) await advance(ctx, r, candidate);
    }
  }
  const research = c.research === 'VIDIQ' && key !== 'RESEARCH' ? await resultFor(ctx, r, 'RESEARCH') : null;
  const backlog =
    c.research === 'BACKLOG'
      ? backlogBriefForIndex(r.snapshot.backlogBriefs, r.snapshot.videoIndex ?? 1)
      : undefined;
  const sourceInstructions = backlog ? backlogDirection + '\n\n' : '';
  const node = c.graph?.find((n) => n.stage === key);
  const dependencies: Partial<Record<WorkflowStage, unknown>> = {};
  const recoveredPlan =
    key === 'RENDER' &&
    r.snapshot.h3RecoveredJobId &&
    r.plan_id &&
    !node?.condition &&
    !node?.mappings?.length
      ? rows(
          await ctx.db
            .execute(sql`select id from production_plans where id=${r.plan_id} and org_id=${ctx.orgId}
        and job_id=${r.snapshot.h3RecoveredJobId} and project_id=${r.project_id}`),
        ).length > 0
      : false;
  for (const dep of node?.dependsOn ?? []) {
    // The existing render already captured and verified these images. Recovery
    // never reparses the old image reviews after scanner metadata changes.
    if (key === 'RENDER' && dep === 'IMAGE_GENERATION' && recoveredPlan) continue;
    dependencies[dep] = await dependencyOutput(ctx, r, dep);
  }
  if (node?.condition && !evaluateWorkflowCondition(node.condition, dependencies[node.condition.stage])) {
    if (prequeue) return;
    if (node.condition.onFalse === 'BLOCK') throw conflict('Workflow condition blocked ' + key + '.');
    await skipWorkflowStage(ctx, r, key, 'Workflow condition skipped ' + key + '.');
    return;
  }
  const mapped =
    r.dagNode && r.dagOutcomes
      ? resolveDagMappings(r.dagNode, r.dagOutcomes).context
      : mappedWorkflowInputs(node, dependencies);
  const dagDependencies = Object.fromEntries(
    (r.dagNode?.dependsOn ?? []).map((id) => [id, r.dagOutcomes?.[id]?.output ?? null]),
  );
  const instructions = (prior: unknown) =>
    (
      sourceInstructions +
      taskInstructions(
        r.dagNode && r.dagNode.id !== key
          ? { ...c, instructions: [c.instructions, r.dagNode.instructions].filter(Boolean).join('\n\n') }
          : c,
        c.graph || r.dagNode || r.snapshot.trigger
          ? {
              ...(backlog ? { prior } : {}),
              mapped,
              dependencies: r.dagNode ? dagDependencies : dependencies,
              trigger: r.snapshot.trigger,
              ...(!backlog ? { prior } : {}),
            }
          : prior,
        key,
      )
    ).slice(0, 19000);
  // Parallel admissions never move the durable cursor. It joins all tasks in topological order.
  const available = (stage: WorkflowStage) =>
    r.dagNode
      ? !!r.dagNode.dependsOn.includes(stage) && r.dagOutcomes?.[stage]?.state === 'COMPLETED'
      : stages.includes(stage) &&
        stages.indexOf(stage) < r.stage &&
        (!c.parallelCreative || !!node?.dependsOn.includes(stage));
  const common = {
    brandId: r.brand_id,
    projectId: r.project_id,
    instructions: instructions(research),
  };
  const next = async () => {
    if (!prequeue) await updateRun(ctx, r, key + ' completed.', { stage: r.stage + 1 });
  };
  if (r.production_run_id)
    await ctx.db.execute(
      sql`update production_runs set updated_at=now() where id=${r.production_run_id} and state='ACTIVE'`,
    );
  if (key === 'RESEARCH') {
    if (
      await queueStage(ctx, r, key, {
        ...common,
        taskType: 'RESEARCH',
        provider: 'VIDIQ',
        query: c.researchQuery!,
        reservedCredits: c.vidiqWatch ? 15 : 5,
        watch: c.vidiqWatch,
      })
    )
      await next();
    return;
  }
  if (key === 'ANALYTICS_REVIEW') {
    const existing = await getTask(ctx, r, key);
    const input = existing ? null : await verifiedAnalytics(ctx, r.brand_id, c.analyticsDays);
    if (!existing && !input?.length && prequeue) return;
    if (!existing && !input?.length && c.skipOptionalAnalytics) {
      await skipWorkflowStage(ctx, r, key, 'Optional analytics skipped: no verified publication data.');
      return;
    }
    if (!existing && !input?.length)
      throw conflict(
        'No verified publication metrics in the selected window. Sync the creator accounts first.',
      );
    if (!existing) {
      await queueStage(ctx, r, key, {
        ...common,
        taskType: key,
        days: c.analyticsDays,
        observations: input!,
      });
      return;
    }
    if (existing.state !== 'COMPLETED') {
      await updateRun(
        ctx,
        r,
        key + ' · ' + (existing.error_code ?? existing.state),
        active.includes(existing.state) ? {} : { state: 'BLOCKED' },
      );
      return;
    }
    await persistAnalyticsLearning(ctx, r.id, existing.id);
    await next();
    return;
  }
  if (key === 'CONTENT_STRATEGY') {
    const insights = available('ANALYTICS_REVIEW')
      ? await optionalStageResult(ctx, r, 'ANALYTICS_REVIEW')
      : null;
    if (
      await queueStage(ctx, r, key, {
        ...common,
        taskType: key,
        instructions: instructions({ research, insights }),
      })
    )
      await next();
    return;
  }
  if (key === 'SCRIPT_GENERATION') {
    const prior = r.dagNode
      ? (r.dagNode.dependsOn
          .map((id) => r.dagOutcomes?.[id]?.output)
          .find((v) => v && typeof v === 'object' && 'taskType' in v && v.taskType === 'CONTENT_STRATEGY') ??
        null)
      : await optionalStageResult(ctx, r, 'CONTENT_STRATEGY');
    if (!prior) {
      if (prequeue) return;
      throw conflict('Script requires a completed content strategy.');
    }
    const narration = c.ttsAudio
      ? 'Return only the exact words to be spoken in the script field, without labels, timecodes, stage directions, quotes or markdown. Write original dialogue that fits comfortably in ' +
        c.durationSec +
        ' seconds, with natural pauses. Leave time for a brief ending pause.\n\n'
      : '';
    if (
      await queueStage(ctx, r, key, {
        ...common,
        taskType: key,
        instructions: (narration + instructions(prior)).slice(0, 19000),
      })
    )
      await next();
    return;
  }
  if (key === 'PRODUCTION_PLANNING') {
    const timing =
      c.workflow === 'H3_SHORT' && c.h3SegmentSeconds !== undefined && r.snapshot.telegramSource
        ? 'Reference-driven timing: evaluate movement completion, camera cuts, audio beats and face-visibility changes in priority order. Use ranked cut evidence, not arbitrary equal-length slicing. Prefer 4-second shots where natural motion/audio boundaries permit. Never split in the middle of a repetition if a nearby safe boundary exists. Choose exercise-aware, contiguous cuts. Total exactly ' +
          c.durationSec +
          ' seconds, each frame-aligned segment 1–' +
          c.h3SegmentSeconds +
          ' seconds, at most eight segments. Fractional beat-aligned source boundaries are allowed; durations must sum to the exact source duration. Preserve one-to-one real-time cadence and avoid cutting mid repetition when possible.\n\n'
        : c.workflow === 'H3_SHORT' && c.h3SegmentSeconds !== undefined
          ? 'Authoritative workflow timing: exactly ' +
            h3SegmentDurations(c.durationSec, c.h3SegmentSeconds).join(' + ') +
            ' seconds in order. This overrides any illustrative timing in agent, skill, memory or imported workflow instructions. Preserve total duration and continuity.\n\n'
          : '';
    if (
      await queueStage(ctx, r, key, {
        ...common,
        projectId: r.project_id!,
        taskType: key,
        ...(backlog?.styleReferenceId ? { styleReferenceId: backlog.styleReferenceId } : {}),
        ...(r.snapshot.telegramSource ? { referenceInputId: r.snapshot.telegramInputId } : {}),
        durationSec: c.durationSec,
        aspect: c.aspect,
        ...(r.snapshot.telegramSource ? { sourceDurationSec: r.snapshot.telegramSource.duration } : {}),
        instructions: (
          (r.snapshot.telegramSource
            ? 'Return a source-anchored scene plan. For every segment include sourceStartSec and sourceEndSec in seconds within the supplied source duration; action; facialExpression; startingPose; endingPose; camera; wardrobe; environment; and qualityCriteria. Describe the observed expression timeline precisely (focused eyes, brow tension, smile, mouth opening, exertion, breathing or recovery) and preserve its changes across the segment. Keep source ranges chronological, contiguous and covering the complete source clip. Each generated durationSec must equal its sourceEndSec minus sourceStartSec within two frames; the summed durations must equal the requested output duration. Use one-to-one real-time cadence with no temporal retiming. Use only observed evidence, label uncertainty in qualityCriteria, and never infer unseen repetitions or motion.\n\n'
            : '') +
          (backlog?.styleReferenceId
            ? styleReferenceDirection +
              '\n\nRetrieve input.styleReferenceId using kemokem_agent_task_reference before returning the plan.\n\n'
            : '') +
          (r.snapshot.telegramSource
            ? 'Inspect the assigned Telegram source contact sheets via kemokem_agent_task_frames before planning. Identify spins, forward/backward movement, hair flicks, pose changes, camera framing changes and repeated dance beats; avoid cutting those continuous movements unless a complete phase ends. Preserve beat-driven scene changes when observed. Treat them solely as motion, wardrobe and setting evidence; never adopt source identity. Frame sampling cannot prove continuous motion. Provisional motion cuts are advisory; respect the current workflow timing. Source summary: ' +
              JSON.stringify(r.snapshot.telegramSource) +
              '\n\n'
            : '') +
          timing +
          (c.workflow === 'LTX_SHORT' ? ltxSceneBrief(c) + '\n\n' : '') +
          sceneReferenceDirection(r) +
          '\n\n' +
          instructions({
            research,
            strategy: available('CONTENT_STRATEGY')
              ? await optionalStageResult(ctx, r, 'CONTENT_STRATEGY')
              : null,
            script:
              c.ttsAudio || c.research === 'BACKLOG' || available('SCRIPT_GENERATION')
                ? await optionalStageResult(ctx, r, 'SCRIPT_GENERATION')
                : null,
            insights: available('ANALYTICS_REVIEW')
              ? await optionalStageResult(ctx, r, 'ANALYTICS_REVIEW')
              : null,
          })
        ).slice(0, 19000),
      })
    ) {
      const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
      if (plan.taskType !== 'PRODUCTION_PLANNING') throw conflict('Invalid production plan.');
      assertH3SegmentDurations(
        c,
        plan.segments,
        !!r.snapshot.telegramSource,
        r.snapshot.telegramSource?.duration,
      );
      if (r.snapshot.telegramSource)
        assertSourceReferenceTiming(r.snapshot.telegramSource.duration, plan.segments);
      await next();
    }
    return;
  }
  if (key === 'ASSET_PLANNING') {
    const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
    if (plan.taskType !== 'PRODUCTION_PLANNING') throw conflict('Invalid production plan.');
    const candidates =
      c.assetMode === 'GENERATE_NEW'
        ? []
        : (await approvedAgentAssets(ctx, r.brand_id)).filter(
            (a) => !sceneReferenceIds(r).includes(a.fileId),
          );
    if (
      await queueStage(ctx, r, key, {
        ...common,
        projectId: r.project_id!,
        taskType: 'ASSET_PLANNING',
        segmentCount: plan.segments.length,
        maxAssets: c.workflow === 'H3_SHORT' ? Math.min(8, plan.segments.length) : c.maxSceneAssets,
        faceless: c.identityPolicy === 'FACELESS',
        sceneRequirements: plan.segments.map((segment, index) => sceneDetails(segment, index)),
        candidates,
        instructions: (
          (c.identityPolicy === 'FACELESS'
            ? 'No character required: for SCENE require setting and artifacts; for WARDROBE require wardrobe and artifacts. Do not require identity or anatomy unless actually relevant.\n\n'
            : '') +
          (c.workflow === 'LTX_SHORT'
            ? ltxSceneBrief(c) + ' Return exactly one SCENE asset covering every segment.\n\n'
            : '') +
          (c.assetMode === 'LIBRARY_ONLY'
            ? 'Reuse a suitable approved scene candidate; do not request generation.\n\n'
            : '') +
          (c.workflow === 'H3_SHORT' && c.assetQuality
            ? "Produce exactly one SCENE asset for every planned segment. Each SCENE asset must cover exactly one segmentIndex, with no gaps or shared all-segment reference. Match that shot's opening pose, expression and camera framing while preserving canonical identity and the appropriate wardrobe.\n\n"
            : '') +
          sceneReferenceDirection(r) +
          '\n\n' +
          instructions({ brief: plan.brief, styleBrief: plan.styleBrief, imagePrompt: plan.imagePrompt })
        ).slice(0, 20000),
      })
    )
      await next();
    return;
  }
  if (key === 'IMAGE_GENERATION') {
    if (c.assetQuality && (!r.dagNode || r.dagNode.id === 'IMAGE_GENERATION')) {
      if (await sceneAssets(ctx, r, true)) await next();
      return;
    }
    let imageInstructions = common.instructions;
    if (isVideo(c) && (!r.dagNode || r.dagNode.id === 'IMAGE_GENERATION')) {
      const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
      if (plan.taskType !== 'PRODUCTION_PLANNING') throw conflict('Invalid plan.');
      imageInstructions = instructions({
        styleBrief: plan.styleBrief,
        imagePrompt: plan.imagePrompt,
        brief: plan.brief,
      });
    }
    if (
      await queueStage(ctx, r, key, {
        ...common,
        projectId: r.project_id!,
        taskType: 'IMAGE_GENERATION',
        referenceFileIds: sceneReferenceIds(r),
        aspect: c.aspect,
        instructions: [
          c.workflow === 'LTX_SHORT' ? ltxSceneBrief(c) : '',
          sceneReferenceDirection(r),
          imageInstructions,
        ]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 20000),
      })
    )
      await next();
    return;
  }
  if (key === 'REFERENCE_INGESTION') {
    if (
      !r.dagNode ||
      !c.referenceFromResearch ||
      !r.project_id ||
      !research ||
      research.taskType !== 'RESEARCH'
    )
      throw conflict('Missing research reference selection.');
    if (!(await listReferenceSources(ctx, c.brandId)).length)
      throw conflict('Approve a downloadable reference source before reference ingestion.');
    const videoId = research.analysis?.videoId ?? research.findings[0]?.videoId;
    if (!videoId) throw conflict('Research did not identify a reference video.');
    const result = await nativeWorkflowResult(ctx, r.id, r.snapshot.videoIndex ?? 1, r.dagNode.id, {
      kind: 'REFERENCE_INGESTION',
      videoId,
      requestId: r.project_id,
    });
    if (!result) {
      await updateRun(ctx, r, 'Waiting for authorized reference media.');
      return;
    }
    const snapshot = {
      ...r.snapshot,
      preparedReference: { videoIndex: r.snapshot.videoIndex ?? 1, videoId, fileId: result.fileId },
    };
    await ctx.db.execute(
      sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb where id=${r.id} and state='ACTIVE'`,
    );
    await next();
    return;
  }
  if (key === 'AUDIO_PREPARATION') {
    let audio = h3RunAudio(r);
    if (!audio && c.ttsAudio) {
      if (!r.dagNode || !r.plan_id || !r.project_id) throw conflict('Missing narration workflow context.');
      const script = await resultFor(ctx, r, 'SCRIPT_GENERATION');
      if (script.taskType !== 'SCRIPT_GENERATION') throw conflict('Missing completed narration script.');
      const [existing] = rows<{ status: string; workerId: string; error: string | null }>(
        await ctx.db.execute(sql`select status,settings->>'workerId' as "workerId",error
          from generation_jobs where id=${r.plan_id} and org_id=${ctx.orgId}
          and project_id=${r.project_id} and provider=${c.ttsAudio.provider === 'VOICESTUDIO' ? 'comfyui-voicestudio-tts' : 'comfyui-qwen-tts'}
          and settings->>'narrationRunId'=${r.id}`),
      );
      if (!existing) {
        const tts = c.ttsAudio;
        if (tts.provider === 'VOICESTUDIO') {
          const reports = await voiceStudioWorkers(ctx);
          let worker = reports.find((w) => w.id === tts.workerId);
          if (tts.workerMode === 'AUTO') {
            worker = undefined;
            const candidates = (await listWorkflowWorkers(ctx))
              .filter((w) => w.enabled && !w.busy && w.queued === 0)
              .sort(workflowWorkerPriority);
            for (const candidate of candidates) {
              const report = reports.find(
                (w) =>
                  w.id === candidate.id &&
                  w.available &&
                  w.ready &&
                  w.profiles.some((p) => p.id === tts.profileId && p.revision === tts.profileRevision),
              );
              if (report && (await readWorkerQueue(candidate.baseUrl)) === 'free') {
                worker = report;
                break;
              }
            }
          }
          if (!worker?.available) {
            await waitForDependency(
              ctx,
              r,
              'Waiting for a compatible VoiceStudio agent with the exact approved profile and free GPU.',
            );
            return;
          }
          await verifyVoiceStudioSelection(ctx, { ...tts, workerId: worker.id, workerMode: 'PINNED' });
          await spendAgentReservation(ctx, r.id, { renders: 1 });
          await queueVoiceStudio(
            ctx,
            {
              requestId: r.plan_id,
              projectId: r.project_id,
              brandId: c.brandId,
              workerId: worker.id,
              profileId: tts.profileId,
              profileRevision: tts.profileRevision,
              text: script.script,
              speed: tts.speed,
              rightsConfirmed: true,
            },
            r.id,
          );
          await updateRun(ctx, r, 'Original narration queued on VoiceStudio.');
        } else {
          verifyQwenPreset(tts.voice);
          const workerId =
            c.workerMode === 'AUTO'
              ? await selectWorkflowWorker(ctx, 'H3_SHORT', c.h3SegmentSeconds ?? c.durationSec)
              : c.workerId;
          if (!workerId || !(await workflowWorkerReachable(ctx, workerId))) {
            await waitForDependency(ctx, r, 'Waiting for a compatible narration GPU.');
            return;
          }
          await spendAgentReservation(ctx, r.id, { renders: 1 });
          await queueQwenPreset(
            ctx,
            {
              requestId: r.plan_id,
              projectId: r.project_id,
              workerId,
              voice: tts.voice,
              text: script.script,
              rightsConfirmed: true,
            },
            r.id,
          );
          await updateRun(ctx, r, 'Original narration queued on Qwen.');
        }
        return;
      }
      if (['FAILED', 'CANCELLED'].includes(existing.status))
        throw conflict('Narration failed: ' + (existing.error ?? existing.status));
      if (existing.status !== 'SUCCEEDED') {
        await updateRun(ctx, r, 'Waiting for original narration: ' + existing.status);
        return;
      }
      const scanner = await workflowUploadScanner(ctx);
      if (scanner === 'MISSING') throw conflict('Configure the dedicated audio indexing root.');
      if (scanner === 'OFFLINE') {
        await waitForDependency(ctx, r, 'Waiting for scanner to index completed narration.');
        return;
      }
      const result = await nativeWorkflowResult(ctx, r.id, r.snapshot.videoIndex ?? 1, r.dagNode.id, {
        kind: 'AUDIO_PREPARATION',
        ttsJobId: r.plan_id,
        duration: r.snapshot.config.durationSec,
        ...(c.durationMode === 'NARRATION' ? { durationMode: c.durationMode } : {}),
        requestId: r.plan_id,
      });
      if (!result) {
        await updateRun(ctx, r, 'Waiting for measured and indexed original narration.');
        return;
      }
      if (c.durationMode === 'NARRATION') {
        if (!result.durationSec) throw conflict('Measured narration duration is missing.');
        c.durationSec = result.durationSec;
      }
      const snapshot = {
        ...r.snapshot,
        preparedAudio: {
          videoIndex: r.snapshot.videoIndex ?? 1,
          audioFileId: result.fileId,
          ...(result.durationSec ? { durationSec: result.durationSec } : {}),
        },
      };
      await ctx.db.execute(sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb
        where id=${r.id} and state='ACTIVE'`);
      audio = { audioFileId: result.fileId, audioStartSec: 0, rightsConfirmed: true };
    }
    const prepared = r.snapshot.preparedReference;
    const source =
      c.referenceAudio ??
      (c.referenceFromResearch && prepared?.videoIndex === (r.snapshot.videoIndex ?? 1)
        ? {
            videoFileId: prepared.fileId,
            startSec: c.referenceFromResearch.startSec,
            rightsConfirmed: true as const,
          }
        : undefined);
    if (!audio && source && r.project_id && r.plan_id) {
      await verifyReferenceAudio(ctx, c.brandId, source, c.durationSec);
      const result = r.dagNode
        ? await nativeWorkflowResult(ctx, r.id, r.snapshot.videoIndex ?? 1, r.dagNode.id, {
            kind: 'AUDIO_PREPARATION',
            source,
            duration: c.durationSec,
            requestId: r.plan_id,
          })
        : null;
      if (r.dagNode && !result) {
        await updateRun(ctx, r, 'Waiting for reference audio extraction.');
        return;
      }
      const fileId =
        result?.fileId ??
        (await extractReferenceAudio(ctx, c.brandId, r.project_id, source, c.durationSec, r.plan_id));
      const snapshot = {
        ...r.snapshot,
        preparedAudio: { videoIndex: r.snapshot.videoIndex ?? 1, audioFileId: fileId },
      };
      await ctx.db.execute(
        sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb where id=${r.id} and state='ACTIVE'`,
      );
      audio = { audioFileId: fileId, audioStartSec: 0, rightsConfirmed: true };
    }
    if (!audio) throw conflict('Missing owner-approved audio selection.');
    await verifyCreatorAudio(
      ctx,
      c,
      audio,
      c.ttsAudio ? r.project_id! : undefined,
      c.workflow === 'H3_SHORT',
    );
    await updateRun(ctx, r, 'Authorized creator audio verified and indexed; ready for video preparation.', {
      stage: r.stage + 1,
    });
    return;
  }
  if (key === 'RENDER') {
    // An H3 submission is immutable: poll its existing production plan and job
    // without re-reading source style fingerprints or regenerating scene assets.
    // Scanner metadata can change after submission even while ComfyUI renders.
    if (c.workflow === 'H3_SHORT' && r.plan_id) {
      const [submitted] = rows<{ state: string; job_id: string | null }>(
        await ctx.db.execute(sql`select state,job_id from production_plans
          where id=${r.plan_id} and org_id=${r.org_id} and project_id=${r.project_id}`),
      );
      if (submitted?.job_id) {
        const [activeJob] = rows<{ status: string; file_id: string | null }>(
          await ctx.db.execute(sql`select j.status,
            (select f.id from generation_outputs o join file_instances f
              on f.id=o.file_instance_id and f.org_id=o.org_id
              where o.job_id=j.id and o.org_id=j.org_id and o.output_role='final'
              and f.availability='AVAILABLE' and f.archived_at is null and f.file_type='VIDEO'
              order by o.created_at desc limit 1) as file_id
            from generation_jobs j where j.id=${submitted.job_id} and j.org_id=${r.org_id}
            and j.project_id=${r.project_id}`),
        );
        if (!activeJob || ['FAILED', 'CANCELLED'].includes(activeJob.status))
          throw conflict('Render failed; inspect exact job before retrying.');
        if (
          activeJob.status !== 'SUCCEEDED' ||
          !activeJob.file_id ||
          !['QUALITY', 'REVIEW', 'PASSED'].includes(submitted.state)
        ) {
          await updateRun(ctx, r, 'Waiting for indexed H3 output.');
          return;
        }
        await updateRun(ctx, r, 'Exact render indexed.', {
          stage: r.stage + 1,
          jobId: submitted.job_id,
          fileId: activeJob.file_id,
        });
        return;
      }
    }
    const plan = await resultFor(ctx, r, 'PRODUCTION_PLANNING');
    if (plan.taskType !== 'PRODUCTION_PLANNING') throw conflict('Missing verified render inputs.');
    const images = await renderAssets(ctx, r);
    if (
      c.workflow === 'LTX_SHORT' &&
      (images.all.length !== 1 ||
        images.sceneFiles.some((files) => files.length !== 1 || files[0] !== images.primary))
    )
      throw conflict('LTX requires exactly one consolidated starting image.');
    if (
      c.workflow === 'LTX_SHORT' &&
      c.ltx?.scenePreset === 'PODCAST' &&
      (!c.assetQuality ||
        sceneReferenceIds(r).includes(images.primary) ||
        !(await isRunImage(ctx, r.id, r.project_id!, images.primary)))
    )
      throw conflict(
        'Podcast LTX requires the new reviewed scene image, not a canonical or style reference.',
      );
    assertH3SegmentDurations(c, plan.segments, !!r.snapshot.telegramSource);
    if (r.snapshot.telegramSource)
      assertSourceReferenceTiming(r.snapshot.telegramSource.duration, plan.segments);
    if (
      r.snapshot.telegramSource &&
      (refs.includes(r.snapshot.telegramSource.sourceImageId) ||
        images.sceneFiles.some(
          (files) =>
            !files.some((id) => id !== r.snapshot.telegramSource!.sourceImageId && !refs.includes(id)),
        ))
    )
      throw conflict('Every reference clip needs a reviewed creator scene, not the source performer still.');
    // Validate both exact project inputs before reserving a video GPU or queuing a job.
    const ltxAudio =
      c.workflow === 'LTX_SHORT' && !r.job_id
        ? c.ttsAudio
          ? h3RunAudio(r)
          : await verifyLtxAudio(ctx, c)
        : undefined;
    if (c.workflow === 'LTX_SHORT' && !r.job_id) {
      if (!ltxAudio || !c.ltx) throw conflict('LTX requires the completed indexed image and narration.');
      await verifyCreatorAudio(ctx, c, ltxAudio, c.ttsAudio ? r.project_id! : undefined);
      if (
        c.durationMode === 'NARRATION' &&
        (preparedDuration?.videoIndex !== (r.snapshot.videoIndex ?? 1) || !preparedDuration.durationSec)
      )
        throw conflict('LTX is waiting for measured narration duration.');
    }
    const requiredSeconds =
      c.workflow === 'H3_SHORT'
        ? Math.max(...plan.segments.map((segment) => segment.durationSec))
        : c.durationSec;
    const [existingPlan] =
      c.workflow === 'H3_SHORT'
        ? rows<{ workerId: string }>(
            await ctx.db.execute(
              sql`select payload->'form'->>'workerId' as "workerId" from production_plans where id=${r.plan_id} and org_id=${r.org_id}`,
            ),
          )
        : [];
    if (c.workerMode === 'AUTO' && !r.job_id && !existingPlan) {
      const selected = await selectWorkflowWorker(
        ctx,
        c.workflow,
        requiredSeconds,
        c.ltx?.loraName,
        c.ttsAudio?.provider === 'VOICESTUDIO',
      );
      if (!selected) {
        await waitForDependency(
          ctx,
          r,
          'Waiting in GPU queue for an available compatible worker (' +
            requiredSeconds +
            ' seconds per generation).',
        );
        return;
      }
      c.workerId = selected;
    }
    if (
      !r.job_id &&
      !existingPlan &&
      !(await workflowWorkerCompatible(ctx, c.workflow, requiredSeconds, c.workerId))
    ) {
      await waitForDependency(
        ctx,
        r,
        'Waiting in GPU queue: assigned worker policy does not support ' +
          requiredSeconds +
          ' seconds per generation. Adjust the worker policy or use Auto on a new run.',
      );
      return;
    }
    // Offline workers are not a reason to create duplicate generation jobs.
    if (!r.job_id && !existingPlan && !(await workflowWorkerReachable(ctx, c.workerId))) {
      await waitForDependency(ctx, r, 'Assigned ComfyUI queue is unreachable; waiting for a live response.');
      await notify(ctx.db, {
        orgId: ctx.orgId,
        userId: r.owner_id,
        type: 'agent.run.admission',
        dedupeKey: 'agent-worker-offline:' + r.id,
        title: 'Agent waiting for GPU',
        body: 'The assigned ComfyUI queue is unreachable; no new render has been submitted.',
        severity: 'WARNING',
        deepLink: '/agents',
      });
      return;
    }
    if (c.workflow === 'LTX_SHORT') {
      if (!r.job_id) {
        if (!ltxAudio || !c.ltx || !c.workerId) throw conflict('LTX render inputs are incomplete.');
        const audio = ltxAudio;
        const inventory = await listWorkerLoras(ctx, c.workerId).catch(() => null);
        if (!inventory?.loras.includes(c.ltx.loraName)) {
          await waitForDependency(ctx, r, 'Waiting for a compatible LTX worker with the selected LoRA.');
          return;
        }
        const workflow = ltxApiWorkflow();
        if (!workflow) throw badRequest('LTX workflow is not installed.');
        await spendAgentReservation(ctx, r.id, { renders: 1 });
        const [width, height] =
          c.aspect === '9:16' ? [576, 1024] : c.aspect === '16:9' ? [1024, 576] : [768, 768];
        await ctx.db.execute(
          sql`update creative_projects set title=${plan.title},brief=${plan.brief},updated_at=now() where id=${r.project_id} and org_id=${r.org_id} and stage='DRAFT'`,
        );
        const generated = await generateLtx(
          ctx,
          {
            projectId: r.project_id,
            workerId: c.workerId,
            imageFileId: images.primary,
            audioFileId: audio.audioFileId,
            audioStartSec: audio.audioStartSec,
            durationSec: c.durationSec,
            prompt:
              c.ltx.motionPrompt ??
              [plan.masterPrompt, ...plan.segments.map((s) => s.prompt)].join('\n').slice(0, 16000),
            negativePrompt:
              c.ltx.scenePreset === 'PODCAST'
                ? 'identity change, face morphing, distorted lips, bad teeth, lip sync mismatch, robotic motion, frozen frame, flickering, abrupt cut, camera zoom, shaky camera, extra limbs, bad anatomy, microphone obstruction, captions, watermarks, logos'
                : workflow.preset.negativePrompt,
            width: width!,
            height: height!,
            fps: 30,
            loraName: c.ltx.loraName,
            loraStrength: c.ltx.loraStrength,
            upscaleWidth: width!,
            upscaleHeight: height!,
            wantUpscale: false,
            imageUploadName: null,
            imageUploadWorkerId: null,
            audioUploadName: null,
            audioUploadWorkerId: null,
          },
          { skipDraft: true },
        );
        const jobId = generated.job.id;
        await ctx.db.execute(
          sql`update generation_jobs set settings=settings||${JSON.stringify({ nativeAgentRunId: r.id, productionRunId: r.production_run_id, sourceEvidence: backlog ? JSON.stringify({ source: 'CONTENT_BACKLOG', backlogId: backlog.id, concept: backlog.concept }) : research ? JSON.stringify({ hostReported: true, source: research }).slice(0, 20000) : 'Original owner-directed content', creativeOwner: 'chatgpt', postProduction: { phase: 'WAIT_INDEX' } })}::jsonb where id=${jobId} and org_id=${r.org_id}`,
        );
        await ctx.db.execute(
          sql`update production_runs set planning_state='PLANNED',planning_detail='Native LTX render queued.',updated_at=now() where id=${r.production_run_id}`,
        );
        await setAutomatedProjectStage(
          ctx.db,
          r.org_id,
          r.project_id,
          'IN_PROGRESS',
          'Native LTX render queued.',
        );
        await runEvent(ctx.db, r.org_id, r.production_run_id, 'RENDER_QUEUED', 'LTX render queued.', jobId);
        await updateRun(ctx, r, 'LTX render queued.', { jobId });
        return;
      }
      const [job] = rows<{ status: string; file_id: string | null }>(
        await ctx.db.execute(sql`
    select j.status,(select f.id from generation_outputs o join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
     where o.job_id=j.id and o.org_id=j.org_id and o.output_role='original' and f.availability='AVAILABLE' and f.archived_at is null
     and f.file_type='VIDEO' order by o.created_at desc limit 1) as file_id
    from generation_jobs j where j.id=${r.job_id} and j.org_id=${r.org_id} and j.project_id=${r.project_id} and j.settings->>'nativeAgentRunId'=${r.id}`),
      );
      if (!job || ['FAILED', 'CANCELLED'].includes(job.status))
        throw conflict('LTX render failed; inspect exact job before retrying.');
      if (job.status !== 'SUCCEEDED' || !job.file_id) {
        await updateRun(ctx, r, 'Waiting for indexed LTX original output.');
        return;
      }
      await updateRun(ctx, r, 'Exact LTX output indexed.', { stage: r.stage + 1, fileId: job.file_id });
      return;
    }
    const [existing] = rows<{ state: string; job_id: string | null; detail: string | null }>(
      await ctx.db.execute(
        sql`select state,job_id,detail from production_plans where id=${r.plan_id} and org_id=${r.org_id} and project_id=${r.project_id}`,
      ),
    );
    if (!existing) {
      const audio = h3RunAudio(r);
      if ((c.h3Audio || c.referenceAudio || c.referenceFromResearch || c.ttsAudio) && !audio)
        throw conflict('Audio preparation is incomplete.');
      if (audio) await verifyCreatorAudio(ctx, c, audio, c.ttsAudio ? r.project_id! : undefined, true);
      // Preserve project creation/audit and existing production plan idempotency. No billable fallback.
      await ctx.db.execute(
        sql`update creative_projects set title=${plan.title},brief=${plan.brief},updated_at=now() where id=${r.project_id} and org_id=${r.org_id} and stage='DRAFT'`,
      );
      await spendAgentReservation(ctx, r.id, { renders: 1 + c.maxRegenerations });
      const form = {
        projectId: r.project_id,
        workerId: c.workerId,
        // Persist the approved generated scene as the primary H3 image. The
        // per-segment image list still carries the canonical identity reference
        // alongside it, but leaving this null made the render receipt look like
        // no image had been handed off.
        imageFileId: images.primary,
        imageUploadName: null,
        imageUploadWorkerId: null,
        prompt: plan.masterPrompt,
        aspectRatio: c.aspect,
        megapixels: 1,
        audioLocked: true,
        shareAudio: false,
        // Telegram footage is motion/camera guidance for creator replacement.
        // Locking it creates a locked video track and can preserve the source
        // subject instead of rendering the approved creator image.
        videoLocked: false,
        shareVideo: false,
        segments: plan.segments.map((s, index) => ({
          ...s,
          prompt: r.snapshot.telegramSource
            ? telegramH3Prompt(
                // Timed expression instructions precede the generic scene description
                // so H3's prompt truncation cannot discard this critical evidence.
                (r.snapshot.telegramSource.anonymizedMotion
                  ? h3ExpressionTiming(
                      r.snapshot.telegramSource.anonymizedMotion.expressionTimeline,
                      s.sourceStartSec ?? 0,
                      s.sourceEndSec ?? s.durationSec,
                    ) + '\n\n'
                  : '') + sceneDetails(s, index),
                new Set(refs).size,
                r.snapshot.telegramSource.anonymizedMotion?.creator ?? null,
              )
            : sceneDetails(s, index),
          // Keep the exact source span, including its fractional last second;
          // the planning schema rounds only for GPU shot budgeting.
          durationSec: r.snapshot.telegramSource ? s.sourceEndSec! - s.sourceStartSec! : s.durationSec,
          taskMode: 'ref',
          continuity: index === 0 || (s.camera && /cut|switch|new shot/i.test(s.camera)) ? 'shot' : 'context',
          refImageSize: 'max',
          audioFileId: audio?.audioFileId ?? null,
          audioTrim: !!audio,
          audioStartSec: audio
            ? audio.audioStartSec +
              (r.snapshot.telegramSource
                ? s.sourceStartSec!
                : plan.segments.slice(0, index).reduce((n, segment) => n + segment.durationSec, 0))
            : null,
          audioUseSec: audio
            ? r.snapshot.telegramSource
              ? s.sourceEndSec! - s.sourceStartSec!
              : s.durationSec
            : null,
          audioUploadName: null,
          audioUploadWorkerId: null,
          // Protected new Ananya runs must use the indexed anonymized motion file.
          // Pre-existing snapshots retain their historical source path.
          videoFileId: r.snapshot.telegramSource ? h3TelegramMotionId(r.snapshot.telegramSource) : null,
          videoUploadName: null,
          videoUploadWorkerId: null,
          videoTrim: !!r.snapshot.telegramSource,
          videoStartSec: r.snapshot.telegramSource ? s.sourceStartSec! : null,
          videoUseSec: r.snapshot.telegramSource ? s.sourceEndSec! - s.sourceStartSec! : null,
          // The source MP4 conveys motion; source performer stills must never be H3 appearance references.
          images: (r.snapshot.telegramSource
            ? telegramH3ImageIds(refs, images.sceneFiles[index]!, r.snapshot.telegramSource.sourceImageId)
            : [...new Set([...refs, ...images.sceneFiles[index]!])]
          ).map((fileId) => ({
            fileId,
            uploadName: null,
            uploadWorkerId: null,
            shared: refs.includes(fileId),
          })),
        })),
      };
      await submitProductionPlan(
        ctx,
        productionPlanInputSchema.parse({
          runId: r.production_run_id,
          form,
          sourceEvidence: backlog
            ? JSON.stringify({ source: 'CONTENT_BACKLOG', backlogId: backlog.id, concept: backlog.concept })
            : research
              ? JSON.stringify({ hostReported: true, source: research }).slice(0, 20000)
              : 'Original owner-directed content; no external research claimed.',
          brief: plan.brief,
          assets: [],
          qualityReferenceFileIds: [...new Set([...refs, images.primary])].slice(0, 4),
          requireAudio: !!audio,
          requireLipSync: false,
          requirePhysicalAccuracy: true,
          maxRegenerations: c.maxRegenerations,
          acceptBillableQuality: false,
          qualityProvider: 'chatgpt',
        }),
        r.plan_id!,
        r.id,
      );
      await updateRun(ctx, r, 'H3 production plan saved.');
      return;
    }
    if (['FAILED', 'STOPPED'].includes(existing.state)) throw conflict('H3 plan requires review.');
    if (existing.state === 'REVIEW' && !existing.job_id)
      throw conflict('H3 plan requires review before render.');
    if (!existing.job_id) {
      await updateRun(ctx, r, 'H3 ' + existing.state);
      return;
    }
    const [job] = rows<{ status: string; file_id: string | null }>(
      await ctx.db.execute(sql`
   select j.status,(select f.id from generation_outputs o join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
     where o.job_id=j.id and o.org_id=j.org_id and o.output_role='final' and f.availability='AVAILABLE' and f.archived_at is null and f.file_type='VIDEO'
     order by o.created_at desc limit 1) as file_id
   from generation_jobs j where j.id=${existing.job_id} and j.org_id=${r.org_id} and j.project_id=${r.project_id}`),
    );
    if (!job || ['FAILED', 'CANCELLED'].includes(job.status))
      throw conflict('Render failed; inspect exact job before retrying.');
    if (
      job.status !== 'SUCCEEDED' ||
      !job.file_id ||
      !['QUALITY', 'REVIEW', 'PASSED'].includes(existing.state)
    ) {
      await updateRun(ctx, r, 'Waiting for indexed H3 output.');
      return;
    }
    await updateRun(ctx, r, 'Exact render indexed.', {
      stage: r.stage + 1,
      jobId: existing.job_id,
      fileId: job.file_id,
    });
    return;
  }
  if (key === 'VIDEO_REVIEW') {
    const production = (await resultFor(ctx, r, 'PRODUCTION_PLANNING')) as Extract<
      AgentTaskResult,
      { taskType: 'PRODUCTION_PLANNING' }
    >;
    const seconds = r.snapshot.telegramSource
      ? telegramQAFrameSeconds(production.segments.map((segment) => segment.durationSec))
      : [0.25, 0.35 * c.durationSec, 0.65 * c.durationSec, 0.9 * c.durationSec].map(
          (x) => Math.round(x * 100) / 100,
        );
    const reviewKey = key + ':' + r.job_id;
    const reviewReferences =
      (await indexedReviewReferences(ctx, r, refs)) ??
      (r.snapshot.telegramSource
        ? telegramQAReferenceIds(
            refs,
            (await renderAssets(ctx, r)).all,
            r.snapshot.telegramSource.sourceImageId,
          )
        : [...new Set([...refs, ...(await renderAssets(ctx, r)).all])].slice(0, 8));
    const ready = await queueStage(ctx, r, reviewKey, {
      ...common,
      projectId: r.project_id!,
      taskType: key,
      jobId: r.job_id!,
      fileId: r.file_id!,
      referenceFileIds: reviewReferences,
      frameSeconds: seconds,
      instructions:
        (r.snapshot.telegramSource
          ? 'IDENTITY QA: retrieve every assigned reference and sampled output frame. Canonical creator image IDs: ' +
            refs.join(', ') +
            '. Source performer comparison only (not identity authority): ' +
            r.snapshot.telegramSource.sourceImageId +
            '. Check the opening and each sampled timestamp. ' +
            'If the source performer or another identity is visible, mark identity FAIL and name the timestamp. ' +
            'If identity cannot be established, mark UNCERTAIN, not PASS. Compare visible expressions and effort; sampled stills cannot verify continuous motion.\n\n'
          : '') +
        instructions(production) +
        '\n\nFor P3 scene-by-scene review, compare the generated frames with the structured production plan below. Check identity, motion, equipment, brief, continuity, audio, lip sync, artifacts, and physical accuracy when applicable. Name the failing scene and observed timestamp in evidence; distinguish visible defects from uncertainty. Never mark unobserved motion as verified. Plan: ' +
        productionPlanEvidence(production),
    });
    if (!ready) return;
    const report = await resultFor(ctx, r, reviewKey);
    if (report.taskType !== 'VIDEO_REVIEW') throw conflict('Missing quality assessment.');
    const quality = await submitChatGPTQualityReport(ctx, {
      jobId: r.job_id!,
      fileId: r.file_id!,
      assessment: report.assessment,
      evidence: {
        frameSeconds: report.frameSeconds,
        continuousMotion: false,
        audioHeard: false,
        lipSyncObserved: false,
      },
      requireAudio:
        c.workflow === 'LTX_SHORT' ||
        !!c.h3Audio ||
        !!c.referenceAudio ||
        !!c.referenceFromResearch ||
        !!c.ttsAudio,
      requireLipSync: c.ltx?.scenePreset === 'PODCAST',
      requirePhysicalAccuracy: true,
    });
    if (
      r.snapshot.telegramSource &&
      report.assessment.checks.find((check) => check.criterion === 'identity')?.status !== 'PASS'
    ) {
      await updateRun(
        ctx,
        r,
        'Creator identity not verified: generated video retained for owner review; SEO skipped. Regenerate or review the affected clips.',
        {
          state: 'BLOCKED',
        },
      );
      return;
    }
    if (!quality.eligible) {
      // Deliver a technically valid reference-video preview for manual review, without
      // marking it quality-passed or bypassing any publishing readiness checks.
      if (
        c.workflow === 'H3_SHORT' &&
        r.snapshot.telegramSource &&
        c.videosPerRun === 1 &&
        !quality.technical.defects.length
      ) {
        await updateRun(
          ctx,
          r,
          'Video rendered; visual quality warnings retained for owner review. Nothing was published.',
          {
            stage: r.stage + 1,
            state: 'COMPLETED',
          },
        );
        return;
      }
      const failures = report.assessment.checks.filter((ch) => ch.status === 'FAIL');
      const corrective =
        c.workflow === 'H3_SHORT' &&
        c.maxRegenerations > 0 &&
        quality.verdict === 'FAIL' &&
        !quality.technical.defects.length &&
        failures.length > 0 &&
        failures.every((ch) => ['brief', 'continuity', 'artifacts'].includes(ch.criterion));
      if (corrective) {
        const corrected = rows(
          await ctx.db.execute(sql`
      update production_plans set state='REGENERATE',payload=payload||${JSON.stringify({ corrections: quality.corrections })}::jsonb,
      detail='Confirmed visual defect; bounded prompt correction.',updated_at=now()
      where id=${r.plan_id} and org_id=${r.org_id} and job_id=${r.job_id} and state='REVIEW'
      and lease is null and attempt<=${c.maxRegenerations} returning id`),
        );
        if (corrected.length) {
          await updateRun(ctx, r, 'Confirmed visual defects: one reserved H3 correction.', {
            stage: r.stage - 1,
          });
          return;
        }
      }
      await updateRun(ctx, r, 'Quality defects require targeted owner review; no unsafe rerender.', {
        state: 'BLOCKED',
      });
      return;
    }
    await next();
    return;
  }
  if (key === 'SEO_GENERATION') {
    const readiness = await productionReadiness(ctx, { jobId: r.job_id!, fileId: r.file_id! });
    if (!readiness.itemId) throw conflict('Exact publishing item unavailable.');
    const accounts = readiness.accounts.map((a) => ({ accountId: a.accountId, platform: a.platform }));
    if (
      await queueStage(ctx, r, key, {
        ...common,
        projectId: r.project_id!,
        taskType: key,
        jobId: r.job_id!,
        fileId: r.file_id!,
        accounts,
        preparedEvidence: true,
        frameSeconds: [0.25, 0.35 * c.durationSec, 0.65 * c.durationSec, 0.9 * c.durationSec].map(
          (x) => Math.round(x * 100) / 100,
        ),
        instructions: (
          (accounts.length
            ? ''
            : 'No social accounts are connected. Return drafts: [] and standalone: {title, caption, hashtags} with useful original metadata for this video, plus thumbnailPrompt. Do not invent account IDs.\n\n') +
          seoEvidenceInstructions +
          '\n\n' +
          instructions(await resultFor(ctx, r, 'PRODUCTION_PLANNING'))
        ).slice(0, 19000),
      })
    )
      await next();
    return;
  }
  if (key === 'THUMBNAIL') {
    const seo = await resultFor(ctx, r, 'SEO_GENERATION');
    const image = await renderAssets(ctx, r);
    if (seo.taskType !== 'SEO_GENERATION') throw conflict('Missing publishing package inputs.');
    if (
      await queueStage(ctx, r, key, {
        ...common,
        projectId: r.project_id!,
        taskType: 'IMAGE_GENERATION',
        referenceFileIds: [...new Set([...refs, image.primary])],
        aspect: c.aspect,
        videoEvidence: {
          jobId: r.job_id!,
          fileId: r.file_id!,
          frameSeconds: [
            0.05,
            0.35 * c.durationSec,
            0.65 * c.durationSec,
            Math.max(0, c.durationSec - 0.25),
          ].map((s) => Math.round(s * 100) / 100),
        },
        instructions:
          'Retrieve the assigned finished-video frames using the task frames tool before creating the cover. These are the cover composition authority; canonical references establish creator identity. SEO thumbnailPrompt is creative direction: choose the closest assigned frame when it mentions an unassigned timestamp; never request arbitrary timestamps or file IDs.\n\n' +
          instructions({ thumbnailPrompt: seo.thumbnailPrompt }),
      })
    )
      await next();
    return;
  }
  if (key === 'FINALIZE') {
    const seo = await resultFor(ctx, r, 'SEO_GENERATION'),
      thumb = await resultFor(ctx, r, 'THUMBNAIL');
    if (seo.taskType !== 'SEO_GENERATION' || thumb.taskType !== 'IMAGE_GENERATION')
      throw conflict('Missing publishing package.');
    const target = { jobId: r.job_id!, fileId: r.file_id! };
    const readiness = await productionReadiness(ctx, target);
    if (!readiness.eligible || !readiness.itemId) throw conflict('Publishing readiness changed.');
    const expected = readiness.accounts.map((a) => a.accountId).sort();
    if (JSON.stringify(expected) !== JSON.stringify(seo.drafts.map((d) => d.accountId).sort()))
      throw conflict('Creator accounts changed; regenerate metadata.');
    if (!(await isRunImage(ctx, r.id, r.project_id!, thumb.fileId)))
      throw conflict('Exact indexed thumbnail for this run is unavailable.');
    const source = await openAgentFile(ctx.db, ctx.env, ctx.orgId, thumb.fileId, (url, init) =>
      fetch(url, { ...init, signal: AbortSignal.timeout(30000) }),
    );
    const cap = socialCoverLimit(ctx.env.processEnv.AI_GATEWAY_THUMBNAIL_MAX_MIB);
    if (source.size > cap) {
      await source.body.cancel();
      throw badRequest('Thumbnail exceeds configured size limit.');
    }
    const reader = source.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > cap) throw badRequest('Thumbnail too large.');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const bytes = Buffer.concat(chunks);
    await applySeoDrafts(ctx.db, ctx.orgId, readiness.itemId, readiness.accounts, seo, 'YES');
    for (const d of seo.drafts) {
      const [current] = rows<{ state: string }>(
        await ctx.db.execute(
          sql`select upload_state as state from publish_drafts where org_id=${ctx.orgId} and item_id=${readiness.itemId} and social_account_id=${d.accountId} for update`,
        ),
      );
      if (current && current.state !== 'DRAFT')
        throw conflict('An existing draft was already sent or scheduled.');
      if (!(await readSocialCover(ctx, ctx.orgId, readiness.itemId, d.accountId)))
        await saveSocialCoverBytes(ctx, r.project_id!, readiness.itemId, d.accountId, bytes);
    }
    if (!readiness.accounts.length) {
      if (!seo.standalone || !bytes.length)
        throw conflict('Standalone publishing metadata or thumbnail is missing.');
      await ctx.db.execute(sql`update generation_jobs set settings=settings||${JSON.stringify({
        standalonePublishingPackage: {
          fileId: target.fileId,
          thumbnailFileId: thumb.fileId,
          metadata: seo.standalone,
          runId: r.id,
        },
      })}::jsonb,updated_at=now()
        where id=${target.jobId} and org_id=${ctx.orgId} and project_id=${r.project_id}`);
    }
    const result = await finalizeChatGPTProduction(ctx, target);
    if (!result.ready) throw conflict('Authoritative readiness gate: ' + result.missing.join(', '));
    const index = r.snapshot.videoIndex ?? 1;
    if (backlog) await completeBacklogBrief(ctx, r.brand_id, r.id, backlog.id, r.project_id!);
    if (index < c.videosPerRun) {
      const nextBacklog = backlog ? backlogBriefForIndex(r.snapshot.backlogBriefs, index + 1) : undefined;
      const project = await createDraftProject(ctx.db, ctx, {
        title: nextBacklog?.concept ?? c.name + ' · ' + r.slot + ' · ' + (index + 1),
        brandId: r.brand_id,
        type: 'OTHER',
        contentFormat: 'OTHER',
        brief: nextBacklog ? backlogPrompt(nextBacklog) : c.instructions,
      });
      if (nextBacklog) await attachBacklogProject(ctx, r.brand_id, r.id, nextBacklog.id, project.id);
      if (r.dagNode)
        await setDagNode(ctx, r, 'COMPLETED', 'Project READY', {
          projectId: r.project_id,
          jobId: r.job_id,
          fileId: r.file_id,
        });
      const snapshot = { ...r.snapshot, videoIndex: index + 1 };
      await ctx.db.execute(
        sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb,project_id=${project.id},plan_id=${c.workflow === 'H3_SHORT' || c.ttsAudio ? randomUUID() : null},job_id=null,file_id=null,stage=0,detail=${'Video ' + index + ' READY; starting video ' + (index + 1) + ' of ' + c.videosPerRun},updated_at=now() where id=${r.id} and state='ACTIVE'`,
      );
      await ctx.db.execute(
        sql`insert into agent_run_events(run_id,state,stage,detail) values(${r.id},'ACTIVE',0,${'Video ' + index + ' READY; project ' + r.project_id})`,
      );
      return;
    }
    await updateRun(ctx, r, 'All requested projects READY for human review. Nothing was published.', {
      stage: r.stage + 1,
      state: 'COMPLETED',
    });
    return;
  }
}
async function setDagNode(ctx: Ctx, r: Run, state: DagOutcome['state'], detail: string, output?: unknown) {
  if (!r.dagNode) throw conflict('Missing execution node.');
  await ctx.db.execute(sql`update workflow_node_runs set state=${state},
    output=case when ${output !== undefined} then ${JSON.stringify(output ?? null)}::jsonb else output end,
    attempts=case when started_at is null and ${state}='WAITING' then attempts+1 else attempts end,
    started_at=coalesce(started_at,now()),finished_at=case when ${state} in ('COMPLETED','SKIPPED','BLOCKED','CANCELLED') then now() else null end,
    detail=${detail.slice(0, 2000)},updated_at=now()
    where run_id=${r.id} and video_index=${r.snapshot.videoIndex ?? 1} and node_id=${r.dagNode.id}`);
}
async function advanceDag(ctx: Ctx, r: Run) {
  const nodes = agentConfigSchema.parse(r.snapshot.config).dag!;
  const index = r.snapshot.videoIndex ?? 1;
  for (const node of nodes)
    await ctx.db.execute(sql`insert into workflow_node_runs(run_id,video_index,node_id,capability)
    values(${r.id},${index},${node.id},${node.stage}) on conflict do nothing`);
  const outcomes = Object.fromEntries(
    rows<{ node_id: string; state: DagOutcome['state']; output: unknown }>(
      await ctx.db.execute(sql`
    select node_id,state,output from workflow_node_runs where run_id=${r.id} and video_index=${index}`),
    ).map((n) => [n.node_id, { state: n.state, output: n.output }]),
  );
  const ready = nodes.filter((n) => dagReady(n, outcomes));
  if (!ready.length) {
    if (nodes.every((n) => ['COMPLETED', 'SKIPPED'].includes(outcomes[n.id]?.state ?? '')))
      await updateRun(ctx, r, 'Workflow complete.', { state: 'COMPLETED' });
    else throw conflict('No runnable DAG nodes; inspect dependency state.');
    return;
  }
  // Host admissions can occur together. Native work is isolated to one tick; never
  // roll back a successful external transfer because an unrelated branch failed.
  const native = new Set(['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION', 'VIDEO_REVIEW']);
  const firstNative = ready.find((n) => native.has(n.stage));
  const batch = [...ready.filter((n) => !native.has(n.stage)), ...(firstNative ? [firstNative] : [])];
  for (const node of batch) {
    const [current] = rows<Run>(
      await ctx.db.execute(sql`select * from agent_runs where id=${r.id} and state='ACTIVE'`),
    );
    if (!current || (current.snapshot.videoIndex ?? 1) !== index) return;
    const scopedRun = { ...current, dagNode: node, dagOutcomes: outcomes };
    try {
      await ctx.db.transaction(async (tx) => {
        const scoped = { ...ctx, db: tx };
        if (
          !dagJoinAccepted(node, outcomes) ||
          (node.condition && !evaluateDag(node.condition.expression, outcomes))
        ) {
          if (node.condition?.onFalse === 'SKIP') {
            await skipWorkflowStage(scoped, scopedRun, node.stage, 'DAG condition skipped ' + node.id);
            return;
          }
          await updateRun(scoped, scopedRun, 'DAG condition or join blocked ' + node.id, {
            state: 'BLOCKED',
          });
          return;
        }
        await advance(scoped, scopedRun);
      });
    } catch (e) {
      if (e instanceof AppError && ['AGENT_RESOURCE_LIMIT', 'AGENT_DAILY_LIMIT'].includes(e.code)) {
        await waitForDependency(ctx, scopedRun, 'Waiting for resources: ' + e.message);
        return;
      }
      await updateRun(
        ctx,
        scopedRun,
        e instanceof AppError ? e.message : e instanceof Error ? e.message.slice(0, 500) : 'DAG node failed.',
        { state: 'BLOCKED' },
      );
      return;
    }
  }
}
export async function runDueAgentStudio(db: Db, env: ServiceEnv) {
  const defs = rows<Definition>(
    await db.execute(sql`
  select a.* from agent_definitions a join ai_gateway_connections g on g.org_id=a.org_id
  where a.enabled and g.agent_exclusive and g.enabled and g.mode='hosted' and g.hosted_owner=a.owner_id
  and a.config->'schedule'->>'kind' in ('DAILY','WEEKLY','ON_RUN_COMPLETED','ON_RUN_BLOCKED') order by a.updated_at limit 50`),
  );
  for (const a of defs) {
    try {
      await startAgentRun(ownerCtx(db, env, a), a.id, true);
      await db.execute(
        sql`update agent_definitions set last_error=null where id=${a.id} and last_error is not null`,
      );
    } catch (e) {
      const message = e instanceof AppError ? e.message : 'Scheduled admission failed; inspect worker logs.';
      const changed = rows(
        await db.execute(
          sql`update agent_definitions set last_error=${message.slice(0, 1000)} where id=${a.id} and last_error is distinct from ${message.slice(0, 1000)} returning id`,
        ),
      );
      if (changed.length)
        await notify(db, {
          orgId: a.org_id,
          userId: a.owner_id,
          type: 'agent.run.admission',
          dedupeKey:
            'agent-admission:' +
            a.id +
            ':' +
            (await localClock(ownerCtx(db, env, a))).day +
            ':' +
            message.slice(0, 100),
          title: 'Agent schedule could not start',
          body: message.slice(0, 1000),
          severity: 'WARNING',
          deepLink: '/agents',
          sourceType: 'agent',
          sourceId: a.id,
        });
    }
  }
  const queued = rows<Run>(
    await db.execute(sql`select * from agent_runs where state='QUEUED' order by updated_at,id limit 20`),
  );
  for (const r of queued) {
    try {
      await db.transaction(async (tx) => {
        const scoped = ownerCtx(tx as Db, env, r);
        await lockOrg(scoped);
        const [current] = rows<Run>(
          await tx.execute(
            sql`select * from agent_runs where id=${r.id} and state='QUEUED' for update skip locked`,
          ),
        );
        if (current) await promoteQueuedRun(scoped, current);
      });
    } catch (e) {
      const detail = e instanceof AppError ? e.message : 'Queued admission failed; inspect worker logs.';
      await db.execute(
        sql`update agent_runs set detail=${detail.slice(0, 2000)},updated_at=now() where id=${r.id} and state='QUEUED'`,
      );
    }
  }
  const pending = rows<Run>(
    await db.execute(sql`select * from agent_runs where state='ACTIVE' order by updated_at,id limit 20`),
  );
  for (const r of pending) {
    const ctx = ownerCtx(db, env, r);
    try {
      await db.transaction(async (tx) => {
        const scoped = { ...ctx, db: tx };
        await lockOrg(scoped);
        const [current] = rows<Run>(
          await tx.execute(
            sql`select * from agent_runs where id=${r.id} and state='ACTIVE' for update skip locked`,
          ),
        );
        if (!current) return;
        if (!(await isolated(scoped, current.snapshot.config.subscriptionId))) {
          await updateRun(scoped, current, 'Production subscription or exclusive execution unavailable.', {
            state: 'BLOCKED',
          });
          return;
        }
        if ((await workflowResourceSettings(scoped)).paused) {
          await updateRun(scoped, current, 'Resource queue paused by owner.');
          return;
        }
        if ((await runPrefs(scoped))[current.brand_id]?.paused) {
          await updateRun(scoped, current, 'Creator production paused.');
          return;
        }
        if (current.production_run_id) {
          const [pr] = rows<{ state: string }>(
            await tx.execute(
              sql`select state from production_runs where id=${current.production_run_id} and org_id=${current.org_id}`,
            ),
          );
          if (pr?.state !== 'ACTIVE') {
            await updateRun(scoped, current, 'Existing production run paused or stopped.', {
              state: 'BLOCKED',
            });
            return;
          }
        }
        try {
          await renewAgentReservation(scoped, current.id);
        } catch (e) {
          if (!(e instanceof AppError) || e.code !== 'AGENT_RESOURCE_LIMIT') throw e;
          await updateRun(scoped, current, 'Waiting for resources: ' + e.message);
          return;
        }
        if (current.snapshot.config.dag) await advanceDag(scoped, current);
        else await advance(scoped, current);
      });
    } catch (e) {
      // Transaction rollback means no new task/plan was committed. Do not blindly retry an uncertain external write.
      await db.transaction(async (tx) => {
        const scoped = { ...ctx, db: tx };
        await lockOrg(scoped);
        const [current] = rows<Run>(
          await tx.execute(
            sql`select * from agent_runs where id=${r.id} and state='ACTIVE' and stage=${r.stage} for update`,
          ),
        );
        if (current) {
          const raw = e instanceof Error ? e.message : String(e);
          await updateRun(
            scoped,
            current,
            redactSecrets(raw.trim() || 'Stage failed; inspect existing task or production records.'),
            { state: 'BLOCKED' },
          );
        }
      });
    }
  }
  await runDuePlayground(db, env);
  await runDueWorkflowNativeJobs(db, env);
  return { definitions: defs.length, runs: pending.length };
}
export async function controlAgentRun(ctx: Ctx, id: string, action: 'pause' | 'resume' | 'stop') {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [r] = rows<Run>(
      await tx.execute(
        sql`select * from agent_runs where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`,
      ),
    );
    if (!r) throw notFound('Agent run');
    if (
      (action === 'pause' && r.state !== 'ACTIVE') ||
      (action === 'resume' && !['PAUSED', 'BLOCKED'].includes(r.state)) ||
      (action === 'stop' && !['QUEUED', 'ACTIVE', 'PAUSED', 'BLOCKED', 'FAILED'].includes(r.state))
    )
      throw conflict('Invalid run transition.');
    if (action === 'resume') {
      if (
        !rows(
          await tx.execute(
            sql`select id from agent_definitions where id=${r.agent_id} and archived_at is null`,
          ),
        ).length
      )
        throw conflict('Workflow is deleted.');
      if (!(await isolated(scoped, r.snapshot.config.subscriptionId)))
        throw conflict('Reconnect isolated execution first.');
      await renewAgentReservation(scoped, r.id);
      if (
        rows(
          await tx.execute(
            sql`select id from agent_runs where org_id=${ctx.orgId} and id<>${r.id} and state in ('ACTIVE','PAUSED')
              and (agent_id=${r.agent_id} or (${!!r.production_run_id} and brand_id=${r.brand_id} and production_run_id is not null))`,
          ),
        ).length
      )
        throw conflict('Another run owns this agent.');
      if (
        r.state === 'BLOCKED' &&
        rows(
          await tx.execute(
            sql`select t.id from agent_tasks t where t.agent_run_id=${r.id} and t.state<>'COMPLETED' and not (t.state='QUEUED' and t.attempts=0)
              and not (${JSON.stringify(r.snapshot.supersededSceneTaskIds ?? [])}::jsonb ? t.id::text)
              and not exists(select 1 from agent_task_retries x where x.old_task_id=t.id)
              and not (
                t.state in ('FAILED','TIMED_OUT','BLOCKED')
                and t.stage_key ~ '^(video:[0-9]+:)?SCENE_IMAGE:[0-9]+:[0-9]+(:retry:.*)?$'
                and exists (
                  select 1 from agent_tasks review
                  where review.id::text=(
                    ${JSON.stringify(r.snapshot.sceneDecisions ?? {})}::jsonb
                    -> (substring(t.stage_key from 'SCENE_IMAGE:([0-9]+):')) ->> 'acceptedReviewId'
                  )
                  and review.agent_run_id=t.agent_run_id and review.org_id=t.org_id
                  and review.owner_id=t.owner_id and review.state='COMPLETED'
                  and review.stage_key ~ ('^(video:[0-9]+:)?SCENE_REVIEW:' || substring(t.stage_key from 'SCENE_IMAGE:([0-9]+):') || ':[0-9]+(:retry:.*)?$')
                  and review.result->>'taskType'='IMAGE_REVIEW'
                )
              )`,
          ),
        ).length
      )
        throw conflict('Resolve failed or uncertain tasks before resuming; no automatic replay.');
    }
    if (r.production_run_id) await controlProductionRun(scoped, r.production_run_id, action);
    const state = action === 'pause' ? 'PAUSED' : action === 'resume' ? 'ACTIVE' : 'STOPPED';
    await tx.execute(
      sql`update agent_runs set state=${state},detail=${'Owner ' + action},snapshot=case when ${action === 'resume'} then snapshot-'dependencyWait' else snapshot end,updated_at=now() where id=${id}`,
    );
    if (action === 'stop') {
      await tx.execute(sql`update generation_jobs set status='CANCELLED',finished_at=now(),updated_at=now()
        where org_id=${ctx.orgId} and provider in ('comfyui-qwen-tts','comfyui-voicestudio-tts') and settings->>'narrationRunId'=${id} and status='QUEUED'`);
      await tx.execute(
        sql`update workflow_native_jobs set cancel_requested=true,state=case when state='QUEUED' then 'CANCELLED' else state end,updated_at=now() where run_id=${id} and state in ('QUEUED','RUNNING')`,
      );
      await tx.execute(
        sql`update workflow_node_runs set state='CANCELLED',finished_at=now(),updated_at=now() where run_id=${id} and state in ('PENDING','WAITING','BLOCKED')`,
      );
      await releaseAgentReservation(tx, id);
    }
    if (action === 'stop')
      await tx.execute(
        sql`update agent_tasks set state='CANCELLED',terminal_at=now(),lease_until=null,error_code='run_stopped' where agent_run_id=${id} and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')`,
      );
    if (action === 'resume')
      await tx.execute(
        sql`update agent_tasks set deadline_at=now()+interval '30 minutes',next_attempt_at=now() where agent_run_id=${id} and state='QUEUED' and attempts=0`,
      );
    await tx.execute(
      sql`insert into agent_run_events(run_id,state,stage,detail) values(${id},${state},${r.stage},${'Owner ' + action})`,
    );
    await audit(scoped, 'agent.run.' + action, { type: 'agent_run', id });
    return { id, state };
  });
}

/** Owner recovery for a confirmed finished H3 shot that was not recognized as an MP4. */
export async function recoverAgentSavedH3Shot(ctx: Ctx, runId: string, jobId: string) {
  const [initial] = rows<Run>(
    await ctx.db.execute(sql`select * from agent_runs
    where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`),
  );
  if (!initial || initial.state !== 'BLOCKED' || !initial.plan_id || !initial.production_run_id)
    throw conflict('This run is not waiting for a recoverable H3 render.');
  const cfg = agentConfigSchema.parse(initial.snapshot.config);
  const node = cfg.graph?.find((entry) => entry.stage === 'RENDER');
  if (
    cfg.workflow !== 'H3_SHORT' ||
    cfg.dag ||
    workflowStages(cfg)[initial.stage] !== 'RENDER' ||
    node?.condition ||
    node?.mappings?.length
  )
    throw conflict('This workflow requires a separate recovery path.');
  const [plan] = rows<{
    job_id: string | null;
    state: string;
    review_stage: string | null;
    lease: string | null;
  }>(
    await ctx.db.execute(sql`select job_id,state,payload->>'reviewStage' as review_stage,lease
      from production_plans where id=${initial.plan_id} and org_id=${ctx.orgId} and run_id=${initial.production_run_id}`),
  );
  if (
    !plan ||
    plan.state !== 'REVIEW' ||
    plan.review_stage !== 'WAIT_VIDEO' ||
    plan.lease ||
    plan.job_id !== jobId
  )
    throw conflict('This render is not awaiting recovery in the selected run.');
  // Network reads are read-only and happen before any state changes. The saved
  // worker image copies must still match their indexed originals byte-for-byte.
  const proof = await inspectSavedH3ShotForRecovery(ctx, jobId);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [run] = rows<Run>(
      await tx.execute(sql`select * from agent_runs where id=${runId}
      and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state='BLOCKED' for update`),
    );
    if (
      !run ||
      run.plan_id !== initial.plan_id ||
      run.production_run_id !== initial.production_run_id ||
      run.stage !== initial.stage
    )
      throw conflict('Run state changed during inspection; reload before retrying.');
    const [lockedPlan] = rows<{ id: string }>(
      await tx.execute(sql`select id from production_plans
      where id=${run.plan_id} and org_id=${ctx.orgId} and run_id=${run.production_run_id}
      and job_id=${jobId} and state='REVIEW' and payload->>'reviewStage'='WAIT_VIDEO' and lease is null for update`),
    );
    if (!lockedPlan) throw conflict('The production plan changed during inspection; no render was started.');
    const [lockedJob] = rows<{ id: string }>(
      await tx.execute(sql`select id from generation_jobs
      where id=${jobId} and org_id=${ctx.orgId} and status='FAILED' and prompt_id=${proof.promptId}
      and settings=${JSON.stringify(proof.settings)}::jsonb for update`),
    );
    if (!lockedJob) throw conflict('The render changed during inspection; reload before retrying.');
    for (const image of proof.images) {
      const [file] = rows<{ id: string }>(
        await tx.execute(sql`select id from file_instances
        where id=${image.fileId} and org_id=${ctx.orgId} and availability='AVAILABLE' and archived_at is null
        and lower(hash_alg)='sha256' and lower(full_hash)=${image.sha256} for update`),
      );
      if (!file) throw conflict('An indexed image changed during inspection; no render was started.');
    }
    const snapshot = { ...run.snapshot, h3RecoveredJobId: jobId };
    await tx.execute(
      sql`update agent_runs set snapshot=${JSON.stringify(snapshot)}::jsonb where id=${runId}`,
    );
    // Reuse the owner-control and production-plan recovery gates, budget checks,
    // and audit events. The old completed prompt is polled; it is not reposted.
    await controlAgentRun(scoped, runId, 'resume');
    const [resumed] = rows<{ id: string }>(
      await tx.execute(sql`update generation_jobs
      set status='RUNNING',started_at=now(),finished_at=null,error=null,updated_at=now(),
          settings=settings||${JSON.stringify({ progress: { phase: 'waiting', detail: 'Reconciling the verified finished short shot.' } })}::jsonb
      where id=${jobId} and org_id=${ctx.orgId} and status='FAILED' and prompt_id=${proof.promptId} returning id`),
    );
    if (!resumed) throw conflict('The render changed before recovery.');
    await recoverProductionPlan(scoped, run.plan_id!, 'resume');
    await audit(scoped, 'agent.h3.saved_shot_recovery', { type: 'agent_run', id: runId }, undefined, {
      jobId,
      promptId: proof.promptId,
      shotIndex: proof.index,
      output: proof.output,
      imageHashes: proof.images,
    });
    return { runId, jobId, state: 'ACTIVE', recoveredShot: proof.index + 1 };
  });
}

/** Resolve the selected run directly so older runs do not depend on the board's recent-task window. */
async function resolveBlockedAgentScene(ctx: Ctx, r: Run) {
  if (!['BLOCKED', 'PAUSED'].includes(r.state)) return null;
  const c = r.snapshot.config;
  let index = sceneReviewBlockIndex(r.detail);
  let correction = failedSceneCorrection(r.detail);
  if (
    !correction &&
    r.detail === 'Telegram style reference changed before scene approval. Review the extracted frame.' &&
    r.snapshot.telegramInputId &&
    r.snapshot.telegramSource?.sourceImageId &&
    (await verifiedTelegramStyleFingerprint(
      ctx.db,
      ctx.orgId,
      r.snapshot.telegramInputId,
      r.snapshot.telegramSource.sourceImageId,
    ))
  ) {
    // A metadata-only reference block can replace the earlier correction error
    // in run.detail. Recover that exact terminal correction from event history.
    const [prior] = rows<{ detail: string }>(
      await ctx.db.execute(sql`select detail from agent_run_events
        where run_id=${r.id} and state='BLOCKED'
          and detail ~ '^(video:[0-9]+:)?SCENE_IMAGE:[0-9]+:[1-9][0-9]* · (CAPABILITY_UNAVAILABLE|task_timeout)$'
        order by created_at desc limit 1`),
    );
    correction = displacedSceneCorrection(r.detail, prior?.detail, true);
  }
  let supersededTaskId: string | null = null;
  if (correction) {
    const terminal = await getTask(ctx, r, 'SCENE_IMAGE:' + correction.index + ':' + correction.attempt);
    if (!terminal || !['FAILED', 'TIMED_OUT', 'BLOCKED'].includes(terminal.state)) return null;
    index = correction.index;
    supersededTaskId = terminal.id;
  }
  if (index === null) {
    const [event] = rows<{ detail: string }>(
      await ctx.db.execute(sql`select detail from agent_run_events
      where run_id=${r.id} and state='BLOCKED' order by created_at desc limit 1`),
    );
    index = sceneReviewBlockIndex(event?.detail);
  }
  if (index === null) return null;
  // Historical runs can have a different stage ordering or snapshot shape.
  // Resolve the actual recorded review for this run instead of inferring its stage.
  const pattern = sceneReviewStagePattern(index, r.snapshot.videoIndex ?? 1);
  let [latest] = rows<TaskRow>(
    await ctx.db.execute(sql`
    select t.id,t.state,t.result,t.error_code,t.reviewed_image_fingerprint
    from agent_tasks t where t.agent_run_id=${r.id} and t.org_id=${ctx.orgId}
      and t.owner_id=${ctx.userId} and t.stage_key ~ ${pattern}
      and not exists(select 1 from agent_task_retries retry where retry.old_task_id=t.id)
    order by t.created_at desc limit 1`),
  );
  if (!latest) {
    // Older snapshots may not contain the video index used in their task keys.
    const legacyPattern =
      '^(video:[0-9]+:)?SCENE_REVIEW:' + index + ':[0-9]+(:revision:[0-9]+)?(:retry:.*)?$';
    [latest] = rows<TaskRow>(
      await ctx.db.execute(sql`
      select t.id,t.state,t.result,t.error_code,t.reviewed_image_fingerprint from agent_tasks t
      where t.agent_run_id=${r.id} and t.org_id=${ctx.orgId} and t.owner_id=${ctx.userId}
        and t.stage_key ~ ${legacyPattern}
        and not exists(select 1 from agent_task_retries retry where retry.old_task_id=t.id)
      order by t.created_at desc limit 1`),
    );
  }
  if (!latest || latest.state !== 'COMPLETED')
    throw conflict('The blocked scene has no completed review. Inspect the scene task evidence.');
  const review = agentTaskResult.parse(latest.result);
  if (review.taskType !== 'IMAGE_REVIEW') throw conflict('The recorded scene review is invalid.');
  const fingerprint = await imageFingerprint(ctx.db, ctx.orgId, review.fileId);
  if (
    latest.reviewed_image_fingerprint &&
    latest.reviewed_image_fingerprint !== fingerprint &&
    !(await reviewedSceneUploadUnchanged(ctx.db, ctx.orgId, r.id, latest.id, review.fileId))
  )
    throw conflict('The reviewed image changed. Inspect a fresh candidate.');
  if (
    !(await isRunImage(ctx, r.id, r.project_id!, review.fileId)) &&
    !(await isApprovedAgentAsset(ctx, r.brand_id, review.fileId))
  )
    throw conflict('The reviewed image is no longer available to this run.');
  return {
    index,
    reviewId: latest.id,
    fileId: review.fileId,
    fingerprint,
    canRegenerate: !supersededTaskId && c.assetMode !== 'LIBRARY_ONLY',
    supersededTaskId,
  };
}

export async function getBlockedAgentScene(ctx: Ctx, runId: string) {
  const [run] = rows<Run>(
    await ctx.db.execute(sql`select * from agent_runs where id=${runId}
    and org_id=${ctx.orgId} and owner_id=${ctx.userId}`),
  );
  if (!run) throw notFound('Agent run');
  return resolveBlockedAgentScene(ctx, run);
}

/** Decide on the current reviewed scene without changing its recorded QA result. */
export async function decideAgentScene(
  ctx: Ctx,
  runId: string,
  reviewTaskId: string,
  action: 'accept' | 'regenerate',
  instructions?: string,
  fingerprint?: string,
) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [r] = rows<Run>(
      await tx.execute(sql`select * from agent_runs where id=${runId}
        and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`),
    );
    if (!r) throw notFound('Agent run');
    const selected = await resolveBlockedAgentScene(scoped, r);
    if (!selected || selected.reviewId !== reviewTaskId)
      throw conflict('Choose the current completed scene review.');
    if (action === 'regenerate' && !selected.canRegenerate)
      throw conflict('Library-only mode does not allow generating a new scene.');
    if (instructions && (action !== 'regenerate' || instructions.length > 3000))
      throw badRequest('Invalid scene correction instructions.');
    if (fingerprint !== selected.fingerprint)
      throw conflict('The scene changed or was not inspected. Reload the review.');
    const prior = r.snapshot.sceneDecisions?.[String(selected.index)];
    const decision = {
      ...nextSceneDecision(prior, action, selected.reviewId, instructions),
      ...(action === 'accept' ? { acceptedFingerprint: selected.fingerprint } : {}),
    };
    const decisions = { ...r.snapshot.sceneDecisions, [String(selected.index)]: decision };
    const supersededSceneTaskIds = selected.supersededTaskId
      ? [...new Set([...(r.snapshot.supersededSceneTaskIds ?? []), selected.supersededTaskId])]
      : (r.snapshot.supersededSceneTaskIds ?? []);
    await tx.execute(sql`update agent_runs set snapshot=jsonb_set(snapshot,'{sceneDecisions}',
      ${JSON.stringify(decisions)}::jsonb,true)||${JSON.stringify({ supersededSceneTaskIds })}::jsonb,
      updated_at=now() where id=${runId}`);
    await controlAgentRun(scoped, runId, 'resume');
    await audit(scoped, 'agent.scene.' + action, { type: 'agent_run', id: runId }, undefined, {
      reviewTaskId,
      sceneIndex: selected.index,
      instructions: instructions?.trim() || null,
    });
    return { runId, action };
  });
}

/** Explicit owner recovery of one terminal stage. Never resubmit an uncertain scanner write or paid research. */
export async function retryAgentStage(ctx: Ctx, runId: string, taskId: string) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [r] = rows<Run>(
      await tx.execute(sql`
      select * from agent_runs where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update
    `),
    );
    if (!r) throw notFound('Agent run');
    if (r.state !== 'BLOCKED') throw conflict('Only a blocked run can recover a task.');
    if (
      !rows(
        await tx.execute(
          sql`select id from agent_definitions where id=${r.agent_id} and archived_at is null`,
        ),
      ).length
    )
      throw conflict('Workflow is deleted.');
    if (
      rows(
        await tx.execute(sql`select id from agent_runs where org_id=${ctx.orgId} and id<>${r.id}
      and state in ('ACTIVE','PAUSED') and (agent_id=${r.agent_id} or (${!!r.production_run_id} and brand_id=${r.brand_id} and production_run_id is not null))`),
      ).length
    )
      throw conflict('Wait for the other active execution before recovery.');
    await renewAgentReservation(scoped, r.id);
    const c = agentConfigSchema.parse(r.snapshot.config);
    if (!(await isolated(scoped, c.subscriptionId))) throw conflict('Reconnect exclusive production first.');
    const [task] = rows<{
      id: string;
      state: string;
      input: unknown;
      stage_key: string;
      upload_request_id: string | null;
      credential_hash: string;
      upload_root_id: string | null;
      project_id: string | null;
      brand_id: string;
    }>(
      await tx.execute(sql`
      select t.id,t.state,t.input,t.stage_key,t.upload_request_id,t.credential_hash,t.upload_root_id,t.project_id,t.brand_id
      from agent_tasks t where t.id=${taskId} and t.agent_run_id=${runId} and t.org_id=${ctx.orgId}
        and t.owner_id=${ctx.userId} and t.project_id is not distinct from ${r.project_id}::uuid
        and not exists(select 1 from agent_task_retries x where x.old_task_id=t.id) for update of t
    `),
    );
    if (!task || !['FAILED', 'TIMED_OUT', 'BLOCKED', 'CANCELLED'].includes(task.state))
      throw conflict('Choose the current terminal failed task.');
    if (
      rows(
        await tx.execute(sql`
      select t.id from agent_tasks t where t.agent_run_id=${runId} and t.id<>${taskId} and t.state<>'COMPLETED'
      and not exists(select 1 from agent_task_retries x where x.old_task_id=t.id)
    `),
      ).length
    )
      throw conflict('Resolve the other unresolved task before retrying.');
    let input = agentTaskInput.parse(task.input);
    const priorKey = correctionPredecessor(task.stage_key);
    if (input.taskType === 'IMAGE_GENERATION' && priorKey) {
      const previous = await resultFor(scoped, r, priorKey);
      if (
        previous.taskType !== 'IMAGE_GENERATION' ||
        !(await isRunImage(scoped, r.id, r.project_id!, previous.fileId))
      )
        throw conflict('Prior scene image is not a verified run asset.');
      input = agentTaskInput.parse(assignCorrectionCandidate(input, previous.fileId));
    }
    // Upgrade legacy failed thumbnail tasks on targeted retry without regenerating the video.
    if (
      input.taskType === 'IMAGE_GENERATION' &&
      task.stage_key.startsWith('THUMBNAIL') &&
      !input.videoEvidence &&
      r.job_id &&
      r.file_id
    ) {
      input.videoEvidence = {
        jobId: r.job_id,
        fileId: r.file_id,
        frameSeconds: [
          0.05,
          0.35 * c.durationSec,
          0.65 * c.durationSec,
          Math.max(0, c.durationSec - 0.25),
        ].map((s) => Math.round(s * 100) / 100),
      };
      input.instructions =
        'Retrieve assigned finished-video frames before making the cover. Choose the closest assigned sample to any timestamp requested in SEO prose; only assigned timestamps are authorized.\n\n' +
        input.instructions;
    }
    if (input.taskType === 'RESEARCH')
      throw conflict('Paid research cannot be replayed; reconcile provider usage first.');
    let recovered = false;
    if (task.upload_request_id) {
      const [session] = rows<{ status: string; state: string | null }>(
        await tx.execute(sql`
        select status::text,result->>'uploadState' as state from ai_gateway_requests
        where id=${task.upload_request_id} and org_id=${ctx.orgId} for update
      `),
      );
      if (session?.state === 'COMPLETE') {
        const [proof] = rows<{ fileId: string }>(
          await tx.execute(sql`
          select f.id as "fileId" from ai_gateway_requests q
          join file_instances f on f.id::text=q.result->'output'->>'fileId' and f.org_id=q.org_id
          where q.id=${task.upload_request_id} and q.org_id=${ctx.orgId} and q.mode='hosted'
            and q.credential_hash=${task.credential_hash} and q.policy_authorized
            and q.status='COMPLETED' and q.operation='media.prepareImageUpload'
            and q.result->>'uploadState'='COMPLETE'
            and q.input->>'brandId'=${task.brand_id} and q.input->>'projectId'=${task.project_id}
            and q.input->>'rootId'=${task.upload_root_id}
            and q.result->'output'->>'brandId'=${task.brand_id} and q.result->'output'->>'projectId'=${task.project_id}
            and q.result->'output'->>'sha256'=q.input->>'sha256'
            and f.archived_at is null and f.availability='AVAILABLE' and f.file_type='IMAGE'
            and f.size>0 and f.size::text=q.input->>'size'
        `),
        );
        if (!proof)
          throw conflict(
            'Upload completed without valid indexed proof. Inspect the original file; do not retry.',
          );
        const result = agentTaskResult.parse({
          taskType: 'IMAGE_GENERATION',
          uploadRequestId: task.upload_request_id,
          fileId: proof.fileId,
          evidence: 'Recovered original verified upload; not a new generation or semantic approval.',
        });
        await tx.execute(sql`
          update agent_tasks set state='COMPLETED',result=${JSON.stringify(result)}::jsonb,
            completed_at=now(),terminal_at=now(),lease_until=null,error_code=null where id=${task.id}
        `);
        recovered = true;
      } else if (session) {
        if (
          session.status === 'RUNNING' ||
          ['RECEIVING', 'UNCERTAIN'].includes(session.state ?? '') ||
          (session.status === 'COMPLETED' && !['OPEN', 'FAILED', 'CANCELLED'].includes(session.state ?? ''))
        )
          throw conflict(
            'Original upload is in progress or uncertain. Inspect its scanner and library record before any retry.',
          );
        if (session.state === 'OPEN') {
          await tx.execute(sql`
            update ai_gateway_requests set result=result||'{"uploadState":"CANCELLED"}'::jsonb
            where id=${task.upload_request_id} and org_id=${ctx.orgId} and result->>'uploadState'='OPEN'
          `);
        }
      }
    }
    const [count] = rows<{ n: number }>(
      await tx.execute(sql`
      select count(*)::int as n from agent_task_retries x join agent_tasks t on t.id=x.old_task_id
      where t.agent_run_id=${runId}
    `),
    );
    if (!recovered && (count?.n ?? 0) >= c.retrySlots)
      await reserveOwnerRetry(scoped, runId, input.taskType === 'IMAGE_GENERATION');
    if (r.production_run_id) await controlProductionRun(scoped, r.production_run_id, 'resume');
    await tx.execute(
      sql`update agent_runs set state='ACTIVE',updated_at=now(),detail=${recovered ? 'Recovered verified original upload.' : 'Owner approved targeted retry.'} where id=${runId}`,
    );
    let newTaskId = task.id;
    if (!recovered) {
      newTaskId = randomUUID();
      await createAgentTask(scoped, c.subscriptionId, newTaskId, input, {
        runId,
        stageKey: task.stage_key + ':retry:' + newTaskId,
        dailyTasks: c.dailyTasks,
        dailyImages: c.dailyImages,
        vidiqCredits: c.vidiqCredits,
        allowChangedReferences: true,
        ownerRetry: true,
      });
      await tx.execute(sql`
        insert into agent_task_retries(old_task_id,new_task_id,approved_by)
        values(${task.id},${newTaskId},${ctx.userId})
      `);
    }
    await tx.execute(sql`
      insert into agent_run_events(run_id,state,stage,detail)
      values(${runId},'ACTIVE',${r.stage},${recovered ? 'Recovered original upload: ' + task.id : 'Targeted retry: ' + task.id + ' → ' + newTaskId + '; owner-approved retry may use changed reference content'})
    `);
    await audit(scoped, 'agent.task.recover', { type: 'agent_run', id: runId }, undefined, {
      taskId,
      newTaskId,
      recovered,
    });
    return { runId, requestId: newTaskId, recovered };
  });
}

/** Start a new run with the current saved workflow, leaving the original history intact. */
export async function rerunAgentFromStart(ctx: Ctx, runId: string) {
  const [run] = rows<{ agent_id: string }>(
    await ctx.db.execute(sql`select agent_id from agent_runs
      where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`),
  );
  if (!run) throw notFound('Agent run');
  return startAgentRun(ctx, run.agent_id, false, undefined, runId);
}

/** Requeue one blocked native operation after the owner has inspected its original output. */
export async function retryNativeWorkflowStep(ctx: Ctx, runId: string, jobId: string) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [run] = rows<Run>(
      await tx.execute(sql`select * from agent_runs
      where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`),
    );
    if (!run) throw notFound('Agent run');
    if (run.state !== 'BLOCKED') throw conflict('Only a blocked run can retry a native step.');
    if (!(await isolated(scoped, run.snapshot.config.subscriptionId)))
      throw conflict('Reconnect exclusive production first.');
    if (
      !rows(
        await tx.execute(
          sql`select id from agent_definitions where id=${run.agent_id} and archived_at is null`,
        ),
      ).length
    )
      throw conflict('Workflow is deleted.');
    if (
      rows(
        await tx.execute(sql`select id from agent_runs where org_id=${ctx.orgId} and id<>${runId}
      and state in ('ACTIVE','PAUSED') and (agent_id=${run.agent_id}
      or (${!!run.production_run_id} and brand_id=${run.brand_id} and production_run_id is not null))`),
      ).length
    )
      throw conflict('Wait for the other active execution before retrying.');
    const [job] = rows<{ id: string; node_id: string; video_index: number }>(
      await tx.execute(sql`select id,node_id,video_index from workflow_native_jobs
        where id=${jobId} and run_id=${runId} and state='BLOCKED' for update`),
    );
    if (!job) throw conflict('Choose a blocked native step.');
    if (
      rows(
        await tx.execute(sql`select id from agent_tasks t where agent_run_id=${runId}
      and state<>'COMPLETED' and not exists(select 1 from agent_task_retries x where x.old_task_id=t.id)`),
      ).length
    )
      throw conflict('Resolve other unfinished hosted tasks first.');
    if (
      rows(
        await tx.execute(sql`select id from workflow_native_jobs where run_id=${runId}
      and id<>${jobId} and state in ('BLOCKED','RUNNING','QUEUED')`),
      ).length
    )
      throw conflict('Resolve other unfinished native steps first.');
    await renewAgentReservation(scoped, runId);
    await tx.execute(sql`update workflow_native_jobs set state='QUEUED',cancel_requested=false,
      started_at=null,finished_at=null,output=null,detail='Owner requested retry after inspection.',updated_at=now()
      where id=${jobId}`);
    await tx.execute(sql`update workflow_node_runs set state='PENDING',output=null,finished_at=null,
      detail='Owner requested retry.',updated_at=now()
      where run_id=${runId} and video_index=${job.video_index} and node_id=${job.node_id} and state='BLOCKED'`);
    await tx.execute(sql`update agent_runs set state='ACTIVE',detail='Owner retried native step.',updated_at=now()
      where id=${runId}`);
    await tx.execute(sql`insert into agent_run_events(run_id,state,stage,detail)
      values(${runId},'ACTIVE',${run.stage},${'Owner retried native step: ' + jobId})`);
    await audit(scoped, 'agent.native.recover', { type: 'agent_run', id: runId }, undefined, { jobId });
    return { runId, jobId };
  });
}

/** Owner keeps one verified render as imperfect and ends the run without metadata or publishing. */
export async function acceptImperfectAgentVideo(ctx: Ctx, runId: string, jobId: string, fileId: string) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [run] = rows<Run>(
      await tx.execute(sql`select * from agent_runs
        where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`),
    );
    if (!run) throw notFound('Agent run');
    if (run.state !== 'BLOCKED') throw conflict('Only a blocked run can accept an imperfect output.');
    if (!run.project_id) throw conflict('This run has no production project.');
    const [output] = rows<{ jobId: string; fileId: string }>(
      await tx.execute(sql`select j.id as "jobId",f.id as "fileId"
        from generation_jobs j
        join generation_outputs o on o.job_id=j.id and o.org_id=j.org_id
        join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
        where j.id=${jobId} and j.project_id=${run.project_id} and j.org_id=${ctx.orgId}
          and j.status='SUCCEEDED' and o.output_role in ('final','original')
          and f.id=${fileId} and f.file_type='VIDEO' and f.availability='AVAILABLE'
          and f.archived_at is null limit 1`),
    );
    if (!output?.jobId || !output.fileId)
      throw conflict('Choose an available successful video output from this project.');
    if (run.production_run_id) await controlProductionRun(scoped, run.production_run_id, 'resume');
    const disposition: NonNullable<Snapshot['ownerDisposition']> = {
      status: 'IMPERFECT',
      jobId: output.jobId,
      fileId: output.fileId!,
      acceptedBy: ctx.userId!,
      acceptedAt: new Date().toISOString(),
      seoSkipped: true,
      publicationCreated: false,
    };
    await tx.execute(sql`update generation_jobs
      set settings=jsonb_set(
        coalesce(settings,'{}'::jsonb)||${JSON.stringify({ ownerDisposition: disposition })}::jsonb,
        '{postProduction}',
        coalesce(settings->'postProduction','{}'::jsonb)||${JSON.stringify({
          phase: 'OWNER_ACCEPTED_IMPERFECT',
          fileId: output.fileId,
          detail: 'Owner retained this render with known imperfections; SEO and publishing were skipped.',
          humanReviewRequired: true,
          seoSkipped: true,
        })}::jsonb,
        true
      ),
      updated_at=now()
      where id=${output.jobId} and org_id=${ctx.orgId}`);
    await tx.execute(sql`update creative_projects set
      metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{ownerDisposition}',${JSON.stringify(disposition)}::jsonb,true),
      updated_at=now()
      where id=${run.project_id} and org_id=${ctx.orgId} and deleted_at is null`);
    const snapshot = { ...run.snapshot, ownerDisposition: disposition };
    await tx.execute(sql`update agent_runs set state='COMPLETED',detail='Owner accepted an imperfect video; SEO and publishing skipped.',
      file_id=${output.fileId},job_id=${output.jobId},snapshot=${JSON.stringify(snapshot)}::jsonb,
      updated_at=now() where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state='BLOCKED'`);
    await releaseAgentReservation(tx, runId);
    await audit(
      scoped,
      'agent.run.accept_imperfect',
      { type: 'agent_run', id: runId },
      undefined,
      disposition,
    );
    return { runId, ...disposition };
  });
}

/** Explicit owner approval of an already indexed render. Do not falsify its
 * failed semantic review; continue with SEO and publishing drafts for human
 * review only. Never trigger a new H3 job or publish a post. */
export async function acceptAgentVideoAndContinue(ctx: Ctx, runId: string, jobId: string, fileId: string) {
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    await lockOrg(scoped);
    const [run] = rows<Run>(
      await tx.execute(sql`select * from agent_runs
      where id=${runId} and org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`),
    );
    if (!run) throw notFound('Agent run');
    if (run.state !== 'BLOCKED') throw conflict('Only a blocked run can use the owner review override.');
    if (!run.project_id || !run.plan_id || !run.production_run_id)
      throw conflict('The run has no authoritative production plan.');
    if (run.snapshot.ownerDisposition) throw conflict('An owner disposition already exists for this run.');
    if (run.snapshot.config.workflow !== 'H3_SHORT')
      throw conflict('Owner continuation is supported only for H3 video runs.');
    const stages = workflowStages(agentConfigSchema.parse(run.snapshot.config));
    const seoStage = stages.indexOf('SEO_GENERATION');
    const reviewStage = stages.indexOf('VIDEO_REVIEW');
    if (seoStage < 0 || reviewStage < 0 || seoStage <= reviewStage)
      throw conflict('This workflow has no SEO continuation after video review.');
    const [output] = rows<{ id: string }>(
      await tx.execute(sql`
      select j.id from production_plans p join generation_jobs j
        on j.id=p.job_id and j.org_id=p.org_id and j.project_id=p.project_id
      join generation_outputs o on o.job_id=j.id and o.org_id=j.org_id
      join file_instances f on f.id=o.file_instance_id and f.org_id=o.org_id
      where p.id=${run.plan_id} and p.org_id=${ctx.orgId} and p.project_id=${run.project_id}
      and p.run_id=${run.production_run_id} and j.id=${jobId} and j.status='SUCCEEDED'
      and o.output_role='final' and f.id=${fileId} and f.file_type='VIDEO'
      and f.availability='AVAILABLE' and f.archived_at is null and f.size>0 limit 1`),
    );
    if (!output) throw conflict('Choose the successful indexed H3 final output for this exact run.');
    const [job] = rows<{ quality: unknown }>(
      await tx.execute(sql`select settings->'qualityReport' as quality
      from generation_jobs where id=${jobId} and org_id=${ctx.orgId}`),
    );
    const technical = (job?.quality as { technical?: { defects?: string[] } } | null)?.technical;
    if (technical?.defects?.length)
      throw conflict('Technical video defects need correction; visual approval cannot bypass them.');
    if (
      rows(
        await tx.execute(sql`select id from generation_jobs where org_id=${ctx.orgId}
      and project_id=${run.project_id} and status in ('QUEUED','RUNNING')`),
      ).length
    )
      throw conflict('Wait for all GPU rendering to finish before approving the result.');
    if (
      rows(
        await tx.execute(sql`select id from agent_runs where org_id=${ctx.orgId}
      and id<>${runId} and state in ('ACTIVE','PAUSED') and agent_id=${run.agent_id}`),
      ).length
    )
      throw conflict('Another active execution owns this agent.');
    await renewAgentReservation(scoped, runId);
    await controlProductionRun(scoped, run.production_run_id, 'resume');
    const disposition: NonNullable<Snapshot['ownerDisposition']> = {
      status: 'ACCEPTED_FOR_PUBLISHING',
      jobId,
      fileId,
      acceptedBy: ctx.userId!,
      acceptedAt: new Date().toISOString(),
      seoSkipped: false,
      publicationCreated: false,
    };
    await tx.execute(sql`update generation_jobs set settings=
      coalesce(settings,'{}'::jsonb)||${JSON.stringify({ ownerDisposition: disposition })}::jsonb,
      updated_at=now() where id=${jobId} and org_id=${ctx.orgId}`);
    await tx.execute(sql`update creative_projects set metadata=jsonb_set(
      coalesce(metadata,'{}'::jsonb),'{ownerDisposition}',${JSON.stringify(disposition)}::jsonb,true),
      updated_at=now() where id=${run.project_id} and org_id=${ctx.orgId}`);
    if (run.snapshot.config.dag) {
      await tx.execute(sql`update workflow_node_runs set state='COMPLETED',
        output=${JSON.stringify({ jobId, fileId, ownerAccepted: true })}::jsonb,
        detail='Owner accepted rendered video for SEO continuation.',finished_at=now(),updated_at=now()
        where run_id=${runId} and video_index=${run.snapshot.videoIndex ?? 1}
        and node_id in ('RENDER','VIDEO_REVIEW') and state in ('BLOCKED','WAITING','PENDING','COMPLETED')`);
    }
    await tx.execute(sql`update agent_runs set state='ACTIVE',stage=${seoStage},
      job_id=${jobId},file_id=${fileId},snapshot=${JSON.stringify({ ...run.snapshot, ownerDisposition: disposition })}::jsonb,
      detail='Owner approved rendered video; continue with SEO, thumbnail and publishing drafts.',
      updated_at=now() where id=${runId} and org_id=${ctx.orgId} and state='BLOCKED'`);
    await tx.execute(sql`insert into agent_run_events(run_id,state,stage,detail)
      values(${runId},'ACTIVE',${seoStage},'Owner accepted imperfect video for SEO and publishing drafts; original review warnings retained.')`);
    await audit(
      scoped,
      'agent.run.accept_for_publishing',
      { type: 'agent_run', id: runId },
      undefined,
      disposition,
    );
    return { runId, ...disposition, state: 'ACTIVE', nextStage: 'SEO_GENERATION' };
  });
}
