'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { ChevronDown, ShieldCheck, Settings2 } from 'lucide-react';
export type WorkflowStage =
  | 'RESEARCH'
  | 'REFERENCE_INGESTION'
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
export type WorkflowCondition = {
  stage: WorkflowStage;
  path: string;
  operator: 'EXISTS' | 'MISSING' | 'EQUALS' | 'NOT_EQUALS';
  value?: string | number | boolean | null;
  onFalse: 'SKIP' | 'BLOCK';
};
export type WorkflowMapping = { stage: WorkflowStage; path: string; name: string; required: boolean };
export type WorkflowNode = {
  stage: WorkflowStage;
  dependsOn: WorkflowStage[];
  instructions?: string;
  condition?: WorkflowCondition;
  mappings?: WorkflowMapping[];
};
export function defaultStages(
  workflow: string,
  research: string,
  assetQuality: boolean,
  h3Audio = false,
  researchMedia = false,
  ttsAudio = false,
  narrationTiming = false,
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
  if ((ttsAudio && ['H3_SHORT', 'LTX_SHORT'].includes(workflow)) || research === 'BACKLOG')
    stages.unshift('CONTENT_STRATEGY', 'SCRIPT_GENERATION');
  if ((h3Audio || ttsAudio) && ['H3_SHORT', 'LTX_SHORT'].includes(workflow))
    stages.splice(stages.indexOf(narrationTiming ? 'PRODUCTION_PLANNING' : 'RENDER'), 0, 'AUDIO_PREPARATION');
  return research === 'VIDIQ'
    ? ['RESEARCH', ...(researchMedia ? ['REFERENCE_INGESTION' as const] : []), ...stages]
    : stages;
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
  const [dragging, setDragging] = useState<WorkflowStage | null>(null);
  const [connectFrom, setConnectFrom] = useState<WorkflowStage | null>(null);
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
      chain(order).map((n) => ({ ...n, ...nodes.find((x) => x.stage === n.stage), dependsOn: n.dependsOn })),
    );
  }
  function remove(stage: WorkflowStage) {
    if (required.includes(stage)) return;
    if (graph && !window.confirm('Remove this optional stage and rebuild the dependency chain?')) return;
    onChange(
      chain(nodes.filter((n) => n.stage !== stage).map((n) => n.stage)).map((n) => ({
        ...n,
        ...nodes.find((x) => x.stage === n.stage),
        dependsOn: n.dependsOn,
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
        Drag stages to reorder their display, or select Connect and drop a source on its dependent stage.
        Click a stage to configure dependencies and instructions. Required stages are protected; the server
        validates dependency order and resource requirements.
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
                draggable
                onDragStart={(e) => {
                  setDragging(n.stage);
                  e.dataTransfer.setData('text/plain', n.stage);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const source = dragging;
                  if (!source || source === n.stage) return;
                  if (connectFrom === source) {
                    update(n.stage, { dependsOn: [...new Set([...n.dependsOn, source])] });
                    setConnectFrom(null);
                  } else {
                    const moved = nodes.find((x) => x.stage === source);
                    if (moved) {
                      const reordered = nodes.filter((x) => x.stage !== source);
                      reordered.splice(
                        reordered.findIndex((x) => x.stage === n.stage),
                        0,
                        moved,
                      );
                      onChange(reordered);
                    }
                  }
                  setDragging(null);
                }}
                type="button"
                aria-pressed={node?.stage === n.stage}
                onClick={() => {
                  if (connectFrom && connectFrom !== n.stage) {
                    update(n.stage, { dependsOn: [...new Set([...n.dependsOn, connectFrom])] });
                    setConnectFrom(null);
                  }
                  setSelected(n.stage);
                }}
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
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium text-xs">Depends on</p>
                <Button
                  size="sm"
                  onClick={() => setConnectFrom(connectFrom === node.stage ? null : node.stage)}
                >
                  {connectFrom === node.stage ? 'Cancel connection' : 'Connect from this stage'}
                </Button>
              </div>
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
                disabled={['RENDER', 'FINALIZE', 'AUDIO_PREPARATION'].includes(node.stage)}
                rows={5}
                maxLength={2000}
                value={node.instructions ?? ''}
                onChange={(e) => update(node.stage, { instructions: e.target.value })}
              />
            </label>
            <div className="space-y-2 border-t border-border pt-2">
              <h5 className="font-medium">Conditional execution</h5>
              <label className="block text-xs">
                Condition source
                <select
                  className={field}
                  value={node.condition?.stage ?? ''}
                  onChange={(e) =>
                    update(node.stage, {
                      condition: e.target.value
                        ? {
                            stage: e.target.value as WorkflowStage,
                            path: '',
                            operator: 'EXISTS',
                            onFalse: 'BLOCK',
                          }
                        : undefined,
                    })
                  }
                >
                  <option value="">Always run</option>
                  {node.dependsOn.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              {node.condition && (
                <>
                  <label className="block text-xs">
                    Output field (dot path)
                    <input
                      className={field}
                      value={node.condition.path}
                      onChange={(e) =>
                        update(node.stage, { condition: { ...node.condition!, path: e.target.value } })
                      }
                    />
                  </label>
                  <label className="block text-xs">
                    Operator
                    <select
                      className={field}
                      value={node.condition.operator}
                      onChange={(e) =>
                        update(node.stage, {
                          condition: {
                            ...node.condition!,
                            operator: e.target.value as WorkflowCondition['operator'],
                            value: '',
                          },
                        })
                      }
                    >
                      {['EXISTS', 'MISSING', 'EQUALS', 'NOT_EQUALS'].map((op) => (
                        <option key={op}>{op}</option>
                      ))}
                    </select>
                  </label>
                  {['EQUALS', 'NOT_EQUALS'].includes(node.condition.operator) && (
                    <label className="block text-xs">
                      Compare with (JSON scalar or plain text)
                      <input
                        className={field}
                        value={
                          typeof node.condition.value === 'string'
                            ? node.condition.value
                            : JSON.stringify(node.condition.value)
                        }
                        onChange={(e) => {
                          let value: WorkflowCondition['value'] = e.target.value;
                          try {
                            const parsed: unknown = JSON.parse(e.target.value);
                            if (parsed === null || ['string', 'number', 'boolean'].includes(typeof parsed))
                              value = parsed as WorkflowCondition['value'];
                          } catch {
                            /* plain text */
                          }
                          update(node.stage, { condition: { ...node.condition!, value } });
                        }}
                      />
                    </label>
                  )}
                  <label className="block text-xs">
                    If false
                    <select
                      className={field}
                      value={node.condition.onFalse}
                      onChange={(e) =>
                        update(node.stage, {
                          condition: { ...node.condition!, onFalse: e.target.value as 'SKIP' | 'BLOCK' },
                        })
                      }
                    >
                      <option value="BLOCK">Block workflow</option>
                      {!required.includes(node.stage) && <option value="SKIP">Skip optional stage</option>}
                    </select>
                  </label>
                </>
              )}
            </div>
            {!['RENDER', 'FINALIZE', 'AUDIO_PREPARATION'].includes(node.stage) && (
              <div className="space-y-2 border-t border-border pt-2">
                <h5 className="font-medium">Input mappings</h5>
                {(node.mappings ?? []).map((mapping, i) => {
                  const change = (patch: Partial<WorkflowMapping>) =>
                    update(node.stage, {
                      mappings: node.mappings!.map((m, j) => (j === i ? { ...m, ...patch } : m)),
                    });
                  return (
                    <div key={i} className="space-y-1 rounded border border-border p-2">
                      <label className="block text-xs">
                        Source stage
                        <select
                          className={field}
                          value={mapping.stage}
                          onChange={(e) => change({ stage: e.target.value as WorkflowStage })}
                        >
                          {node.dependsOn.map((d) => (
                            <option key={d}>{d}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs">
                        Output path
                        <input
                          className={field}
                          value={mapping.path}
                          onChange={(e) => change({ path: e.target.value })}
                        />
                      </label>
                      <label className="block text-xs">
                        Input name
                        <input
                          className={field}
                          value={mapping.name}
                          onChange={(e) => change({ name: e.target.value })}
                        />
                      </label>
                      <label className="flex gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={mapping.required}
                          onChange={(e) => change({ required: e.target.checked })}
                        />
                        Required
                      </label>
                      <Button
                        size="sm"
                        onClick={() =>
                          update(node.stage, { mappings: node.mappings!.filter((_, j) => j !== i) })
                        }
                      >
                        Remove mapping
                      </Button>
                    </div>
                  );
                })}
                <Button
                  size="sm"
                  disabled={!node.dependsOn.length || (node.mappings?.length ?? 0) >= 12}
                  onClick={() =>
                    update(node.stage, {
                      mappings: [
                        ...(node.mappings ?? []),
                        {
                          stage: node.dependsOn[0]!,
                          path: '',
                          name: 'input' + ((node.mappings?.length ?? 0) + 1),
                          required: true,
                        },
                      ],
                    })
                  }
                >
                  Add mapping
                </Button>
              </div>
            )}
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
