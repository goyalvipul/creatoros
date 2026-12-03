'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import type { WorkflowStage } from '@/components/agent-workflow-builder';

type Scalar = string | number | boolean | null;
export type DagExpression =
  | { op: 'ALL' | 'ANY'; args: DagExpression[] }
  | { op: 'NOT'; arg: DagExpression }
  | {
      op: 'EXISTS' | 'MISSING' | 'EQUALS' | 'NOT_EQUALS';
      source: { nodeId: string; path: string };
      value?: Scalar;
    };
export type DagMapping = {
  nodeId: string;
  path: string;
  target: 'context' | 'instructions' | 'query';
  name: string;
  required: boolean;
  fallback?: Scalar;
  transform: 'NONE' | 'TEXT' | 'JSON';
};
export type DagNode = {
  id: string;
  stage: WorkflowStage;
  dependsOn: string[];
  agentId?: string;
  revision?: number;
  instructions?: string;
  condition?: { expression: DagExpression; onFalse: 'SKIP' | 'BLOCK' };
  mappings?: DagMapping[];
  join: 'ALL_SETTLED' | 'ALL_SUCCEEDED' | 'ANY_SUCCEEDED';
  position?: { x: number; y: number };
};
type Role = { id: string; revision: number; name: string; stage: WorkflowStage | 'IMAGE_REVIEW' };
type Point = { x: number; y: number };
type NodeGesture = {
  id: string;
  pointerId: number;
  start: Point;
  offset: Point;
  original: Point;
  moved: boolean;
  connecting: boolean;
};
type NodePreview = { id: string; position: Point; connecting: boolean };
const field = 'block w-full min-w-0 rounded-lg border border-border bg-panel p-2 text-sm';
const native = ['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'];
const repeatable = [
  'RESEARCH',
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'ANALYTICS_REVIEW',
  'IMAGE_GENERATION',
];
const label = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const leaf = (source: string): DagExpression => ({ op: 'EXISTS', source: { nodeId: source, path: '' } });
const scalar = (text: string): Scalar => {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value as Scalar;
  } catch {
    /* plain text */
  }
  return text;
};
const scalarText = (v: Scalar | undefined) =>
  typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v);

function ExpressionEditor({
  value,
  onChange,
  sources,
  depth = 0,
}: {
  value: DagExpression;
  onChange: (v: DagExpression) => void;
  sources: string[];
  depth?: number;
}) {
  return (
    <div className="space-y-2 rounded border border-border p-2">
      <label className="block text-xs">
        Condition operator
        <select
          className={field}
          value={value.op}
          onChange={(e) => {
            const op = e.target.value as DagExpression['op'];
            if (op === 'ALL' || op === 'ANY') onChange({ op, args: [leaf(sources[0] ?? '')] });
            else if (op === 'NOT') onChange({ op, arg: leaf(sources[0] ?? '') });
            else
              onChange({
                op,
                source: { nodeId: sources[0] ?? '', path: '' },
                ...(['EQUALS', 'NOT_EQUALS'].includes(op) ? { value: '' } : {}),
              });
          }}
        >
          {['EXISTS', 'MISSING', 'EQUALS', 'NOT_EQUALS', ...(depth < 4 ? ['ALL', 'ANY', 'NOT'] : [])].map(
            (x) => (
              <option key={x} value={x}>
                {x === 'ALL' ? 'AND' : x === 'ANY' ? 'OR' : x}
              </option>
            ),
          )}
        </select>
      </label>
      {'args' in value ? (
        <div className="space-y-2">
          {value.args.map((arg, i) => (
            <div key={i} className="space-y-1">
              <ExpressionEditor
                depth={depth + 1}
                value={arg}
                sources={sources}
                onChange={(v) => onChange({ ...value, args: value.args.map((a, j) => (j === i ? v : a)) })}
              />
              <Button
                size="sm"
                disabled={value.args.length <= 1}
                onClick={() => onChange({ ...value, args: value.args.filter((_, j) => j !== i) })}
              >
                Remove condition
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            disabled={value.args.length >= 5}
            onClick={() => onChange({ ...value, args: [...value.args, leaf(sources[0] ?? '')] })}
          >
            Add condition
          </Button>
        </div>
      ) : 'arg' in value ? (
        <ExpressionEditor
          depth={depth + 1}
          value={value.arg}
          sources={sources}
          onChange={(arg) => onChange({ ...value, arg })}
        />
      ) : (
        <>
          <label className="block text-xs">
            Source node
            <select
              className={field}
              value={value.source.nodeId}
              onChange={(e) => onChange({ ...value, source: { ...value.source, nodeId: e.target.value } })}
            >
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            Output path
            <input
              className={field}
              value={value.source.path}
              onChange={(e) => onChange({ ...value, source: { ...value.source, path: e.target.value } })}
            />
          </label>
          {['EQUALS', 'NOT_EQUALS'].includes(value.op) && (
            <label className="block text-xs">
              Compare value
              <input
                className={field}
                value={scalarText(value.value)}
                onChange={(e) => onChange({ ...value, value: scalar(e.target.value) })}
              />
            </label>
          )}
        </>
      )}
    </div>
  );
}
export function WorkflowDagBuilder({
  nodes,
  required,
  roles,
  onChange,
  readOnly = false,
  onTestNode,
}: {
  nodes: DagNode[];
  required: WorkflowStage[];
  roles: Role[];
  onChange: (v: DagNode[]) => void;
  readOnly?: boolean;
  onTestNode?: (nodeId: string) => void;
}) {
  const arrowId = useId();
  const [selected, setSelected] = useState('');
  const [connect, setConnect] = useState('');
  const [zoom, setZoom] = useState(0.85);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [category, setCategory] = useState('All');
  const [depSearch, setDepSearch] = useState('');
  const [grid, setGrid] = useState(true);
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const [roleSearch, setRoleSearch] = useState('');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<NodePreview | null>(null);
  const gesture = useRef<NodeGesture | null>(null);
  const frame = useRef<number | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => {
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);
  const canvas = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const didFit = useRef(false);
  const node = nodes.find((n) => n.id === selected) ?? nodes[0];
  const categoryOf = (stage: Role['stage']) =>
    ['IMAGE_GENERATION', 'THUMBNAIL', 'RENDER', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'].includes(stage)
      ? 'Media'
      : ['VIDEO_REVIEW', 'IMAGE_REVIEW', 'ANALYTICS_REVIEW', 'FINALIZE'].includes(stage)
        ? 'Review'
        : 'Strategy';
  const visibleRoles = roles.filter(
    (r) =>
      r.stage !== 'IMAGE_REVIEW' &&
      (category === 'All' || categoryOf(r.stage) === category) &&
      (r.name + ' ' + label(r.stage)).toLowerCase().includes(roleSearch.trim().toLowerCase()),
  );
  const positioned = nodes.map((n, i) => ({
    ...n,
    position:
      preview?.id === n.id && !preview.connecting
        ? preview.position
        : (n.position ?? { x: 40 + (i % 4) * 260, y: 40 + Math.floor(i / 4) * 150 }),
  }));
  const width = Math.max(1050, ...positioned.map((n) => n.position.x + 250));
  const height = Math.max(500, ...positioned.map((n) => n.position.y + 150));
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.max(0.25, Math.min(1.5, z + (e.deltaY > 0 ? -0.05 : 0.05))));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    const el = viewport.current;
    if (!el || didFit.current) return;
    const initialFit = () => {
      if (didFit.current || !el.clientWidth || !el.clientHeight) return;
      didFit.current = true;
      setZoom(Math.max(0.25, Math.min(1, (el.clientWidth - 20) / width, (el.clientHeight - 70) / height)));
    };
    initialFit();
    if (typeof ResizeObserver === 'undefined' || didFit.current) return;
    const observer = new ResizeObserver(initialFit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);
  function fit() {
    const el = viewport.current;
    if (!el) return;
    setZoom(Math.max(0.25, Math.min(1.5, (el.clientWidth - 20) / width, (el.clientHeight - 70) / height)));
    el.scrollTo(0, 0);
  }
  function arrange() {
    if (readOnly) return;
    const ordered: DagNode[] = [];
    const remaining = [...nodes];
    while (remaining.length) {
      const index = remaining.findIndex((n) => n.dependsOn.every((d) => !remaining.some((r) => r.id === d)));
      if (index < 0) {
        setMessage('Resolve dependency cycles before arranging nodes.');
        return;
      }
      ordered.push(remaining.splice(index, 1)[0]!);
    }
    const positions = new Map(
      ordered.map((n, i) => [n.id, { x: 40 + (i % 4) * 260, y: 40 + Math.floor(i / 4) * 150 }]),
    );
    onChange(nodes.map((n) => ({ ...n, position: positions.get(n.id) })));
    viewport.current?.scrollTo(0, 0);
  }
  function update(id: string, patch: Partial<DagNode>) {
    if (readOnly) return;
    onChange(nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  }
  function bind(id: string, role: Role) {
    const target = nodes.find((n) => n.id === id);
    if (!target || target.stage !== role.stage) {
      setMessage('Choose a matching role capability.');
      return;
    }
    update(id, { agentId: role.id, revision: role.revision });
    setMessage('');
  }
  function add(role: Role, position?: { x: number; y: number }) {
    if (readOnly) return;
    const existing = nodes.find((n) => n.stage === role.stage && !n.agentId);
    if (existing) {
      update(existing.id, {
        agentId: role.id,
        revision: role.revision,
        ...(position ? { position } : {}),
      });
      setSelected(existing.id);
      return;
    }
    if (!repeatable.includes(role.stage) || role.stage === 'IMAGE_REVIEW') {
      setMessage('This protected capability already has a single canonical node.');
      return;
    }
    if (nodes.length >= 32) {
      setMessage('Maximum 32 workflow nodes.');
      return;
    }
    const id = 'node_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
    const stage = role.stage as WorkflowStage;
    onChange([
      ...nodes,
      {
        id,
        stage,
        agentId: role.id,
        revision: role.revision,
        dependsOn: [],
        join: 'ALL_SETTLED',
        position: position ?? {
          x: 60 + (nodes.length % 4) * 260,
          y: 60 + Math.floor(nodes.length / 4) * 150,
        },
      },
    ]);
    setSelected(id);
    setMessage('');
  }
  function canvasPoint(clientX: number, clientY: number): Point {
    const box = canvas.current?.getBoundingClientRect();
    return { x: (clientX - (box?.left ?? 0)) / zoom, y: (clientY - (box?.top ?? 0)) / zoom };
  }
  function bounded(p: Point): Point {
    return {
      x: Math.round(Math.max(0, Math.min(4000, p.x))),
      y: Math.round(Math.max(0, Math.min(4000, p.y))),
    };
  }
  function clearGesture() {
    gesture.current = null;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    setPreview(null);
  }
  function beginNode(e: React.PointerEvent<HTMLButtonElement>, id: string, position: Point) {
    if (readOnly || !e.isPrimary || e.button !== 0 || gesture.current) return;
    const p = canvasPoint(e.clientX, e.clientY);
    suppressClick.current = false;
    gesture.current = {
      id,
      pointerId: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      offset: { x: p.x - position.x, y: p.y - position.y },
      original: position,
      moved: false,
      connecting: connect === id,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function moveNode(e: React.PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId || readOnly) return;
    if (!g.moved && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < 4) return;
    g.moved = true;
    const p = canvasPoint(e.clientX, e.clientY);
    const position = g.connecting ? p : bounded({ x: p.x - g.offset.x, y: p.y - g.offset.y });
    const next = { id: g.id, position, connecting: g.connecting };
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      setPreview(next);
    });
  }
  function finishNode(e: React.PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    clearGesture();
    if (!g.moved) return;
    suppressClick.current = true;
    if (readOnly) return;
    setSelected(g.id);
    if (g.connecting) {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-workflow-node]');
      const targetId = target?.getAttribute('data-workflow-node');
      if (target && targetId && targetId !== g.id && canvas.current?.contains(target)) {
        link(g.id, targetId);
      }
      return;
    }
    const p = canvasPoint(e.clientX, e.clientY);
    const position = bounded({ x: p.x - g.offset.x, y: p.y - g.offset.y });
    if (position.x !== g.original.x || position.y !== g.original.y) {
      update(g.id, { position });
    }
  }
  function cancelNode(e: React.PointerEvent<HTMLButtonElement>) {
    if (gesture.current?.pointerId === e.pointerId) {
      suppressClick.current = gesture.current.moved;
      clearGesture();
    }
  }
  function point(e: React.DragEvent) {
    const box = canvas.current?.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(4000, (e.clientX - (box?.left ?? 0)) / zoom - 80)),
      y: Math.max(0, Math.min(4000, (e.clientY - (box?.top ?? 0)) / zoom - 20)),
    };
  }
  function link(from: string, to: string) {
    if (readOnly) return;
    if (from === to) {
      setMessage('A node cannot depend on itself.');
      return;
    }
    const target = nodes.find((n) => n.id === to);
    if (!target) return;
    const upstream = (id: string, seen = new Set<string>()): boolean => {
      if (id === to) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return (nodes.find((n) => n.id === id)?.dependsOn ?? []).some((d) => upstream(d, seen));
    };
    if (upstream(from)) {
      setMessage('Connection would create a dependency cycle.');
      return;
    }
    update(to, { dependsOn: [...new Set([...target.dependsOn, from])] });
    setConnect('');
    setMessage('');
  }
  function drop(e: React.DragEvent, id?: string) {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly) return;
    const role = roles.find(
      (r) => r.id + ':' + r.revision === e.dataTransfer.getData('application/x-kemokem-role'),
    );
    if (role) {
      if (id) bind(id, role);
      else add(role, point(e));
    }
  }
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" aria-expanded={paletteOpen} onClick={() => setPaletteOpen(!paletteOpen)}>
            Agents
          </Button>
          <span className="text-xs text-muted">
            {nodes.length} nodes · {readOnly ? 'Read-only' : 'Drag to arrange · click to inspect'}
          </span>
        </div>
        <Button size="sm" aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(!inspectorOpen)}>
          Inspector
        </Button>
      </div>
      {message && (
        <p role="alert" className="text-sm text-bad">
          {message}
        </p>
      )}
      {connect && (
        <p role="status" className="text-sm text-muted">
          Connect {connect} to its dependent node. Click the destination or drag from the source.
        </p>
      )}
      <div className="flex min-w-0 flex-col lg:flex-row">
        {paletteOpen && (
          <aside className="min-w-0 shrink-0 space-y-2 border-b border-border p-3 lg:w-56 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between gap-1">
              <h4 className="text-sm font-semibold">Reusable agents · {roles.length}</h4>
              <Button size="sm" onClick={() => setPaletteOpen(false)}>
                Hide
              </Button>
            </div>
            <input
              aria-label="Search reusable agents"
              className={field}
              type="search"
              placeholder="Search agent or capability"
              value={roleSearch}
              onChange={(e) => setRoleSearch(e.target.value)}
            />
            <div className="flex flex-wrap gap-1">
              {['All', 'Strategy', 'Media', 'Review'].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={
                    'rounded-md px-2 py-1 text-xs ' +
                    (category === c ? 'bg-accent text-accentfg' : 'bg-panel2 text-muted')
                  }
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="max-h-56 space-y-1.5 overflow-auto lg:max-h-[calc(100dvh-300px)]">
              {visibleRoles.map((r) => (
                <div
                  key={r.id + ':' + r.revision}
                  draggable={!readOnly}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-kemokem-role', r.id + ':' + r.revision);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className="flex items-center gap-2 rounded-lg border border-border bg-panel p-2"
                >
                  <div className="min-w-0 flex-1 cursor-grab">
                    <span className="block break-words text-xs font-medium">{r.name}</span>
                    <span className="block text-[10px] text-muted">
                      v{r.revision} · {label(r.stage)}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    disabled={readOnly}
                    onClick={() => {
                      if (node?.stage === r.stage) bind(node.id, r);
                      else add(r);
                    }}
                    aria-label={'Add or bind ' + r.name}
                  >
                    +
                  </Button>
                </div>
              ))}
              {!visibleRoles.length && <p className="p-2 text-xs text-muted">No matching agents.</p>}
            </div>
            <p className="text-xs text-muted">
              Drag a role onto a matching node, or use + to add or bind it.
            </p>
            <p className="text-xs text-muted">Ctrl/⌘ + scroll to zoom. Drag empty canvas to pan.</p>
          </aside>
        )}
        <div className="relative min-w-0 flex-1">
          <div
            ref={viewport}
            aria-label="Scrollable workflow canvas"
            tabIndex={0}
            onDragOver={(e) => {
              if (!readOnly) e.preventDefault();
            }}
            onDrop={(e) => drop(e)}
            className="w-full min-w-0 cursor-grab overflow-auto bg-panel2 active:cursor-grabbing"
            style={{
              height: 'clamp(460px, calc(100dvh - 245px), 1000px)',
              backgroundImage: grid ? 'radial-gradient(currentColor 0.55px, transparent 0.55px)' : undefined,
              backgroundSize: '20px 20px',
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as HTMLElement).closest('[data-workflow-node]')) return;
              pan.current = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                left: e.currentTarget.scrollLeft,
                top: e.currentTarget.scrollTop,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const p = pan.current;
              if (p?.id !== e.pointerId) return;
              e.currentTarget.scrollLeft = p.left - (e.clientX - p.x);
              e.currentTarget.scrollTop = p.top - (e.clientY - p.y);
            }}
            onPointerUp={() => {
              pan.current = null;
            }}
            onPointerCancel={() => {
              pan.current = null;
            }}
            onLostPointerCapture={() => {
              pan.current = null;
            }}
          >
            <div style={{ width: width * zoom, height: height * zoom, position: 'relative' }}>
              <div
                ref={canvas}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => drop(e)}
                style={{
                  width,
                  height,
                  transform: 'scale(' + zoom + ')',
                  transformOrigin: 'top left',
                  position: 'absolute',
                }}
              >
                <svg
                  width={width}
                  height={height}
                  className="pointer-events-none absolute inset-0 text-muted"
                  aria-hidden="true"
                >
                  <defs>
                    <marker id={arrowId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                      <path d="M0 0L8 4L0 8Z" fill="currentColor" />
                    </marker>
                  </defs>
                  {positioned.flatMap((n) =>
                    n.dependsOn.map((d) => {
                      const from = positioned.find((x) => x.id === d);
                      if (!from) return null;
                      const x1 = from.position.x + 200,
                        y1 = from.position.y + 42,
                        x2 = n.position.x,
                        y2 = n.position.y + 42,
                        mid = (x1 + x2) / 2;
                      return (
                        <path
                          key={d + ':' + n.id}
                          d={
                            'M' +
                            x1 +
                            ',' +
                            y1 +
                            ' C' +
                            mid +
                            ',' +
                            y1 +
                            ' ' +
                            mid +
                            ',' +
                            y2 +
                            ' ' +
                            x2 +
                            ',' +
                            y2
                          }
                          stroke="currentColor"
                          strokeWidth="1.7"
                          fill="none"
                          markerEnd={`url(#${arrowId})`}
                        />
                      );
                    }),
                  )}
                  {preview?.connecting &&
                    (() => {
                      const from = positioned.find((n) => n.id === preview.id);
                      if (!from) return null;
                      const x = from.position.x + 200;
                      const y = from.position.y + 42;
                      return (
                        <path
                          d={`M${x},${y} L${preview.position.x},${preview.position.y}`}
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeDasharray="5 4"
                          fill="none"
                          markerEnd={`url(#${arrowId})`}
                        />
                      );
                    })()}
                </svg>
                {positioned.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    data-workflow-node={n.id}
                    draggable={false}
                    onPointerDown={(e) => beginNode(e, n.id, n.position)}
                    onPointerMove={moveNode}
                    onPointerUp={finishNode}
                    onPointerCancel={cancelNode}
                    onLostPointerCapture={cancelNode}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => drop(e, n.id)}
                    onClick={(e) => {
                      if (e.detail !== 0 && suppressClick.current) {
                        suppressClick.current = false;
                        return;
                      }
                      if (!readOnly && connect && connect !== n.id) link(connect, n.id);
                      setSelected(n.id);
                      setInspectorOpen(true);
                    }}
                    className={
                      'absolute select-none rounded-lg border p-2 bg-panel text-left shadow-sm ' +
                      (readOnly ? 'cursor-pointer ' : 'cursor-grab active:cursor-grabbing ') +
                      (node?.id === n.id || preview?.id === n.id ? 'border-accent' : 'border-border')
                    }
                    style={{
                      left: n.position.x,
                      top: n.position.y,
                      width: 200,
                      minHeight: 84,
                      touchAction: readOnly ? 'auto' : 'none',
                      zIndex: preview?.id === n.id ? 2 : 1,
                    }}
                  >
                    <span className="block text-[10px] text-muted">
                      {label(n.stage)} {required.includes(n.stage) && n.id === n.stage ? '· required' : ''}
                    </span>
                    <span className="block truncate text-sm font-medium">
                      {roles.find((r) => r.id === n.agentId && r.revision === n.revision)?.name ??
                        (n.agentId
                          ? 'Pinned role unavailable'
                          : native.includes(n.stage)
                            ? 'Native operation'
                            : 'Bind reusable agent')}
                    </span>
                    <span className="block text-[10px] text-muted truncate">
                      {n.id} · {n.dependsOn.length} inputs {n.revision ? `· v${n.revision}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="sticky bottom-2 mx-auto -mt-12 mb-2 flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-panel p-1.5 shadow-md">
            <Button size="sm" onClick={() => setZoom((z) => Math.max(0.25, z - 0.1))}>
              −
            </Button>
            <span className="px-1 text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button size="sm" onClick={() => setZoom((z) => Math.min(1.5, z + 0.1))}>
              +
            </Button>
            <Button size="sm" onClick={fit}>
              Fit
            </Button>
            <Button size="sm" disabled={readOnly} onClick={arrange}>
              Auto-layout
            </Button>
            <Button size="sm" aria-pressed={grid} onClick={() => setGrid(!grid)}>
              Grid
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setZoom(0.85);
                viewport.current?.scrollTo(0, 0);
              }}
            >
              Reset
            </Button>
            <details className="relative">
              <summary className="cursor-pointer rounded-lg px-2 py-1 text-xs">Pan</summary>
              <div className="absolute bottom-full right-0 z-20 mb-2 grid grid-cols-2 gap-1 rounded-lg border border-border bg-panel p-2 shadow-md">
                {(
                  [
                    { label: 'Left', left: -250 },
                    { label: 'Right', left: 250 },
                    { label: 'Up', top: -200 },
                    { label: 'Down', top: 200 },
                  ] as const
                ).map(({ label, ...offset }) => (
                  <Button
                    key={label}
                    size="sm"
                    onClick={() => viewport.current?.scrollBy({ ...offset, behavior: 'smooth' })}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </details>
          </div>
        </div>
        {node && inspectorOpen && (
          <fieldset
            disabled={readOnly}
            className="min-w-0 shrink-0 space-y-3 border-t border-border p-3 lg:w-72 lg:border-l lg:border-t-0 lg:max-h-[calc(100dvh-210px)] lg:overflow-auto"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-muted">
                  Node inspector · {readOnly ? 'Read-only' : 'Draft'}
                </p>
                <h5 className="break-words font-semibold capitalize">
                  {roles.find((r) => r.id === node.agentId && r.revision === node.revision)?.name ??
                    label(node.stage)}
                </h5>
                <p className="break-all text-xs text-muted">{node.id}</p>
              </div>
              <Button size="sm" onClick={() => setConnect(connect === node.id ? '' : node.id)}>
                {connect === node.id ? 'Cancel connection' : 'Connect from this node'}
              </Button>
              {onTestNode && node.agentId && !native.includes(node.stage) && (
                <Button size="sm" onClick={() => onTestNode(node.id)}>
                  Test node
                </Button>
              )}
            </div>
            <label className="block text-sm">
              Selected reusable agent revision
              <select
                className={field}
                value={node.agentId ? node.agentId + ':' + node.revision : ''}
                onChange={(e) => {
                  const role = roles.find((r) => r.id + ':' + r.revision === e.target.value);
                  if (role) bind(node.id, role);
                  else update(node.id, { agentId: undefined, revision: undefined });
                }}
              >
                <option value="">Choose compatible role</option>
                {roles
                  .filter((r) => r.stage === node.stage)
                  .map((r) => (
                    <option key={r.id + ':' + r.revision} value={r.id + ':' + r.revision}>
                      {r.name} · v{r.revision}
                    </option>
                  ))}
              </select>
            </label>
            {!native.includes(node.stage) && (
              <label className="block text-sm">
                Node-specific instructions
                <textarea
                  rows={3}
                  maxLength={2000}
                  className={field}
                  value={node.instructions ?? ''}
                  onChange={(e) => update(node.id, { instructions: e.target.value })}
                />
              </label>
            )}
            <h5 className="font-medium text-sm">Dependencies · {node.dependsOn.length} active</h5>
            <input
              aria-label="Filter dependencies"
              type="search"
              className={field}
              value={depSearch}
              onChange={(e) => setDepSearch(e.target.value)}
              placeholder="Filter dependencies"
            />
            {nodes
              .filter(
                (n) =>
                  n.id !== node.id &&
                  (n.id + ' ' + label(n.stage)).toLowerCase().includes(depSearch.toLowerCase()),
              )
              .map((n) => (
                <label key={n.id} className="flex gap-2 rounded-lg border border-border p-2 text-xs">
                  <input
                    type="checkbox"
                    checked={node.dependsOn.includes(n.id)}
                    onChange={(e) => {
                      if (e.target.checked) link(n.id, node.id);
                      else update(node.id, { dependsOn: node.dependsOn.filter((d) => d !== n.id) });
                    }}
                  />
                  {n.id} · {label(n.stage)}
                </label>
              ))}
            <label className="block text-sm">
              Join policy
              <select
                className={field}
                value={node.join}
                onChange={(e) => update(node.id, { join: e.target.value as DagNode['join'] })}
              >
                <option value="ALL_SETTLED">All incoming branches settled</option>
                <option value="ALL_SUCCEEDED">All succeeded</option>
                {!(required.includes(node.stage) && node.id === node.stage) && (
                  <option value="ANY_SUCCEEDED">Any succeeded (after all settle)</option>
                )}
              </select>
            </label>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!node.dependsOn.length}
                checked={!!node.condition}
                onChange={(e) =>
                  update(node.id, {
                    condition: e.target.checked
                      ? { expression: leaf(node.dependsOn[0]!), onFalse: 'BLOCK' }
                      : undefined,
                  })
                }
              />
              Configure condition
            </label>
            {node.condition && (
              <>
                <ExpressionEditor
                  value={node.condition.expression}
                  sources={node.dependsOn}
                  onChange={(expression) =>
                    update(node.id, { condition: { ...node.condition!, expression } })
                  }
                />
                <label className="block text-sm">
                  False route
                  <select
                    className={field}
                    value={node.condition.onFalse}
                    onChange={(e) =>
                      update(node.id, {
                        condition: { ...node.condition!, onFalse: e.target.value as 'BLOCK' | 'SKIP' },
                      })
                    }
                  >
                    <option value="BLOCK">Block run</option>
                    {!(required.includes(node.stage) && node.id === node.stage) && (
                      <option value="SKIP">Skip this branch</option>
                    )}
                  </select>
                </label>
              </>
            )}
            {!native.includes(node.stage) && (
              <div className="space-y-2">
                <h5 className="font-medium text-sm">Typed input mappings</h5>
                {(node.mappings ?? []).map((m, i) => {
                  const change = (p: Partial<DagMapping>) =>
                    update(node.id, {
                      mappings: node.mappings!.map((v, j) => (j === i ? { ...v, ...p } : v)),
                    });
                  return (
                    <div key={i} className="space-y-1 rounded border border-border p-2">
                      <label className="block text-xs">
                        Source node
                        <select
                          className={field}
                          value={m.nodeId}
                          onChange={(e) => change({ nodeId: e.target.value })}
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
                          value={m.path}
                          onChange={(e) => change({ path: e.target.value })}
                        />
                      </label>
                      <label className="block text-xs">
                        Input name
                        <input
                          className={field}
                          value={m.name}
                          onChange={(e) => change({ name: e.target.value })}
                        />
                      </label>
                      <label className="block text-xs">
                        Typed target
                        <select
                          className={field}
                          value={m.target}
                          onChange={(e) => change({ target: e.target.value as DagMapping['target'] })}
                        >
                          <option value="context">Named context</option>
                          <option value="instructions">Instruction input data</option>
                          {node.stage === 'RESEARCH' && <option value="query">Research query</option>}
                        </select>
                      </label>
                      <label className="block text-xs">
                        Transformation
                        <select
                          className={field}
                          value={m.transform}
                          onChange={(e) => change({ transform: e.target.value as DagMapping['transform'] })}
                        >
                          {['NONE', 'TEXT', 'JSON'].map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs">
                        Default (optional)
                        <input
                          className={field}
                          value={scalarText(m.fallback)}
                          onChange={(e) =>
                            change({ fallback: e.target.value ? scalar(e.target.value) : undefined })
                          }
                        />
                      </label>
                      <label className="flex gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={m.required}
                          onChange={(e) => change({ required: e.target.checked })}
                        />
                        Required
                      </label>
                      <Button
                        size="sm"
                        onClick={() =>
                          update(node.id, { mappings: node.mappings!.filter((_, j) => j !== i) })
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
                    update(node.id, {
                      mappings: [
                        ...(node.mappings ?? []),
                        {
                          nodeId: node.dependsOn[0]!,
                          path: '',
                          name: 'input' + ((node.mappings?.length ?? 0) + 1),
                          target: 'context',
                          required: true,
                          transform: 'NONE',
                        },
                      ],
                    })
                  }
                >
                  Add mapping
                </Button>
              </div>
            )}
            <Button
              disabled={required.includes(node.stage) && node.id === node.stage}
              onClick={() => {
                onChange(
                  nodes
                    .filter((n) => n.id !== node.id)
                    .map((n) => ({ ...n, dependsOn: n.dependsOn.filter((d) => d !== node.id) })),
                );
                setSelected('');
              }}
            >
              Remove optional node
            </Button>
          </fieldset>
        )}
      </div>
    </section>
  );
}
