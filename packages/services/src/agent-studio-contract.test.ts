import { describe, expect, it } from 'vitest';
import {
  agentConfigSchema,
  scheduleDue,
  agentRunSlot,
  agentRunDay,
  workflowIdentityReferences,
  workflowStages,
  taskInstructions,
  plannedResources,
  referenceH3RunBudget,
  assertSourceReferenceTiming,
} from './agent-studio-contract';
const id = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
const base = {
  name: 'Test',
  brandId: id,
  subscriptionId: 'a'.repeat(64),
  workflow: 'SCRIPT',
  schedule: { kind: 'DAILY', time: '01:00' },
  instructions: 'Original scripts',
  skills: [],
  memory: [],
  projectId: null,
  workerId: null,
  aspect: '9:16',
  durationSec: 12,
  research: 'NONE',
  dailyTasks: 6,
  dailyImages: 2,
  vidiqCredits: 0,
};
describe('Agent Studio definitions', () => {
  it('uses local daily slots rather than every scheduler tick', () => {
    const c = agentConfigSchema.parse(base);
    expect(scheduleDue(c, '00:59')).toBe(false);
    expect(scheduleDue(c, '01:00')).toBe(true);
    expect(scheduleDue(c, '23:59')).toBe(true);
    expect(scheduleDue({ ...c, schedule: { kind: 'MANUAL', time: '01:00' } }, '23:59')).toBe(false);
  });
  it('fails closed on unmediated provider spending and missing render resources', () => {
    expect(agentConfigSchema.safeParse({ ...base, vidiqCredits: 20 }).success).toBe(false);
    expect(agentConfigSchema.safeParse({ ...base, research: 'VIDIQ' }).success).toBe(false);
    expect(agentConfigSchema.safeParse({ ...base, workflow: 'H3_SHORT' }).success).toBe(false);
  });
  it('maps workflows to concrete ordered stages and snapshots instructions', () => {
    const c = agentConfigSchema.parse({ ...base, workflow: 'H3_SHORT', workerId: id });
    expect(workflowStages(c)).toEqual([
      'PRODUCTION_PLANNING',
      'IMAGE_GENERATION',
      'RENDER',
      'VIDEO_REVIEW',
      'SEO_GENERATION',
      'THUMBNAIL',
      'FINALIZE',
    ]);
    expect(
      taskInstructions({ ...c, skills: [{ name: 'Safety', instructions: 'Use verified assets' }] }, null),
    ).toContain('Use verified assets');
  });
  it('requires source ranges to map one-to-one onto generated segment timing', () => {
    expect(() =>
      assertSourceReferenceTiming(12, [
        { durationSec: 4, sourceStartSec: 0, sourceEndSec: 4 },
        { durationSec: 8, sourceStartSec: 4, sourceEndSec: 12 },
      ]),
    ).not.toThrow();
    expect(() =>
      assertSourceReferenceTiming(12, [
        { durationSec: 5, sourceStartSec: 0, sourceEndSec: 4 },
        { durationSec: 7, sourceStartSec: 4, sourceEndSec: 12 },
      ]),
    ).toThrow(/one-to-one/);
  });
});

it('reserves the complete image and task budget for Telegram H3 without changing saved definitions', () => {
  const original = agentConfigSchema.parse({
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    assetQuality: true,
    maxSceneAssets: 1,
    imageCorrections: 1,
    dailyTasks: 9,
    dailyImages: 3,
  });
  const snapshot = referenceH3RunBudget(original);
  expect(snapshot.maxSceneAssets).toBe(8);
  expect(plannedResources(snapshot)).toEqual({ tasks: 37, images: 17, renders: 1, credits: 0 });
  expect(snapshot.dailyTasks).toBe(37);
  expect(snapshot.dailyImages).toBe(17);
  expect(agentConfigSchema.safeParse(snapshot).success).toBe(true);
  expect(original.maxSceneAssets).toBe(1);
  expect(original.dailyTasks).toBe(9);
  expect(original.dailyImages).toBe(3);
  expect(referenceH3RunBudget(agentConfigSchema.parse(base))).toEqual(agentConfigSchema.parse(base));
});

it('requires explicit provider risk acceptance and enough credits for the selected research', () => {
  const c = {
    ...base,
    research: 'VIDIQ',
    researchQuery: 'beginner home fitness',
    vidiqCredits: 5,
    acceptHostCreditRisk: true,
  };
  expect(agentConfigSchema.safeParse(c).success).toBe(true);
  expect(agentConfigSchema.safeParse({ ...c, acceptHostCreditRisk: false }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...c, vidiqWatch: true }).success).toBe(false);
  expect(workflowStages(agentConfigSchema.parse(c))).toEqual([
    'RESEARCH',
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
  ]);
});
it('requires explicit LTX audio and LoRA settings', () => {
  const c = { ...base, workflow: 'LTX_SHORT', workerId: id };
  expect(agentConfigSchema.safeParse(c).success).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...c,
      ltx: { audioFileId: id, audioStartSec: 0, loraName: 'identity.safetensors', loraStrength: 0.75 },
    }).success,
  ).toBe(true);
});

it('supports configurable multi-video targets and validates reserved capacity', () => {
  const config = {
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    videosPerRun: 4,
    dailyTasks: 20,
    dailyImages: 8,
  };
  expect(agentConfigSchema.safeParse(config).success).toBe(true);
  expect(agentConfigSchema.safeParse({ ...config, dailyTasks: 19 }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...config, dailyImages: 7 }).success).toBe(false);
});

it('reserves worst-case capacity for every video, scene asset, image correction and retry', () => {
  const config = {
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    videosPerRun: 2,
    assetQuality: true,
    maxSceneAssets: 2,
    imageCorrections: 1,
    retrySlots: 1,
    maxRegenerations: 1,
    dailyTasks: 31,
    dailyImages: 11,
  };
  const c = agentConfigSchema.parse(config);
  expect(plannedResources(c)).toEqual({ tasks: 29, images: 11, renders: 4, credits: 0 });
  expect(agentConfigSchema.safeParse({ ...config, dailyTasks: 28 }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...config, dailyImages: 10 }).success).toBe(false);
  expect(workflowStages(c)).toContain('ASSET_PLANNING');
  expect(workflowStages(c).indexOf('ASSET_PLANNING')).toBeLessThan(workflowStages(c).indexOf('RENDER'));
});
it('reserves all research charges across a multi-video run', () => {
  const c = {
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    videosPerRun: 2,
    dailyTasks: 12,
    dailyImages: 4,
    research: 'VIDIQ',
    researchQuery: 'Home fitness',
    acceptHostCreditRisk: true,
    vidiqWatch: true,
    vidiqCredits: 30,
  };
  expect(plannedResources(agentConfigSchema.parse(c)).credits).toBe(30);
  expect(agentConfigSchema.safeParse({ ...c, vidiqCredits: 15 }).success).toBe(false);
});

it('supports selected weekdays and explicit same-creator event conditions', () => {
  const c = agentConfigSchema.parse({
    ...base,
    schedule: { kind: 'WEEKLY', time: '01:00', weekdays: [1, 4] },
  });
  expect(scheduleDue(c, '01:00', 1)).toBe(true);
  expect(scheduleDue(c, '23:00', 2)).toBe(false);
  expect(scheduleDue(c, '00:59', 4)).toBe(false);
  expect(
    agentConfigSchema.safeParse({ ...base, schedule: { kind: 'WEEKLY', time: '01:00', weekdays: [] } })
      .success,
  ).toBe(false);
  const event = agentConfigSchema.parse({
    ...base,
    schedule: { kind: 'ON_RUN_COMPLETED', time: '01:00', sourceAgentId: id },
  });
  expect(scheduleDue(event, '23:00', 1, false)).toBe(false);
  expect(scheduleDue(event, '00:01', 1, true)).toBe(true);
});
it('compiles dependency order, counts additional stages, rejects cycles and missing quality gates', () => {
  const graph = [
    { stage: 'SCRIPT_GENERATION', dependsOn: ['CONTENT_STRATEGY'], instructions: 'Use a short hook' },
    { stage: 'CONTENT_STRATEGY', dependsOn: ['ANALYTICS_REVIEW'] },
    { stage: 'ANALYTICS_REVIEW', dependsOn: [] },
  ];
  const c = agentConfigSchema.parse({ ...base, graph, dailyTasks: 3 });
  expect(workflowStages(c)).toEqual(['ANALYTICS_REVIEW', 'CONTENT_STRATEGY', 'SCRIPT_GENERATION']);
  expect(plannedResources(c).tasks).toBe(3);
  expect(taskInstructions(c, null, 'SCRIPT_GENERATION')).toContain('Use a short hook');
  expect(agentConfigSchema.safeParse({ ...base, graph, dailyTasks: 2 }).success).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...base,
      graph: [...graph.slice(0, 2), { stage: 'ANALYTICS_REVIEW', dependsOn: ['SCRIPT_GENERATION'] }],
    }).success,
  ).toBe(false);
  const video = {
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    assetQuality: true,
    dailyTasks: 30,
    dailyImages: 6,
  };
  const parsed = agentConfigSchema.parse(video);
  const required = workflowStages(parsed).map((stage, i, all) => ({
    stage,
    dependsOn: i ? [all[i - 1]!] : [],
  }));
  expect(agentConfigSchema.safeParse({ ...video, graph: required }).success).toBe(true);
  expect(
    agentConfigSchema.safeParse({ ...video, graph: required.filter((n) => n.stage !== 'VIDEO_REVIEW') })
      .success,
  ).toBe(false);
});

it('accepts an unconnected disabled configuration but rejects a malformed subscription identifier', () => {
  expect(agentConfigSchema.safeParse({ ...base, subscriptionId: '' }).success).toBe(true);
  expect(agentConfigSchema.safeParse({ ...base, subscriptionId: 'fake' }).success).toBe(false);
});

it('requires a protected script-to-narration chain and reserves both GPU jobs', () => {
  const stages = [
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
    'PRODUCTION_PLANNING',
    'ASSET_PLANNING',
    'IMAGE_GENERATION',
    'AUDIO_PREPARATION',
    'RENDER',
    'VIDEO_REVIEW',
    'SEO_GENERATION',
    'THUMBNAIL',
    'FINALIZE',
  ];
  const config = {
    ...base,
    workflow: 'H3_SHORT',
    workerId: id,
    assetQuality: true,
    maxSceneAssets: 1,
    imageCorrections: 0,
    dailyTasks: 9,
    dailyImages: 2,
    ttsAudio: { voice: 'MehakNatural.wav', rightsConfirmed: true },
    dag: stages.map((stage, i) => ({
      id: stage,
      stage,
      dependsOn: i ? [stages[i - 1]!] : [],
    })),
  };
  const parsed = agentConfigSchema.parse(config);
  expect(plannedResources(parsed)).toEqual({ tasks: 9, images: 2, renders: 2, credits: 0 });
  expect(workflowStages(parsed)).toEqual(stages);
  expect(agentConfigSchema.safeParse({ ...config, dailyTasks: 8 }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...config, dag: undefined }).success).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...config,
      ttsAudio: { voice: 'MehakNatural.wav', rightsConfirmed: false },
    }).success,
  ).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...config,
      h3Audio: { audioFileId: id, audioStartSec: 0, rightsConfirmed: true },
    }).success,
  ).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...config,
      dag: config.dag.map((node) =>
        node.id === 'RENDER' ? { ...node, dependsOn: ['IMAGE_GENERATION'] } : node,
      ),
    }).success,
  ).toBe(false);
});

it('deduplicates scheduled slots but permits independent manual runs on the same day', () => {
  const day = '2026-11-29';
  const first = agentRunSlot(day, false, 'first');
  const second = agentRunSlot(day, false, 'second');
  expect(first).not.toBe(second);
  expect(agentRunDay(first)).toBe(day);
  expect(agentRunDay(second)).toBe(day);
  expect(agentRunSlot(day, true, 'first')).toBe(day);
  expect(agentRunSlot(day, true, 'second')).toBe(day);
});

it('allows generated scene inputs without pre-existing canonical references', () => {
  expect(workflowIdentityReferences('AUTO', [])).toEqual([]);
  expect(workflowIdentityReferences('AUTO', [id])).toEqual([id]);
  expect(workflowIdentityReferences('PRESERVE', [id])).toEqual([id]);
  expect(workflowIdentityReferences('GENERATE', [id])).toEqual([]);
  expect(workflowIdentityReferences('FACELESS', [id])).toEqual([]);
});

it('defaults imported existing workflows to automatic identity selection', () => {
  expect(agentConfigSchema.parse(base).identityPolicy).toBe('AUTO');
  expect(agentConfigSchema.parse({ ...base, identityPolicy: 'FACELESS' }).identityPolicy).toBe('FACELESS');
});

it('uses Content Backlog without a paid research task and reserves strategy and script capacity', () => {
  const raw = { ...base, workflow: 'H3_SHORT', workerId: id, research: 'BACKLOG', dailyTasks: 7 };
  const config = agentConfigSchema.parse(raw);
  expect(workflowStages(config).slice(0, 3)).toEqual([
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
    'PRODUCTION_PLANNING',
  ]);
  expect(workflowStages(config)).not.toContain('RESEARCH');
  expect(plannedResources(config).credits).toBe(0);
  expect(plannedResources(config).tasks).toBe(7);
  expect(agentConfigSchema.safeParse({ ...raw, dailyTasks: 6 }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...raw, vidiqCredits: 5 }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...raw, workflow: 'SCRIPT' }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...raw, research: 'FACEBOOK' }).success).toBe(false);
});

it('requires both original VoiceStudio narration and a protected image-to-LTX chain', () => {
  const stages = [
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
    'AUDIO_PREPARATION',
    'PRODUCTION_PLANNING',
    'IMAGE_GENERATION',
    'RENDER',
    'VIDEO_REVIEW',
    'SEO_GENERATION',
    'THUMBNAIL',
    'FINALIZE',
  ];
  const raw = {
    ...base,
    workflow: 'LTX_SHORT',
    workerId: null,
    workerMode: 'AUTO',
    research: 'BACKLOG',
    dailyTasks: 7,
    durationMode: 'NARRATION',
    ltx: { audioStartSec: 0, loraName: 'ananya.safetensors', loraStrength: 0.75 },
    ttsAudio: {
      provider: 'VOICESTUDIO',
      workerMode: 'AUTO',
      workerId: id,
      profileId: 'e17a49ab',
      profileRevision: 'a'.repeat(64),
      creatorId: id,
      speed: 0.8,
      rightsConfirmed: true,
    },
    dag: stages.map((stage, i) => ({ id: stage, stage, dependsOn: i ? [stages[i - 1]] : [] })),
  };
  const config = agentConfigSchema.parse(raw);
  expect(workflowStages(config)).toEqual(stages);
  expect(plannedResources(config)).toEqual({ tasks: 7, images: 2, renders: 2, credits: 0 });
  expect(agentConfigSchema.safeParse({ ...raw, ttsAudio: undefined }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...raw, ltx: { ...raw.ltx, audioFileId: id } }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...raw, ltx: { ...raw.ltx, audioStartSec: 1 } }).success).toBe(false);
  expect(
    agentConfigSchema.safeParse({ ...raw, ttsAudio: { voice: 'MehakNatural.wav', rightsConfirmed: true } })
      .success,
  ).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...raw,
      dag: raw.dag.map((n) => (n.id === 'RENDER' ? { ...n, dependsOn: ['AUDIO_PREPARATION'] } : n)),
    }).success,
  ).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...raw,
      dag: raw.dag.map((n) =>
        n.id === 'PRODUCTION_PLANNING' ? { ...n, dependsOn: ['SCRIPT_GENERATION'] } : n,
      ),
    }).success,
  ).toBe(false);
  expect(
    agentConfigSchema.safeParse({
      ...raw,
      ttsAudio: { ...raw.ttsAudio, creatorId: '00000000-0000-4000-8000-000000000004' },
    }).success,
  ).toBe(false);
});

it('requires explicit VoiceStudio inheritance and unique optional creator style references', () => {
  expect(agentConfigSchema.safeParse({ ...base, inheritCreatorVoice: true }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...base, creatorStyleFileIds: [id, id] }).success).toBe(false);
  expect(agentConfigSchema.safeParse({ ...base, creatorStyleFileIds: [id] }).success).toBe(true);
  expect(agentConfigSchema.safeParse({ ...base, assetMode: 'LIBRARY_ONLY' }).success).toBe(false);
});

it('requires a newly reviewed single podcast image, LTX motion prompt and VoiceStudio', () => {
  const stages = [
    'CONTENT_STRATEGY',
    'SCRIPT_GENERATION',
    'PRODUCTION_PLANNING',
    'ASSET_PLANNING',
    'IMAGE_GENERATION',
    'AUDIO_PREPARATION',
    'RENDER',
    'VIDEO_REVIEW',
    'SEO_GENERATION',
    'THUMBNAIL',
    'FINALIZE',
  ];
  const raw = {
    ...base,
    workflow: 'LTX_SHORT',
    workerId: null,
    workerMode: 'AUTO',
    research: 'BACKLOG',
    durationMode: 'FIXED',
    durationSec: 16,
    assetQuality: true,
    assetMode: 'GENERATE_NEW',
    identityPolicy: 'PRESERVE',
    maxSceneAssets: 1,
    imageCorrections: 0,
    dailyTasks: 10,
    dailyImages: 2,
    ttsAudio: {
      provider: 'VOICESTUDIO',
      workerId: id,
      workerMode: 'AUTO',
      profileId: 'ananya',
      profileRevision: 'a'.repeat(64),
      creatorId: id,
      speed: 0.9,
      rightsConfirmed: true,
    },
    ltx: {
      audioStartSec: 0,
      loraName: 'installed.safetensors',
      loraStrength: 0,
      scenePreset: 'PODCAST',
      motionPrompt: 'Locked camera, natural speech into a microphone.',
    },
    dag: stages.map((stage, i) => ({ id: stage, stage, dependsOn: i ? [stages[i - 1]] : [] })),
  };
  const c = agentConfigSchema.parse(raw);
  expect(workflowStages(c)).toEqual(stages);
  expect(plannedResources(c)).toEqual({ tasks: 9, images: 2, renders: 2, credits: 0 });
  expect(c.ltx?.motionPrompt).toBe(raw.ltx.motionPrompt);
  for (const patch of [
    { assetQuality: false },
    { assetMode: 'AUTO' },
    { identityPolicy: 'GENERATE' },
    { maxSceneAssets: 2 },
    { aspect: '16:9' },
    { workflow: 'H3_SHORT' },
    { ltx: { ...raw.ltx, motionPrompt: undefined } },
    { ttsAudio: { provider: 'QWEN', voice: 'MehakNatural.wav', rightsConfirmed: true } },
  ])
    expect(agentConfigSchema.safeParse({ ...raw, ...patch }).success).toBe(false);
});
