import { describe, expect, it } from 'vitest';
import {
  agentConfigSchema,
  evaluateWorkflowCondition,
  mappedWorkflowInputs,
  readyParallelStages,
  workflowOutputValue,
} from './agent-studio-contract';
import { publicReferenceIpv4, referenceImportInput } from './workflow-reference-media';

const id = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
const base = {
  name: 'DAG workflow',
  brandId: id,
  subscriptionId: '',
  workflow: 'H3_SHORT',
  schedule: { kind: 'MANUAL', time: '01:00' },
  instructions: 'Create original work.',
  skills: [],
  memory: [],
  projectId: null,
  workerId: id,
  aspect: '9:16',
  durationSec: 12,
  research: 'NONE',
  dailyTasks: 12,
  dailyImages: 2,
  vidiqCredits: 0,
  parallelCreative: true,
};
const graph = [
  { stage: 'CONTENT_STRATEGY', dependsOn: [] },
  { stage: 'PRODUCTION_PLANNING', dependsOn: [] },
  { stage: 'SCRIPT_GENERATION', dependsOn: ['CONTENT_STRATEGY'] },
  { stage: 'ANALYTICS_REVIEW', dependsOn: [] },
  { stage: 'IMAGE_GENERATION', dependsOn: ['PRODUCTION_PLANNING'] },
  { stage: 'RENDER', dependsOn: ['IMAGE_GENERATION'] },
  { stage: 'VIDEO_REVIEW', dependsOn: ['RENDER'] },
  { stage: 'SEO_GENERATION', dependsOn: ['VIDEO_REVIEW'] },
  { stage: 'THUMBNAIL', dependsOn: ['SEO_GENERATION'] },
  { stage: 'FINALIZE', dependsOn: ['THUMBNAIL', 'SCRIPT_GENERATION', 'ANALYTICS_REVIEW'] },
];
describe('workflow orchestration', () => {
  it('finds non-adjacent ready nodes and never pre-admits protected render or review', () => {
    const c = agentConfigSchema.parse({ ...base, graph });
    expect(readyParallelStages(c, 0)).toEqual(['PRODUCTION_PLANNING', 'ANALYTICS_REVIEW']);
    expect(readyParallelStages(c, 1)).toContain('SCRIPT_GENERATION');
    expect(readyParallelStages(c, 1)).not.toContain('IMAGE_GENERATION');
    expect(readyParallelStages(c, 1)).not.toContain('RENDER');
  });
  it('validates condition and mapping dependencies, rejects skipping mandatory stages', () => {
    const condition = {
      stage: 'CONTENT_STRATEGY',
      path: 'concepts.0.title',
      operator: 'EXISTS',
      onFalse: 'SKIP',
    };
    const optional = graph.map((n) =>
      n.stage === 'SCRIPT_GENERATION'
        ? {
            ...n,
            condition,
            mappings: [
              { stage: 'CONTENT_STRATEGY', path: 'concepts.0.brief', name: 'brief', required: true },
            ],
          }
        : n,
    );
    expect(agentConfigSchema.safeParse({ ...base, graph: optional }).success).toBe(true);
    expect(
      agentConfigSchema.safeParse({
        ...base,
        graph: graph.map((n) =>
          n.stage === 'RENDER' ? { ...n, condition: { ...condition, stage: 'IMAGE_GENERATION' } } : n,
        ),
      }).success,
    ).toBe(false);
    expect(
      agentConfigSchema.safeParse({
        ...base,
        graph: graph.map((n) =>
          n.stage === 'SCRIPT_GENERATION'
            ? { ...n, condition: { ...condition, stage: 'ANALYTICS_REVIEW' } }
            : n,
        ),
      }).success,
    ).toBe(false);
  });
  it('evaluates own properties only, with strict equality and missing values', () => {
    const output = { concepts: [{ title: 'Workout', brief: 'Core' }], number: 5 };
    expect(workflowOutputValue(output, 'concepts.0.title')).toBe('Workout');
    expect(workflowOutputValue(output, '__proto__')).toBeUndefined();
    expect(workflowOutputValue(output, 'constructor.name')).toBeUndefined();
    const c = {
      stage: 'CONTENT_STRATEGY' as const,
      path: 'number',
      operator: 'EQUALS' as const,
      onFalse: 'BLOCK' as const,
    };
    expect(evaluateWorkflowCondition({ ...c, value: 5 }, output)).toBe(true);
    expect(evaluateWorkflowCondition({ ...c, value: '5' }, output)).toBe(false);
    expect(evaluateWorkflowCondition({ ...c, path: 'absent', operator: 'MISSING' }, output)).toBe(true);
  });
  it('maps data only and fails on required missing values', () => {
    const node = {
      stage: 'SCRIPT_GENERATION' as const,
      dependsOn: ['CONTENT_STRATEGY' as const],
      mappings: [
        { stage: 'CONTENT_STRATEGY' as const, path: 'concepts.0.brief', name: 'brief', required: true },
      ],
    };
    expect(mappedWorkflowInputs(node, { CONTENT_STRATEGY: { concepts: [{ brief: 'Core' }] } })).toEqual({
      brief: 'Core',
    });
    expect(() => mappedWorkflowInputs(node, {})).toThrow('Required mapped input');
  });
  it('requires explicit rights and rejects ambiguous audio inputs', () => {
    const cfg = {
      ...base,
      parallelCreative: false,
      referenceAudio: { videoFileId: id, startSec: 0, rightsConfirmed: true },
    };
    expect(agentConfigSchema.safeParse(cfg).success).toBe(true);
    expect(
      agentConfigSchema.safeParse({
        ...cfg,
        referenceAudio: { ...cfg.referenceAudio, rightsConfirmed: false },
      }).success,
    ).toBe(false);
    expect(
      agentConfigSchema.safeParse({
        ...cfg,
        h3Audio: { audioFileId: id, audioStartSec: 0, rightsConfirmed: true },
      }).success,
    ).toBe(false);
  });
});
describe('reference media boundary', () => {
  it('rejects private, metadata, reserved and non-IPv4 destinations', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '192.0.2.1',
      '198.51.100.2',
      '203.0.113.2',
    ])
      expect(publicReferenceIpv4(ip)).toBe(false);
    expect(publicReferenceIpv4('8.8.8.8')).toBe(true);
  });
  it('accepts only origin-relative MP4 paths and explicit rights', () => {
    const p = { brandId: id, projectId: null, requestId: id, rightsConfirmed: true };
    expect(referenceImportInput.safeParse({ ...p, path: '/references/clip.mp4' }).success).toBe(true);
    for (const path of [
      'https://example.com/a.mp4',
      '//example.com/a.mp4',
      '/../clip.mp4',
      '/a%2Fb.mp4',
      '/clip.mp4?token=secret',
      '/clip.m3u8',
    ])
      expect(referenceImportInput.safeParse({ ...p, path }).success).toBe(false);
    expect(referenceImportInput.safeParse({ ...p, path: '/clip.mp4', rightsConfirmed: false }).success).toBe(
      false,
    );
  });
});
