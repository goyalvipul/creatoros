'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bot,
  Play,
  Plus,
  Workflow,
  History,
  Settings2,
  BookOpen,
  Brain,
  Images,
  ChartNoAxesCombined,
  LayoutDashboard,
  ChevronRight,
  Copy,
  Plug,
  Upload,
  Download,
} from 'lucide-react';
import { AgentTasksCard } from '@/components/agent-tasks-card';
import { ImageThumb, VideoThumb } from '@/components/video-thumb';
import { AgentAnalytics } from '@/components/agent-analytics';
import { AgentAudioPicker } from '@/components/agent-audio-picker';
import { Badge, Button } from '@/components/ui';
import { ApiError, post, useApi } from '@/lib/api';
import { AgentAssetCatalogue } from '@/components/agent-asset-catalogue';
import {
  IndependentWorkflows,
  ReusableAgentLibrary,
  type ComposedWorkflow,
  type ReusableRole,
} from '@/components/independent-agent-workflows';
import {
  AgentKnowledge,
  AgentContextFields,
  type SkillVersion,
  type SkillRef,
} from '@/components/agent-knowledge';
import type { DagNode } from '@/components/workflow-dag-builder';
import { WorkflowExecutionQueue, WorkflowPlayground } from '@/components/workflow-execution-panels';
import { AgentWorkflowBuilder, defaultStages, type WorkflowNode } from '@/components/agent-workflow-builder';
const path = '/integrations/ai-gateway/agent-studio';
export type Config = {
  name: string;
  brandId: string;
  subscriptionId: string;
  workflow: 'STRATEGY' | 'SCRIPT' | 'IMAGE' | 'H3_SHORT' | 'LTX_SHORT' | 'ANALYTICS';
  schedule: {
    kind: 'MANUAL' | 'DAILY' | 'WEEKLY' | 'ON_RUN_COMPLETED' | 'ON_RUN_BLOCKED';
    time: string;
    weekdays?: number[];
    sourceAgentId?: string;
  };
  graph?: WorkflowNode[];
  dag?: DagNode[];
  workerMode?: 'PINNED' | 'AUTO';
  identityPolicy?: 'AUTO' | 'PRESERVE' | 'GENERATE' | 'FACELESS';
  inheritCreatorVoice?: boolean;
  creatorStyleFileIds?: string[];
  assetMode?: 'AUTO' | 'GENERATE_NEW' | 'LIBRARY_ONLY';
  referenceFromResearch?: { startSec: number; rightsConfirmed: true };
  parallelCreative?: boolean;
  skipOptionalAnalytics?: boolean;
  imageReviewInstructions?: string;
  referenceAudio?: { videoFileId: string; startSec: number; rightsConfirmed: true };
  h3Audio?: { audioFileId: string; audioStartSec: number; rightsConfirmed: true };
  ttsAudio?:
    | { provider?: 'QWEN'; voice: 'MehakNatural.wav'; rightsConfirmed: true }
    | {
        provider: 'VOICESTUDIO';
        workerId: string;
        workerMode?: 'AUTO' | 'PINNED';
        profileId: string;
        profileRevision: string;
        creatorId: string;
        speed: number;
        rightsConfirmed: true;
      };
  sharedSkills?: SkillRef[];
  learningIds?: string[];
  analyticsDays?: number;
  instructions: string;
  skills: { name: string; instructions: string }[];
  memory: { key: string; value: string }[];
  projectId: string | null;
  workerId: string | null;
  aspect: '9:16' | '16:9' | '1:1';
  durationSec: number;
  durationMode?: 'FIXED' | 'NARRATION';
  h3SegmentSeconds?: number;
  videosPerRun?: number;
  research: 'NONE' | 'VIDIQ' | 'BACKLOG';
  researchQuery?: string;
  vidiqWatch?: boolean;
  acceptHostCreditRisk?: boolean;
  dailyTasks: number;
  dailyImages: number;
  vidiqCredits: number;
  maxRegenerations?: number;
  assetQuality?: boolean;
  maxSceneAssets?: number;
  imageCorrections?: number;
  retrySlots?: number;
  ltx?: { audioFileId?: string; audioStartSec: number; loraName: string; loraStrength: number };
};
type Agent = {
  id: string;
  name: string;
  enabled: boolean;
  revision: number;
  config: Config;
  lastError?: string | null;
};
type Run = {
  id: string;
  agentId: string;
  slot: string;
  revision: number;
  state: string;
  stage: number;
  detail: string | null;
  projectId: string | null;
  triggerRunId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  jobId: string | null;
  fileId: string | null;
};
type Board = {
  nodeRuns: {
    runId: string;
    videoIndex: number;
    nodeId: string;
    capability: string;
    state: string;
    detail: string | null;
  }[];
  nativeRuns: {
    id: string;
    runId: string;
    nodeId: string;
    kind: string;
    state: string;
    detail: string | null;
  }[];
  runGpuJobs: {
    id: string;
    runId: string;
    provider: string;
    status: string;
    error: string | null;
    startingImageFileId?: string | null;
    voiceProfileId?: string | null;
  }[];
  exclusive: boolean;
  parallelReads: boolean;
  skills: SkillVersion[];
  reusableAgents: ReusableRole[];
  composedWorkflows: ComposedWorkflow[];
  agents: Agent[];
  runs: Run[];
  usage: { agentId: string; tasks: number; images: number; vidiqReserved: number }[];
  tasks: {
    id: string;
    runId: string;
    stageKey: string;
    state: string;
    progress: string | null;
    errorCode: string | null;
    result: unknown;
  }[];
  events: { id: string; runId: string; state: string; stage: number; detail: string; createdAt: string }[];
  brands: { id: string; name: string; referenceFileId: string | null; referenceFileIds: string[] }[];
  readyProjects: { id: string; title: string; brandId: string }[];
  capacity: { tasks: number; images: number; renders: number; credits: number };
  projects: { id: string; title: string; brandId: string }[];
  workers: { id: string; name: string }[];
  subscriptions: { id: string; expiresAt: string }[];
  budgetHeadroom: { tasks: number; images: number; renders: number; credits: number };
  reservations: {
    runId: string;
    tasksLeft: number;
    imagesLeft: number;
    rendersLeft: number;
    creditsLeft: number;
    localDay: string;
  }[];
  capabilityEvidence: {
    subscriptionId: string;
    capability: string;
    status: string;
    fresh: boolean;
    observedAt: string;
  }[];
};
const blank: Config = {
  name: '',
  brandId: '',
  subscriptionId: '',
  workflow: 'SCRIPT',
  schedule: { kind: 'MANUAL', time: '01:00' },
  instructions: '',
  skills: [],
  memory: [],
  projectId: null,
  workerId: null,
  aspect: '9:16',
  durationSec: 12,
  videosPerRun: 1,
  research: 'NONE',
  dailyTasks: 6,
  dailyImages: 2,
  vidiqCredits: 0,
  maxRegenerations: 0,
  assetQuality: false,
  maxSceneAssets: 1,
  imageCorrections: 1,
  retrySlots: 0,
};
function downloadAgentJson(value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'kemokem-agent.json';
  link.click();
  URL.revokeObjectURL(url);
}

const field = 'mt-1 block min-h-10 w-full rounded-lg border border-border bg-panel px-3 py-2 text-sm';
const tabs = [
  ['Overview', LayoutDashboard],
  ['Agents', Bot],
  ['Workflows', Workflow],
  ['Skills', BookOpen],
  ['Memory', Brain],
  ['Assets', Images],
  ['Runs', History],
  ['Queue', Workflow],
  ['Playground', Bot],
  ['Analytics', ChartNoAxesCombined],
  ['Settings', Settings2],
] as const;
type Tab = (typeof tabs)[number][0];
const wizardSteps = ['Creator', 'Objective', 'Workflow', 'Knowledge', 'Execution', 'Review'] as const;
const workflowNames: Record<Config['workflow'], string> = {
  STRATEGY: 'Content strategy',
  SCRIPT: 'Strategy & script',
  IMAGE: 'Image production',
  H3_SHORT: 'H3 Shorts',
  LTX_SHORT: 'LTX Music Shorts',
  ANALYTICS: 'Channel analytics',
};
function scheduleLabel(c: Config) {
  const v = c.schedule;
  if (v.kind === 'DAILY') return 'Daily · ' + v.time;
  if (v.kind === 'WEEKLY')
    return (
      (v.weekdays ?? []).map((d) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d - 1]).join(', ') +
      ' · ' +
      v.time
    );
  if (v.kind === 'ON_RUN_COMPLETED') return 'After source completes';
  if (v.kind === 'ON_RUN_BLOCKED') return 'After source is blocked';
  return 'Manual';
}
function nextSchedule(a: Agent, runs: Run[]) {
  if (!a.enabled) return 'Disabled';
  const s = a.config.schedule;
  if (s.kind === 'MANUAL') return 'On demand';
  if (s.kind.startsWith('ON_')) return 'Waiting for source event';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Vancouver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  const today = get('year') + '-' + get('month') + '-' + get('day');
  const base = new Date(today + 'T00:00:00Z');
  for (let i = 0; i < 8; i++) {
    const d = new Date(base.getTime() + i * 86400000);
    const slot = d.toISOString().slice(0, 10);
    if (s.kind === 'WEEKLY' && !s.weekdays?.includes(d.getUTCDay() || 7)) continue;
    if (runs.some((r) => r.agentId === a.id && r.slot === slot)) continue;
    return (i === 0 ? 'Today' : slot) + ' · ' + s.time;
  }
  return 'Awaiting scheduler';
}
const pretty = (v: string) =>
  v
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-border py-12 px-5 text-center">
      <Bot className="mx-auto mb-3 size-8 text-muted" />
      <h3 className="font-semibold">{title}</h3>
      <p className="mx-auto mt-1 max-w-lg text-sm text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function AgentStudioCard() {
  const { data, error, mutate } = useApi<Board>(path, { refreshInterval: 5000 });
  const [config, setConfig] = useState<Config>(blank);
  const importInput = useRef<HTMLInputElement>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('Overview');
  const [showLegacy, setShowLegacy] = useState(false);
  const [playgroundRole, setPlaygroundRole] = useState('');
  const [playgroundNode, setPlaygroundNode] = useState<{ workflowId: string; nodeId: string } | undefined>();
  const [workflowFromRole, setWorkflowFromRole] = useState('');
  const [step, setStep] = useState(0);
  const [filter, setFilter] = useState('');
  const [selectedRun, setSelectedRun] = useState('');
  const [selectedWorkflow, setSelectedWorkflow] = useState('');
  const [notice, setNotice] = useState('');
  const [diagnostics, setDiagnostics] = useState(false);
  const { data: loraFiles, error: loraError } = useApi<{ loras: string[] }>(
    open && config.workflow === 'LTX_SHORT' && config.workerId
      ? '/comfy/workers/' + config.workerId + '/loras'
      : null,
    { keepPreviousData: false },
  );
  const video = ['H3_SHORT', 'LTX_SHORT'].includes(config.workflow);
  const count = video ? (config.videosPerRun ?? 1) : 1;
  const imageAttempts = config.assetQuality
    ? (config.maxSceneAssets ?? 1) * (1 + (config.imageCorrections ?? 1))
    : 1;
  const baseTasks = video
    ? (config.assetQuality ? 5 + 2 * imageAttempts : 5) + (config.maxRegenerations ?? 0)
    : config.workflow === 'SCRIPT'
      ? 2
      : 1;
  const required = defaultStages(
    config.workflow,
    config.research,
    config.assetQuality ?? false,
    !!(config.h3Audio || config.referenceAudio),
  );
  const extra = config.graph?.filter((n) => !required.includes(n.stage)).length ?? 0;
  const neededTasks =
    count *
      (baseTasks +
        extra +
        (config.research === 'VIDIQ' ? 1 : 0) +
        (config.ttsAudio || config.research === 'BACKLOG' ? 2 : 0)) +
    (config.retrySlots ?? 0);
  const baseImages = video ? imageAttempts + 1 : config.workflow === 'IMAGE' ? 1 : 0;
  const neededImages = count * baseImages + (baseImages ? (config.retrySlots ?? 0) : 0);
  const neededCredits = config.research === 'VIDIQ' ? count * (config.vidiqWatch ? 15 : 5) : 0;
  function patch<K extends keyof Config>(key: K, value: Config[K]) {
    setConfig((old) => ({
      ...old,
      [key]: value,
      ...(['research', 'assetQuality'].includes(key) ? { graph: undefined } : {}),
    }));
  }
  const perform = async (suffix: string, body: unknown = {}) => {
    setBusy(true);
    setFailure('');
    setNotice('');
    try {
      await post(path + suffix, body);
      await mutate();
      setNotice('Changes saved.');
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Request failed.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setConfig({ ...blank, subscriptionId: data?.subscriptions[0]?.id ?? '' });
    setEditId(null);
    setStep(0);
    setOpen(true);
    setShowLegacy(true);
    setTab('Workflows');
  };
  const save = async () => {
    if (await perform('/agents' + (editId ? '/' + editId : ''), config)) setOpen(false);
  };
  async function importConfig(file: File) {
    setBusy(true);
    setFailure('');
    setNotice('');
    try {
      if (file.size > 256 * 1024) throw new Error('Agent JSON must be 256 KB or smaller.');
      const raw: unknown = JSON.parse(await file.text());
      const imported = await post<Config>(path + '/agents/import-preview', raw);
      setConfig(imported);
      setEditId(null);
      setStep(5);
      setOpen(true);
      setShowLegacy(true);
      setTab('Workflows');
      setNotice('JSON validated. Review and save your new disabled agent, or edit any step.');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Cannot import agent JSON.';
      const details =
        e instanceof ApiError && Array.isArray(e.details)
          ? e.details.map((d: { path?: string; message?: string }) =>
              [d.path, d.message].filter(Boolean).join(': '),
            )
          : [];
      setFailure([message, ...details].join('\n'));
    } finally {
      setBusy(false);
    }
  }
  const flip = async () => {
    const enabled = !data?.exclusive;
    if (
      !window.confirm(
        enabled
          ? 'Enable exclusive agent execution? Existing interactive hosted MCP operations will be disabled. Stop the legacy ChatGPT producer first.'
          : 'Restore interactive access? All agents will be disabled.',
      )
    )
      return;
    await perform('/exclusive', { enabled });
  };

  function navigate(next: Tab) {
    if (open && !window.confirm('Discard the unsaved agent configuration?')) return;
    setOpen(false);
    setTab(next);
    if (next === 'Playground') {
      setPlaygroundRole('');
      setPlaygroundNode(undefined);
    }
    setFilter('');
    setFailure('');
    setNotice('');
    if (next === 'Runs') {
      setSelectedWorkflow('');
      setSelectedRun('');
    }
  }
  function closeWizard() {
    if (window.confirm('Discard unsaved configuration changes?')) setOpen(false);
  }
  function edit(a: Agent, at = 0, clone = false) {
    setConfig({ ...structuredClone(a.config), ...(clone ? { name: a.name + ' copy' } : {}) });
    setEditId(clone ? null : a.id);
    setStep(at);
    setOpen(true);
    setShowLegacy(true);
    setTab('Workflows');
  }
  if (!data)
    return (
      <div className="rounded-xl border border-border bg-panel p-4 sm:p-5">
        {error ? (
          <p role="alert" className="text-bad">
            {error.message} <Button onClick={() => void mutate()}>Retry</Button>
          </p>
        ) : (
          <p role="status" className="text-muted">
            Loading Agent Studio…
          </p>
        )}
      </div>
    );
  const workflowExecutors = new Set((data.composedWorkflows ?? []).map((w) => w.executorId));
  const legacyAgents = data.agents.filter((a) => !workflowExecutors.has(a.id));
  const visibleAgents = legacyAgents.filter((a) =>
    (a.name + ' ' + (data.brands.find((b) => b.id === a.config.brandId)?.name ?? ''))
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  const visibleRuns = data.runs.filter((r) => !selectedWorkflow || r.agentId === selectedWorkflow);
  const run = visibleRuns.find((r) => r.id === selectedRun) ?? visibleRuns[0];
  const flowAgent = legacyAgents.find((a) => a.id === selectedWorkflow) ?? legacyAgents[0];
  const live = (a: Agent) => data.subscriptions.some((s) => s.id === a.config.subscriptionId);
  const cards = (agents: Agent[]) =>
    agents.length ? (
      <div className="grid gap-3 xl:grid-cols-2">
        {agents.map((a) => {
          const creator = data.brands.find((b) => b.id === a.config.brandId);
          const usage = data.usage.find((u) => u.agentId === a.id);
          const last = data.runs.find((r) => r.agentId === a.id);
          const activeRun = data.runs.some(
            (r) => r.agentId === a.id && ['ACTIVE', 'PAUSED'].includes(r.state),
          );
          const stages =
            a.config.graph?.map((n) => n.stage) ??
            defaultStages(
              a.config.workflow,
              a.config.research,
              a.config.assetQuality ?? false,
              !!(a.config.h3Audio || a.config.referenceAudio),
            );
          return (
            <article
              key={a.id}
              className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-3 min-w-0"
            >
              <div className="flex items-center gap-3">
                <div className="size-12 shrink-0 overflow-hidden rounded-xl bg-panel2 grid place-items-center">
                  {creator?.referenceFileId ? (
                    <ImageThumb
                      key={creator.referenceFileId}
                      fileId={creator.referenceFileId}
                      className="size-full object-cover"
                    />
                  ) : (
                    <Bot className="size-6 text-muted" />
                  )}
                </div>
                <div className="min-w-0 grow">
                  <h3 className="font-semibold break-words">{a.name}</h3>
                  <p className="text-xs text-muted">
                    {creator?.name ?? 'Creator'} · {workflowNames[a.config.workflow]}
                  </p>
                </div>
                <Badge tone={a.enabled ? 'ok' : 'warn'}>{a.enabled ? 'Enabled' : 'Disabled'}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {stages.map((st, i) => (
                  <span key={st} className="flex items-center gap-1 text-xs">
                    <span className="rounded bg-panel2 px-2 py-1">{pretty(st)}</span>
                    {i < stages.length - 1 && <ChevronRight className="size-3 text-muted" />}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
                <div>
                  <p className="text-xs text-muted">Schedule · Vancouver</p>
                  <p>{scheduleLabel(a.config)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Last run</p>
                  <p>{last ? pretty(last.state) : 'Not started'}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Next scheduled slot</p>
                  <p>{nextSchedule(a, data.runs)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Today</p>
                  <p>
                    {usage?.tasks ?? 0}/{a.config.dailyTasks} tasks · {usage?.images ?? 0}/
                    {a.config.dailyImages} images
                  </p>
                  <p className="text-xs text-muted">
                    {usage?.vidiqReserved ?? 0}/{a.config.vidiqCredits} reserved credits
                  </p>
                </div>
              </div>
              {a.lastError && (
                <p role="status" className="text-xs text-bad break-words">
                  {a.lastError}
                </p>
              )}
              {!live(a) && <p className="text-xs text-muted">Execution connection is missing or expired.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy || a.enabled} onClick={() => edit(a)}>
                  Configure
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedWorkflow(a.id);
                    setShowLegacy(true);
                    setTab('Workflows');
                  }}
                >
                  Workflow
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedWorkflow(a.id);
                    setSelectedRun('');
                    setTab('Runs');
                  }}
                >
                  History
                </Button>
                <Button size="sm" onClick={() => edit(a, 0, true)}>
                  <Copy className="size-3.5" />
                  Clone
                </Button>
                <Button size="sm" onClick={() => downloadAgentJson({ schemaVersion: 1, config: a.config })}>
                  <Download className="size-3.5" />
                  Export JSON
                </Button>
                <Button
                  size="sm"
                  disabled={busy || (!a.enabled && (!data.exclusive || !live(a)))}
                  onClick={() => void perform('/agents/' + a.id + '/enable', { enabled: !a.enabled })}
                >
                  {a.enabled ? 'Disable schedule' : 'Enable schedule'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy || !data.exclusive || !live(a) || activeRun}
                  onClick={async () => {
                    if (await perform('/agents/' + a.id + '/run')) {
                      setSelectedWorkflow(a.id);
                      setSelectedRun('');
                      setTab('Runs');
                    }
                  }}
                >
                  <Play className="size-3.5" />
                  Run now
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    ) : (
      <Empty
        title="No agents found"
        description="Create an agent to configure a production workflow, skills and a schedule."
        action={
          <Button variant="primary" onClick={reset}>
            Create agent
          </Button>
        }
      />
    );
  const capacity = (
    <div className="rounded-xl border border-border bg-panel p-4 sm:p-5">
      <h3 className="mb-3 font-semibold">Production capacity · today</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ['tasks', 'Creative tasks'],
            ['images', 'Images'],
            ['renders', 'Video renders'],
            ['credits', 'vidIQ credits'],
          ] as const
        ).map(([k, label]) => {
          const max = data.capacity[k];
          const free = Math.max(0, data.budgetHeadroom[k]);
          return (
            <div key={k}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted">{label}</span>
                <strong>
                  {free} / {max} free
                </strong>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel2">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: (max ? Math.max(0, Math.min(100, ((max - free) / max) * 100)) : 0) + '%' }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-muted">
        Local capacity includes admitted and reserved attempts, not provider quota or actual charges.
      </p>
    </div>
  );
  return (
    <section className="space-y-5" aria-label="Agent Studio">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agent Studio</h1>
          <p className="mt-1 text-sm text-muted">Manage your creative agents, workflows and production.</p>
        </div>
        <input
          ref={importInput}
          type="file"
          accept=".json,application/json"
          aria-label="Agent JSON file"
          hidden
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importConfig(file);
          }}
        />
      </header>
      <nav
        aria-label="Agent Studio sections"
        className="flex gap-1 overflow-x-auto border-b border-border pb-1"
      >
        {tabs.map(([name, Icon]) => (
          <button
            type="button"
            key={name}
            aria-current={tab === name ? 'page' : undefined}
            onClick={() => navigate(name)}
            className={
              'flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium ' +
              (tab === name ? 'bg-panel2 font-semibold' : 'text-muted hover:bg-panel2')
            }
          >
            <Icon className="size-4" />
            {name}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="text-bad text-sm">
          {error.message}
        </p>
      )}
      {failure && (
        <p role="alert" className="whitespace-pre-wrap rounded-lg border border-bad/30 p-3 text-sm text-bad">
          {failure}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      )}
      {open ? (
        <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs text-muted">Step {step + 1} of 6</p>
              <h2 className="text-xl font-semibold">
                {editId ? 'Edit agent revision' : 'Create agent'} · {wizardSteps[step]}
              </h2>
            </div>
            <Button onClick={closeWizard}>Cancel</Button>
          </div>
          <div className="grid grid-cols-6 gap-1" aria-label="Creation progress">
            {wizardSteps.map((name, i) => (
              <button
                key={name}
                type="button"
                disabled={i > step}
                onClick={() => setStep(i)}
                aria-current={i === step ? 'step' : undefined}
                className="min-w-0 text-left"
              >
                <span className={'block h-1 rounded-full ' + (i <= step ? 'bg-accent' : 'bg-panel2')} />
                <span className="mt-1 hidden truncate text-xs text-muted sm:block">{name}</span>
              </button>
            ))}
          </div>
          {step === 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {' '}
              <label className="text-sm">
                Name
                <input
                  className={field}
                  value={config.name}
                  onChange={(e) => patch('name', e.target.value)}
                />
              </label>
              <label className="text-sm">
                Creator
                <select
                  className={field}
                  value={config.brandId}
                  disabled={!!editId}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      brandId: e.target.value,
                      projectId: null,
                      learningIds: [],
                      schedule: { kind: 'MANUAL', time: c.schedule.time },
                    }))
                  }
                >
                  <option value="">Select creator</option>
                  {data.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {' '}
                <label className="text-sm">
                  Workflow
                  <select
                    className={field}
                    value={config.workflow}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        workflow: e.target.value as Config['workflow'],
                        projectId: null,
                        maxRegenerations: 0,
                        videosPerRun: 1,
                        graph: undefined,
                        assetQuality: e.target.value === 'H3_SHORT' || e.target.value === 'LTX_SHORT',
                        maxSceneAssets: 1,
                        ltx:
                          e.target.value === 'LTX_SHORT'
                            ? (c.ltx ?? {
                                audioFileId: '',
                                audioStartSec: 0,
                                loraName: '',
                                loraStrength: 0.75,
                              })
                            : undefined,
                      }))
                    }
                  >
                    <option value="ANALYTICS">Channel analytics and learning proposals</option>
                    <option value="STRATEGY">Content strategy</option>
                    <option value="SCRIPT">Strategy and script</option>
                    <option value="IMAGE">Character/scene image</option>
                    <option value="H3_SHORT">H3 short → READY</option>
                    <option value="LTX_SHORT">LTX audio-conditioned short → READY</option>
                  </select>
                </label>{' '}
                <label className="text-sm">
                  Aspect
                  <select
                    className={field}
                    value={config.aspect}
                    onChange={(e) => patch('aspect', e.target.value as Config['aspect'])}
                  >
                    {['9:16', '16:9', '1:1'].map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Duration (seconds)
                  <input
                    className={field}
                    type="number"
                    min={3}
                    max={30}
                    value={config.durationSec}
                    onChange={(e) => patch('durationSec', Number(e.target.value))}
                  />
                </label>
                {['H3_SHORT', 'LTX_SHORT'].includes(config.workflow) && (
                  <label className="text-sm">
                    Videos per run
                    <input
                      className={field}
                      type="number"
                      min={1}
                      value={config.videosPerRun ?? 1}
                      onChange={(e) => patch('videosPerRun', Number(e.target.value))}
                    />
                  </label>
                )}{' '}
                {['H3_SHORT', 'LTX_SHORT'].includes(config.workflow) ? (
                  <label className="text-sm">
                    GPU worker
                    <select
                      className={field}
                      value={config.workerId ?? ''}
                      onChange={(e) => patch('workerId', e.target.value || null)}
                    >
                      <option value="">Select worker</option>
                      {data.workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="text-sm">
                    Draft project
                    <select
                      className={field}
                      value={config.projectId ?? ''}
                      onChange={(e) => patch('projectId', e.target.value || null)}
                    >
                      <option value="">None</option>
                      {data.projects
                        .filter((p) => p.brandId === config.brandId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                    </select>
                  </label>
                )}{' '}
                {(config.workflow === 'ANALYTICS' ||
                  config.graph?.some((n) => n.stage === 'ANALYTICS_REVIEW')) && (
                  <label className="text-sm">
                    Published content lookback (days)
                    <input
                      className={field}
                      type="number"
                      min={7}
                      max={90}
                      value={config.analyticsDays ?? 30}
                      onChange={(e) => patch('analyticsDays', Number(e.target.value))}
                    />
                  </label>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {config.workflow === 'LTX_SHORT' && config.ltx && (
                  <>
                    <AgentAudioPicker
                      brandId={config.brandId}
                      value={config.ltx.audioFileId ?? ''}
                      onChange={(id) => patch('ltx', { ...config.ltx!, audioFileId: id })}
                    />
                    <label className="text-sm">
                      Audio start (seconds)
                      <input
                        className={field}
                        type="number"
                        min={0}
                        value={config.ltx.audioStartSec}
                        onChange={(e) =>
                          patch('ltx', { ...config.ltx!, audioStartSec: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className="text-sm">
                      Worker LoRA file
                      <input
                        list="agent-lora-files"
                        className={field}
                        value={config.ltx.loraName}
                        onChange={(e) => patch('ltx', { ...config.ltx!, loraName: e.target.value })}
                      />
                      <datalist id="agent-lora-files">
                        {(loraFiles?.loras ?? []).map((name) => (
                          <option key={name} value={name} />
                        ))}
                      </datalist>
                      <span className="text-xs text-muted">
                        {loraError
                          ? 'Worker model list unavailable; enter the exact installed filename.'
                          : 'Choose an installed LoRA from the assigned worker.'}
                      </span>
                    </label>
                    <label className="text-sm">
                      LoRA strength
                      <input
                        className={field}
                        type="number"
                        min={0}
                        max={2}
                        step={0.05}
                        value={config.ltx.loraStrength}
                        onChange={(e) =>
                          patch('ltx', { ...config.ltx!, loraStrength: Number(e.target.value) })
                        }
                      />
                    </label>
                  </>
                )}
              </div>{' '}
              <label className="block text-sm">
                Instructions
                <textarea
                  className={field}
                  rows={4}
                  maxLength={6000}
                  value={config.instructions}
                  onChange={(e) => patch('instructions', e.target.value)}
                />
              </label>
            </div>
          )}
          {step === 2 && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {' '}
                {['H3_SHORT', 'LTX_SHORT'].includes(config.workflow) && (
                  <>
                    <label className="flex gap-2 text-sm sm:col-span-2">
                      <input
                        type="checkbox"
                        checked={config.assetQuality ?? false}
                        onChange={(e) => patch('assetQuality', e.target.checked)}
                      />
                      Review scene, wardrobe, location and equipment references before rendering (MCP v3
                      required)
                    </label>
                    {config.assetQuality && (
                      <>
                        <label className="text-sm">
                          Maximum scene assets per video
                          <select
                            className={field}
                            value={config.maxSceneAssets ?? 1}
                            onChange={(e) => patch('maxSceneAssets', Number(e.target.value))}
                          >
                            {(config.workflow === 'LTX_SHORT' ? [1] : [1, 2, 3]).map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-sm">
                          Image correction attempts per asset
                          <select
                            className={field}
                            value={config.imageCorrections ?? 1}
                            onChange={(e) => patch('imageCorrections', Number(e.target.value))}
                          >
                            <option value={0}>None</option>
                            <option value={1}>One confirmed defect correction</option>
                          </select>
                        </label>
                      </>
                    )}
                  </>
                )}
              </div>{' '}
              <label className="block text-sm">
                Research
                <select
                  className={field}
                  value={config.research}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      research: e.target.value as Config['research'],
                      graph: undefined,
                      referenceFromResearch: e.target.value === 'VIDIQ' ? c.referenceFromResearch : undefined,
                      vidiqCredits: e.target.value === 'VIDIQ' ? 5 : 0,
                      vidiqWatch: false,
                      acceptHostCreditRisk: false,
                    }))
                  }
                >
                  <option value="NONE">Original content</option>
                  <option value="VIDIQ">vidIQ outlier search</option>
                  {video && <option value="BACKLOG">Content Backlog (owner ideas)</option>}
                </select>
              </label>
              {config.research === 'BACKLOG' && (
                <p className="text-xs text-muted">
                  Uses the oldest pending idea for this creator from Content → Backlog. One idea per video. No
                  external research or vidIQ credits.
                </p>
              )}
              {config.research === 'VIDIQ' && (
                <div className="space-y-2 rounded border border-border p-3">
                  <label className="block text-sm">
                    Research query
                    <input
                      className={field}
                      maxLength={500}
                      value={config.researchQuery ?? ''}
                      onChange={(e) => patch('researchQuery', e.target.value)}
                    />
                  </label>
                  <label className="flex gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={config.vidiqWatch ?? false}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          vidiqWatch: e.target.checked,
                          vidiqCredits: e.target.checked ? 15 : 5,
                        }))
                      }
                    />
                    Analyze one selected short (15 total reserved credits)
                  </label>
                  <label className="block text-sm">
                    Daily vidIQ reservation limit
                    <input
                      className={field}
                      type="number"
                      min={5}
                      value={config.vidiqCredits}
                      onChange={(e) => patch('vidiqCredits', Number(e.target.value))}
                    />
                  </label>
                  <label className="flex gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={config.acceptHostCreditRisk ?? false}
                      onChange={(e) => patch('acceptHostCreditRisk', e.target.checked)}
                    />
                    I approve these host-provider calls and understand that Kemokem cannot prevent external
                    calls or independently verify the provider ledger.
                  </label>
                </div>
              )}{' '}
              <AgentWorkflowBuilder
                required={required}
                graph={config.graph}
                onChange={(v) => patch('graph', v)}
              />
            </div>
          )}
          {step === 3 && (
            <div className="space-y-3">
              {' '}
              <AgentContextFields
                brandId={config.brandId}
                skills={data.skills}
                selected={config.sharedSkills ?? []}
                lessons={config.learningIds ?? []}
                onSkills={(v) => patch('sharedSkills', v)}
                onLessons={(v) => patch('learningIds', v)}
              />
              <h5 className="text-sm font-medium">Inline skills</h5>
              {config.skills.map((s, i) => (
                <div className="space-y-1" key={i}>
                  <input
                    className={field}
                    placeholder="Skill name"
                    value={s.name}
                    onChange={(e) =>
                      patch(
                        'skills',
                        config.skills.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                      )
                    }
                  />
                  <textarea
                    className={field}
                    rows={3}
                    placeholder="Instructions"
                    value={s.instructions}
                    onChange={(e) =>
                      patch(
                        'skills',
                        config.skills.map((x, j) => (j === i ? { ...x, instructions: e.target.value } : x)),
                      )
                    }
                  />
                  <Button
                    onClick={() =>
                      patch(
                        'skills',
                        config.skills.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Remove skill
                  </Button>
                </div>
              ))}
              <Button
                disabled={config.skills.length >= 5}
                onClick={() => patch('skills', [...config.skills, { name: '', instructions: '' }])}
              >
                Add skill
              </Button>
              <h5 className="text-sm font-medium">Owner-approved memory</h5>
              {config.memory.map((m, i) => (
                <div className="space-y-1" key={i}>
                  <input
                    className={field}
                    placeholder="Memory key"
                    value={m.key}
                    onChange={(e) =>
                      patch(
                        'memory',
                        config.memory.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                      )
                    }
                  />
                  <textarea
                    className={field}
                    rows={2}
                    placeholder="Approved observation or rule"
                    value={m.value}
                    onChange={(e) =>
                      patch(
                        'memory',
                        config.memory.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                      )
                    }
                  />
                  <Button
                    onClick={() =>
                      patch(
                        'memory',
                        config.memory.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Remove memory
                  </Button>
                </div>
              ))}
              <Button
                disabled={config.memory.length >= 10}
                onClick={() => patch('memory', [...config.memory, { key: '', value: '' }])}
              >
                Add memory
              </Button>
            </div>
          )}
          {step === 4 && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {' '}
                <label className="text-sm">
                  Execution connection
                  <select
                    className={field}
                    value={config.subscriptionId}
                    onChange={(e) => patch('subscriptionId', e.target.value)}
                  >
                    <option value="">Not connected (draft only)</option>
                    {data.subscriptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {'ChatGPT · expires ' + new Date(s.expiresAt).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>{' '}
                <label className="text-sm">
                  Schedule
                  <select
                    className={field}
                    value={config.schedule.kind}
                    onChange={(e) =>
                      patch('schedule', {
                        time: config.schedule.time,
                        kind: e.target.value as Config['schedule']['kind'],
                        weekdays: e.target.value === 'WEEKLY' ? [1] : undefined,
                      })
                    }
                  >
                    <option value="MANUAL">Manual</option>
                    <option value="DAILY">Daily</option>
                    <option value="WEEKLY">Selected weekdays</option>
                    <option value="ON_RUN_COMPLETED">After another agent completes</option>
                    <option value="ON_RUN_BLOCKED">After another agent is blocked</option>
                  </select>
                </label>
                <label className="text-sm">
                  Time (Vancouver)
                  <input
                    className={field}
                    type="time"
                    value={config.schedule.time}
                    onChange={(e) => patch('schedule', { ...config.schedule, time: e.target.value })}
                  />
                </label>
                {config.schedule.kind === 'WEEKLY' && (
                  <div className="sm:col-span-2 text-sm">
                    <p>Weekdays (Vancouver)</p>
                    <div className="flex flex-wrap gap-2">
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => (
                        <label key={day} className="flex gap-1">
                          <input
                            type="checkbox"
                            checked={config.schedule.weekdays?.includes(i + 1) ?? false}
                            onChange={(e) =>
                              patch('schedule', {
                                ...config.schedule,
                                weekdays: e.target.checked
                                  ? [...(config.schedule.weekdays ?? []), i + 1]
                                  : (config.schedule.weekdays ?? []).filter((x) => x !== i + 1),
                              })
                            }
                          />
                          {day}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {config.schedule.kind.startsWith('ON_') && (
                  <label className="text-sm">
                    Source agent
                    <select
                      className={field}
                      value={config.schedule.sourceAgentId ?? ''}
                      onChange={(e) =>
                        patch('schedule', { ...config.schedule, sourceAgentId: e.target.value || undefined })
                      }
                    >
                      <option value="">Choose same-creator agent</option>
                      {data.agents
                        .filter((a) => a.id !== editId && a.config.brandId === config.brandId)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                    <span className="text-xs text-muted">
                      Same-day source event, one run per agent per day.
                    </span>
                  </label>
                )}{' '}
                <label className="text-sm">
                  Reserved owner retry slots per run
                  <select
                    className={field}
                    value={config.retrySlots ?? 0}
                    onChange={(e) => patch('retrySlots', Number(e.target.value))}
                  >
                    {[0, 1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Daily task limit
                  <input
                    className={field}
                    type="number"
                    min={1}
                    value={config.dailyTasks}
                    onChange={(e) => patch('dailyTasks', Number(e.target.value))}
                  />
                </label>
                <label className="text-sm">
                  Daily image limit
                  <input
                    className={field}
                    type="number"
                    min={0}
                    value={config.dailyImages}
                    onChange={(e) => patch('dailyImages', Number(e.target.value))}
                  />
                </label>
                {config.workflow === 'H3_SHORT' && (
                  <label className="text-sm">
                    Reserved corrective renders
                    <select
                      className={field}
                      value={config.maxRegenerations ?? 0}
                      onChange={(e) => patch('maxRegenerations', Number(e.target.value))}
                    >
                      <option value="0">None</option>
                      <option value="1">One confirmed visual correction</option>
                      <option value="2">Two confirmed visual corrections</option>
                    </select>
                  </label>
                )}
              </div>{' '}
              <div className="rounded border border-border p-2 text-xs">
                <p>
                  Planned maximum: {neededTasks} tasks · {neededImages} images ·{' '}
                  {video ? count * (1 + (config.maxRegenerations ?? 0)) : 0} renders · {neededCredits} vidIQ
                  credits.
                </p>
                <Button
                  onClick={() =>
                    setConfig((c) => ({
                      ...c,
                      dailyTasks: Math.max(c.dailyTasks, neededTasks),
                      dailyImages: Math.max(c.dailyImages, neededImages),
                      vidiqCredits: Math.max(c.vidiqCredits, neededCredits),
                    }))
                  }
                >
                  Set agent limits to cover plan
                </Button>
                <p className="text-muted">
                  This changes the agent limit, not the global cap or your provider subscription.
                </p>
              </div>
            </div>
          )}
          {step === 5 && (
            <div className="space-y-3">
              <div className="rounded-lg bg-panel2 p-4 space-y-2">
                <h3 className="font-semibold">{config.name || 'Untitled agent'}</h3>
                <p>
                  {data.brands.find((b) => b.id === config.brandId)?.name ?? 'No creator'} ·{' '}
                  {workflowNames[config.workflow]} · {scheduleLabel(config)}
                </p>
                <p className="text-sm text-muted">
                  {neededTasks} tasks · {neededImages} images · {neededCredits} reserved credits
                </p>
                <p>
                  {config.sharedSkills?.length ?? 0} shared skills · {config.learningIds?.length ?? 0}{' '}
                  approved lessons
                </p>
                <p className="text-sm whitespace-pre-wrap">{config.instructions}</p>
                <p className="text-sm text-muted">
                  Stages: {(config.graph?.map((node) => node.stage) ?? required).map(pretty).join(' · ')}
                </p>
                {config.research === 'VIDIQ' && (
                  <p className="text-sm text-muted">
                    vidIQ research is enabled. Provider charges are host-reported and not hard-capped by
                    Kemokem. Saving does not execute any paid operation.
                  </p>
                )}
              </div>
              {!data.subscriptions.some((s) => s.id === config.subscriptionId) && (
                <p role="status" className="text-sm text-bad">
                  This agent can be saved as a disabled draft. Connect a production subscription in Settings
                  and edit the agent before running.
                </p>
              )}
              <p className="text-sm text-muted">
                Saving creates a disabled revision. A controlled run is required before enabling a schedule.
                Nothing is automatically published.
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <Button onClick={() => (step ? setStep(step - 1) : closeWizard())}>
              {step ? 'Back' : 'Cancel'}
            </Button>
            {step < 5 ? (
              <Button
                variant="primary"
                disabled={
                  (step === 0 && (!config.name.trim() || !config.brandId)) ||
                  (step === 1 && !config.instructions.trim())
                }
                onClick={() => setStep(step + 1)}
              >
                Continue
                <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button
                variant="primary"
                busy={busy}
                disabled={!config.name.trim() || !config.brandId || !config.instructions.trim()}
                onClick={() => void save()}
              >
                Save {editId ? 'revision' : 'agent'}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          {tab === 'Overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  ['Enabled', data.agents.filter((a) => a.enabled).length],
                  ['Running', data.runs.filter((r) => r.state === 'ACTIVE').length],
                  ['Blocked', data.runs.filter((r) => r.state === 'BLOCKED').length],
                  ['Linked READY', data.readyProjects.length],
                ].map(([label, n]) => (
                  <div key={label} className="rounded-xl border border-border bg-panel p-4 sm:p-5">
                    <p className="text-xs text-muted">{label}</p>
                    <p className="mt-1 text-3xl font-semibold tabular-nums">{n}</p>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Your agents</h2>
                <Button size="sm" onClick={() => navigate('Agents')}>
                  All agents
                </Button>
              </div>
              <div className="rounded-xl border border-border bg-panel p-4 text-sm">
                <strong>{new Set((data.reusableAgents ?? []).map((r) => r.id)).size} reusable agents</strong>
                <p className="text-muted">Roles are shared across independent workflows.</p>
                {legacyAgents.some((a) => a.enabled) && (
                  <p className="mt-2 text-xs text-bad">
                    Legacy schedules remain enabled. Review them under Workflows before enabling replacements.
                  </p>
                )}
              </div>
              {(data.composedWorkflows ?? []).length > 0 && (
                <div className="rounded-xl border border-border bg-panel p-4 space-y-2">
                  <h3 className="font-semibold">Independent workflows</h3>
                  {data.composedWorkflows.map((w) => (
                    <button
                      type="button"
                      key={w.id}
                      className="flex w-full items-center justify-between gap-2 rounded border border-border p-2 text-left"
                      onClick={() => navigate('Workflows')}
                    >
                      <span className="min-w-0 break-words">{w.name}</span>
                      <Badge tone={w.enabled ? 'ok' : 'warn'}>{w.enabled ? 'Enabled' : 'Disabled'}</Badge>
                    </button>
                  ))}
                </div>
              )}
              {capacity}
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 flex flex-wrap items-center gap-3">
                <Plug className="size-5 text-muted" />
                <div className="grow">
                  <h3 className="font-semibold">
                    {data.subscriptions.length
                      ? 'Execution provider connected'
                      : 'Connect execution provider'}
                  </h3>
                  <p className="text-sm text-muted">
                    {data.subscriptions.length
                      ? 'Review connection and authorization before running.'
                      : 'No active production subscription. Complete setup before running agents.'}
                  </p>
                </div>
                <Button onClick={() => navigate('Settings')}>Setup</Button>
              </div>
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-3">
                <h2 className="font-semibold">Linked READY projects</h2>
                {data.readyProjects.length ? (
                  data.readyProjects.slice(0, 8).map((p) => (
                    <Link
                      key={p.id}
                      className="flex items-center justify-between gap-2 border-t border-border pt-2 text-sm"
                      href={'/production/' + p.id}
                    >
                      {p.title}
                      <ChevronRight className="size-4 text-muted" />
                    </Link>
                  ))
                ) : (
                  <p className="text-sm text-muted">No linked projects currently in READY.</p>
                )}
              </div>
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-3">
                <h2 className="font-semibold">Recent activity</h2>
                {!data.runs.length ? (
                  <p className="text-sm text-muted">No production runs yet.</p>
                ) : (
                  data.runs.slice(0, 5).map((r) => (
                    <button
                      className="flex w-full items-center gap-3 border-t border-border pt-3 text-left"
                      key={r.id}
                      onClick={() => {
                        setSelectedWorkflow('');
                        setSelectedRun(r.id);
                        setTab('Runs');
                      }}
                    >
                      <span className="grow">
                        <strong className="text-sm">
                          {data.agents.find((a) => a.id === r.agentId)?.name ?? 'Agent'}
                        </strong>
                        <span className="block text-xs text-muted">{r.detail ?? r.slot}</span>
                      </span>
                      <Badge>{pretty(r.state)}</Badge>
                      <ChevronRight className="size-4 text-muted" />
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
          {tab === 'Agents' && (
            <ReusableAgentLibrary
              roles={data.reusableAgents ?? []}
              workflows={data.composedWorkflows ?? []}
              brands={data.brands}
              onSaved={mutate}
              onPlayground={(r) => {
                setPlaygroundNode(undefined);
                setPlaygroundRole(r.id + ':' + r.revision);
                setTab('Playground');
              }}
              onWorkflows={(workflowId) => {
                setWorkflowFromRole(workflowId ?? '');
                navigate('Workflows');
              }}
            />
          )}
          {tab === 'Workflows' && (
            <IndependentWorkflows
              roles={data.reusableAgents ?? []}
              workflows={data.composedWorkflows ?? []}
              legacy={legacyAgents}
              initialWorkflowId={workflowFromRole}
              runs={data.runs}
              onTestNode={(workflowId, nodeId) => {
                setPlaygroundRole('');
                setPlaygroundNode({ workflowId, nodeId });
                setTab('Playground');
              }}
              blank={blank}
              skills={data.skills}
              projects={data.projects}
              brands={data.brands}
              workers={data.workers}
              subscriptions={data.subscriptions}
              exclusive={data.exclusive}
              onSaved={mutate}
              onHistory={(executorId, runId) => {
                setSelectedWorkflow(executorId);
                setSelectedRun(runId ?? '');
                setTab('Runs');
              }}
            />
          )}
          {tab === 'Workflows' && (
            <section className="rounded-xl border border-border bg-panel p-4 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <h3 className="font-medium">Legacy configurations · {legacyAgents.length}</h3>
                  {legacyAgents.some((a) => a.enabled) && (
                    <p className="text-xs text-bad">
                      {legacyAgents.filter((a) => a.enabled).length} legacy schedules remain enabled. Review
                      before running replacement workflows.
                    </p>
                  )}
                  <p className="text-xs text-muted">
                    Compatibility only. Existing runs and schedules are preserved; use independent workflows
                    for new production.
                  </p>
                </div>
                <Button size="sm" aria-expanded={showLegacy} onClick={() => setShowLegacy(!showLegacy)}>
                  {showLegacy ? 'Hide legacy tools' : 'Show legacy tools'}
                </Button>
              </div>
              {showLegacy && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {' '}
                    <Button
                      disabled={busy}
                      onClick={() =>
                        downloadAgentJson({
                          schemaVersion: 1,
                          creatorName: 'YOUR_CREATOR_NAME',
                          config: {
                            ...blank,
                            brandId: undefined,
                            name: 'New script agent',
                            instructions: 'Describe the objective and production requirements.',
                          },
                        })
                      }
                    >
                      <Download className="size-4" />
                      Legacy JSON template
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        if (!open || window.confirm('Replace the unsaved configuration with imported JSON?'))
                          importInput.current?.click();
                      }}
                    >
                      <Upload className="size-4" />
                      Import legacy JSON
                    </Button>
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        if (!open || window.confirm('Discard unsaved changes?')) reset();
                      }}
                    >
                      <Plus className="size-4" />
                      Create legacy agent
                    </Button>
                  </div>
                  <input
                    className={field}
                    aria-label="Search legacy agents"
                    placeholder="Search legacy configurations"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  {cards(visibleAgents)}
                </>
              )}
              {showLegacy &&
                (flowAgent ? (
                  <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-lg font-semibold">Workflow designer</h2>
                      <Button disabled={flowAgent.enabled} onClick={() => edit(flowAgent, 2)}>
                        Edit workflow
                      </Button>
                    </div>
                    <label className="text-sm">
                      Agent
                      <select
                        className={field}
                        value={flowAgent.id}
                        onChange={(e) => setSelectedWorkflow(e.target.value)}
                      >
                        {legacyAgents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="text-xs text-muted">
                      Legacy agent-owned workflow. Create an independent workflow above to bind reusable
                      agents.
                    </p>
                    <div className="space-y-2">
                      {(
                        flowAgent.config.graph ??
                        defaultStages(
                          flowAgent.config.workflow,
                          flowAgent.config.research,
                          flowAgent.config.assetQuality ?? false,
                          !!(flowAgent.config.h3Audio || flowAgent.config.referenceAudio),
                        ).map((stage, i, all) => ({
                          stage,
                          dependsOn: i ? [all[i - 1]!] : [],
                          instructions: '',
                        }))
                      ).map((n, i) => (
                        <div key={n.stage}>
                          <div className="flex items-start gap-3 rounded-lg border border-border p-3">
                            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-panel2 text-sm">
                              {i + 1}
                            </span>
                            <div className="min-w-0 grow">
                              <h3 className="font-medium">{pretty(n.stage)}</h3>
                              <p className="text-xs text-muted">
                                {n.dependsOn.length
                                  ? 'After ' + n.dependsOn.map(pretty).join(', ')
                                  : 'Entry stage'}
                              </p>
                              {n.stage === 'IMAGE_GENERATION' && flowAgent.config.assetQuality && (
                                <p className="text-xs text-muted">
                                  Includes independent image review and bounded corrections.
                                </p>
                              )}
                              {n.instructions && (
                                <p className="mt-1 text-sm whitespace-pre-wrap">{n.instructions}</p>
                              )}
                            </div>
                          </div>
                          <div className="ml-7 h-3 border-l border-border" />
                        </div>
                      ))}
                    </div>
                    {flowAgent.enabled && (
                      <p className="text-xs text-muted">Disable the legacy schedule before editing.</p>
                    )}
                  </div>
                ) : (
                  <Empty
                    title="Create your first workflow"
                    description="Legacy configurations are optional. Create an independent workflow above."
                    action={<Button onClick={reset}>Create agent</Button>}
                  />
                ))}
            </section>
          )}
          {tab === 'Skills' && (
            <AgentKnowledge
              key="skills"
              section="skills"
              skills={data.skills}
              brands={data.brands}
              runs={data.runs}
              agents={data.agents}
              onSaved={mutate}
            />
          )}
          {tab === 'Memory' && (
            <AgentKnowledge
              key="memory"
              section="memory"
              skills={data.skills}
              brands={data.brands}
              runs={data.runs}
              agents={data.agents}
              onSaved={mutate}
            />
          )}
          {tab === 'Assets' && <AgentAssetCatalogue brands={data.brands} />}
          {tab === 'Queue' && <WorkflowExecutionQueue brands={data.brands} />}
          {tab === 'Playground' && (
            <WorkflowPlayground
              roles={data.reusableAgents ?? []}
              brands={data.brands}
              projects={data.projects}
              subscriptions={data.subscriptions}
              exclusive={data.exclusive}
              workflows={data.composedWorkflows ?? []}
              runs={data.runs}
              initialRoleKey={playgroundRole}
              initialNode={playgroundNode}
            />
          )}
          {tab === 'Runs' && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="grow text-lg font-semibold">Execution centre</h2>
                <select
                  aria-label="Filter runs by agent"
                  className="rounded-lg border border-border bg-panel p-2 text-sm"
                  value={selectedWorkflow}
                  onChange={(e) => {
                    setSelectedWorkflow(e.target.value);
                    setSelectedRun('');
                  }}
                >
                  <option value="">All agents</option>
                  {data.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              {!run ? (
                <Empty
                  title="No runs to inspect"
                  description="Start a controlled test from Agents after connecting the provider."
                  action={<Button onClick={() => navigate('Agents')}>Go to agents</Button>}
                />
              ) : (
                <div className="grid gap-4 lg:grid-cols-[minmax(180px,1fr)_minmax(0,2.5fr)]">
                  <div className="space-y-2 max-h-[75vh] overflow-y-auto">
                    {visibleRuns.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => setSelectedRun(r.id)}
                        aria-pressed={run.id === r.id}
                        className={
                          'w-full rounded-lg border border-border p-3 text-left ' +
                          (run.id === r.id ? 'bg-panel2' : 'bg-panel')
                        }
                      >
                        <strong className="block text-sm">
                          {data.agents.find((a) => a.id === r.agentId)?.name ?? 'Agent'}
                        </strong>
                        <span className="block text-xs text-muted">
                          {r.slot.slice(0, 10)} · {r.slot.length > 10 ? 'Manual' : 'Daily'} · revision{' '}
                          {r.revision}
                        </span>
                        <span className="mt-2 block text-xs">{pretty(r.state)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 min-w-0 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">
                        {data.agents.find((a) => a.id === run.agentId)?.name ?? 'Agent run'}
                      </h3>
                      <Badge>{pretty(run.state)}</Badge>
                    </div>
                    <p className="text-sm">{run.detail ?? 'Queued'}</p>
                    <p className="text-xs text-muted">
                      Stage {run.stage + 1} · {run.slot.slice(0, 10)} ·{' '}
                      {run.slot.length > 10 ? 'Manual' : 'Daily'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {run.state === 'ACTIVE' && (
                        <Button
                          disabled={busy}
                          onClick={() => void perform('/runs/' + run.id + '/control', { action: 'pause' })}
                        >
                          Pause
                        </Button>
                      )}
                      {['PAUSED', 'BLOCKED'].includes(run.state) && (
                        <Button
                          disabled={busy}
                          onClick={() => void perform('/runs/' + run.id + '/control', { action: 'resume' })}
                        >
                          Resume
                        </Button>
                      )}
                      {['QUEUED', 'ACTIVE', 'PAUSED', 'BLOCKED', 'FAILED'].includes(run.state) && (
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                'Stop this run? Already dispatched work may finish, but late results will not advance it.',
                              )
                            )
                              void perform('/runs/' + run.id + '/control', { action: 'stop' });
                          }}
                        >
                          Stop
                        </Button>
                      )}
                      {run.projectId && (
                        <Link
                          className="rounded-lg border border-border px-3 py-2 text-sm"
                          href={'/production/' + run.projectId}
                        >
                          Open project
                        </Link>
                      )}
                    </div>
                    {data.reservations
                      .filter((b) => b.runId === run.id)
                      .map((b) => (
                        <p key={b.runId} className="rounded bg-panel2 p-2 text-xs">
                          Held for {b.localDay}: {b.tasksLeft} tasks · {b.imagesLeft} images · {b.rendersLeft}{' '}
                          renders · {b.creditsLeft} credits
                        </p>
                      ))}
                    {run.fileId && (
                      <div className="max-w-xs">
                        {run.jobId ? (
                          <VideoThumb key={run.fileId} fileId={run.fileId} interactive={false} />
                        ) : (
                          <ImageThumb key={run.fileId} fileId={run.fileId} />
                        )}
                        <a
                          className="text-xs underline"
                          href={'/api/v1/files/' + run.fileId + '/stream'}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open original output
                        </a>
                      </div>
                    )}
                    <h4 className="font-semibold text-sm">Workflow stage progress</h4>
                    {(data.nodeRuns ?? [])
                      .filter((n) => n.runId === run.id)
                      .map((n) => (
                        <div
                          key={n.videoIndex + ':' + n.nodeId}
                          className="rounded border border-border p-2 text-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <strong>
                              {pretty(n.capability)} · Video {n.videoIndex}
                            </strong>
                            <Badge>{pretty(n.state)}</Badge>
                          </div>
                          <p className="break-words text-xs text-muted">{n.detail}</p>
                        </div>
                      ))}
                    <h4 className="font-semibold text-sm">Native and GPU execution</h4>
                    {(data.nativeRuns ?? [])
                      .filter((n) => n.runId === run.id)
                      .map((n) => (
                        <div key={n.id} className="rounded border border-border p-2 text-sm">
                          <div className="flex justify-between gap-2">
                            <strong>{pretty(n.kind)}</strong>
                            <Badge>{pretty(n.state)}</Badge>
                          </div>
                          <p className="break-words text-xs text-muted">{n.detail}</p>
                        </div>
                      ))}
                    {(data.runGpuJobs ?? [])
                      .filter((n) => n.runId === run.id)
                      .map((n) => (
                        <div key={n.id} className="rounded border border-border p-2 text-sm">
                          <div className="flex justify-between gap-2">
                            <strong>{n.provider}</strong>
                            <Badge>{pretty(n.status)}</Badge>
                          </div>
                          <p className="break-all text-xs text-muted">{n.id}</p>
                          {n.voiceProfileId && (
                            <p className="text-xs text-muted">VoiceStudio profile: {n.voiceProfileId}</p>
                          )}
                          {n.startingImageFileId && (
                            <div className="mt-2 max-w-48 overflow-hidden rounded-lg border border-border">
                              <p className="p-2 text-xs font-medium">Actual LTX starting image</p>
                              <ImageThumb fileId={n.startingImageFileId} />
                            </div>
                          )}
                          {n.error && <p className="text-xs text-bad break-words">{n.error}</p>}
                        </div>
                      ))}
                    <h4 className="font-semibold text-sm">Task timeline</h4>
                    {data.tasks
                      .filter((t) => t.runId === run.id)
                      .slice()
                      .reverse()
                      .map((t) => (
                        <div key={t.id} className="border-l-2 border-border pl-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-sm break-all">{pretty(t.stageKey)}</strong>
                            <Badge>{pretty(t.state)}</Badge>
                          </div>
                          <p className="text-xs text-muted break-words">{t.progress ?? t.errorCode ?? ''}</p>
                          {run.state === 'BLOCKED' &&
                            ['FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED'].includes(t.state) && (
                              <Button
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      'Reconcile the original upload or spend one reserved retry slot on this task? Uncertain writes and paid research will not be replayed.',
                                    )
                                  )
                                    void perform('/runs/' + run.id + '/recover', { taskId: t.id });
                                }}
                              >
                                Recover this task
                              </Button>
                            )}
                          {t.state === 'COMPLETED' && (
                            <GeneratedScenePreview
                              result={t.result}
                              brandId={data.agents.find((a) => a.id === run.agentId)?.config.brandId ?? null}
                            />
                          )}
                          {t.result != null && (
                            <details className="mt-2 text-xs">
                              <summary className="cursor-pointer text-muted">
                                View result and evidence
                              </summary>
                              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-panel2 p-2">
                                {JSON.stringify(t.result, null, 2)}
                              </pre>
                            </details>
                          )}
                        </div>
                      ))}
                    <h4 className="font-semibold text-sm">Execution history</h4>
                    {data.events
                      .filter((e) => e.runId === run.id)
                      .slice()
                      .reverse()
                      .map((e) => (
                        <div className="border-l border-border pl-3 text-sm" key={e.id}>
                          <p className="text-xs text-muted">
                            {new Date(e.createdAt).toLocaleString()} · {pretty(e.state)}
                          </p>
                          <p className="break-words">{e.detail}</p>
                        </div>
                      ))}
                    <details className="text-xs text-muted">
                      <summary>Technical identifiers</summary>
                      <p className="break-all">Run: {run.id}</p>
                      {run.triggerRunId && <p className="break-all">Source run: {run.triggerRunId}</p>}
                      {run.jobId && <p className="break-all">Render: {run.jobId}</p>}
                      {run.fileId && <p className="break-all">Media: {run.fileId}</p>}
                    </details>
                  </div>
                </div>
              )}
            </>
          )}
          {tab === 'Analytics' && (
            <AgentAnalytics
              brands={data.brands}
              agents={data.agents}
              runs={data.runs}
              readyCount={data.readyProjects.length}
              usage={data.usage}
            />
          )}
          {tab === 'Settings' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Plug className="size-5" />
                  <h2 className="text-lg font-semibold">Execution provider</h2>
                </div>
                <Badge tone={data.subscriptions.length ? 'ok' : 'warn'}>
                  {data.subscriptions.length} active production subscriptions
                </Badge>
                <p className="text-sm text-muted">
                  Enable hosted agent scopes in Integrations, refresh the existing connector, and subscribe an
                  eligible Work conversation to the production event. Run a controlled capability test before
                  enabling a schedule.
                </p>
                <Link
                  href="/integrations"
                  className="inline-flex rounded-lg border border-border px-3 py-2 text-sm"
                >
                  Open integrations
                </Link>
                <div className="border-t border-border pt-3">
                  <h3 className="font-semibold">Execution authorization</h3>
                  <p className="text-sm text-muted">
                    Current mode: {data.exclusive ? 'Exclusive autonomous execution' : 'Interactive'}.
                    Switching to exclusive mode disables broad hosted interactive operations; stop legacy
                    production first.
                  </p>
                  <Button
                    disabled={busy || (!data.exclusive && !data.subscriptions.length)}
                    onClick={() => void flip()}
                  >
                    {data.exclusive ? 'Restore interactive mode' : 'Enable exclusive mode'}
                  </Button>
                </div>
              </div>
              {capacity}
              {data.exclusive && (
                <div className="rounded border border-border p-2 text-sm">
                  <p>
                    Concurrent local access: {data.parallelReads ? 'read-only enabled' : 'disabled'}. Uses the
                    separate owner local credential; hosted agent writes remain isolated. This does not enable
                    concurrent hosted interactive writes.
                  </p>
                  <Button
                    disabled={busy}
                    onClick={() => void perform('/parallel-reads', { enabled: !data.parallelReads })}
                  >
                    {data.parallelReads ? 'Disable parallel reads' : 'Enable parallel local reads'}
                  </Button>
                </div>
              )}
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5 space-y-2">
                <h3 className="font-semibold">GPU workers</h3>
                {data.workers.length ? (
                  data.workers.map((w) => (
                    <p key={w.id} className="text-sm">
                      {w.name}
                    </p>
                  ))
                ) : (
                  <p className="text-sm text-muted">No enabled workers.</p>
                )}
                <Link href="/comfy" className="text-sm underline">
                  Manage generation workers
                </Link>
              </div>
              <details className="rounded border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  Daily resource headroom and provider evidence
                </summary>
                <p className="mt-2 text-xs">
                  Unreserved capacity: {Math.max(0, data.budgetHeadroom.tasks)} tasks ·{' '}
                  {Math.max(0, data.budgetHeadroom.images)} images ·{' '}
                  {Math.max(0, data.budgetHeadroom.renders)} renders ·{' '}
                  {Math.max(0, data.budgetHeadroom.credits)} vidIQ credits.
                </p>
                {data.capabilityEvidence.length === 0 && (
                  <p className="mt-2 text-muted">
                    No completed capability evidence yet. Run a controlled pilot before enabling a schedule.
                  </p>
                )}
                {data.capabilityEvidence.map((e) => (
                  <p key={e.subscriptionId + e.capability} className="mt-1 text-xs">
                    {e.subscriptionId.slice(0, 10)} · {e.capability} · {e.fresh ? e.status : 'STALE'} ·{' '}
                    {new Date(e.observedAt).toLocaleString()}
                  </p>
                ))}
              </details>
              <div className="rounded-xl border border-border bg-panel p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">Advanced diagnostics</h3>
                  <Button size="sm" onClick={() => setDiagnostics(!diagnostics)}>
                    {diagnostics ? 'Hide diagnostics' : 'Open diagnostics'}
                  </Button>
                </div>
                {diagnostics && <AgentTasksCard />}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function GeneratedScenePreview({ result, brandId }: { result: unknown; brandId: string | null }) {
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('SCENE');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!result || typeof result !== 'object') return null;
  const row = result as Record<string, unknown>;
  const fileId = row.fileId;
  if (
    row.taskType !== 'IMAGE_GENERATION' ||
    typeof fileId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fileId)
  )
    return null;
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border p-2">
      <div className="max-w-48 overflow-hidden rounded-md">
        <ImageThumb fileId={fileId} />
      </div>
      <p className="text-xs text-muted">
        Generated project asset. It is not automatically a canonical identity reference.
      </p>
      {brandId && (
        <details>
          <summary className="cursor-pointer text-xs font-medium">Approve for future reuse</summary>
          <div className="space-y-2 pt-2">
            <select
              className="w-full rounded-lg border border-border bg-panel p-2 text-sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={busy}
            >
              {['SCENE', 'WARDROBE', 'LOCATION', 'EQUIPMENT', 'UNCATEGORIZED'].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <input
              className="w-full rounded-lg border border-border bg-panel p-2 text-sm"
              aria-label="Asset reuse description"
              placeholder="Describe the approved asset"
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={busy}
            />
            <Button
              size="sm"
              disabled={busy || !description.trim()}
              onClick={async () => {
                if (
                  !window.confirm(
                    'Approve this image for future reuse after reviewing it? This does not replace canonical identity.',
                  )
                )
                  return;
                setBusy(true);
                setMessage('');
                try {
                  await post(path + '/assets/' + brandId, {
                    fileId,
                    category,
                    description: description.trim(),
                    approved: true,
                  });
                  setMessage('Approved in the creator asset catalogue.');
                } catch (e) {
                  setMessage(e instanceof Error ? e.message : 'Approval failed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Approve asset
            </Button>
            {message && <p className="text-xs text-muted">{message}</p>}
          </div>
        </details>
      )}
    </div>
  );
}
