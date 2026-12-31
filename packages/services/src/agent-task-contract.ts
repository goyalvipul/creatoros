import { z } from 'zod';
import { qualityReportSchema } from './production-quality';

export const AGENT_EVENT = 'kemokem.task.requested';
export const AGENT_SUBSCRIBE = 'agents.subscribe';
export const AGENT_EXECUTE = 'agents.execute';
export const AGENT_SCHEMA_VERSION = 5 as const;
export function agentTaskSchemaVersion(type: string): 1 | 2 | 3 | 4 | 5 {
  if (type === 'PRODUCTION_PLANNING') return 5;
  if (type === 'ANALYTICS_REVIEW') return 4;
  if (['ASSET_PLANNING', 'IMAGE_REVIEW'].includes(type)) return 3;
  return ['CONTENT_STRATEGY', 'SCRIPT_GENERATION', 'IMAGE_GENERATION'].includes(type) ? 1 : 2;
}

// Only capabilities with concrete admission and result validators are advertised.
// New task types must add both schemas, authorization, and a delivery handler.
export const agentTaskTypes = [
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'IMAGE_GENERATION',
  'RESEARCH',
  'PRODUCTION_PLANNING',
  'VIDEO_REVIEW',
  'SEO_GENERATION',
  'ASSET_PLANNING',
  'IMAGE_REVIEW',
  'ANALYTICS_REVIEW',
] as const;
const uuid = z.uuid();
// Instruction length is governed by the user/workflow configuration and the
// downstream provider, not by a hard application ceiling.
const instructions = z.string().trim().min(1);
const text = z.string().trim().min(1).max(20000);
const refs = z
  .array(uuid)
  .max(8)
  .refine((v) => new Set(v).size === v.length, 'Duplicate reference');
const base = z.object({ brandId: uuid, projectId: uuid.nullable(), instructions });
const strategy = base.extend({ taskType: z.literal('CONTENT_STRATEGY') }).strict();
const script = base.extend({ taskType: z.literal('SCRIPT_GENERATION') }).strict();
const image = base
  .extend({
    taskType: z.literal('IMAGE_GENERATION'),
    projectId: uuid,
    referenceFileIds: refs,
    aspect: z.enum(['1:1', '9:16', '16:9', '4:5', '3:2', '2:3']),
    videoEvidence: z
      .object({ jobId: uuid, fileId: uuid, frameSeconds: z.array(z.number().min(0).max(30)).min(1).max(4) })
      .strict()
      .optional(),
  })
  .strict();
const research = base
  .extend({
    taskType: z.literal('RESEARCH'),
    provider: z.literal('VIDIQ'),
    query: z.string().trim().min(1).max(500),
    reservedCredits: z.union([z.literal(5), z.literal(15)]),
    watch: z.boolean(),
  })
  .strict()
  .refine((r) => r.reservedCredits === (r.watch ? 15 : 5), 'Reservation must match approved calls.');
const planning = base
  .extend({
    taskType: z.literal('PRODUCTION_PLANNING'),
    styleReferenceId: uuid.optional(),
    referenceInputId: uuid.optional(),
    projectId: uuid,
    durationSec: z.number().finite().min(3).max(30),
    aspect: z.enum(['9:16', '16:9', '1:1']),
    sourceDurationSec: z.number().positive().max(3600).optional(),
  })
  .strict();
const video = base
  .extend({
    taskType: z.literal('VIDEO_REVIEW'),
    projectId: uuid,
    jobId: uuid,
    fileId: uuid,
    referenceFileIds: refs,
    frameSeconds: z.array(z.number().min(0).max(30)).min(1).max(4),
  })
  .strict();
const account = z.object({ accountId: uuid, platform: z.string().min(1).max(40) }).strict();
const seo = base
  .extend({
    taskType: z.literal('SEO_GENERATION'),
    projectId: uuid,
    jobId: uuid.optional(),
    fileId: uuid,
    projectSeo: z.literal(true).optional(),
    preparedEvidence: z.literal(true).optional(),
    accounts: z.array(account).max(20),
    frameSeconds: z.array(z.number().min(0).max(7200)).min(1).max(4).optional(),
  })
  .strict()
  .refine(
    (v) =>
      (v.projectSeo ? !v.jobId && !!v.preparedEvidence : !!v.jobId) &&
      (!v.preparedEvidence || !!v.frameSeconds?.length),
    'Choose an exact render or project video with assigned evidence',
  );
const reviewCriterion = z.enum(['identity', 'wardrobe', 'equipment', 'setting', 'anatomy', 'artifacts']);
const assetRole = z.enum(['SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT']);
const assetPlanning = base
  .extend({
    taskType: z.literal('ASSET_PLANNING'),
    projectId: uuid,
    segmentCount: z.number().int().min(1).max(8),
    maxAssets: z.number().int().min(1).max(8),
    faceless: z.boolean().optional(),
    sceneRequirements: z.array(z.string().trim().min(1).max(6000)).min(1).max(8),
    candidates: z.array(z.object({ fileId: uuid, description: z.string().max(1000) }).strict()).max(40),
  })
  .strict()
  .refine((v) => v.sceneRequirements.length === v.segmentCount, 'Scene count mismatch');
const imageReview = base
  .extend({
    taskType: z.literal('IMAGE_REVIEW'),
    projectId: uuid,
    fileId: uuid,
    referenceFileIds: refs,
    role: assetRole,
    faceless: z.boolean().optional(),
    requirements: z.string().trim().min(1).max(6000),
    requiredChecks: z
      .array(reviewCriterion)
      .min(1)
      .max(6)
      .refine((v) => new Set(v).size === v.length),
  })
  .strict()
  .refine((v) => !v.referenceFileIds.includes(v.fileId), 'Candidate must differ from references');
export const analyticsObservation = z
  .object({
    snapshotId: uuid,
    publicationId: uuid,
    platform: z.string().max(40),
    title: z.string().max(300),
    publishedAt: z.iso.datetime({ offset: true }),
    observedAt: z.iso.datetime({ offset: true }),
    views: z.number().int().nonnegative().nullable(),
    likes: z.number().int().nonnegative().nullable(),
    comments: z.number().int().nonnegative().nullable(),
    shares: z.number().int().nonnegative().nullable(),
    impressions: z.number().int().nonnegative().nullable(),
    watchTimeSeconds: z.number().int().nonnegative().nullable(),
    avgViewPct: z.number().nonnegative().nullable(),
  })
  .strict();
const analytics = base
  .extend({
    taskType: z.literal('ANALYTICS_REVIEW'),
    days: z.number().int().min(7).max(90),
    observations: z.array(analyticsObservation).min(1).max(30),
  })
  .strict();
export const agentTaskInput = z.discriminatedUnion('taskType', [
  strategy,
  script,
  image,
  research,
  planning,
  video,
  seo,
  assetPlanning,
  imageReview,
  analytics,
]);
export type AgentTaskInput = z.infer<typeof agentTaskInput>;

const strategyResult = z
  .object({
    taskType: z.literal('CONTENT_STRATEGY'),
    concepts: z
      .array(z.object({ title: z.string().trim().min(1).max(200), rationale: text, brief: text }).strict())
      .min(1)
      .max(5),
    limitations: z.array(z.string().max(1000)).max(10),
  })
  .strict();
const scriptResult = z
  .object({
    taskType: z.literal('SCRIPT_GENERATION'),
    title: z.string().trim().min(1).max(200),
    script: text,
    limitations: z.array(z.string().max(1000)).max(10),
  })
  .strict();
const imageResult = z
  .object({
    taskType: z.literal('IMAGE_GENERATION'),
    uploadRequestId: uuid,
    fileId: uuid,
    evidence: z.string().trim().min(1).max(2000),
  })
  .strict();
const researchResult = z
  .object({
    taskType: z.literal('RESEARCH'),
    provider: z.literal('VIDIQ'),
    findings: z
      .array(
        z
          .object({
            videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
            url: z.url(),
            title: z.string().min(1).max(300),
            finding: z.string().min(1).max(2000),
            views: z.number().int().nonnegative().nullable(),
            outlierScore: z.number().nonnegative().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
    analysis: z
      .object({
        videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
        jobId: z.string().min(1).max(500),
        observations: z.string().min(1).max(8000),
      })
      .strict()
      .nullable(),
    creditEvidence: z
      .object({
        balanceBefore: z.number().int().nonnegative().nullable(),
        balanceAfter: z.number().int().nonnegative().nullable(),
        charges: z
          .array(
            z
              .object({
                tool: z.enum(['vidiq_outliers', 'vidiq_watch_shortform_content']),
                credits: z.union([z.literal(5), z.literal(10)]),
                chargedAt: z.iso.datetime({ offset: true }),
              })
              .strict(),
          )
          .min(1)
          .max(2),
      })
      .strict(),
    limitations: z.array(z.string().max(1000)).max(10),
  })
  .strict();
const planSegmentResult = z
  .object({
    prompt: z.string().trim().min(1).max(6000),
    durationSec: z.number().min(1),
    continuity: z.enum(['shot', 'context']),
    sourceStartSec: z.number().min(0).optional(),
    sourceEndSec: z.number().positive().optional(),
    action: z.string().trim().min(1).max(1200).optional(),
    facialExpression: z.string().trim().min(1).max(1200).optional(),
    startingPose: z.string().trim().min(1).max(1200).optional(),
    endingPose: z.string().trim().min(1).max(1200).optional(),
    camera: z.string().trim().min(1).max(1200).optional(),
    wardrobe: z.string().trim().min(1).max(1200).optional(),
    environment: z.string().trim().min(1).max(1200).optional(),
    qualityCriteria: z.array(z.string().trim().min(1).max(500)).max(8).optional(),
  })
  .strict();
const sourcePlanSegmentResult = planSegmentResult.required({
  sourceStartSec: true,
  sourceEndSec: true,
  action: true,
  facialExpression: true,
  startingPose: true,
  endingPose: true,
  camera: true,
  wardrobe: true,
  environment: true,
  qualityCriteria: true,
});
const planResult = z
  .object({
    taskType: z.literal('PRODUCTION_PLANNING'),
    title: z.string().trim().min(1).max(200),
    brief: z.string().trim().min(1).max(12000),
    imagePrompt: z.string().trim().min(1).max(6000),
    styleBrief: z.string().trim().min(1).max(2000).optional(),
    masterPrompt: z.string().trim().min(1).max(12000),
    segments: z.array(planSegmentResult).min(1).max(8),
  })
  .strict();
const videoResult = z
  .object({
    taskType: z.literal('VIDEO_REVIEW'),
    assessment: qualityReportSchema,
    frameSeconds: z.array(z.number().min(0).max(30)).min(1).max(4),
  })
  .strict();
export const standaloneSeoSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    caption: z.string().trim().min(1).max(5000),
    hashtags: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
  })
  .strict();
const seoResult = z
  .object({
    taskType: z.literal('SEO_GENERATION'),
    drafts: z
      .array(
        z
          .object({
            accountId: uuid,
            title: z.string().trim().min(1).max(100),
            caption: z.string().trim().min(1).max(5000),
            hashtags: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
          })
          .strict(),
      )
      .max(20),
    standalone: standaloneSeoSchema.optional(),
    thumbnailPrompt: z.string().trim().min(1).max(4000),
  })
  .strict();
const assetPlanResult = z
  .object({
    taskType: z.literal('ASSET_PLANNING'),
    assets: z
      .array(
        z
          .object({
            role: assetRole,
            requirement: z.string().trim().min(1).max(4000),
            requiredChecks: z
              .array(reviewCriterion)
              .min(1)
              .max(6)
              .refine((v) => new Set(v).size === v.length),
            segmentIndexes: z.array(z.number().int().min(0).max(7)).min(1).max(8),
            reuseFileId: uuid.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();
const imageReviewResult = z
  .object({
    taskType: z.literal('IMAGE_REVIEW'),
    fileId: uuid,
    checks: z
      .array(
        z
          .object({
            criterion: reviewCriterion,
            status: z.enum(['PASS', 'FAIL', 'UNCERTAIN', 'NOT_APPLICABLE']),
            evidence: z.string().trim().min(1).max(2000),
          })
          .strict(),
      )
      .length(6),
    correction: z.string().trim().max(2000),
  })
  .strict();
const analyticsResult = z
  .object({
    taskType: z.literal('ANALYTICS_REVIEW'),
    summary: z.string().trim().min(1).max(4000),
    proposals: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(100),
            value: z.string().trim().min(1).max(2000),
            evidence: z.string().trim().min(1).max(2000),
            snapshotIds: z
              .array(uuid)
              .min(1)
              .max(30)
              .refine((v) => new Set(v).size === v.length),
          })
          .strict(),
      )
      .max(5)
      .refine((v) => new Set(v.map((p) => p.key)).size === v.length),
    limitations: z.array(z.string().max(1000)).max(10),
  })
  .strict();
export const agentTaskResult = z.discriminatedUnion('taskType', [
  strategyResult,
  scriptResult,
  imageResult,
  researchResult,
  planResult,
  videoResult,
  seoResult,
  assetPlanResult,
  imageReviewResult,
  analyticsResult,
]);
export type AgentTaskResult = z.infer<typeof agentTaskResult>;

// The same validators that accept results also generate the machine-readable contract.
// Native event hosts need not depend on visibility of nested MCP tool schemas.
export function agentResultSchema(
  type: AgentTaskInput['taskType'],
  requiresStyleBrief = false,
  requiresSourceSceneDetails = false,
) {
  const sourcePlanResult = planResult
    .extend({
      segments: z.array(sourcePlanSegmentResult).min(1).max(8),
    })
    .strict();
  const stylePlanResult = planResult.required({ styleBrief: true });
  const styleSourcePlanResult = sourcePlanResult.required({ styleBrief: true });
  const planningResult = requiresSourceSceneDetails
    ? requiresStyleBrief
      ? styleSourcePlanResult
      : sourcePlanResult
    : requiresStyleBrief
      ? stylePlanResult
      : planResult;
  const schemas = {
    CONTENT_STRATEGY: strategyResult,
    SCRIPT_GENERATION: scriptResult,
    IMAGE_GENERATION: imageResult,
    RESEARCH: researchResult,
    PRODUCTION_PLANNING: planningResult,
    VIDEO_REVIEW: videoResult,
    SEO_GENERATION: seoResult,
    ASSET_PLANNING: assetPlanResult,
    IMAGE_REVIEW: imageReviewResult,
    ANALYTICS_REVIEW: analyticsResult,
  } satisfies Record<AgentTaskInput['taskType'], z.ZodType>;
  return z.toJSONSchema(schemas[type], { io: 'input' });
}
export function mandatoryAssetChecks(
  role: z.infer<typeof assetRole>,
  faceless = false,
): z.infer<typeof reviewCriterion>[] {
  if (faceless && role === 'SCENE') return ['setting', 'artifacts'];
  if (faceless && role === 'WARDROBE') return ['wardrobe', 'artifacts'];
  switch (role) {
    case 'SCENE':
      return ['identity', 'anatomy', 'setting', 'artifacts'];
    case 'WARDROBE':
      return ['identity', 'anatomy', 'wardrobe', 'artifacts'];
    case 'LOCATION':
      return ['setting', 'artifacts'];
    case 'EQUIPMENT':
      return ['equipment', 'artifacts'];
  }
}
export function imageReviewAccepted(
  input: {
    role: z.infer<typeof assetRole>;
    requiredChecks: z.infer<typeof reviewCriterion>[];
    faceless?: boolean;
  },
  review: z.infer<typeof imageReviewResult>,
) {
  const required = [...mandatoryAssetChecks(input.role, input.faceless), ...input.requiredChecks];
  return (
    !review.checks.some((c) => c.status === 'FAIL' || c.status === 'UNCERTAIN') &&
    required.every((criterion) => review.checks.some((c) => c.criterion === criterion && c.status === 'PASS'))
  );
}
/** Source-video crops can hide the face. Keep uncertainty in the review
 * evidence while allowing generation to proceed when no defect was observed.
 * Explicit failures and missing required evidence still block the scene. Other required checks must pass. */
export function sourceSceneReviewAccepted(
  input: { requiredChecks: z.infer<typeof reviewCriterion>[] },
  review: z.infer<typeof imageReviewResult>,
) {
  const required = new Set([...mandatoryAssetChecks('SCENE'), ...input.requiredChecks]);
  return (
    !review.checks.some((check) => check.status === 'FAIL') &&
    [...required].every((criterion) =>
      review.checks.some(
        (check) =>
          check.criterion === criterion &&
          (check.status === 'PASS' || (criterion === 'identity' && check.status === 'UNCERTAIN')),
      ),
    )
  );
}
export const agentTaskClaim = z
  .object({ requestId: uuid, claimToken: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const agentTaskProgress = agentTaskClaim
  .extend({ detail: z.string().trim().min(1).max(2000) })
  .strict();
export const agentTaskComplete = agentTaskClaim.extend({ result: agentTaskResult }).strict();
export const agentTaskFail = agentTaskClaim
  .extend({
    code: z.enum([
      'CAPABILITY_UNAVAILABLE',
      'PERMISSION_DENIED',
      'BUDGET_EXHAUSTED',
      'PROVIDER_ERROR',
      'INVALID_OUTPUT',
      'UNKNOWN',
    ]),
    detail: z.string().trim().min(1).max(2000),
    // A generated image may fail independent QA after it has been uploaded to the
    // dedicated review root. Keep that candidate visible in the run log without
    // treating it as the accepted task result.
    previewFileId: uuid.nullable().optional(),
  })
  .strict();
export function validateAgentResult(input: AgentTaskInput, result: unknown): AgentTaskResult {
  const parsed = agentTaskResult.parse(result);
  if (
    input.taskType === 'PRODUCTION_PLANNING' &&
    (input.styleReferenceId || input.referenceInputId) &&
    parsed.taskType === 'PRODUCTION_PLANNING' &&
    !parsed.styleBrief
  )
    throw new Error('agent_style_brief_required');
  if (parsed.taskType !== input.taskType) throw new Error('agent_result_type_mismatch');
  if (
    input.taskType === 'ANALYTICS_REVIEW' &&
    parsed.taskType === 'ANALYTICS_REVIEW' &&
    parsed.proposals.some((p) =>
      p.snapshotIds.some((id) => !input.observations.some((o) => o.snapshotId === id)),
    )
  )
    throw new Error('agent_analytics_evidence_mismatch');
  if (input.taskType === 'ASSET_PLANNING' && parsed.taskType === 'ASSET_PLANNING') {
    const indexes = parsed.assets
      .filter((a) => a.role === 'SCENE')
      .flatMap((a) => a.segmentIndexes)
      .sort((a, b) => a - b);
    if (
      parsed.assets.length > input.maxAssets ||
      JSON.stringify(indexes) !== JSON.stringify(Array.from({ length: input.segmentCount }, (_, i) => i))
    )
      throw new Error('agent_asset_scene_mismatch');
    if (
      parsed.assets.some((a) =>
        mandatoryAssetChecks(a.role, input.faceless).some(
          (criterion) => !a.requiredChecks.includes(criterion),
        ),
      )
    )
      throw new Error('agent_required_asset_checks_missing');
    if (
      parsed.assets.some(
        (a) =>
          new Set(a.segmentIndexes).size !== a.segmentIndexes.length ||
          a.segmentIndexes.some((i) => i >= input.segmentCount),
      )
    )
      throw new Error('agent_asset_scene_mismatch');
    if (parsed.assets.some((a) => a.reuseFileId && !input.candidates.some((c) => c.fileId === a.reuseFileId)))
      throw new Error('agent_unapproved_reuse');
  }
  if (input.taskType === 'IMAGE_REVIEW' && parsed.taskType === 'IMAGE_REVIEW') {
    if (input.fileId !== parsed.fileId || new Set(parsed.checks.map((c) => c.criterion)).size !== 6)
      throw new Error('agent_image_review_mismatch');
    if (parsed.checks.some((c) => c.status === 'FAIL') && !parsed.correction)
      throw new Error('agent_image_correction_missing');
    if (
      input.referenceFileIds.length &&
      ['SCENE', 'WARDROBE'].includes(input.role) &&
      parsed.checks.some((c) => c.criterion === 'identity' && c.status === 'NOT_APPLICABLE')
    )
      throw new Error('agent_identity_review_required');
  }
  if (
    input.taskType === 'PRODUCTION_PLANNING' &&
    parsed.taskType === 'PRODUCTION_PLANNING' &&
    Math.abs(parsed.segments.reduce((n, s) => n + s.durationSec, 0) - input.durationSec) > 1e-6
  )
    throw new Error('agent_plan_duration_mismatch');
  if (
    input.taskType === 'PRODUCTION_PLANNING' &&
    input.referenceInputId &&
    parsed.taskType === 'PRODUCTION_PLANNING'
  ) {
    if (input.sourceDurationSec === undefined) throw new Error('agent_source_duration_missing');
    let previousEnd = -1;
    for (const segment of parsed.segments) {
      if (
        segment.sourceStartSec === undefined ||
        segment.sourceEndSec === undefined ||
        segment.sourceEndSec <= segment.sourceStartSec ||
        segment.sourceEndSec > input.sourceDurationSec! ||
        segment.sourceStartSec < previousEnd ||
        !segment.action ||
        !segment.startingPose ||
        !segment.endingPose ||
        !segment.camera ||
        !segment.wardrobe ||
        !segment.environment ||
        !segment.qualityCriteria?.length
      )
        throw new Error('agent_source_scene_details_invalid');
      previousEnd = segment.sourceEndSec;
    }
  }
  if (
    input.taskType === 'VIDEO_REVIEW' &&
    parsed.taskType === 'VIDEO_REVIEW' &&
    JSON.stringify(parsed.frameSeconds) !== JSON.stringify(input.frameSeconds)
  )
    throw new Error('agent_frame_mismatch');
  if (input.taskType === 'SEO_GENERATION' && parsed.taskType === 'SEO_GENERATION') {
    const expected = input.accounts.map((a) => a.accountId).sort(),
      actual = parsed.drafts.map((a) => a.accountId).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('agent_account_mismatch');
    if (!expected.length && !parsed.standalone) throw new Error('agent_standalone_seo_required');
  }
  if (input.taskType === 'RESEARCH' && parsed.taskType === 'RESEARCH') {
    const charges = parsed.creditEvidence.charges;
    if (
      charges.length !== (input.watch ? 2 : 1) ||
      charges.filter((c) => c.tool === 'vidiq_outliers' && c.credits === 5).length !== 1 ||
      charges.reduce((n, c) => n + c.credits, 0) !== input.reservedCredits
    )
      throw new Error('agent_research_charge_mismatch');
    if (
      input.watch &&
      (!parsed.analysis ||
        !parsed.findings.some((f) => f.videoId === parsed.analysis?.videoId) ||
        !charges.some((c) => c.tool === 'vidiq_watch_shortform_content' && c.credits === 10))
    )
      throw new Error('agent_research_analysis_missing');
    if (!input.watch && parsed.analysis) throw new Error('agent_unreserved_analysis');
    for (const f of parsed.findings) {
      const url = new URL(f.url);
      if (
        url.protocol !== 'https:' ||
        !['www.youtube.com', 'youtube.com', 'youtu.be'].includes(url.hostname) ||
        (url.hostname === 'youtu.be'
          ? url.pathname.slice(1) !== f.videoId
          : !(
              url.pathname === '/shorts/' + f.videoId ||
              (url.pathname === '/watch' && url.searchParams.get('v') === f.videoId)
            ))
      )
        throw new Error('agent_invalid_source_url');
    }
  }
  return parsed;
}
export function agentEventPayload(requestId: string, taskType: AgentTaskInput['taskType'], createdAt: Date) {
  return {
    eventId: requestId,
    name: AGENT_EVENT,
    timestamp: createdAt.toISOString(),
    data: { requestId, taskType, schemaVersion: agentTaskSchemaVersion(taskType) },
    cursor: null,
  };
}
