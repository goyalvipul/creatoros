import { describe, expect, it } from 'vitest';
import { compileComposedWorkflow, composedWorkflowInput } from './composed-agent-workflows';
import { agentConfigSchema, parallelCreativeNeighbor, workflowStages } from './agent-studio-contract';

const brand = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
const strategy = '71b3a729-6084-4628-9700-f50e0b5c948e';
const analytics = '8f3bb4af-55ee-42b5-a947-354f03258c82';
const base = {
  name: 'Independent workflow',
  brandId: brand,
  subscriptionId: '',
  workflow: 'STRATEGY',
  schedule: { kind: 'MANUAL', time: '01:00' },
  instructions: 'Original strategy.',
  skills: [],
  memory: [],
  projectId: null,
  workerId: null,
  aspect: '9:16',
  durationSec: 12,
  research: 'NONE',
  dailyTasks: 2,
  dailyImages: 0,
  vidiqCredits: 0,
};
const roles = [
  {
    id: strategy,
    revision: 1,
    name: 'Strategy',
    stage: 'CONTENT_STRATEGY' as const,
    instructions: 'Version one',
  },
  {
    id: strategy,
    revision: 2,
    name: 'Strategy',
    stage: 'CONTENT_STRATEGY' as const,
    instructions: 'Version two',
  },
  {
    id: analytics,
    revision: 1,
    name: 'Analytics',
    stage: 'ANALYTICS_REVIEW' as const,
    instructions: 'Use evidence',
  },
];
const workflow = composedWorkflowInput.parse({
  schemaVersion: 1,
  kind: 'workflow',
  config: {
    ...base,
    parallelCreative: true,
    skipOptionalAnalytics: true,
    graph: [
      { stage: 'CONTENT_STRATEGY', dependsOn: [], instructions: 'Creator override' },
      { stage: 'ANALYTICS_REVIEW', dependsOn: [] },
    ],
  },
  bindings: [
    { stage: 'CONTENT_STRATEGY', agentId: strategy, revision: 1 },
    { stage: 'ANALYTICS_REVIEW', agentId: analytics, revision: 1 },
  ],
});
describe('composed agent workflows', () => {
  it('pins exact reusable agent revisions while retaining workflow instructions', () => {
    const compiled = compileComposedWorkflow(workflow, roles);
    expect(compiled.graph?.[0]?.instructions).toBe('Version one\n\nCreator override');
    expect(compiled.graph?.[1]?.instructions).toBe('Use evidence');
    expect(
      compileComposedWorkflow({ ...workflow, config: { ...workflow.config, name: 'Other creator' } }, roles)
        .graph,
    ).toEqual(compiled.graph);
  });
  it('rejects missing, duplicate, incompatible and unknown pinned versions', () => {
    expect(() => compileComposedWorkflow(workflow, roles.slice(1))).toThrow();
    expect(() =>
      compileComposedWorkflow({ ...workflow, bindings: [workflow.bindings[0]!] }, roles),
    ).toThrow();
    expect(() =>
      compileComposedWorkflow(
        {
          ...workflow,
          bindings: [workflow.bindings[0]!, workflow.bindings[0]!],
        },
        roles,
      ),
    ).toThrow();
    expect(() =>
      compileComposedWorkflow(
        {
          ...workflow,
          bindings: workflow.bindings.map((b) => ({ ...b, agentId: strategy })),
        },
        roles,
      ),
    ).toThrow();
  });
  it('only pre-admits independent adjacent creative stages, never a dependency', () => {
    expect(parallelCreativeNeighbor(workflow.config, 0)).toBe('ANALYTICS_REVIEW');
    const dependent = agentConfigSchema.parse({
      ...workflow.config,
      graph: [
        { stage: 'CONTENT_STRATEGY', dependsOn: [] },
        { stage: 'ANALYTICS_REVIEW', dependsOn: ['CONTENT_STRATEGY'] },
      ],
    });
    expect(parallelCreativeNeighbor(dependent, 0)).toBeUndefined();
    expect(parallelCreativeNeighbor({ ...workflow.config, parallelCreative: false }, 0)).toBeUndefined();
    expect(
      agentConfigSchema.safeParse({ ...base, workflow: 'ANALYTICS', skipOptionalAnalytics: true }).success,
    ).toBe(false);
  });
  it('protects native authorized H3 audio preparation and image review configuration', () => {
    const config = agentConfigSchema.parse({
      ...base,
      workflow: 'H3_SHORT',
      workerId: brand,
      dailyTasks: 5,
      dailyImages: 2,
      h3Audio: { audioFileId: brand, audioStartSec: 0, rightsConfirmed: true },
    });
    expect(workflowStages(config)).toContain('AUDIO_PREPARATION');
    expect(workflowStages(config).indexOf('AUDIO_PREPARATION')).toBeLessThan(
      workflowStages(config).indexOf('RENDER'),
    );
    expect(
      agentConfigSchema.safeParse({
        ...config,
        h3Audio: { ...config.h3Audio, rightsConfirmed: false },
      }).success,
    ).toBe(false);
  });
});
