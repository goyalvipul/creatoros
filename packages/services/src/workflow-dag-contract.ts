import { z } from 'zod';

export const dagStage = z.enum([
  'RESEARCH',
  'REFERENCE_INGESTION',
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'IMAGE_GENERATION',
  'AUDIO_PREPARATION',
  'PRODUCTION_PLANNING',
  'ASSET_PLANNING',
  'RENDER',
  'VIDEO_REVIEW',
  'SEO_GENERATION',
  'THUMBNAIL',
  'FINALIZE',
  'ANALYTICS_REVIEW',
]);
type Stage = z.infer<typeof dagStage>;
const nodeId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const path = z
  .string()
  .max(160)
  .regex(/^(?:[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)?$/);
const source = z.object({ nodeId, path }).strict();
const scalar = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
type Scalar = z.infer<typeof scalar>;
type Expression =
  | { op: 'ALL' | 'ANY'; args: Expression[] }
  | { op: 'NOT'; arg: Expression }
  | { op: 'EXISTS' | 'MISSING' | 'EQUALS' | 'NOT_EQUALS'; source: z.infer<typeof source>; value?: Scalar };
const leaf = z
  .object({ op: z.enum(['EXISTS', 'MISSING', 'EQUALS', 'NOT_EQUALS']), source, value: scalar.optional() })
  .strict()
  .superRefine((v, ctx) => {
    if (['EQUALS', 'NOT_EQUALS'].includes(v.op) && v.value === undefined)
      ctx.addIssue({ code: 'custom', message: 'Comparison requires a value.' });
  });
function expression(depth = 0): z.ZodType<Expression> {
  if (depth >= 4) return leaf;
  return z.union([
    leaf,
    z
      .object({
        op: z.enum(['ALL', 'ANY']),
        args: z
          .array(z.lazy(() => expression(depth + 1)))
          .min(1)
          .max(5),
      })
      .strict(),
    z.object({ op: z.literal('NOT'), arg: z.lazy(() => expression(depth + 1)) }).strict(),
  ]);
}
const mapping = source
  .extend({
    target: z.enum(['context', 'instructions', 'query']),
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,79}$/),
    required: z.boolean().default(true),
    fallback: scalar.optional(),
    transform: z.enum(['NONE', 'TEXT', 'JSON']).default('NONE'),
  })
  .strict();
export const dagNodeSchema = z
  .object({
    id: nodeId,
    stage: dagStage,
    dependsOn: z.array(nodeId).max(24),
    agentId: z.uuid().optional(),
    revision: z.number().int().positive().optional(),
    instructions: z.string().max(2000).optional(),
    condition: z
      .object({ expression: expression(), onFalse: z.enum(['SKIP', 'BLOCK']) })
      .strict()
      .optional(),
    mappings: z.array(mapping).max(12).optional(),
    join: z.enum(['ALL_SETTLED', 'ALL_SUCCEEDED', 'ANY_SUCCEEDED']).default('ALL_SETTLED'),
    position: z
      .object({ x: z.number().min(0).max(4000), y: z.number().min(0).max(4000) })
      .strict()
      .optional(),
  })
  .strict();
export type DagNode = z.infer<typeof dagNodeSchema>;
export const dagSchema = z.array(dagNodeSchema).min(1).max(32);
const repeatable: Stage[] = [
  'RESEARCH',
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'ANALYTICS_REVIEW',
  'IMAGE_GENERATION',
];
const native: Stage[] = ['RENDER', 'AUDIO_PREPARATION', 'FINALIZE', 'REFERENCE_INGESTION'];

export function expressionSources(expr: Expression): string[] {
  if ('args' in expr) return expr.args.flatMap(expressionSources);
  if ('arg' in expr) return expressionSources(expr.arg);
  return [expr.source.nodeId];
}
/** Canonical production nodes retain their existing protected contracts. Other registered
 * capabilities may repeat with unique IDs and independent state. */
export function validateDag(nodes: DagNode[], required: Stage[], hasProject: boolean): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) throw new Error('Duplicate node ID.');
  for (const stage of required)
    if (byId.get(stage)?.stage !== stage) throw new Error('Missing canonical required node: ' + stage);
  for (const n of nodes) {
    const canonical = required.includes(n.stage) && n.id === n.stage;
    if (!canonical && !repeatable.includes(n.stage))
      throw new Error('Only registered repeatable task roles may be added: ' + n.stage);
    if (!canonical && n.stage === 'RESEARCH' && !required.includes('RESEARCH'))
      throw new Error('Enable authorized research first.');
    if (!canonical && n.stage === 'IMAGE_GENERATION' && !hasProject)
      throw new Error('Image nodes require a project.');
    if (dagStage.options.includes(n.id as Stage) && n.id !== n.stage)
      throw new Error('Reserved canonical node ID.');
    if (
      new Set(n.dependsOn).size !== n.dependsOn.length ||
      n.dependsOn.some((d) => !byId.has(d) || d === n.id)
    )
      throw new Error('Invalid dependency on ' + n.id);
    if (n.condition && expressionSources(n.condition.expression).some((d) => !n.dependsOn.includes(d)))
      throw new Error('Condition must read a direct dependency.');
    if (canonical && (n.condition?.onFalse === 'SKIP' || n.join === 'ANY_SUCCEEDED'))
      throw new Error('Mandatory nodes cannot skip or accept an incomplete protected chain.');
    if (n.mappings?.some((m) => !n.dependsOn.includes(m.nodeId)))
      throw new Error('Mapping must read a direct dependency.');
    if (n.mappings && new Set(n.mappings.map((m) => m.name)).size !== n.mappings.length)
      throw new Error('Duplicate mapped name.');
    if (native.includes(n.stage) && (n.instructions || n.mappings?.length))
      throw new Error('Native nodes do not accept AI input overrides.');
    if (n.mappings?.some((m) => m.target === 'query' && n.stage !== 'RESEARCH'))
      throw new Error('Only research accepts a mapped query.');
    if ((n.agentId === undefined) !== (n.revision === undefined))
      throw new Error('Pin both agent ID and revision.');
  }
  const order: string[] = [];
  while (order.length < nodes.length) {
    const next = nodes.find((n) => !order.includes(n.id) && n.dependsOn.every((d) => order.includes(d)));
    if (!next) throw new Error('DAG contains a cycle.');
    order.push(next.id);
  }
  const ancestors = (id: string): Set<string> => {
    const result = new Set<string>(),
      stack = [...byId.get(id)!.dependsOn];
    while (stack.length) {
      const d = stack.pop()!;
      if (!result.has(d)) {
        result.add(d);
        stack.push(...byId.get(d)!.dependsOn);
      }
    }
    return result;
  };
  for (let i = 1; i < required.length; i++)
    if (!ancestors(required[i]!).has(required[i - 1]!))
      throw new Error('Mandatory production dependencies must be preserved.');
  for (const n of nodes) {
    if (required.includes('RESEARCH') && n.id !== 'RESEARCH' && !ancestors(n.id).has('RESEARCH'))
      throw new Error('Research must precede creative nodes.');
    if (
      n.stage === 'SCRIPT_GENERATION' &&
      !n.dependsOn.some((id) => byId.get(id)?.stage === 'CONTENT_STRATEGY')
    )
      throw new Error('Script requires an upstream strategy.');
    if (required.includes('FINALIZE') && n.id !== 'FINALIZE' && !ancestors('FINALIZE').has(n.id))
      throw new Error('Finalize must join every node.');
  }
  return order;
}
export type DagState = 'PENDING' | 'WAITING' | 'COMPLETED' | 'SKIPPED' | 'BLOCKED' | 'CANCELLED';
export type DagOutcome = { state: DagState; output: unknown };
const settled = (s: DagState | undefined) => s === 'COMPLETED' || s === 'SKIPPED';
export function dagReady(node: DagNode, outcomes: Record<string, DagOutcome>) {
  return !settled(outcomes[node.id]?.state) && node.dependsOn.every((d) => settled(outcomes[d]?.state));
}
export function dagJoinAccepted(node: DagNode, outcomes: Record<string, DagOutcome>) {
  if (!node.dependsOn.length || node.join === 'ALL_SETTLED') return true;
  return node.join === 'ALL_SUCCEEDED'
    ? node.dependsOn.every((d) => outcomes[d]?.state === 'COMPLETED')
    : node.dependsOn.some((d) => outcomes[d]?.state === 'COMPLETED');
}
export function dagValue(value: unknown, path: string): unknown {
  for (const key of path ? path.split('.') : []) {
    if (
      ['__proto__', 'prototype', 'constructor'].includes(key) ||
      value === null ||
      typeof value !== 'object' ||
      !Object.hasOwn(value, key)
    )
      return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
export function evaluateDag(expr: Expression, outputs: Record<string, DagOutcome>): boolean {
  if ('args' in expr)
    return expr.op === 'ALL'
      ? expr.args.every((x) => evaluateDag(x, outputs))
      : expr.args.some((x) => evaluateDag(x, outputs));
  if ('arg' in expr) return !evaluateDag(expr.arg, outputs);
  const v = dagValue(outputs[expr.source.nodeId]?.output, expr.source.path);
  if (expr.op === 'EXISTS') return v !== undefined && v !== null;
  if (expr.op === 'MISSING') return v === undefined || v === null;
  return v !== undefined && (expr.op === 'EQUALS' ? v === expr.value : v !== expr.value);
}
export function resolveDagMappings(node: DagNode, outcomes: Record<string, DagOutcome>) {
  const context: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const instructions: string[] = [];
  let query: string | undefined;
  for (const m of node.mappings ?? []) {
    let value = dagValue(outcomes[m.nodeId]?.output, m.path) ?? m.fallback;
    if (value === undefined || value === null) {
      if (m.required) throw new Error('Missing mapped input: ' + m.name);
      value = null;
    }
    if (m.transform === 'JSON') value = JSON.stringify(value);
    if (m.transform === 'TEXT' && value !== null) {
      if (typeof value === 'object') throw new Error('TEXT requires a scalar.');
      value = String(value);
    }
    if (m.target === 'context') context[m.name] = value;
    else {
      if (typeof value !== 'string' || !value.trim())
        throw new Error('Mapped ' + m.target + ' must be nonempty text.');
      if (m.target === 'query') {
        if (query !== undefined || value.length > 500)
          throw new Error('Expected one bounded research query.');
        query = value;
      } else instructions.push(value);
    }
  }
  if (JSON.stringify({ context, instructions, query }).length > 5000)
    throw new Error('Mapped values exceed 5,000 characters.');
  return { context, instructions, query };
}
