import { describe, expect, it } from 'vitest';
import type { Board, Run } from './agent-studio-card';
import { runMatches, runTone, runTrigger, stageRows, taskMatchesStage } from './execution-centre-model';

const run: Run = {
  id: 'run-a',
  agentId: 'ananya',
  slot: '2026-12-02:request',
  revision: 3,
  state: 'BLOCKED',
  stage: 1,
  detail: 'Image unavailable',
  projectId: null,
  jobId: null,
  fileId: null,
  stageOrder: ['CONTENT_STRATEGY', 'IMAGE_GENERATION', 'custom'],
};
const nodes: Board['nodeRuns'] = [
  {
    runId: run.id,
    videoIndex: 2,
    nodeId: 'IMAGE_GENERATION',
    capability: 'IMAGE_GENERATION',
    state: 'PENDING',
    detail: null,
  },
  {
    runId: run.id,
    videoIndex: 1,
    nodeId: 'custom',
    capability: 'CONTENT_STRATEGY',
    state: 'PENDING',
    detail: null,
  },
  {
    runId: run.id,
    videoIndex: 1,
    nodeId: 'IMAGE_GENERATION',
    capability: 'IMAGE_GENERATION',
    state: 'BLOCKED',
    detail: 'Missing reference',
  },
  {
    runId: run.id,
    videoIndex: 1,
    nodeId: 'CONTENT_STRATEGY',
    capability: 'CONTENT_STRATEGY',
    state: 'COMPLETED',
    detail: null,
  },
  { runId: 'other', videoIndex: 1, nodeId: 'RENDER', capability: 'RENDER', state: 'COMPLETED', detail: null },
];
const tasks: Board['tasks'] = [
  {
    id: 'retry',
    runId: run.id,
    stageKey: 'SCRIPT_GENERATION:retry:123',
    state: 'COMPLETED',
    progress: null,
    errorCode: null,
    result: {},
  },
  {
    id: 'old',
    runId: run.id,
    stageKey: 'SCRIPT_GENERATION',
    state: 'FAILED',
    progress: null,
    errorCode: 'FAILED',
    result: null,
  },
];
describe('execution centre model', () => {
  it('filters by real status, workflow and run ID', () => {
    expect(runMatches(run, 'Ananya hard truths', 'ANANYA', 'Blocked')).toBe(true);
    expect(runMatches(run, 'Ananya', 'run-a', 'Active')).toBe(false);
    expect(runMatches(run, 'Ananya', 'other', 'All')).toBe(false);
    expect(runMatches({ ...run, state: 'STOPPED' }, 'Ananya', '', 'Stopped')).toBe(true);
  });
  it('keeps saved DAG order and video boundaries, not the current workflow revision', () => {
    const stages = stageRows(run, nodes, []);
    expect(stages.map((n) => n.key)).toEqual([
      '1:CONTENT_STRATEGY',
      '1:IMAGE_GENERATION',
      '1:custom',
      '2:IMAGE_GENERATION',
    ]);
    expect(stages[1]?.state).toBe('BLOCKED');
  });
  it('matches scene and retry outputs only to the correct node and video', () => {
    const stages = stageRows(run, nodes, []);
    expect(taskMatchesStage('SCENE_IMAGE:0:0:retry:123', stages[1]!)).toBe(true);
    expect(taskMatchesStage('video:2:SCENE_REVIEW:0:1', stages[1]!)).toBe(false);
    expect(taskMatchesStage('video:2:SCENE_REVIEW:0:1', stages[3]!)).toBe(true);
    expect(taskMatchesStage('DAG:custom:retry:123', stages[2]!)).toBe(true);
    expect(taskMatchesStage('CONTENT_STRATEGY', stages[2]!)).toBe(false);
  });
  it('shows only observed legacy stages and their latest retry', () => {
    const stages = stageRows(run, [], tasks);
    expect(stages).toHaveLength(1);
    expect(stages[0]?.state).toBe('COMPLETED');
    expect(taskMatchesStage('SCRIPT_GENERATION:retry:123', stages[0]!)).toBe(true);
    expect(stageRows(run, [], [])).toEqual([]);
  });
  it('distinguishes run triggers and unknown states', () => {
    expect(runTrigger(run)).toBe('Manual');
    expect(runTrigger({ slot: '2026-12-02', triggerRunId: null })).toBe('Scheduled');
    expect(runTrigger({ slot: '2026-12-02', triggerRunId: 'source' })).toBe('Workflow event');
    expect(runTone('PENDING')).toBeUndefined();
  });
});
