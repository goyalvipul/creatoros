'use client';

import { useState } from 'react';
import { LibraryImage } from './library-image';
import { Badge, Button } from '@/components/ui';
import { post, useApi } from '@/lib/api';
import type { ComposedWorkflow, ReusableRole } from './independent-agent-workflows';

type Obj = Record<string, unknown>;
type Brand = { id: string; name: string };
type Project = { id: string; title: string; brandId: string };
type SourceRun = { id: string; agentId: string; slot: string; state: string };
type TestConfig = {
  revision: number;
  input: Obj;
  subscriptionId: string;
  workflow?: { id: string; revision: number; nodeId: string; sourceRunId?: string; videoIndex?: number };
};
type TestRun = {
  id: string;
  agentId: string;
  name: string;
  revision: number;
  state: string;
  detail: string | null;
  progress: string | null;
  errorCode: string | null;
  result: unknown;
  input: unknown;
  creatorContext: unknown;
  testConfig: TestConfig | null;
  createdAt: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  claimedAt: string | null;
  completedAt: string | null;
  terminalAt: string | null;
};
type CreatorData = {
  creatorContext: Obj;
  assets: { fileId: string; description: string }[];
  observations: unknown[];
  accounts: { accountId: string; platform: string; handle: string }[];
  renders: { jobId: string; fileId: string; projectId: string; fileName: string }[];
};
type Preview = {
  input: Obj;
  agent: ReusableRole;
  creatorContext: Obj;
  assets: CreatorData['assets'];
  workflowContext: unknown;
  effectiveSourceTask?: unknown;
  warnings: string[];
  resultSchema: unknown;
  previewHash: string;
  reservation: { tasks: number; images: number; renders: number; credits: number };
};
const base = '/integrations/ai-gateway/agent-studio';
const field = 'block w-full min-w-0 rounded-lg border border-border bg-panel px-3 py-2 text-sm';
const panel = 'min-w-0 rounded-xl border border-border bg-panel p-4 space-y-3';
const native = ['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'];
const active = ['QUEUED', 'ADMITTED', 'DISPATCHED', 'DELIVERED', 'CLAIMED', 'RUNNING'];
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const pretty = (v: unknown) => JSON.stringify(v, null, 2) ?? '';
const title = (s: string) =>
  s
    .replaceAll('_', ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (x) => x.toUpperCase());
const keyOf = (r: ReusableRole) => r.id + ':' + r.revision;
const taskOf = (r: ReusableRole) => (r.stage === 'THUMBNAIL' ? 'IMAGE_GENERATION' : r.stage);
function statusTone(s: string) {
  return ['COMPLETED', 'PASS'].includes(s)
    ? 'ok'
    : ['FAILED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT', 'FAIL'].includes(s)
      ? 'bad'
      : 'warn';
}
function Status({ state }: { state: string }) {
  return <Badge tone={statusTone(state)}>{state}</Badge>;
}
function Raw({ value }: { value: unknown }) {
  return (
    <pre className="max-h-96 overflow-auto rounded-lg bg-panel2 p-3 whitespace-pre-wrap break-all text-xs">
      {pretty(value)}
    </pre>
  );
}
function Disclosure({ label, value }: { label: string; value: unknown }) {
  return (
    <details className="rounded-lg border border-border p-2">
      <summary className="cursor-pointer text-sm font-medium">{label}</summary>
      <div className="mt-2">
        <Readable value={value} />
      </div>
    </details>
  );
}
function Readable({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <p className="text-xs text-muted">Not supplied</p>;
  if (Array.isArray(value))
    return value.length ? (
      <div className="space-y-2">
        {value.map((v, i) => (
          <div key={i} className="rounded-lg border border-border p-3">
            <Readable value={v} />
          </div>
        ))}
      </div>
    ) : (
      <p className="text-xs text-muted">None</p>
    );
  if (typeof value === 'object')
    return (
      <div className="space-y-2">
        {Object.entries(obj(value)).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <p className="text-xs font-medium text-muted">{title(k)}</p>
            <Readable value={v} />
          </div>
        ))}
      </div>
    );
  return <p className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{String(value)}</p>;
}
function defaults(role: ReusableRole): Obj {
  const taskType = taskOf(role);
  const briefs: Record<string, string> = {
    CONTENT_STRATEGY:
      'Propose three original short-form concepts for the selected creator. Rank strongest first; explain the hook, payoff and feasible production brief. No external research.',
    SCRIPT_GENERATION:
      'Draft an original short-form script for the selected creator with a compelling opening and clear payoff. No external research.',
    RESEARCH:
      'Find relevant original-content opportunities from the authorized query and report actual evidence.',
    PRODUCTION_PLANNING:
      'Plan a feasible original video with consistent identity, scene continuity and exact requested timing.',
    IMAGE_GENERATION:
      'Generate a single production reference image using approved creator references and the test brief.',
    ASSET_PLANNING:
      'Plan scene assets for the supplied scene requirements; reuse only approved suitable assets.',
    IMAGE_REVIEW:
      'Review the selected approved image against the actual creator references and stated requirements.',
    VIDEO_REVIEW:
      'Review the exact indexed render using assigned frames. Report observed evidence and uncertainty.',
    SEO_GENERATION: 'Create original publishing drafts for the assigned accounts without publishing.',
    ANALYTICS_REVIEW: 'Analyze the supplied verified observations and propose evidence-backed learning.',
  };
  const base: Obj = { taskType, instructions: briefs[taskType] ?? '' };
  if (taskType === 'RESEARCH')
    Object.assign(base, { provider: 'VIDIQ', query: '', reservedCredits: 5, watch: false });
  if (taskType === 'PRODUCTION_PLANNING') Object.assign(base, { durationSec: 16, aspect: '9:16' });
  if (taskType === 'IMAGE_GENERATION') Object.assign(base, { aspect: '9:16', referenceFileIds: [] });
  if (taskType === 'IMAGE_REVIEW')
    Object.assign(base, {
      fileId: '',
      referenceFileIds: [],
      role: 'SCENE',
      requirements: '',
      requiredChecks: ['identity', 'anatomy', 'setting', 'artifacts'],
    });
  if (taskType === 'ASSET_PLANNING')
    Object.assign(base, { segmentCount: 1, maxAssets: 1, sceneRequirements: [''], candidates: [] });
  if (taskType === 'VIDEO_REVIEW')
    Object.assign(base, { jobId: '', fileId: '', referenceFileIds: [], frameSeconds: [0] });
  if (taskType === 'SEO_GENERATION') Object.assign(base, { jobId: '', fileId: '', accounts: [] });
  if (taskType === 'ANALYTICS_REVIEW') Object.assign(base, { days: 30, observations: [] });
  return base;
}
function JsonField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null),
    [error, setError] = useState('');
  return (
    <label className="block text-sm">
      {label}
      <textarea
        className={field}
        rows={3}
        value={draft ?? pretty(value)}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          try {
            onChange(JSON.parse(v));
            setError('');
          } catch {
            setError('Invalid JSON — correct before previewing.');
            onChange(v);
          }
        }}
        onBlur={() => {
          if (!error) setDraft(null);
        }}
      />
      {error && <span className="text-bad text-xs">{error}</span>}
    </label>
  );
}
function Result({ value }: { value: unknown }) {
  const r = obj(value),
    t = str(r.taskType);
  const concepts = array(r.concepts);
  if (t === 'CONTENT_STRATEGY')
    return (
      <div className="space-y-3">
        {concepts.map((v, i) => {
          const c = obj(v);
          return (
            <article key={i} className={panel}>
              <p className="text-xs text-muted">Concept {i + 1}</p>
              <h4 className="font-semibold text-lg break-words">{str(c.title)}</h4>
              <p className="text-sm whitespace-pre-wrap break-words">{str(c.rationale)}</p>
              <p className="text-xs font-medium text-muted">Production brief</p>
              <p className="text-sm whitespace-pre-wrap break-words">{str(c.brief)}</p>
            </article>
          );
        })}
        <Readable value={{ limitations: r.limitations }} />
      </div>
    );
  if (t === 'RESEARCH')
    return (
      <div className="space-y-3">
        {array(r.findings).map((v, i) => {
          const f = obj(v);
          const id = str(f.videoId);
          return (
            <article key={i} className={panel}>
              <h4 className="font-semibold">{str(f.title)}</h4>
              <p className="text-xs text-muted">
                {f.views == null ? 'Views unavailable' : Number(f.views).toLocaleString() + ' views'} ·{' '}
                {f.outlierScore == null ? 'Outlier score unavailable' : 'Outlier ' + str(f.outlierScore)}
              </p>
              <Readable value={f.finding} />
              {/^[A-Za-z0-9_-]{11}$/.test(id) && (
                <a
                  className="text-sm underline"
                  href={'https://www.youtube.com/watch?v=' + id}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open source video
                </a>
              )}
            </article>
          );
        })}
        <Disclosure label="Reference analysis" value={r.analysis} />
        <Disclosure label="Reported credit evidence" value={r.creditEvidence} />
        <Readable value={{ limitations: r.limitations }} />
      </div>
    );
  if (t === 'IMAGE_GENERATION')
    return (
      <div className="space-y-3">
        {typeof r.fileId === 'string' && /^[a-f0-9-]{36}$/i.test(r.fileId) && (
          <div className="rounded-lg border border-border p-2">
            <LibraryImage
              fileId={String(r.fileId)}
              alt="Generated test asset"
              className="mx-auto aspect-square max-h-96 max-w-96 rounded"
              contain
            />
            <a
              className="block text-sm underline break-all"
              href={'/api/v1/files/' + r.fileId + '/stream?download=1'}
            >
              Download indexed image
            </a>
          </div>
        )}
        <Readable value={r} />
      </div>
    );
  if (t === 'PRODUCTION_PLANNING')
    return (
      <div className="space-y-3">
        <h4 className="font-semibold text-lg">{str(r.title)}</h4>
        <Readable value={r.brief} />
        <div className="grid gap-2 sm:grid-cols-2">
          {array(r.segments).map((v, i) => (
            <div className={panel} key={i}>
              <p className="text-xs text-muted">
                Segment {i + 1} · {str(obj(v).durationSec)}s · {str(obj(v).continuity)}
              </p>
              <Readable value={obj(v).prompt} />
            </div>
          ))}
        </div>
        <Disclosure label="Image prompt" value={r.imagePrompt} />
        <Disclosure label="Master prompt" value={r.masterPrompt} />
      </div>
    );
  if (t === 'IMAGE_REVIEW' || t === 'VIDEO_REVIEW')
    return (
      <div className="space-y-2">
        {array(r.checks ?? obj(r.assessment).checks).map((v, i) => {
          const c = obj(v);
          return (
            <div key={i} className={panel}>
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{title(str(c.criterion))}</strong>
                <Status state={str(c.status)} />
              </div>
              <Readable value={c.evidence} />
              {c.seconds != null && <p className="text-xs text-muted">At {str(c.seconds)}s</p>}
              {Boolean(c.correction) && <Readable value={{ correction: c.correction }} />}
            </div>
          );
        })}
        <Readable
          value={
            t === 'IMAGE_REVIEW'
              ? { fileId: r.fileId, correction: r.correction }
              : { frameSeconds: r.frameSeconds }
          }
        />
      </div>
    );
  return <Readable value={r} />;
}
function elapsed(a: string | null, b: string | null) {
  if (!a || !b) return '—';
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
}
export function WorkflowPlayground({
  roles,
  brands,
  projects,
  subscriptions,
  exclusive,
  workflows,
  runs,
  initialRoleKey = '',
  initialNode,
}: {
  roles: ReusableRole[];
  brands: Brand[];
  projects: Project[];
  subscriptions: { id: string }[];
  exclusive: boolean;
  workflows: ComposedWorkflow[];
  runs: SourceRun[];
  initialRoleKey?: string;
  initialNode?: { workflowId: string; nodeId: string };
}) {
  const { data, error, mutate } = useApi<TestRun[]>(base + '/playground', {
    refreshInterval: 5000,
    refreshWhenHidden: false,
  });
  const initialWorkflow = workflows.find((w) => w.id === initialNode?.workflowId);
  const initialDagNode = initialWorkflow?.definition.config.dag?.find((n) => n.id === initialNode?.nodeId);
  const initialRole = roles.find(
    (r) => r.id === initialDagNode?.agentId && r.revision === initialDagNode?.revision,
  );
  const [roleKey, setRoleKey] = useState(initialRole ? keyOf(initialRole) : initialRoleKey),
    [brandId, setBrandId] = useState(initialWorkflow?.definition.config.brandId ?? ''),
    [projectId, setProjectId] = useState(''),
    [subscription, setSubscription] = useState('');
  const [workflowId, setWorkflowId] = useState(initialWorkflow?.id ?? ''),
    [nodeId, setNodeId] = useState(initialDagNode?.id ?? ''),
    [sourceRunId, setSourceRunId] = useState(''),
    [videoIndex, setVideoIndex] = useState(1);
  const [fixture, setFixture] = useState(() => {
      const role = initialRole ?? roles.find((r) => keyOf(r) === initialRoleKey);
      if (!role) return '{}';
      const f = defaults(role),
        c = initialWorkflow?.definition.config;
      if (c) {
        if ('aspect' in f) f.aspect = c.aspect;
        if ('durationSec' in f) f.durationSec = c.durationSec;
        if ('query' in f) {
          f.query = c.researchQuery ?? '';
          f.watch = !!c.vidiqWatch;
          f.reservedCredits = c.vidiqWatch ? 15 : 5;
        }
        if ('maxAssets' in f) f.maxAssets = c.maxSceneAssets ?? 1;
      }
      return pretty(f);
    }),
    [advanced, setAdvanced] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [paid, setPaid] = useState(false);
  const [preview, setPreview] = useState<(Preview & { requestKey: string }) | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [requestId, setRequestId] = useState<string | null>(null);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('ALL'),
    [selectedTest, setSelectedTest] = useState(''),
    [compare, setCompare] = useState(''),
    [tab, setTab] = useState('Output');
  const selected = roles.find((r) => keyOf(r) === roleKey),
    workflow = workflows.find((w) => w.id === workflowId),
    sub = subscription || (subscriptions.length === 1 ? subscriptions[0]!.id : '');
  const creator = useApi<CreatorData>(brandId ? base + '/playground/creator/' + brandId : null, {
    keepPreviousData: false,
  });
  const context = creator.data;
  const candidates = workflow
    ? [
        ...(workflow.definition.config.dag ?? []).map((n) => ({
          nodeId: n.id,
          agentId: n.agentId,
          revision: n.revision,
          stage: n.stage,
        })),
        ...workflow.definition.bindings.map((b) => ({
          nodeId: b.stage,
          agentId: b.agentId,
          revision: b.revision,
          stage: b.stage,
        })),
      ]
    : [];
  let input: Obj = {};
  let valid = true;
  try {
    const parsed: unknown = JSON.parse(fixture);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Object required');
    input = obj(parsed);
  } catch {
    valid = false;
  }
  const task = str(input.taskType),
    needsProject = !['CONTENT_STRATEGY', 'SCRIPT_GENERATION', 'RESEARCH', 'ANALYTICS_REVIEW'].includes(task);
  const refs = array(context?.creatorContext.referenceFileIds).filter(
    (v): v is string => typeof v === 'string',
  );
  function reset() {
    setPreview(null);
    setRequestId(null);
    setConfirmed(false);
    setPaid(false);
  }
  function edit(v: Obj) {
    setFixture(pretty(v));
    reset();
  }
  function setField(k: string, v: unknown) {
    edit({ ...input, [k]: v });
  }
  function chooseRole(r: ReusableRole | undefined) {
    setRoleKey(r ? keyOf(r) : '');
    edit(r ? defaults(r) : {});
  }
  function chooseWorkflow(id: string) {
    setWorkflowId(id);
    setNodeId('');
    setSourceRunId('');
    setProjectId('');
    setRoleKey('');
    edit({});
    const w = workflows.find((x) => x.id === id);
    if (w) setBrandId(w.definition.config.brandId);
  }
  function chooseNode(id: string) {
    setNodeId(id);
    const n = candidates.find((c) => c.nodeId === id);
    const r = roles.find((x) => x.id === n?.agentId && x.revision === n?.revision);
    chooseRole(r);
    if (r && workflow) {
      const f = defaults(r),
        c = workflow.definition.config;
      if ('aspect' in f) f.aspect = c.aspect;
      if ('durationSec' in f) f.durationSec = c.durationSec;
      if ('query' in f) {
        f.query = c.researchQuery ?? '';
        f.watch = !!c.vidiqWatch;
        f.reservedCredits = c.vidiqWatch ? 15 : 5;
      }
      if ('maxAssets' in f) f.maxAssets = c.maxSceneAssets ?? 1;
      edit(f);
    }
  }
  function payload() {
    if (!selected || !valid || !brandId) throw Error('Select an agent and creator, and provide valid input.');
    return {
      revision: selected.revision,
      input: { ...input, brandId, projectId: projectId || null },
      ...(workflow && nodeId
        ? {
            workflow: {
              id: workflow.id,
              revision: workflow.revision,
              nodeId,
              sourceRunId: sourceRunId || undefined,
              videoIndex,
            },
          }
        : {}),
    };
  }
  const ready =
    !!selected &&
    !!brandId &&
    valid &&
    !!str(input.instructions).trim() &&
    (!needsProject || !!projectId) &&
    (!workflow || !!nodeId);
  const requestKey = ready ? JSON.stringify({ agentId: selected?.id, ...payload() }) : '';
  const eligible =
    !!preview &&
    preview.requestKey === requestKey &&
    exclusive &&
    subscriptions.some((s) => s.id === sub) &&
    confirmed &&
    (task !== 'RESEARCH' || paid);
  const history = data ?? [],
    shown = history.filter(
      (t) =>
        (filter === 'ALL' || t.state === filter) &&
        [t.name, t.id, brands.find((b) => b.id === obj(t.input).brandId)?.name]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  const current = history.find((t) => t.id === selectedTest) ?? shown[0],
    other = history.find((t) => t.id === compare);
  const textField = (k: string, label: string) => (
    <label className="block text-sm">
      {label}
      <input className={field} value={str(input[k])} onChange={(e) => setField(k, e.target.value)} />
    </label>
  );
  const numberField = (k: string, label: string, min: number, max: number) => (
    <label className="block text-sm">
      {label}
      <input
        className={field}
        type="number"
        min={min}
        max={max}
        value={str(input[k])}
        onChange={(e) => setField(k, Number(e.target.value))}
      />
    </label>
  );
  const listField = (k: string, label: string) => (
    <JsonField key={roleKey + ':' + k} label={label} value={input[k]} onChange={(v) => setField(k, v)} />
  );
  function loadTest(t: TestRun) {
    const c = t.testConfig;
    if (!c) {
      setMessage(
        'This historical test has no original fixture snapshot. View or copy its resolved input in JSON instead.',
      );
      return;
    }
    setRoleKey(t.agentId + ':' + t.revision);
    setBrandId(str(c.input.brandId));
    setProjectId(str(c.input.projectId));
    setSubscription(c.subscriptionId);
    setWorkflowId(c.workflow?.id ?? '');
    setNodeId(c.workflow?.nodeId ?? '');
    setSourceRunId(c.workflow?.sourceRunId ?? '');
    setVideoIndex(c.workflow?.videoIndex ?? 1);
    const f = { ...c.input };
    delete f.brandId;
    delete f.projectId;
    edit(f);
    setMessage('Original test fixture loaded. Preview and authorize a new test.');
  }
  return (
    <section className="space-y-4 min-w-0">
      <header>
        <h2 className="text-lg font-semibold">Agent playground</h2>
        <p className="text-sm text-muted">
          Test a real pinned role without running a production workflow. No GPU rendering, finalization or
          publishing.
        </p>
      </header>
      {!exclusive && (
        <p className="text-sm text-bad">Connect exclusive hosted execution before launching live tests.</p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section className={panel}>
          <h3 className="font-semibold">Test setup</h3>
          <div className="flex flex-wrap gap-2">
            <Button variant={!workflowId ? 'primary' : 'secondary'} onClick={() => chooseWorkflow('')}>
              Independent test
            </Button>
            <Button
              variant={workflowId ? 'primary' : 'secondary'}
              disabled={!workflows.length}
              onClick={() => chooseWorkflow(workflows[0]?.id ?? '')}
            >
              Workflow context
            </Button>
          </div>
          {workflowId && (
            <>
              <label className="block text-sm">
                Workflow
                <select className={field} value={workflowId} onChange={(e) => chooseWorkflow(e.target.value)}>
                  {workflows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · v{w.revision}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Workflow node
                <select className={field} value={nodeId} onChange={(e) => chooseNode(e.target.value)}>
                  <option value="">Choose pinned node</option>
                  {candidates
                    .filter((n) => !native.includes(n.stage))
                    .map((n) => (
                      <option key={n.nodeId} value={n.nodeId}>
                        {n.nodeId} · {title(n.stage)}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-sm">
                Saved upstream run (optional)
                <select
                  className={field}
                  value={sourceRunId}
                  onChange={(e) => {
                    setSourceRunId(e.target.value);
                    reset();
                  }}
                >
                  <option value="">No saved upstream outputs</option>
                  {runs
                    .filter((r) => r.agentId === workflow?.executorId)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.slot} · {r.state}
                      </option>
                    ))}
                </select>
              </label>
              {sourceRunId && (
                <label className="block text-sm">
                  Video index
                  <input
                    className={field}
                    type="number"
                    min={1}
                    max={100}
                    value={videoIndex}
                    onChange={(e) => {
                      setVideoIndex(Number(e.target.value));
                      reset();
                    }}
                  />
                </label>
              )}
            </>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              Agent revision
              <select
                className={field}
                disabled={!!workflowId}
                value={roleKey}
                onChange={(e) => chooseRole(roles.find((r) => keyOf(r) === e.target.value))}
              >
                <option value="">Choose hosted role</option>
                {roles
                  .filter((r) => !native.includes(r.stage))
                  .map((r) => (
                    <option key={keyOf(r)} value={keyOf(r)}>
                      {r.name} · v{r.revision}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-sm">
              Creator
              <select
                className={field}
                disabled={!!workflowId}
                value={brandId}
                onChange={(e) => {
                  setBrandId(e.target.value);
                  setProjectId('');
                  reset();
                }}
              >
                <option value="">Choose creator</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Draft fixture project
              <select
                className={field}
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  reset();
                }}
              >
                <option value="">No project (text-only task)</option>
                {projects
                  .filter((p) => p.brandId === brandId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-sm">
              ChatGPT subscription
              <select
                className={field}
                value={sub}
                onChange={(e) => {
                  setSubscription(e.target.value);
                  reset();
                }}
              >
                <option value="">Choose subscription</option>
                {subscriptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    ChatGPT · {s.id.slice(0, 12)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {selected && (
            <>
              <label className="block text-sm">
                Test-specific brief
                <textarea
                  className={field}
                  rows={4}
                  value={str(input.instructions)}
                  onChange={(e) => setField('instructions', e.target.value)}
                />
              </label>
              {needsProject && !projectId && (
                <p className="text-xs text-bad">Choose a creator-owned draft test project for this task.</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {'aspect' in input && (
                  <label className="block text-sm">
                    Aspect ratio
                    <select
                      className={field}
                      value={str(input.aspect)}
                      onChange={(e) => setField('aspect', e.target.value)}
                    >
                      {['9:16', '16:9', '1:1', '4:5', '3:2', '2:3'].map((a) => (
                        <option key={a}>{a}</option>
                      ))}
                    </select>
                  </label>
                )}
                {'durationSec' in input && numberField('durationSec', 'Duration (seconds)', 3, 30)}
                {task === 'RESEARCH' && (
                  <>
                    {textField('query', 'Research query')}
                    <label className="block text-sm">
                      <input
                        type="checkbox"
                        checked={input.watch === true}
                        onChange={(e) =>
                          edit({
                            ...input,
                            watch: e.target.checked,
                            reservedCredits: e.target.checked ? 15 : 5,
                          })
                        }
                      />{' '}
                      Analyze one Short (15 credits total; otherwise 5)
                    </label>
                  </>
                )}
                {task === 'ASSET_PLANNING' && (
                  <>
                    {numberField('segmentCount', 'Scene count', 1, 8)}
                    {numberField('maxAssets', 'Maximum assets', 1, 3)}
                  </>
                )}
                {task === 'IMAGE_REVIEW' && (
                  <>
                    <label className="block text-sm">
                      Approved candidate
                      <select
                        className={field}
                        value={str(input.fileId)}
                        onChange={(e) => setField('fileId', e.target.value)}
                      >
                        <option value="">Choose image</option>
                        {context?.assets.map((a) => (
                          <option key={a.fileId} value={a.fileId}>
                            {a.description || a.fileId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm">
                      Asset role
                      <select
                        className={field}
                        value={str(input.role)}
                        onChange={(e) => setField('role', e.target.value)}
                      >
                        {['SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT'].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    {textField('requirements', 'Visual requirements')}
                    {listField('requiredChecks', 'Required quality checks')}
                  </>
                )}
                {['VIDEO_REVIEW', 'SEO_GENERATION'].includes(task) && (
                  <>
                    <label className="block text-sm">
                      Verified render
                      <select
                        className={field}
                        value={str(input.jobId) + ':' + str(input.fileId)}
                        onChange={(e) => {
                          const r = context?.renders.find((x) => x.jobId + ':' + x.fileId === e.target.value);
                          if (r) edit({ ...input, jobId: r.jobId, fileId: r.fileId });
                          else edit({ ...input, jobId: '', fileId: '' });
                        }}
                      >
                        <option value="">Choose an indexed render</option>
                        {context?.renders
                          .filter((r) => r.projectId === projectId)
                          .map((r) => (
                            <option key={r.jobId + ':' + r.fileId} value={r.jobId + ':' + r.fileId}>
                              {r.fileName}
                            </option>
                          ))}
                      </select>
                    </label>
                    {advanced && textField('jobId', 'Verified render job ID')}
                    {advanced && textField('fileId', 'Indexed video file ID')}
                  </>
                )}
              </div>
              {'referenceFileIds' in input && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={!refs.length}
                      onClick={() => setField('referenceFileIds', refs)}
                    >
                      Load canonical references ({refs.length})
                    </Button>
                    <span className="text-xs text-muted">Keep canonical references first.</span>
                  </div>
                  <div className="space-y-1 max-h-44 overflow-y-auto">
                    {[...new Set([...refs, ...(context?.assets.map((a) => a.fileId) ?? [])])]
                      .filter((id) => id !== input.fileId)
                      .map((id) => (
                        <label key={id} className="flex gap-2 text-xs break-all">
                          <input
                            type="checkbox"
                            checked={array(input.referenceFileIds).includes(id)}
                            onChange={(e) =>
                              setField(
                                'referenceFileIds',
                                e.target.checked
                                  ? [...new Set([...refs, ...array(input.referenceFileIds), id])]
                                  : array(input.referenceFileIds).filter((v) => v !== id),
                              )
                            }
                          />
                          {context?.assets.find((a) => a.fileId === id)?.description ??
                            (refs.includes(id) ? 'Canonical reference ' + (refs.indexOf(id) + 1) : id)}
                        </label>
                      ))}
                  </div>
                  {advanced && listField('referenceFileIds', 'Reference file IDs')}
                </>
              )}
              {task === 'ASSET_PLANNING' && (
                <>
                  {listField('sceneRequirements', 'Ordered scene requirements')}
                  <Button size="sm" onClick={() => setField('candidates', context?.assets ?? [])}>
                    Load approved asset candidates
                  </Button>
                  {listField('candidates', 'Asset candidates')}
                </>
              )}
              {task === 'VIDEO_REVIEW' && listField('frameSeconds', 'Assigned frame timestamps (seconds)')}
              {task === 'SEO_GENERATION' && (
                <>
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Publishing accounts (drafts only)</p>
                    {context?.accounts.map((a) => (
                      <label key={a.accountId} className="flex gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={array(input.accounts).some((v) => obj(v).accountId === a.accountId)}
                          onChange={(e) =>
                            setField(
                              'accounts',
                              e.target.checked
                                ? [...array(input.accounts), { accountId: a.accountId, platform: a.platform }]
                                : array(input.accounts).filter((v) => obj(v).accountId !== a.accountId),
                            )
                          }
                        />
                        {a.platform} · {a.handle}
                      </label>
                    ))}
                  </div>
                  {advanced && listField('accounts', 'Assigned accounts (accountId, platform)')}
                </>
              )}
              {task === 'ANALYTICS_REVIEW' && (
                <>
                  {numberField('days', 'Observation period (days)', 7, 90)}
                  <Button
                    size="sm"
                    disabled={!context?.observations.length}
                    onClick={() => edit({ ...input, days: 30, observations: context?.observations ?? [] })}
                  >
                    Load verified 30-day observations
                  </Button>
                  {listField('observations', 'Verified observations')}
                </>
              )}
            </>
          )}
          <button
            className="text-sm underline"
            onClick={() => setAdvanced(!advanced)}
            aria-expanded={advanced}
          >
            Advanced typed input JSON
          </button>
          {advanced && (
            <textarea
              aria-label="Typed input fixture"
              className={field + ' font-mono'}
              rows={8}
              value={fixture}
              onChange={(e) => {
                setFixture(e.target.value);
                reset();
              }}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              busy={busy}
              disabled={!ready}
              onClick={async () => {
                setBusy(true);
                setPreview(null);
                setMessage('');
                try {
                  const result = await post<Preview>(
                    base + '/playground/' + selected!.id + '/preview',
                    payload(),
                  );
                  setPreview({ ...result, requestKey });
                } catch (e) {
                  setMessage(e instanceof Error ? e.message : 'Preview failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Preview resolved input
            </Button>
          </div>
        </section>
        <section className={panel}>
          <h3 className="font-semibold">Resolved execution context</h3>
          <p className="text-xs text-muted">
            Saved configuration is read-only. Preview validates the typed input without calling ChatGPT.
          </p>
          <Disclosure label="Actual agent instructions" value={selected?.instructions} />
          {creator.error && (
            <p role="alert" className="text-sm text-bad">
              Creator context unavailable: {creator.error.message}
            </p>
          )}
          <Disclosure label="Creator profile and approved memory" value={context?.creatorContext} />
          <Disclosure
            label={'Approved assets (' + (context?.assets.length ?? 0) + ')'}
            value={context?.assets}
          />
          {workflow && (
            <Disclosure
              label="Selected workflow configuration"
              value={{
                instructions: workflow.definition.config.instructions,
                sharedSkills: workflow.definition.config.sharedSkills,
                inlineSkills: workflow.definition.config.skills,
                memory: workflow.definition.config.memory,
                durationSec: workflow.definition.config.durationSec,
                aspect: workflow.definition.config.aspect,
              }}
            />
          )}
          {preview && preview.requestKey === requestKey ? (
            <>
              <div className="rounded-lg bg-panel2 p-3 text-sm">
                Validated reservation: {preview.reservation.tasks} MCP task · {preview.reservation.images}{' '}
                images · 0 GPU jobs · {preview.reservation.credits} vidIQ credits
              </div>
              {preview.warnings.map((w) => (
                <p key={w} className="text-xs text-muted">
                  {w}
                </p>
              ))}
              <Disclosure
                label="Resolved workflow, skills, memory and upstream data"
                value={preview.workflowContext}
              />
              <Disclosure label="Effective task instructions — test fixture" value={preview.input} />
              <div className="space-y-2 rounded-lg border border-border p-3">
                <strong className="text-sm">Resolved creator profile</strong>
                <p className="text-xs text-muted">
                  Identity source: {str(preview.creatorContext.identitySourceName) || 'Independent creator'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {array(preview.input.referenceFileIds)
                    .filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id))
                    .map((id) => (
                      <LibraryImage
                        key={id}
                        fileId={id}
                        alt="Assigned test reference"
                        className="size-16 rounded-lg"
                        compact
                      />
                    ))}
                </div>
                <p className="text-xs text-muted">
                  Voice:{' '}
                  {str(obj(obj(preview.workflowContext).voice).profileId) ||
                    str(obj(obj(preview.creatorContext.productionDefaults).voiceStudio).profileId) ||
                    'Not configured'}
                </p>
                <p className="text-xs text-muted">
                  References shown here are the resolved fixture input. Native GPU/audio execution is not
                  started by Playground preview.
                </p>
              </div>
              <Disclosure label="Effective creator context — test fixture" value={preview.creatorContext} />
              {preview.effectiveSourceTask != null && (
                <Disclosure
                  label="Actual assigned production task — saved source run"
                  value={preview.effectiveSourceTask}
                />
              )}
              <details>
                <summary className="cursor-pointer text-sm">Expected output schema (JSON)</summary>
                <Raw value={preview.resultSchema} />
              </details>
            </>
          ) : (
            <p className="text-xs text-muted">Preview to see the complete execution input and reservation.</p>
          )}
          {task === 'RESEARCH' && (
            <label className="flex gap-2 text-sm">
              <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
              Authorize the displayed vidIQ credit reservation.
            </label>
          )}
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Authorize actual provider execution within the existing budgets.
          </label>
          <Button
            className="w-full"
            variant="primary"
            busy={busy}
            disabled={!eligible}
            onClick={async () => {
              if (!selected) return;
              setBusy(true);
              setMessage('');
              const id = requestId ?? crypto.randomUUID();
              setRequestId(id);
              try {
                await post(base + '/playground/' + selected.id, {
                  ...payload(),
                  subscriptionId: sub,
                  requestId: id,
                  confirmLive: true,
                  previewHash: preview?.previewHash,
                  acceptResearch: paid,
                });
                setConfirmed(false);
                setPaid(false);
                setRequestId(null);
                setSelectedTest(id);
                setTab('Output');
                await mutate();
                setMessage('Test queued. Inspect the selected result below.');
              } catch (e) {
                setMessage(e instanceof Error ? e.message : 'Test admission failed.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Run live test
          </Button>
        </section>
      </div>
      {message && (
        <p role="status" className="text-sm break-words">
          {message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Test history & results</h3>
        <Button size="sm" onClick={() => void mutate()}>
          Refresh
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          Could not refresh test history: {error.message}. Displayed results may be stale.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(200px,1fr)_minmax(0,2.6fr)]">
        <aside className={panel}>
          <label className="block text-sm">
            Search tests
            <input
              className={field}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelectedTest('');
              }}
              placeholder="Agent, creator or request"
            />
          </label>
          <label className="block text-sm">
            Filter status
            <select
              className={field}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setSelectedTest('');
              }}
            >
              {['ALL', ...new Set(history.map((t) => t.state))].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <div className="max-h-[65vh] overflow-y-auto space-y-2">
            {shown.map((t) => (
              <button
                key={t.id}
                className={
                  'block w-full rounded-lg border p-3 text-left min-w-0 ' +
                  (current?.id === t.id ? 'border-accent bg-panel2' : 'border-border')
                }
                aria-pressed={current?.id === t.id}
                onClick={() => {
                  setSelectedTest(t.id);
                  setTab('Output');
                  setCompare('');
                }}
              >
                <div className="flex flex-wrap justify-between gap-1">
                  <strong className="text-sm break-words">
                    {t.name} · v{t.revision}
                  </strong>
                  <Status state={t.state} />
                </div>
                <p className="text-xs text-muted">
                  {brands.find((b) => b.id === obj(t.input).brandId)?.name ?? 'Creator'} ·{' '}
                  {new Date(t.createdAt).toLocaleString()}
                </p>
              </button>
            ))}
            {!shown.length && <p className="text-sm text-muted">No matching tests.</p>}
          </div>
        </aside>
        <section className={panel}>
          {current ? (
            <>
              <div className="flex flex-wrap justify-between items-start gap-2">
                <div>
                  <h4 className="font-semibold">
                    {current.name} · v{current.revision}
                  </h4>
                  <p className="text-xs break-all text-muted">Request: {current.id}</p>
                </div>
                <Status state={current.state} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-panel2 p-3">
                  <strong>{elapsed(current.createdAt, current.terminalAt ?? current.completedAt)}</strong>
                  <p className="text-xs text-muted">Total duration</p>
                </div>
                <div className="rounded-lg bg-panel2 p-3">
                  <strong>{elapsed(current.claimedAt, current.terminalAt ?? current.completedAt)}</strong>
                  <p className="text-xs text-muted">Claim to terminal</p>
                </div>
              </div>
              <p className="text-xs text-muted">
                MCP task:{' '}
                {current.claimedAt
                  ? 'Claim recorded'
                  : current.dispatchedAt
                    ? 'Dispatch recorded'
                    : 'Not dispatched'}{' '}
                · GPU jobs: 0 ·{' '}
                {obj(current.result).taskType === 'IMAGE_GENERATION'
                  ? '1 indexed image'
                  : 'No verified generated image'}{' '}
                · vidIQ:{' '}
                {obj(current.result).taskType === 'RESEARCH'
                  ? array(obj(obj(current.result).creditEvidence).charges).reduce<number>(
                      (n, c) => n + Number(obj(c).credits ?? 0),
                      0,
                    ) + ' reported credits'
                  : obj(current.input).taskType === 'RESEARCH'
                    ? 'consumption unverified'
                    : 'not requested'}
              </p>
              {current.errorCode && (
                <p className="text-sm font-medium text-bad">Error code: {current.errorCode}</p>
              )}
              {(current.detail || current.progress) && (
                <p className="text-sm break-words">{current.detail ?? current.progress}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {active.includes(current.state) && (
                  <Button
                    size="sm"
                    variant="danger"
                    busy={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await post(base + '/playground/' + current.id + '/cancel', {});
                        await mutate();
                      } catch (e) {
                        setMessage(e instanceof Error ? e.message : 'Cancellation failed.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Cancel test
                  </Button>
                )}
                <Button size="sm" disabled={!current.testConfig} onClick={() => loadTest(current)}>
                  Reuse test inputs
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setTab('JSON');
                  }}
                >
                  Raw JSON
                </Button>
              </div>
              <nav
                aria-label="Test result views"
                className="flex flex-wrap gap-1 border-b border-border pb-2"
              >
                {['Output', 'Timeline', 'Input', 'JSON', 'Compare'].map((v) => (
                  <Button
                    key={v}
                    size="sm"
                    variant={tab === v ? 'primary' : 'ghost'}
                    onClick={() => setTab(v)}
                  >
                    {v}
                  </Button>
                ))}
              </nav>
              {tab === 'Output' &&
                (current.result != null ? (
                  <Result value={current.result} />
                ) : (
                  <p className="text-sm text-muted">
                    No saved output.{' '}
                    {active.includes(current.state)
                      ? 'Execution is not terminal yet.'
                      : 'Inspect the failure details above.'}
                  </p>
                ))}
              {tab === 'Timeline' && (
                <ol className="space-y-2">
                  {(
                    [
                      ['Queued', current.createdAt],
                      ['Dispatched', current.dispatchedAt],
                      ['Delivered', current.deliveredAt],
                      ['Claimed', current.claimedAt],
                      ['Completed', current.completedAt],
                      ['Terminal', current.terminalAt],
                    ] as const
                  ).map(([label, date]) => (
                    <li
                      key={label}
                      className="flex flex-wrap justify-between gap-2 border-b border-border py-2 text-sm"
                    >
                      <span>
                        {date ? '✓ ' : '○ '}
                        {label}
                      </span>
                      <span className="text-muted">
                        {date ? new Date(date).toLocaleString() : 'Not recorded'}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {tab === 'Input' && (
                <>
                  <Disclosure label="Resolved input" value={current.input} />
                  <Disclosure label="Assigned creator context" value={current.creatorContext} />
                  <Disclosure label="Original fixture" value={current.testConfig?.input} />
                </>
              )}
              {tab === 'JSON' && (
                <>
                  <details open>
                    <summary className="cursor-pointer text-sm">Actual result JSON</summary>
                    <Raw value={current.result} />
                  </details>
                  <details>
                    <summary className="cursor-pointer text-sm">Resolved input JSON</summary>
                    <Raw value={current.input} />
                  </details>
                  <details>
                    <summary className="cursor-pointer text-sm">Creator context JSON</summary>
                    <Raw value={current.creatorContext} />
                  </details>
                </>
              )}
              {tab === 'Compare' && (
                <>
                  <label className="block text-sm">
                    Compare with test
                    <select className={field} value={compare} onChange={(e) => setCompare(e.target.value)}>
                      <option value="">Choose another result</option>
                      {history
                        .filter((t) => t.id !== current.id && t.agentId === current.agentId)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            v{t.revision} · {t.state} · {new Date(t.createdAt).toLocaleString()}
                          </option>
                        ))}
                    </select>
                  </label>
                  {other && (
                    <div className="grid gap-2 xl:grid-cols-2">
                      {[current, other].map((t) => (
                        <div key={t.id} className="min-w-0 space-y-2">
                          <p className="text-xs text-muted">
                            v{t.revision} · {t.state} · {elapsed(t.createdAt, t.terminalAt)}
                          </p>
                          <Result value={t.result} />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">Select a test to inspect its results.</p>
          )}
        </section>
      </div>
    </section>
  );
}
