'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { ChevronDown, ShieldCheck, Settings2 } from 'lucide-react';
export type WorkflowStage =
  | 'RESEARCH'
  | 'CONTENT_STRATEGY'
  | 'SCRIPT_GENERATION'
  | 'IMAGE_GENERATION'
  | 'AUDIO_PREPARATION'
  | 'PRODUCTION_PLANNING'
  | 'ASSET_PLANNING'
  | 'RENDER'
  | 'VIDEO_REVIEW'
  | 'SEO_GENERATION'
  | 'THUMBNAIL'
  | 'FINALIZE'
  | 'ANALYTICS_REVIEW';
export type WorkflowNode = { stage: WorkflowStage; dependsOn: WorkflowStage[]; instructions?: string };
export function defaultStages(
  workflow: string,
  research: string,
  assetQuality: boolean,
  h3Audio = false,
): WorkflowStage[] {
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
  if (h3Audio && workflow === 'H3_SHORT') stages.splice(stages.indexOf('RENDER'), 0, 'AUDIO_PREPARATION');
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
  const [selected, setSelected] = useState<WorkflowStage | null>(null);
  const node = nodes.find((n) => n.stage === selected) ?? nodes[0];
  const extras: WorkflowStage[] = ['ANALYTICS_REVIEW', 'CONTENT_STRATEGY', 'SCRIPT_GENERATION'];
  function update(stage: WorkflowStage, patch: Partial<WorkflowNode>) {
    onChange(nodes.map((n) => (n.stage === stage ? { ...n, ...patch } : n)));
  }
  function insert(stage: WorkflowStage) {
    const order = nodes.map((n) => n.stage);
    if (order.includes(stage)) return;
    if (
      graph &&
      !window.confirm(
        'Adding a stage rebuilds the dependency chain. Existing stage instructions are retained. Continue?',
      )
    )
      return;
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
    if (graph && !window.confirm('Remove this optional stage and rebuild the dependency chain?')) return;
    onChange(
      chain(nodes.filter((n) => n.stage !== stage).map((n) => n.stage)).map((n) => ({
        ...n,
        instructions: nodes.find((x) => x.stage === n.stage)?.instructions,
      })),
    );
  }
  return (
    <section className="rounded-xl border border-border bg-panel p-4 text-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Workflow designer</h3>
        <Button
          size="sm"
          onClick={() => {
            if (!graph || window.confirm('Reset all custom stages, dependencies and instructions?')) {
              onChange(undefined);
              setSelected(null);
            }
          }}
        >
          Reset template
        </Button>
      </div>
      <p className="text-xs text-muted">
        Click a stage to configure its dependencies and instructions. Required stages are protected; the
        server validates dependency order and resource requirements.
      </p>
      <div className="flex flex-wrap gap-2">
        {extras
          .filter((s) => !nodes.some((n) => n.stage === s))
          .map((s) => (
            <Button
              size="sm"
              key={s}
              onClick={() => {
                insert(s);
                setSelected(s);
              }}
            >
              Add {s.replaceAll('_', ' ').toLowerCase()}
            </Button>
          ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          {nodes.map((n, i) => (
            <div key={n.stage}>
              <button
                type="button"
                aria-pressed={node?.stage === n.stage}
                onClick={() => setSelected(n.stage)}
                className={
                  'flex w-full items-center gap-2 rounded-lg border p-3 text-left ' +
                  (node?.stage === n.stage ? 'border-accent bg-panel2' : 'border-border')
                }
              >
                <span className="grid size-7 shrink-0 place-items-center rounded bg-panel2 text-xs">
                  {i + 1}
                </span>
                <span className="min-w-0 grow">
                  <strong className="block">{n.stage.replaceAll('_', ' ').toLowerCase()}</strong>
                  <span className="block text-xs text-muted">
                    {required.includes(n.stage) ? 'Required' : 'Optional'} · {n.dependsOn.length} dependencies
                  </span>
                  {n.stage === 'IMAGE_GENERATION' && required.includes('ASSET_PLANNING') && (
                    <span className="block text-xs text-muted">Includes independent image review</span>
                  )}
                </span>
                {required.includes(n.stage) ? (
                  <ShieldCheck className="size-4 shrink-0 text-muted" />
                ) : (
                  <Settings2 className="size-4 shrink-0 text-muted" />
                )}
              </button>
              {i < nodes.length - 1 && <ChevronDown className="my-1 ml-5 size-4 text-muted" />}
            </div>
          ))}
        </div>
        {node && (
          <div className="rounded-lg border border-border p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold">{node.stage.replaceAll('_', ' ')}</h4>
              {!required.includes(node.stage) && (
                <Button variant="danger" size="sm" onClick={() => remove(node.stage)}>
                  Remove
                </Button>
              )}
            </div>
            <div>
              <p className="font-medium text-xs">Depends on</p>
              {nodes
                .filter((x) => x.stage !== node.stage)
                .map((d) => (
                  <label key={d.stage} className="flex items-center gap-2 py-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={node.dependsOn.includes(d.stage)}
                      onChange={(e) =>
                        update(node.stage, {
                          dependsOn: e.target.checked
                            ? [...node.dependsOn, d.stage]
                            : node.dependsOn.filter((s) => s !== d.stage),
                        })
                      }
                    />
                    {d.stage.replaceAll('_', ' ')}
                  </label>
                ))}
            </div>
            <label className="block text-xs">
              Stage instructions
              <textarea
                className={field}
                disabled={node.stage === 'RENDER' || node.stage === 'FINALIZE'}
                rows={5}
                maxLength={2000}
                value={node.instructions ?? ''}
                onChange={(e) => update(node.stage, { instructions: e.target.value })}
              />
            </label>
            <p className="text-xs text-muted">
              Native render and finalization rules are controlled by Kemokem. Required dependencies cannot be
              bypassed.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
