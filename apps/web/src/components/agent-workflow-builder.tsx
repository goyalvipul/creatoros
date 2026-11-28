'use client';

import { Button } from '@/components/ui';
export type WorkflowStage =
  | 'RESEARCH'
  | 'CONTENT_STRATEGY'
  | 'SCRIPT_GENERATION'
  | 'IMAGE_GENERATION'
  | 'PRODUCTION_PLANNING'
  | 'ASSET_PLANNING'
  | 'RENDER'
  | 'VIDEO_REVIEW'
  | 'SEO_GENERATION'
  | 'THUMBNAIL'
  | 'FINALIZE'
  | 'ANALYTICS_REVIEW';
export type WorkflowNode = { stage: WorkflowStage; dependsOn: WorkflowStage[]; instructions?: string };
export function defaultStages(workflow: string, research: string, assetQuality: boolean): WorkflowStage[] {
  const stages: WorkflowStage[] =
    workflow === 'STRATEGY'
      ? ['CONTENT_STRATEGY']
      : workflow === 'SCRIPT'
        ? ['CONTENT_STRATEGY', 'SCRIPT_GENERATION']
        : workflow === 'IMAGE'
          ? ['IMAGE_GENERATION']
          : workflow === 'ANALYTICS'
            ? ['ANALYTICS_REVIEW']
            : [
                'PRODUCTION_PLANNING',
                'IMAGE_GENERATION',
                'RENDER',
                'VIDEO_REVIEW',
                'SEO_GENERATION',
                'THUMBNAIL',
                'FINALIZE',
              ];
  if (assetQuality && ['H3_SHORT', 'LTX_SHORT'].includes(workflow))
    stages.splice(stages.indexOf('IMAGE_GENERATION'), 0, 'ASSET_PLANNING');
  return research === 'VIDIQ' ? ['RESEARCH', ...stages] : stages;
}
function chain(stages: WorkflowStage[]): WorkflowNode[] {
  return stages.map((stage, i) => ({ stage, dependsOn: i ? [stages[i - 1]!] : [] }));
}
const field = 'block w-full rounded border border-border bg-transparent p-2 text-sm';
export function AgentWorkflowBuilder({
  required,
  graph,
  onChange,
}: {
  required: WorkflowStage[];
  graph?: WorkflowNode[];
  onChange: (v: WorkflowNode[] | undefined) => void;
}) {
  const nodes = graph ?? chain(required);
  const extras: WorkflowStage[] = ['ANALYTICS_REVIEW', 'CONTENT_STRATEGY', 'SCRIPT_GENERATION'];
  function update(stage: WorkflowStage, patch: Partial<WorkflowNode>) {
    onChange(nodes.map((n) => (n.stage === stage ? { ...n, ...patch } : n)));
  }
  function insert(stage: WorkflowStage) {
    const order = nodes.map((n) => n.stage);
    if (order.includes(stage)) return;
    const index = order[0] === 'RESEARCH' ? 1 : 0;
    if (stage === 'SCRIPT_GENERATION' && !order.includes('CONTENT_STRATEGY'))
      order.splice(index, 0, 'CONTENT_STRATEGY');
    const pos = stage === 'SCRIPT_GENERATION' ? order.indexOf('CONTENT_STRATEGY') + 1 : index;
    order.splice(pos, 0, stage);
    onChange(
      chain(order).map((n) => ({ ...n, instructions: nodes.find((x) => x.stage === n.stage)?.instructions })),
    );
  }
  function remove(stage: WorkflowStage) {
    if (required.includes(stage)) return;
    onChange(
      chain(nodes.filter((n) => n.stage !== stage).map((n) => n.stage)).map((n) => ({
        ...n,
        instructions: nodes.find((x) => x.stage === n.stage)?.instructions,
      })),
    );
  }
  return (
    <details className="rounded border border-border p-3 text-sm" open={!!graph}>
      <summary className="cursor-pointer font-medium">
        Workflow builder {graph ? '· custom graph' : '· default stages'}
      </summary>
      <p className="mt-2 text-xs text-muted">
        Choose optional creative stages and dependencies. Required render, review and readiness stages cannot
        be removed. Execution is serial, in dependency order. Rebuilding the default chain resets stage
        dependencies.
      </p>
      <div className="my-2 flex flex-wrap gap-2">
        {extras
          .filter((s) => !nodes.some((n) => n.stage === s))
          .map((s) => (
            <Button key={s} onClick={() => insert(s)}>
              Add {s.replaceAll('_', ' ').toLowerCase()}
            </Button>
          ))}
        <Button onClick={() => onChange(undefined)}>Reset default workflow</Button>
      </div>
      {nodes.map((n, i) => (
        <div className="my-2 rounded border border-border p-2" key={n.stage}>
          <div className="flex flex-wrap items-center gap-2">
            <strong>
              {i + 1}. {n.stage.replaceAll('_', ' ')}
            </strong>
            {required.includes(n.stage) ? (
              <span className="text-xs text-muted">Required</span>
            ) : (
              <Button onClick={() => remove(n.stage)}>Remove</Button>
            )}
          </div>
          <label className="block text-xs">Dependencies</label>
          {nodes
            .filter((x) => x.stage !== n.stage)
            .map((d) => (
              <label key={d.stage} className="flex gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={n.dependsOn.includes(d.stage)}
                  onChange={(e) =>
                    update(n.stage, {
                      dependsOn: e.target.checked
                        ? [...n.dependsOn, d.stage]
                        : n.dependsOn.filter((s) => s !== d.stage),
                    })
                  }
                />
                {d.stage}
              </label>
            ))}
          <label className="mt-2 block text-xs">
            Stage instructions
            <textarea
              disabled={n.stage === 'RENDER' || n.stage === 'FINALIZE'}
              className={field}
              rows={2}
              maxLength={2000}
              value={n.instructions ?? ''}
              onChange={(e) => update(n.stage, { instructions: e.target.value })}
            />
          </label>
        </div>
      ))}
    </details>
  );
}
