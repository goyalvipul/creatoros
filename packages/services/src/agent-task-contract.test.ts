import { describe, expect, it } from 'vitest';
import {
  agentEventPayload,
  agentTaskInput,
  agentTaskResult,
  agentResultSchema,
  agentTaskTypes,
  validateAgentResult,
  imageReviewAccepted,
  sourceSceneReviewAccepted,
  mandatoryAssetChecks,
} from './agent-task-contract';
const id = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
const other = 'c17b22af-4153-4a42-abf6-f8a5934cf934';
describe('Agent task version 1', () => {
  it('keeps instructions and references out of webhook payloads', () => {
    const payload = agentEventPayload(id, 'IMAGE_GENERATION', new Date(0));
    expect(payload.data).toEqual({ requestId: id, taskType: 'IMAGE_GENERATION', schemaVersion: 1 });
    expect(payload.eventId).toBe(id);
    expect(payload.cursor).toBeNull();
  });
  it('rejects unregistered tasks and extra fields', () => {
    const common = { brandId: id, projectId: null, instructions: 'Draft a script' };
    expect(agentTaskInput.safeParse({ ...common, taskType: 'PUBLISH' }).success).toBe(false);
    expect(agentTaskInput.safeParse({ ...common, taskType: 'SCRIPT_GENERATION', secret: 'no' }).success).toBe(
      false,
    );
    expect(
      agentTaskInput.safeParse({
        ...common,
        taskType: 'IMAGE_GENERATION',
        referenceFileIds: [],
        aspect: '9:16',
      }).success,
    ).toBe(false);
  });
  it('requires unique references and a project for image tasks', () => {
    const common = {
      brandId: id,
      projectId: other,
      instructions: 'Image',
      taskType: 'IMAGE_GENERATION',
      aspect: '9:16',
    };
    expect(agentTaskInput.safeParse({ ...common, referenceFileIds: [id, id] }).success).toBe(false);
    expect(agentTaskInput.safeParse({ ...common, referenceFileIds: [id] }).success).toBe(true);
  });
  it('requires typed output and matching task type', () => {
    const task = agentTaskInput.parse({
      brandId: id,
      projectId: null,
      instructions: 'Script',
      taskType: 'SCRIPT_GENERATION',
    });
    expect(agentTaskResult.safeParse({ taskType: 'IMAGE_GENERATION', message: 'done' }).success).toBe(false);
    expect(() =>
      validateAgentResult(task, {
        taskType: 'IMAGE_GENERATION',
        fileId: id,
        uploadRequestId: other,
        evidence: 'Observed image',
      }),
    ).toThrow('agent_result_type_mismatch');
    expect(
      validateAgentResult(task, {
        taskType: 'SCRIPT_GENERATION',
        title: 'Title',
        script: 'Script',
        limitations: [],
      }).taskType,
    ).toBe('SCRIPT_GENERATION');
  });
});

describe('Agent task version 2', () => {
  const common = { brandId: id, projectId: other, instructions: 'Create approved original content.' };
  it('preserves old event versions and uses version two for new task types', () => {
    expect(agentEventPayload(id, 'VIDEO_REVIEW', new Date(0)).data.schemaVersion).toBe(2);
    expect(agentEventPayload(id, 'IMAGE_GENERATION', new Date(0)).data.schemaVersion).toBe(1);
  });
  it('requires ordered source evidence and complete scene instructions for reference plans', () => {
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'PRODUCTION_PLANNING',
      referenceInputId: id,
      sourceDurationSec: 61,
      durationSec: 12,
      aspect: '9:16',
    });
    const scene = {
      prompt: 'Controlled movement',
      durationSec: 6,
      continuity: 'shot',
      sourceStartSec: 2,
      sourceEndSec: 8,
      action: 'Lower and rise',
      facialExpression: 'Focused eyes with visible exertion; mouth opens slightly during the lift.',
      startingPose: 'Standing',
      endingPose: 'Standing',
      camera: 'Fixed wide shot',
      wardrobe: 'Training clothes',
      environment: 'Gym',
      qualityCriteria: ['Feet remain grounded'],
    };
    const result = {
      taskType: 'PRODUCTION_PLANNING',
      title: 'Workout',
      brief: 'Reference recreation',
      styleBrief: 'Source movement and camera',
      imagePrompt: 'Starting image',
      masterPrompt: 'Preserve timing',
      segments: [scene, { ...scene, sourceStartSec: 8, sourceEndSec: 14 }],
    };
    expect(validateAgentResult(input, result).taskType).toBe('PRODUCTION_PLANNING');
    for (const second of [
      { ...scene, sourceStartSec: 7, sourceEndSec: 14 },
      { ...scene, sourceStartSec: 8, sourceEndSec: 62 },
      { ...scene, sourceStartSec: 8, sourceEndSec: 8 },
      { ...scene, sourceStartSec: 8, sourceEndSec: 14, qualityCriteria: [] },
      { ...scene, sourceStartSec: 8, sourceEndSec: 14, action: undefined },
    ]) {
      expect(() => validateAgentResult(input, { ...result, segments: [scene, second] })).toThrow(
        'agent_source_scene_details_invalid',
      );
    }
  });
  it('accepts fractional source durations without accepting a truncated plan', () => {
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'PRODUCTION_PLANNING',
      durationSec: 17.2,
      aspect: '9:16',
    });
    const result = {
      taskType: 'PRODUCTION_PLANNING',
      title: 'Title',
      brief: 'Brief',
      imagePrompt: 'Image',
      masterPrompt: 'Prompt',
      segments: [
        { prompt: 'First', durationSec: 8.1, continuity: 'shot' },
        { prompt: 'Second', durationSec: 9.1, continuity: 'context' },
      ],
    };
    expect(validateAgentResult(input, result).taskType).toBe('PRODUCTION_PLANNING');
    expect(() =>
      validateAgentResult(input, {
        ...result,
        segments: [result.segments[0], { ...result.segments[1], durationSec: 8.9 }],
      }),
    ).toThrow('agent_plan_duration_mismatch');
  });
  it('requires exact planned duration', () => {
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'PRODUCTION_PLANNING',
      durationSec: 12,
      aspect: '9:16',
    });
    const result = {
      taskType: 'PRODUCTION_PLANNING',
      title: 'Title',
      brief: 'Brief',
      imagePrompt: 'Image',
      masterPrompt: 'Prompt',
      segments: [
        { prompt: 'First', durationSec: 6, continuity: 'shot' },
        { prompt: 'Second', durationSec: 6, continuity: 'context' },
      ],
    };
    expect(validateAgentResult(input, result).taskType).toBe('PRODUCTION_PLANNING');
    expect(() => validateAgentResult(input, { ...result, segments: result.segments.slice(0, 1) })).toThrow(
      'agent_plan_duration_mismatch',
    );
  });
  it('rejects incorrect provider reservations and mismatched charge evidence', () => {
    expect(
      agentTaskInput.safeParse({
        ...common,
        taskType: 'RESEARCH',
        provider: 'VIDIQ',
        query: 'Fitness',
        reservedCredits: 5,
        watch: true,
      }).success,
    ).toBe(false);
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'RESEARCH',
      provider: 'VIDIQ',
      query: 'Fitness',
      reservedCredits: 5,
      watch: false,
    });
    const result = {
      taskType: 'RESEARCH',
      provider: 'VIDIQ',
      findings: [
        {
          videoId: 'Abcdefghijk',
          url: 'https://www.youtube.com/shorts/Abcdefghijk',
          title: 'Fitness',
          finding: 'Example',
          views: 100,
          outlierScore: 2,
        },
      ],
      analysis: null,
      creditEvidence: {
        balanceBefore: 50,
        balanceAfter: 45,
        charges: [{ tool: 'vidiq_outliers', credits: 5, chargedAt: '2026-11-28T01:00:00Z' }],
      },
      limitations: [],
    };
    expect(validateAgentResult(input, result).taskType).toBe('RESEARCH');
    expect(() =>
      validateAgentResult(input, {
        ...result,
        creditEvidence: {
          ...result.creditEvidence,
          charges: [
            { tool: 'vidiq_watch_shortform_content', credits: 10, chargedAt: '2026-11-28T01:00:00Z' },
          ],
        },
      }),
    ).toThrow('agent_research_charge_mismatch');
    expect(() =>
      validateAgentResult(input, {
        ...result,
        findings: [{ ...result.findings[0], url: 'https://www.youtube.com/shorts/WrongSource' }],
      }),
    ).toThrow('agent_invalid_source_url');
  });
  it('rejects incorrect publishing account sets', () => {
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'SEO_GENERATION',
      jobId: id,
      fileId: other,
      accounts: [{ accountId: id, platform: 'youtube' }],
    });
    expect(agentTaskInput.parse({ ...input, frameSeconds: [0.25, 2] })).toMatchObject({
      frameSeconds: [0.25, 2],
    });
    expect(agentTaskInput.safeParse({ ...input, frameSeconds: [0, 1, 2, 3, 4] }).success).toBe(false);
    const result = {
      taskType: 'SEO_GENERATION',
      drafts: [{ accountId: id, title: 'Title', caption: 'Caption', hashtags: ['fitness'] }],
      thumbnailPrompt: 'Thumbnail',
    };
    expect(validateAgentResult(input, result).taskType).toBe('SEO_GENERATION');
    const offline = agentTaskInput.parse({ ...input, accounts: [] });
    const standalone = { title: 'Title', caption: 'Caption', hashtags: ['fitness'] };
    expect(validateAgentResult(offline, { ...result, drafts: [], standalone })).toMatchObject({ standalone });
    expect(() => validateAgentResult(offline, { ...result, drafts: [] })).toThrow(
      'agent_standalone_seo_required',
    );
    expect(() => validateAgentResult(offline, { ...result, standalone })).toThrow('agent_account_mismatch');
    expect(() =>
      validateAgentResult(input, { ...result, drafts: [{ ...result.drafts[0], accountId: other }] }),
    ).toThrow('agent_account_mismatch');
  });
});

describe('Agent task version 3 scene asset review', () => {
  const common = { brandId: id, projectId: other, instructions: 'Prepare exact references' };
  const candidate = 'c17b22af-4153-4a42-abf6-f8a5934cf935';
  const plan = agentTaskInput.parse({
    ...common,
    taskType: 'ASSET_PLANNING',
    segmentCount: 2,
    maxAssets: 2,
    sceneRequirements: ['Holding dumbbells', 'Performing a controlled lift'],
    candidates: [{ fileId: candidate, description: 'Approved dumbbells' }],
  });
  const scene = {
    role: 'SCENE',
    requirement: 'Correct identity, clothes, dumbbells and room',
    requiredChecks: ['identity', 'anatomy', 'setting', 'artifacts', 'equipment'],
    segmentIndexes: [0, 1],
    reuseFileId: null,
  };
  const equipment = {
    role: 'EQUIPMENT',
    requirement: 'Pair of dumbbells',
    requiredChecks: ['equipment', 'artifacts'],
    segmentIndexes: [0, 1],
    reuseFileId: candidate,
  };
  it('accepts complete scene coverage and overlapping approved equipment but no arbitrary file IDs', () => {
    const valid = { taskType: 'ASSET_PLANNING', assets: [scene, equipment] };
    expect(agentEventPayload(id, 'ASSET_PLANNING', new Date(0)).data.schemaVersion).toBe(3);
    expect(validateAgentResult(plan, valid).taskType).toBe('ASSET_PLANNING');
    expect(() =>
      validateAgentResult(plan, { ...valid, assets: [{ ...scene, segmentIndexes: [0] }, equipment] }),
    ).toThrow('agent_asset_scene_mismatch');
    expect(() =>
      validateAgentResult(plan, { ...valid, assets: [scene, { ...equipment, reuseFileId: other }] }),
    ).toThrow('agent_unapproved_reuse');
    expect(() =>
      validateAgentResult(plan, {
        ...valid,
        assets: [{ ...scene, requiredChecks: ['artifacts'] }, equipment],
      }),
    ).toThrow('agent_required_asset_checks_missing');
  });
  it('rejects a different image, duplicate checks, missing equipment and uncertain review', () => {
    const input = agentTaskInput.parse({
      ...common,
      taskType: 'IMAGE_REVIEW',
      fileId: candidate,
      referenceFileIds: [id],
      role: 'SCENE',
      requirements: scene.requirement,
      requiredChecks: scene.requiredChecks,
    });
    if (input.taskType !== 'IMAGE_REVIEW') throw Error('Wrong fixture');
    const checks = ['identity', 'wardrobe', 'equipment', 'setting', 'anatomy', 'artifacts'].map(
      (criterion) => ({ criterion, status: 'PASS', evidence: 'Fixture observation' }),
    );
    const review = { taskType: 'IMAGE_REVIEW', fileId: candidate, checks, correction: '' };
    const valid = validateAgentResult(input, review);
    if (valid.taskType !== 'IMAGE_REVIEW') throw Error('Wrong fixture');
    expect(imageReviewAccepted(input, valid)).toBe(true);
    expect(() => validateAgentResult(input, { ...review, fileId: other })).toThrow(
      'agent_image_review_mismatch',
    );
    expect(() =>
      validateAgentResult(input, { ...review, checks: [checks[0], ...checks.slice(0, 5)] }),
    ).toThrow('agent_image_review_mismatch');
    for (const status of ['NOT_APPLICABLE', 'FAIL', 'UNCERTAIN']) {
      const rejected = validateAgentResult(input, {
        ...review,
        correction: 'Correct the dumbbells',
        checks: checks.map((c) => (c.criterion === 'equipment' ? { ...c, status } : c)),
      });
      if (rejected.taskType !== 'IMAGE_REVIEW') throw Error('Wrong fixture');
      expect(imageReviewAccepted(input, rejected)).toBe(false);
    }
  });
});

it('accepts only assigned analytics snapshots as learning evidence', () => {
  const observation = {
    snapshotId: id,
    publicationId: other,
    platform: 'youtube',
    title: 'Observed video',
    publishedAt: '2026-11-01T00:00:00Z',
    observedAt: '2026-11-07T00:00:00Z',
    views: 120,
    likes: 4,
    comments: null,
    shares: null,
    impressions: null,
    watchTimeSeconds: null,
    avgViewPct: null,
  };
  const input = agentTaskInput.parse({
    taskType: 'ANALYTICS_REVIEW',
    brandId: id,
    projectId: null,
    instructions: 'Evaluate only evidence',
    days: 30,
    observations: [observation],
  });
  expect(agentEventPayload(id, 'ANALYTICS_REVIEW', new Date(0)).data.schemaVersion).toBe(4);
  const result = {
    taskType: 'ANALYTICS_REVIEW',
    summary: 'One observed post; insufficient comparison',
    proposals: [
      { key: 'Experiment', value: 'Test a similar hook', evidence: 'Observed views', snapshotIds: [id] },
    ],
    limitations: ['No retention'],
  };
  expect(validateAgentResult(input, result).taskType).toBe('ANALYTICS_REVIEW');
  expect(() =>
    validateAgentResult(input, { ...result, proposals: [{ ...result.proposals[0], snapshotIds: [other] }] }),
  ).toThrow('agent_analytics_evidence_mismatch');
});

describe('Native event result schema', () => {
  it('exports the exact strict schema for all ten task types', () => {
    for (const type of agentTaskTypes) {
      const schema = agentResultSchema(type);
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(schema.properties?.taskType).toMatchObject({ const: type });
    }
    const strategy = agentResultSchema('CONTENT_STRATEGY');
    expect(strategy.required).toEqual(expect.arrayContaining(['taskType', 'concepts', 'limitations']));
    expect(strategy.properties?.concepts).toMatchObject({
      minItems: 1,
      maxItems: 5,
      items: { additionalProperties: false, required: ['title', 'rationale', 'brief'] },
    });
    expect(
      agentTaskResult.safeParse({
        taskType: 'CONTENT_STRATEGY',
        concepts: [{ title: 'One', rationale: 'Original', brief: 'Hook and payoff', hook: 'Unexpected' }],
        limitations: [],
      }).success,
    ).toBe(false);
    expect(
      agentTaskResult.safeParse({
        taskType: 'CONTENT_STRATEGY',
        concepts: [{ title: 'One', rationale: 'Original', brief: 'Hook and payoff' }],
        limitations: [],
      }).success,
    ).toBe(true);
  });
});

it('requires only relevant mandatory image checks for faceless scenes without relaxing ordinary reviews', () => {
  expect(mandatoryAssetChecks('SCENE', true)).toEqual(['setting', 'artifacts']);
  expect(mandatoryAssetChecks('WARDROBE', true)).toEqual(['wardrobe', 'artifacts']);
  expect(mandatoryAssetChecks('SCENE')).toContain('identity');
  expect(mandatoryAssetChecks('SCENE')).toContain('anatomy');
});

it('allows an obscured source-scene face without accepting observed defects', () => {
  const checks = (['identity', 'anatomy', 'setting', 'artifacts', 'wardrobe', 'equipment'] as const).map(
    (criterion) => ({
      criterion,
      status: criterion === 'identity' ? ('UNCERTAIN' as const) : ('PASS' as const),
      evidence: 'Visible crop',
    }),
  );
  const review = { taskType: 'IMAGE_REVIEW' as const, fileId: id, checks, correction: '' };
  expect(sourceSceneReviewAccepted({ requiredChecks: [] }, review)).toBe(true);
  for (const criterion of ['identity', 'anatomy', 'setting', 'artifacts'] as const) {
    const failed = {
      ...review,
      checks: checks.map((check) =>
        check.criterion === criterion ? { ...check, status: 'FAIL' as const } : check,
      ),
    };
    expect(sourceSceneReviewAccepted({ requiredChecks: [] }, failed)).toBe(false);
  }
  expect(
    sourceSceneReviewAccepted(
      { requiredChecks: ['identity', 'wardrobe'] },
      {
        ...review,
        checks: checks.map((check) =>
          check.criterion === 'wardrobe' ? { ...check, status: 'UNCERTAIN' as const } : check,
        ),
      },
    ),
  ).toBe(false);
});
