import { describe, expect, it } from 'vitest';
import {
  dagSchema,
  validateDag,
  dagReady,
  dagJoinAccepted,
  evaluateDag,
  resolveDagMappings,
  dagValue,
} from './workflow-dag-contract';
import { rankWorkflowWorkers } from './workflow-resource-manager';

describe('Workflow Engine V2', () => {
  it('accepts unique repeated roles and rejects cycles', () => {
    const graph = dagSchema.parse([
      { id: 'CONTENT_STRATEGY', stage: 'CONTENT_STRATEGY', dependsOn: [] },
      { id: 'alternative', stage: 'CONTENT_STRATEGY', dependsOn: [] },
      { id: 'SCRIPT_GENERATION', stage: 'SCRIPT_GENERATION', dependsOn: ['CONTENT_STRATEGY', 'alternative'] },
    ]);
    expect(validateDag(graph, ['CONTENT_STRATEGY', 'SCRIPT_GENERATION'], false)).toEqual([
      'CONTENT_STRATEGY',
      'alternative',
      'SCRIPT_GENERATION',
    ]);
    expect(() => validateDag([...graph, { ...graph[0]! }], ['CONTENT_STRATEGY'], false)).toThrow(/Duplicate/);
    expect(() =>
      validateDag(
        graph.map((n) => (n.id === 'CONTENT_STRATEGY' ? { ...n, dependsOn: ['SCRIPT_GENERATION'] } : n)),
        ['CONTENT_STRATEGY', 'SCRIPT_GENERATION'],
        false,
      ),
    ).toThrow(/cycle/);
    expect(dagReady(graph[1]!, {})).toBe(true);
    expect(dagReady(graph[2]!, {})).toBe(false);
  });
  it('protects required production nodes', () => {
    const graph = dagSchema.parse([
      { id: 'CONTENT_STRATEGY', stage: 'CONTENT_STRATEGY', dependsOn: [] },
      {
        id: 'SCRIPT_GENERATION',
        stage: 'SCRIPT_GENERATION',
        dependsOn: ['CONTENT_STRATEGY'],
        condition: {
          expression: { op: 'EXISTS', source: { nodeId: 'CONTENT_STRATEGY', path: 'concepts' } },
          onFalse: 'SKIP',
        },
      },
    ]);
    expect(() => validateDag(graph, ['CONTENT_STRATEGY', 'SCRIPT_GENERATION'], false)).toThrow(/Mandatory/);
  });
  it('evaluates nested expressions, joins, and explicit mappings', () => {
    const graph = dagSchema.parse([
      {
        id: 'research2',
        stage: 'RESEARCH',
        dependsOn: ['a', 'b'],
        join: 'ANY_SUCCEEDED',
        condition: {
          expression: {
            op: 'ALL',
            args: [
              { op: 'EQUALS', source: { nodeId: 'a', path: 'title' }, value: 'Core' },
              { op: 'NOT', arg: { op: 'EXISTS', source: { nodeId: 'b', path: 'title' } } },
            ],
          },
          onFalse: 'SKIP',
        },
        mappings: [
          { nodeId: 'a', path: 'title', name: 'topic', target: 'query' },
          { nodeId: 'b', path: 'title', name: 'secondary', target: 'context', fallback: 'None' },
        ],
      },
    ]);
    const n = graph[0]!;
    const outcomes = {
      a: { state: 'COMPLETED' as const, output: { title: 'Core' } },
      b: { state: 'SKIPPED' as const, output: null },
    };
    expect(dagReady(n, outcomes)).toBe(true);
    expect(dagJoinAccepted(n, outcomes)).toBe(true);
    expect(evaluateDag(n.condition!.expression, outcomes)).toBe(true);
    expect(resolveDagMappings(n, outcomes)).toMatchObject({ query: 'Core', context: { secondary: 'None' } });
    expect(dagValue({}, 'constructor.prototype')).toBeUndefined();
    expect(() => resolveDagMappings(n, { b: outcomes.b })).toThrow(/Missing mapped/);
  });
  it('prefers the 3090 and excludes the 3060 for Minimax jobs over five seconds', () => {
    const primary = {
      id: '3090',
      name: '3090',
      priority: 1,
      h3MaxSeconds: 30,
      ltxEnabled: true,
      enabled: true,
      online: true,
      busy: false,
      queued: 0,
    };
    const secondary = {
      ...primary,
      id: '3060',
      name: '3060',
      priority: 2,
      h3MaxSeconds: 5,
      ltxEnabled: false,
    };
    expect(rankWorkflowWorkers([secondary, primary], 'H3_SHORT', 5).map((w) => w.id)).toEqual([
      '3090',
      '3060',
    ]);
    expect(
      rankWorkflowWorkers([{ ...primary, busy: true }, secondary], 'H3_SHORT', 5).map((w) => w.id),
    ).toEqual(['3060']);
    expect(rankWorkflowWorkers([{ ...primary, busy: true }, secondary], 'H3_SHORT', 6)).toEqual([]);
    expect(rankWorkflowWorkers([secondary, primary], 'LTX_SHORT', 5).map((w) => w.id)).toEqual(['3090']);
  });
});

it('prefers RTX 3090 for LTX, falls back only to an enabled compatible free worker', () => {
  const primary = {
    id: 'a',
    name: 'RTX 3090',
    priority: 2,
    h3MaxSeconds: 8,
    ltxEnabled: true,
    enabled: true,
    online: true,
    busy: false,
    queued: 0,
  };
  const secondary = { ...primary, id: 'b', name: 'RTX 3060', priority: 1, h3MaxSeconds: 5 };
  expect(rankWorkflowWorkers([secondary, primary], 'LTX_SHORT', 13).map((w) => w.id)).toEqual(['a', 'b']);
  expect(
    rankWorkflowWorkers([{ ...primary, busy: true }, secondary], 'LTX_SHORT', 13).map((w) => w.id),
  ).toEqual(['b']);
  expect(
    rankWorkflowWorkers(
      [
        { ...primary, online: false },
        { ...secondary, ltxEnabled: false },
      ],
      'LTX_SHORT',
      13,
    ),
  ).toEqual([]);
  expect(
    rankWorkflowWorkers(
      [
        { ...primary, queued: 1 },
        { ...secondary, busy: true },
      ],
      'LTX_SHORT',
      13,
    ),
  ).toEqual([]);
});
