import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowDagBuilder, type DagNode } from './workflow-dag-builder';

const roles = [
  { id: 'strategy', revision: 1, name: 'Content strategist', stage: 'CONTENT_STRATEGY' as const },
  { id: 'script', revision: 2, name: 'Script writer', stage: 'SCRIPT_GENERATION' as const },
];
const initial: DagNode[] = [
  {
    id: 'CONTENT_STRATEGY',
    stage: 'CONTENT_STRATEGY',
    agentId: 'strategy',
    revision: 1,
    join: 'ALL_SETTLED',
    dependsOn: [],
    position: { x: 700, y: 400 },
  },
  {
    id: 'SCRIPT_GENERATION',
    stage: 'SCRIPT_GENERATION',
    agentId: 'script',
    revision: 2,
    join: 'ALL_SETTLED',
    dependsOn: ['CONTENT_STRATEGY'],
    instructions: 'Keep the existing script instructions.',
    position: { x: 20, y: 80 },
  },
];

describe('Workflow canvas workspace', () => {
  let root: Root;
  let host: HTMLDivElement;
  let change: ReturnType<typeof vi.fn>;
  let testNode: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    change = vi.fn();
    testNode = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  function show(readOnly = false) {
    function Harness() {
      const [nodes, setNodes] = useState(initial);
      return (
        <WorkflowDagBuilder
          nodes={nodes}
          required={['CONTENT_STRATEGY', 'SCRIPT_GENERATION']}
          roles={roles}
          readOnly={readOnly}
          onTestNode={testNode}
          onChange={(next) => {
            change(next);
            setNodes(next);
          }}
        />
      );
    }
    act(() => root.render(<Harness />));
  }
  function click(label: string) {
    const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
    if (!button) throw Error('Missing button ' + label);
    act(() => button.click());
  }
  it('arranges only positions and preserves agent pins, instructions and edges', () => {
    show();
    click('Auto-layout');
    const next = change.mock.calls[0]![0] as DagNode[];
    expect(next.map(({ position, ...node }) => node)).toEqual(initial.map(({ position, ...node }) => node));
    expect(next[0]!.position).not.toEqual(initial[0]!.position);
  });
  it('collapses and reopens the inspector without changing the workflow', () => {
    show();
    click('Inspector');
    expect(host.querySelector('[aria-label="Filter dependencies"]')).toBeNull();
    act(() => (host.querySelector('[data-workflow-node="SCRIPT_GENERATION"]') as HTMLButtonElement).click());
    expect(host.textContent).toContain('Node inspector');
    expect(host.querySelector('textarea')?.value).toBe(initial[1]!.instructions);
    expect(change).not.toHaveBeenCalled();
  });
  it('opens a real node test callback without starting or mutating a workflow', () => {
    show();
    click('Test node');
    expect(testNode).toHaveBeenCalledWith('CONTENT_STRATEGY');
    expect(change).not.toHaveBeenCalled();
  });
  it('keeps layout editing disabled for enabled workflows', () => {
    show(true);
    click('Auto-layout');
    expect(change).not.toHaveBeenCalled();
  });
});
