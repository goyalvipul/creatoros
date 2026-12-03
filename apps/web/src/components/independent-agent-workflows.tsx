'use client';

import { useRef, useState } from 'react';
import { Bot, Workflow, Search, Download, Upload, Plus, ChevronRight, FlaskConical, Cpu } from 'lucide-react';
import { Button, Badge, Dialog } from '@/components/ui';
import { ApiError, post } from '@/lib/api';
import { AgentWorkflowBuilder, defaultStages, type WorkflowStage } from '@/components/agent-workflow-builder';
import { WorkflowDagBuilder, type DagNode } from '@/components/workflow-dag-builder';
import type { Config } from '@/components/agent-studio-card';
import { WorkflowConfigurationFields } from '@/components/workflow-configuration-fields';
import type { SkillVersion } from '@/components/agent-knowledge';

const base = '/integrations/ai-gateway/agent-studio';
const field = 'block w-full min-w-0 rounded-lg border border-border bg-panel p-2 text-sm';
type RoleStage = WorkflowStage | 'IMAGE_REVIEW';
const stages: RoleStage[] = [
  'RESEARCH',
  'REFERENCE_INGESTION',
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'PRODUCTION_PLANNING',
  'ASSET_PLANNING',
  'IMAGE_GENERATION',
  'IMAGE_REVIEW',
  'AUDIO_PREPARATION',
  'RENDER',
  'VIDEO_REVIEW',
  'SEO_GENERATION',
  'THUMBNAIL',
  'FINALIZE',
  'ANALYTICS_REVIEW',
];
const label = (s: string) => s.replaceAll('_', ' ').toLowerCase();
type RoleInput = { name: string; stage: RoleStage; instructions: string };
export type ReusableRole = RoleInput & { id: string; revision: number };
type Binding = { stage: RoleStage; agentId: string; revision: number };
type Definition = { schemaVersion: 1 | 2; kind: 'workflow'; config: Config; bindings: Binding[] };

function voiceSignature(config: Config) {
  const voice = config.ttsAudio;
  return JSON.stringify([
    config.inheritCreatorVoice === true,
    voice?.provider ?? (voice ? 'QWEN_LEGACY' : null),
    voice?.provider === 'VOICESTUDIO'
      ? [
          voice.workerId,
          voice.workerMode ?? 'PINNED',
          voice.profileId,
          voice.profileRevision,
          voice.creatorId,
          voice.speed,
          voice.rightsConfirmed,
        ]
      : voice
        ? [voice.voice, voice.rightsConfirmed]
        : null,
  ]);
}

function workflowSaveError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 502 || error.status === 504 || error.status === 0)
      return (
        error.message +
        ' — save outcome may be uncertain. Verify the saved workflow revision before retrying.'
      );
    const details = error.details;
    const issues = Array.isArray(details)
      ? details
      : details && typeof details === 'object' && 'issues' in details && Array.isArray(details.issues)
        ? details.issues
        : [];
    const messages = issues
      .slice(0, 8)
      .map((issue: unknown) => {
        if (!issue || typeof issue !== 'object' || !('message' in issue) || typeof issue.message !== 'string')
          return '';
        const path = 'path' in issue && Array.isArray(issue.path) ? issue.path.join('.') : '';
        return (path ? path + ': ' : '') + issue.message;
      })
      .filter(Boolean);
    return [error.message, ...messages].join(' · ');
  }
  return error instanceof Error ? error.message : 'Workflow request failed.';
}
export type ComposedWorkflow = {
  id: string;
  executorId: string;
  name: string;
  revision: number;
  enabled: boolean;
  lastError?: string | null;
  definition: Definition;
};
type Legacy = { id: string; name: string; config: Config };
type Option = { id: string; name: string };
function download(value: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
async function readJson(file: File): Promise<unknown> {
  if (file.size > 256 * 1024) throw new Error('JSON must be 256 KB or smaller.');
  return JSON.parse(await file.text()) as unknown;
}

const nativeRoles = ['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'];
const groups: { name: string; stages: RoleStage[] }[] = [
  {
    name: 'Research & strategy',
    stages: ['RESEARCH', 'CONTENT_STRATEGY', 'SCRIPT_GENERATION', 'ANALYTICS_REVIEW'],
  },
  {
    name: 'Creative & planning',
    stages: ['PRODUCTION_PLANNING', 'ASSET_PLANNING', 'IMAGE_GENERATION', 'THUMBNAIL'],
  },
  { name: 'Quality & publishing', stages: ['IMAGE_REVIEW', 'VIDEO_REVIEW', 'SEO_GENERATION'] },
  { name: 'Native operations', stages: ['REFERENCE_INGESTION', 'AUDIO_PREPARATION', 'RENDER', 'FINALIZE'] },
];
const roleDescriptions: Record<RoleStage, string> = {
  RESEARCH: 'Find relevant content and analyze reference evidence.',
  REFERENCE_INGESTION: 'Import authorized reference media.',
  CONTENT_STRATEGY: 'Choose original concepts and content angles.',
  SCRIPT_GENERATION: 'Write scripts, dialogue and storyboards.',
  PRODUCTION_PLANNING: 'Plan shots, prompts and video segments.',
  ASSET_PLANNING: 'Plan scenes and required visual assets.',
  IMAGE_GENERATION: 'Produce creator and scene reference images.',
  IMAGE_REVIEW: 'Review identity, composition and image quality.',
  AUDIO_PREPARATION: 'Prepare authorized audio or original narration.',
  RENDER: 'Dispatch video generation to a GPU worker.',
  VIDEO_REVIEW: 'Review the exact rendered video.',
  SEO_GENERATION: 'Prepare platform-specific publishing metadata.',
  THUMBNAIL: 'Produce cover and thumbnail artwork.',
  FINALIZE: 'Verify project readiness and publishing drafts.',
  ANALYTICS_REVIEW: 'Learn from verified publication performance.',
};
export function ReusableAgentLibrary({
  roles,
  workflows,
  brands,
  onSaved,
  onPlayground,
  onWorkflows,
}: {
  roles: ReusableRole[];
  workflows: ComposedWorkflow[];
  brands: Option[];
  onSaved: () => Promise<unknown>;
  onPlayground: (role: ReusableRole) => void;
  onWorkflows: (workflowId?: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<RoleInput>({ name: '', stage: 'CONTENT_STRATEGY', instructions: '' });
  const [id, setId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [testRole, setTestRole] = useState<ReusableRole | null>(null);
  const [fixture, setFixture] = useState('');
  const [testResult, setTestResult] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [usageFilter, setUsageFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState('');
  const [revision, setRevision] = useState<number | null>(null);
  const [view, setView] = useState('Overview');
  const [layout, setLayout] = useState<'Cards' | 'Compact' | 'Coverage'>('Cards');
  const [inspecting, setInspecting] = useState(false);
  const latest = roles.filter((r, i) => roles.findIndex((x) => x.id === r.id) === i);
  function uses(agentId: string, rev?: number) {
    return workflows.flatMap((w) => {
      const bindings = [...w.definition.bindings, ...(w.definition.config.dag ?? [])].filter(
        (b) => b.agentId === agentId && (rev === undefined || b.revision === rev),
      );
      return bindings.length ? [{ workflow: w, bindings }] : [];
    });
  }
  const visible = latest.filter(
    (r) =>
      (r.name + ' ' + label(r.stage) + ' ' + r.instructions).toLowerCase().includes(search.toLowerCase()) &&
      (category === 'ALL' || groups.find((g) => g.name === category)?.stages.includes(r.stage)) &&
      (usageFilter === 'ALL' ||
        (usageFilter === 'USED' && uses(r.id).length > 0) ||
        (usageFilter === 'UNUSED' && uses(r.id).length === 0) ||
        (usageFilter === 'NATIVE' && nativeRoles.includes(r.stage))),
  );
  const current = latest.find((r) => r.id === selectedId);
  const versions = roles.filter((r) => r.id === current?.id).sort((a, b) => b.revision - a.revision);
  const selected =
    (current?.id === selectedId ? versions.find((r) => r.revision === revision) : undefined) ?? current;
  const selectedUses = selected ? uses(selected.id, selected.revision) : [];
  function selectRole(r: ReusableRole) {
    if (open && !window.confirm('Discard unsaved role changes?')) return;
    setSelectedId(r.id);
    setRevision(null);
    setOpen(false);
    setTestRole(null);
    setView('Overview');
    setInspecting(true);
    setError('');
    setNotice('');
  }
  function editRole(r?: ReusableRole, clone = false, stage: RoleStage = 'CONTENT_STRATEGY') {
    if (open && !window.confirm('Discard unsaved role changes?')) return;
    setDraft(
      r
        ? { name: r.name + (clone ? ' copy' : ''), stage: r.stage, instructions: r.instructions }
        : { name: '', stage, instructions: '' },
    );
    setId(r && !clone ? r.id : null);
    setOpen(true);
    setInspecting(true);
    setTestRole(null);
    setError('');
    setNotice('');
  }
  async function save(envelope: unknown, editing: string | null) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await post<ReusableRole>(
        base + '/reusable-agents' + (editing ? '/' + editing : ''),
        envelope,
      );
      await onSaved();
      setSelectedId(saved.id);
      setRevision(saved.revision);
      setSearch('');
      setCategory('ALL');
      setUsageFilter('ALL');
      setView('Overview');
      setInspecting(true);
      setOpen(false);
      setId(null);
      setNotice('Saved ' + saved.name + ' · v' + saved.revision + '. Existing workflow pins are unchanged.');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Cannot save reusable agent.';
      const details =
        e instanceof ApiError && Array.isArray(e.details)
          ? e.details.map((d: { path?: string; message?: string }) =>
              [d.path, d.message].filter(Boolean).join(': '),
            )
          : [];
      setError([message, ...details].join('\n'));
    } finally {
      setBusy(false);
    }
  }
  function closeInspector() {
    if (busy || (open && !window.confirm('Discard unsaved role changes?'))) return;
    setInspecting(false);
    setOpen(false);
    setTestRole(null);
    setError('');
  }
  function exportRole(r: RoleInput) {
    download(
      {
        schemaVersion: 1,
        kind: 'reusable-agent',
        agent: { name: r.name, stage: r.stage, instructions: r.instructions },
      },
      'kemokem-reusable-agent.json',
    );
  }
  function startFixture(r: ReusableRole) {
    if (open && !window.confirm('Discard unsaved role changes?')) return;
    setOpen(false);
    setTestRole(r);
    setTestResult('');
    setError('');
    setFixture(
      JSON.stringify(
        {
          input: {
            taskType: r.stage === 'THUMBNAIL' ? 'IMAGE_GENERATION' : r.stage,
            brandId: '',
            projectId: null,
            instructions: 'Provide a meaningful test brief for the selected creator.',
          },
        },
        null,
        2,
      ),
    );
  }
  return (
    <section className="space-y-4 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Reusable agent library</h2>
          <p className="text-sm text-muted">
            Define roles once. Bind exact revisions in any creator workflow.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            aria-label="Import reusable agent JSON (creates a new role)"
            accept=".json,application/json"
            hidden
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                await save(await readJson(file), null);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Invalid JSON.');
              }
            }}
          />
          <Button
            disabled={busy}
            onClick={() => {
              if (!open || window.confirm('Replace unsaved role changes with imported JSON?'))
                fileInput.current?.click();
            }}
          >
            <Upload className="size-4" /> Import role JSON
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              exportRole({
                name: 'New reusable role',
                stage: 'CONTENT_STRATEGY',
                instructions: 'Describe this role and its required output.',
              })
            }
          >
            <Download className="size-4" /> JSON template
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => editRole()}>
            <Plus className="size-4" /> New reusable agent
          </Button>
        </div>
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [latest.length, 'Reusable agents'],
          [latest.filter((r) => uses(r.id).length).length, 'In workflows'],
          [latest.filter((r) => !nativeRoles.includes(r.stage)).length, 'ChatGPT roles'],
          [latest.filter((r) => nativeRoles.includes(r.stage)).length, 'Native roles'],
        ].map(([value, name]) => (
          <div key={name} className="rounded-xl border border-border bg-panel px-4 py-3">
            <strong className="text-xl">{value}</strong>
            <p className="text-xs text-muted">{name}</p>
          </div>
        ))}
      </div>
      {!inspecting && error && (
        <p role="alert" className="text-sm text-bad whitespace-pre-wrap break-words">
          {error}
        </p>
      )}
      {!inspecting && notice && (
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      )}
      <section className="space-y-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 grow">
            <Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden />
            <input
              className={field + ' pl-9'}
              aria-label="Search reusable agents"
              placeholder="Search roles or capabilities"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div
            className="flex flex-wrap gap-1 rounded-lg border border-border p-1"
            aria-label="Agent library views"
          >
            {(['Cards', 'Compact', 'Coverage'] as const).map((mode) => (
              <Button
                key={mode}
                size="sm"
                variant={layout === mode ? 'primary' : 'ghost'}
                aria-pressed={layout === mode}
                onClick={() => setLayout(mode)}
              >
                {mode}
              </Button>
            ))}
          </div>
        </div>
        {layout !== 'Coverage' ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-muted">
                Category
                <select className={field} value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="ALL">All categories</option>
                  {groups.map((g) => (
                    <option key={g.name}>{g.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-muted">
                Usage
                <select
                  className={field}
                  value={usageFilter}
                  onChange={(e) => setUsageFilter(e.target.value)}
                >
                  <option value="ALL">All roles</option>
                  <option value="USED">In workflows</option>
                  <option value="UNUSED">Not used</option>
                  <option value="NATIVE">Native operations</option>
                </select>
              </label>
              <p className="ml-auto text-xs text-muted">
                {visible.length} of {latest.length} agents
              </p>
            </div>
            {groups.map((g) => {
              const list = visible.filter((r) => g.stages.includes(r.stage));
              return list.length ? (
                <section key={g.name} className="space-y-2 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{g.name}</h3>
                    <span className="text-xs text-muted">{list.length} agents</span>
                  </div>
                  {g.name === 'Native operations' && (
                    <p className="text-xs text-muted">Executed by Kemokem, not by a ChatGPT prompt.</p>
                  )}
                  <div
                    className={layout === 'Cards' ? 'grid gap-2 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-1'}
                  >
                    {list.map((r) => {
                      const count = uses(r.id).length;
                      return (
                        <article
                          key={r.id}
                          className="min-w-0 rounded-xl border border-border bg-panel hover:border-accent"
                        >
                          <button
                            type="button"
                            aria-label={'Inspect ' + r.name}
                            className={
                              layout === 'Cards'
                                ? 'flex min-h-36 w-full flex-col gap-2 p-3 text-left'
                                : 'flex w-full min-w-0 items-center gap-3 p-3 text-left'
                            }
                            onClick={() => selectRole(r)}
                          >
                            <span className="flex items-center gap-2">
                              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-panel2">
                                {nativeRoles.includes(r.stage) ? (
                                  <Cpu className="size-4 text-muted" />
                                ) : (
                                  <Bot className="size-4 text-muted" />
                                )}
                              </span>
                              {layout === 'Cards' && (
                                <span className="text-xs text-muted">{label(r.stage)}</span>
                              )}
                            </span>
                            <span className="min-w-0 grow">
                              <strong className="block text-sm break-words">{r.name}</strong>
                              {layout === 'Cards' && (
                                <span className="mt-1 block text-xs text-muted">
                                  {roleDescriptions[r.stage]}
                                </span>
                              )}
                            </span>
                            <span
                              className={
                                layout === 'Cards'
                                  ? 'flex w-full items-center justify-between gap-2 border-t border-border pt-2'
                                  : 'flex shrink-0 items-center gap-2'
                              }
                            >
                              <span className="text-xs text-muted">v{r.revision}</span>
                              <span className="text-xs text-muted">
                                {count ? count + ' workflows' : 'Unused'}
                              </span>
                              <ChevronRight className="size-4 shrink-0 text-muted" />
                            </span>
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ) : null;
            })}
            {!visible.length && (
              <p className="rounded-xl border border-border p-4 text-sm text-muted">
                {latest.length
                  ? 'No matching agents. Adjust the filters.'
                  : 'No reusable agents yet. Create or import your first role.'}
              </p>
            )}
          </>
        ) : (
          <section className="space-y-3">
            <div className="rounded-xl border border-border bg-panel p-4">
              <h3 className="font-semibold">Production capability coverage</h3>
              <p className="mt-1 text-sm text-muted">
                {stages.filter((stage) => latest.some((r) => r.stage === stage)).length} of {stages.length}{' '}
                capabilities have a reusable role. Role presence is not proof of provider or execution
                readiness.
              </p>
            </div>
            {groups.map((g) => (
              <section key={g.name} className="space-y-2">
                <h3 className="font-medium">{g.name}</h3>
                {g.stages
                  .filter((stage) =>
                    (
                      label(stage) +
                      ' ' +
                      roleDescriptions[stage] +
                      ' ' +
                      latest
                        .filter((r) => r.stage === stage)
                        .map((r) => r.name)
                        .join(' ')
                    )
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((stage) => {
                    const matching = latest.filter((r) => r.stage === stage);
                    return (
                      <div
                        key={stage}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-panel p-3"
                      >
                        <div className="min-w-0 grow">
                          <strong className="block text-sm capitalize">{label(stage)}</strong>
                          <p className="text-xs text-muted">{roleDescriptions[stage]}</p>
                        </div>
                        <Badge tone={matching.length ? 'ok' : 'warn'}>
                          {matching.length ? matching.length + ' role(s)' : 'Missing role'}
                        </Badge>
                        {matching.length ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setLayout('Cards');
                              setCategory(g.name);
                              setUsageFilter('ALL');
                              setSearch(label(stage));
                            }}
                          >
                            View roles
                          </Button>
                        ) : (
                          <Button size="sm" disabled={busy} onClick={() => editRole(undefined, false, stage)}>
                            Create role
                          </Button>
                        )}
                      </div>
                    );
                  })}
              </section>
            ))}
          </section>
        )}
      </section>
      <Dialog
        open={inspecting}
        onClose={closeInspector}
        title={open ? (id ? 'New agent revision' : 'New reusable agent') : 'Agent details'}
        drawer
      >
        <section aria-label="Agent inspector" className="min-w-0 space-y-4">
          {error && (
            <p role="alert" className="text-sm text-bad whitespace-pre-wrap break-words">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-muted">
              {notice}
            </p>
          )}
          {open ? (
            <>
              <div>
                <h3 className="font-semibold">
                  {id ? 'Create immutable revision' : 'Create reusable agent'}
                </h3>
                <p className="text-xs text-muted">
                  Saving never changes an existing workflow pin or starts execution.
                </p>
              </div>
              <div className="space-y-2 rounded-lg border border-border p-3">
                <label className="block text-sm">
                  Reusable agent name
                  <input
                    className={field}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </label>
                <label className="block text-sm">
                  Capability
                  <select
                    className={field}
                    disabled={!!id}
                    value={draft.stage}
                    onChange={(e) =>
                      setDraft({ ...draft, stage: e.target.value as RoleStage, instructions: '' })
                    }
                  >
                    {stages.map((stage) => (
                      <option key={stage} value={stage}>
                        {label(stage)}
                      </option>
                    ))}
                  </select>
                </label>
                {!['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'].includes(
                  draft.stage,
                ) && (
                  <label className="block text-sm">
                    Default role instructions
                    <textarea
                      className={field}
                      rows={4}
                      maxLength={2000}
                      value={draft.instructions}
                      onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                    />
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    busy={busy}
                    disabled={!draft.name.trim()}
                    onClick={() => void save({ schemaVersion: 1, kind: 'reusable-agent', agent: draft }, id)}
                  >
                    Save reusable agent
                  </Button>
                  <Button
                    onClick={() => {
                      if (window.confirm('Discard unsaved role changes?')) {
                        setOpen(false);
                        if (!current) setInspecting(false);
                      }
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </>
          ) : selected ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted">{label(selected.stage)}</p>
                  <h3 className="text-lg font-semibold break-words">{selected.name}</h3>
                  <p className="text-xs text-muted">
                    {nativeRoles.includes(selected.stage) ? 'Kemokem native operation' : 'ChatGPT MCP role'} ·
                    Creator independent
                  </p>
                </div>
                <Badge>v{selected.revision}</Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                {!nativeRoles.includes(selected.stage) && (
                  <Button variant="primary" onClick={() => onPlayground(selected)}>
                    <FlaskConical className="size-4" /> Open in Playground
                  </Button>
                )}
                <Button onClick={() => editRole(selected)}>New revision</Button>
                <Button onClick={() => editRole(selected, true)}>Clone role</Button>
                <Button onClick={() => exportRole(selected)}>
                  <Download className="size-4" /> Export role JSON
                </Button>
              </div>
              <nav
                aria-label="Agent detail views"
                className="flex flex-wrap gap-1 border-b border-border pb-2"
              >
                {['Overview', 'Instructions', 'Workflows', 'Revisions'].map((v) => (
                  <Button
                    key={v}
                    size="sm"
                    variant={view === v ? 'primary' : 'ghost'}
                    onClick={() => {
                      setView(v);
                      setTestRole(null);
                    }}
                  >
                    {v}
                  </Button>
                ))}
              </nav>
              {view === 'Overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-border p-3">
                      <strong className="text-xl">{uses(selected.id).length}</strong>
                      <p className="text-xs text-muted">Workflows using any revision</p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <strong className="text-xl">v{current?.revision}</strong>
                      <p className="text-xs text-muted">Latest revision</p>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-medium">Responsibility</h4>
                    <p className="mt-1 text-sm text-muted">{roleDescriptions[selected.stage]}</p>
                  </div>
                  <div>
                    <h4 className="font-medium">Execution provider</h4>
                    <p className="mt-1 text-sm text-muted">
                      {nativeRoles.includes(selected.stage) ? 'Kemokem native execution' : 'ChatGPT via MCP'}
                    </p>
                  </div>
                  <p className="text-xs text-muted">
                    A saved role does not prove runtime readiness. Test the role and review workflow bindings
                    before enabling a schedule.
                  </p>
                  <Button size="sm" onClick={() => setView('Instructions')}>
                    Inspect instructions
                  </Button>
                  {!nativeRoles.includes(selected.stage) && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setView('Instructions');
                        startFixture(selected);
                      }}
                    >
                      Test role
                    </Button>
                  )}
                </div>
              )}
              {view === 'Instructions' && (
                <>
                  <div className="flex flex-wrap justify-between gap-2 items-center">
                    <h4 className="font-medium">Role instructions</h4>
                    <label className="text-xs text-muted">
                      Inspect revision
                      <select
                        className={field}
                        value={selected.revision}
                        onChange={(e) => {
                          setRevision(Number(e.target.value));
                          setTestRole(null);
                        }}
                      >
                        {versions.map((v) => (
                          <option key={v.revision} value={v.revision}>
                            v{v.revision}
                            {v.revision === current?.revision ? ' · latest' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="rounded-lg bg-panel2 p-4 text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {selected.instructions ||
                      'Native operation. Execution is handled by Kemokem, not ChatGPT instructions.'}
                  </p>
                  {!nativeRoles.includes(selected.stage) && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted">
                        Validate the input/output contract without spending provider credits.
                      </p>
                      <Button size="sm" onClick={() => startFixture(selected)}>
                        Test role
                      </Button>
                    </div>
                  )}
                </>
              )}
              {view === 'Workflows' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-medium">Workflow bindings · v{selected.revision}</h4>
                    <Button size="sm" onClick={() => onWorkflows()}>
                      <Workflow className="size-4" /> Open workflows
                    </Button>
                  </div>
                  {selectedUses.map(({ workflow: w, bindings }) => (
                    <div key={w.id} className="rounded-lg border border-border p-3 space-y-1">
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong className="text-sm break-words">{w.name}</strong>
                        <Badge tone={w.enabled ? 'ok' : 'warn'}>{w.enabled ? 'Enabled' : 'Disabled'}</Badge>
                      </div>
                      <p className="text-xs text-muted">
                        {brands.find((b) => b.id === w.definition.config.brandId)?.name ?? 'Creator'} ·
                        workflow v{w.revision}
                      </p>
                      {bindings.map((b, i) => (
                        <p key={i} className="text-xs text-muted break-words">
                          {'id' in b ? String(b.id) : label(b.stage)} · role v{b.revision}
                        </p>
                      ))}
                      <Button size="sm" onClick={() => onWorkflows(w.id)}>
                        Open {w.name}
                      </Button>
                    </div>
                  ))}
                  {!selectedUses.length && (
                    <p className="text-sm text-muted">
                      No saved workflow uses this revision. Other revisions may still be pinned.
                    </p>
                  )}
                </>
              )}
              {view === 'Revisions' && (
                <>
                  <h4 className="font-medium">Immutable revision history</h4>
                  {versions.map((v) => (
                    <button
                      key={v.revision}
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-border p-3 text-left"
                      aria-pressed={selected.revision === v.revision}
                      onClick={() => {
                        setRevision(v.revision);
                        setView('Instructions');
                      }}
                    >
                      <span>
                        <strong className="text-sm">
                          v{v.revision}
                          {v.revision === current?.revision ? ' · Latest' : ''}
                        </strong>
                        <span className="block text-xs text-muted">
                          {uses(v.id, v.revision).length} workflows pinned
                        </span>
                      </span>
                      <ChevronRight className="size-4 text-muted" />
                    </button>
                  ))}
                </>
              )}
              {testRole && testRole.id === selected.id && testRole.revision === selected.revision && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <h3 className="font-medium">
                    Test {testRole.name} · v{testRole.revision}
                  </h3>
                  <p className="text-xs text-muted">
                    Validate a typed input fixture and optional expected result. No provider call, upload or
                    render is performed.
                  </p>
                  <textarea
                    className={field}
                    rows={10}
                    aria-label="Agent test fixture"
                    value={fixture}
                    onChange={(e) => setFixture(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      busy={busy}
                      onClick={async () => {
                        setBusy(true);
                        setError('');
                        setTestResult('');
                        try {
                          const data: unknown = JSON.parse(fixture);
                          const result = await post(base + '/reusable-agents/' + testRole.id + '/test', {
                            ...(data as object),
                            revision: testRole.revision,
                          });
                          setTestResult(JSON.stringify(result, null, 2));
                        } catch (e) {
                          setError(e instanceof Error ? e.message : 'Fixture failed.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Validate fixture
                    </Button>
                    <Button onClick={() => setTestRole(null)}>Close test</Button>
                  </div>
                  {testResult && (
                    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">
                      {testResult}
                    </pre>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center">
              <Bot className="mx-auto size-8 text-muted" />
              <h3 className="font-medium mt-2">Select an agent</h3>
              <p className="text-sm text-muted">
                Inspect its instructions, revisions and workflow usage here.
              </p>
            </div>
          )}
        </section>
      </Dialog>
    </section>
  );
}

export function IndependentWorkflows({
  roles,
  workflows,
  legacy,
  blank,
  skills,
  projects,
  brands,
  workers,
  subscriptions,
  exclusive,
  onSaved,
  onHistory,
  initialWorkflowId = '',
  runs = [],
  onTestNode,
}: {
  roles: ReusableRole[];
  workflows: ComposedWorkflow[];
  legacy: Legacy[];
  blank: Config;
  skills: SkillVersion[];
  projects: { id: string; title: string; brandId: string }[];
  brands: Option[];
  workers: Option[];
  subscriptions: { id: string }[];
  exclusive: boolean;
  onSaved: () => Promise<unknown>;
  onHistory: (executorId: string, runId?: string) => void;
  initialWorkflowId?: string;
  runs?: {
    id: string;
    agentId: string;
    slot: string;
    revision: number;
    state: string;
    detail: string | null;
    createdAt?: string;
    updatedAt?: string;
    triggerRunId?: string | null;
  }[];
  onTestNode?: (workflowId: string, nodeId: string) => void;
}) {
  const [draft, setDraft] = useState<Definition | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [creator, setCreator] = useState('');
  const [status, setStatus] = useState('ALL');
  const [selectedId, setSelectedId] = useState(initialWorkflowId);
  const [view, setView] = useState<'Canvas' | 'Configuration' | 'Run History'>('Canvas');
  const switcher = useRef<HTMLDetailsElement>(null);
  const [preflight, setPreflight] = useState<{
    id: string;
    revision: number;
    canStart: boolean;
    checks: { stage: string; status: 'PASS' | 'WARNING' | 'BLOCKED'; message: string }[];
  } | null>(null);
  const [canvasDraft, setCanvasDraft] = useState<{
    id: string;
    revision: number;
    definition: Definition;
  } | null>(null);
  const canvasDirty = !!canvasDraft;
  const visible = workflows.filter(
    (w) =>
      (!creator || w.definition.config.brandId === creator) &&
      (status === 'ALL' || (status === 'ENABLED' ? w.enabled : !w.enabled)) &&
      (w.name.toLowerCase().includes(search.trim().toLowerCase()) ||
        (brands.find((b) => b.id === w.definition.config.brandId)?.name ?? '')
          .toLowerCase()
          .includes(search.trim().toLowerCase())),
  );
  const selected =
    (canvasDraft ? workflows.find((w) => w.id === canvasDraft.id) : undefined) ??
    workflows.find((w) => w.id === selectedId) ??
    visible[0];
  const canvasDefinition =
    canvasDraft && canvasDraft.id === selected?.id ? canvasDraft.definition : selected?.definition;
  const [adoptId, setAdoptId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editTab, setEditTab] = useState<
    'canvas' | 'general' | 'production' | 'audio' | 'schedule' | 'knowledge' | 'advanced'
  >('canvas');
  const [audioPending, setAudioPending] = useState(false);
  const [configEpoch, setConfigEpoch] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [advancedJson, setAdvancedJson] = useState('');
  type ImportPreview = {
    raw: unknown;
    name: string;
    roles: number;
    stages: number;
    creatorName?: string;
    reusedRoles?: number;
    subscriptionAssigned?: boolean;
  };
  const [bundle, setBundle] = useState<ImportPreview | null>(null);
  const [importCreator, setImportCreator] = useState('');
  const [importWorker, setImportWorker] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const required = draft
    ? defaultStages(
        draft.config.workflow,
        draft.config.research,
        draft.config.assetQuality ?? false,
        !!(draft.config.h3Audio || draft.config.referenceAudio || draft.config.referenceFromResearch),
        !!draft.config.referenceFromResearch,
        !!draft.config.ttsAudio,
        draft.config.durationMode === 'NARRATION',
      )
    : [];
  const graph =
    draft?.config.graph ?? required.map((stage, i) => ({ stage, dependsOn: i ? [required[i - 1]!] : [] }));
  const ltxIncomplete =
    draft?.config.workflow === 'LTX_SHORT' &&
    (!draft.config.ltx?.loraName ||
      (draft.config.ttsAudio
        ? draft.config.ttsAudio.provider !== 'VOICESTUDIO' ||
          !!draft.config.ltx?.audioFileId ||
          draft.config.ltx?.audioStartSec !== 0
        : !draft.config.ltx?.audioFileId));
  const bindingStages: RoleStage[] = [
    ...(draft?.schemaVersion === 2 ? [] : graph.map((n) => n.stage)),
    ...(draft?.config.assetQuality ? ['IMAGE_REVIEW' as const] : []),
  ];
  function requiredFor(c: Config) {
    return defaultStages(
      c.workflow,
      c.research,
      c.assetQuality ?? false,
      !!(c.h3Audio || c.referenceAudio || c.referenceFromResearch),
      !!c.referenceFromResearch,
      !!c.ttsAudio,
      c.durationMode === 'NARRATION',
    );
  }
  function reconcileDag(c: Config, old: Config): DagNode[] {
    const required = requiredFor(c),
      previous = requiredFor(old),
      existing = c.dag ?? [];
    if (JSON.stringify(required) === JSON.stringify(previous) && c.dag) return c.dag;
    const removed = new Set(previous.filter((s) => !required.includes(s)));
    const kept = existing.filter((n) => !(n.id === n.stage && removed.has(n.stage)));
    const canonical = required.map((stage, i) => {
      const n = kept.find((n) => n.id === stage);
      const candidates = roles.filter((r) => r.stage === stage);
      const unique =
        new Set(candidates.map((r) => r.id)).size === 1
          ? candidates.reduce((best, r) => (r.revision > best.revision ? r : best))
          : undefined;
      return {
        ...n,
        id: stage,
        stage,
        join: n?.join ?? 'ALL_SETTLED',
        agentId: n?.agentId ?? unique?.id,
        revision: n?.revision ?? unique?.revision,
        dependsOn: [
          ...new Set([
            ...(n?.dependsOn ?? []).filter(
              (d) =>
                !removed.has(d as WorkflowStage) &&
                !(required.includes(d as WorkflowStage) && required.indexOf(d as WorkflowStage) >= i),
            ),
            ...(i ? [required[i - 1]!] : []),
          ]),
        ],
      } as DagNode;
    });
    const extra = kept.filter((n) => !required.includes(n.id as WorkflowStage));
    return [...canonical, ...extra];
  }
  function upgrade(c: Config, bindings: Binding[]): DagNode[] {
    const stages = requiredFor(c),
      legacy = c.graph ?? stages.map((stage, i) => ({ stage, dependsOn: i ? [stages[i - 1]!] : [] }));
    return legacy.map((n) => {
      const role = bindings.find((b) => b.stage === n.stage);
      const legacyNode = n as import('@/components/agent-workflow-builder').WorkflowNode;
      return {
        id: n.stage,
        stage: n.stage,
        dependsOn: n.dependsOn,
        join: 'ALL_SETTLED',
        agentId: role?.agentId,
        revision: role?.revision,
        instructions: legacyNode.instructions,
        condition: legacyNode.condition
          ? {
              expression: {
                op: legacyNode.condition.operator,
                source: { nodeId: legacyNode.condition.stage, path: legacyNode.condition.path },
                value: legacyNode.condition.value,
              },
              onFalse: legacyNode.condition.onFalse,
            }
          : undefined,
        mappings: legacyNode.mappings?.map((m) => ({
          nodeId: m.stage,
          path: m.path,
          name: m.name,
          target: 'context',
          required: m.required,
          transform: 'NONE',
        })),
      };
    });
  }
  function updateConfig(patch: Partial<Config>) {
    setDraft((old) => {
      if (!old) return old;
      const config = { ...old.config, ...patch };
      if (old.schemaVersion === 2) {
        config.graph = undefined;
        config.parallelCreative = false;
        config.dag = reconcileDag(config, old.config);
      }
      const reviewRoles = roles.filter((r) => r.stage === 'IMAGE_REVIEW');
      const review =
        new Set(reviewRoles.map((r) => r.id)).size === 1
          ? reviewRoles.reduce((best, r) => (r.revision > best.revision ? r : best))
          : undefined;
      const bindings =
        config.assetQuality && !old.bindings.some((b) => b.stage === 'IMAGE_REVIEW') && review
          ? [
              ...old.bindings,
              { stage: 'IMAGE_REVIEW' as const, agentId: review.id, revision: review.revision },
            ]
          : old.bindings;
      return { ...old, config, bindings };
    });
    setNotice('');
  }
  async function inspectReadiness(w: ComposedWorkflow) {
    setBusy(true);
    setError('');
    try {
      const result = await post<Omit<NonNullable<typeof preflight>, 'id'>>(
        base + '/workflows/' + w.id + '/preflight',
        {},
      );
      setPreflight({ ...result, id: w.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not inspect readiness.');
    } finally {
      setBusy(false);
    }
  }
  async function runWorkflow(w: ComposedWorkflow) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const run = await post<{ id: string }>(base + '/workflows/' + w.id + '/run', {});
      if (!run?.id) throw new Error('Run admission returned no execution ID.');
      await onSaved();
      onHistory(w.executorId, run.id);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Cannot start workflow. Open Run history to inspect existing executions.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function action(path: string, body: unknown, close = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await post<{ id: string; revision: number; definition?: Definition }>(
        base + path,
        body,
      );
      const submitted = body as Partial<Definition> | null;
      const isDefinition = submitted?.kind === 'workflow' && !!submitted.config;
      if (
        isDefinition &&
        (!response?.definition ||
          !response.revision ||
          voiceSignature(response.definition.config) !== voiceSignature(submitted.config!))
      ) {
        throw new Error(
          'Server did not confirm the requested voice configuration. Verify the saved revision before retrying.',
        );
      }
      let refreshed = true;
      try {
        await onSaved();
      } catch {
        refreshed = false;
      }
      if (close) {
        if (!id) {
          setSearch(draft?.config.name ?? '');
          setCreator('');
          setStatus('ALL');
          setSelectedId('');
        }
        if (isDefinition && response.id) setSelectedId(response.id);
        setDraft(null);
        setId(null);
        setAdoptId(null);
      }
      setNotice(
        (isDefinition
          ? 'Saved workflow revision ' + response.revision + ' with confirmed voice configuration.'
          : 'Changes saved.') +
          (refreshed ? '' : ' List refresh failed; reload before starting another execution.'),
      );
      return true;
    } catch (e) {
      setError(workflowSaveError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function editCanvas(w: ComposedWorkflow, patch: Partial<Config>) {
    if (w.enabled || busy) return;
    setSelectedId(w.id);
    setCanvasDraft((old) => {
      const definition = old?.id === w.id ? old.definition : w.definition;
      return {
        id: w.id,
        revision: old?.id === w.id ? old.revision : w.revision,
        definition: { ...definition, config: { ...definition.config, ...patch } },
      };
    });
    setNotice('');
  }
  async function saveCanvas(w: ComposedWorkflow) {
    if (!canvasDraft || canvasDraft.id !== w.id || w.enabled || busy) return;
    if (w.revision !== canvasDraft.revision) {
      setError('The saved revision changed. Discard this canvas draft and reload the latest workflow.');
      return;
    }
    const definition = canvasDraft.definition;
    const stageSet = new Set<RoleStage>([
      ...(definition.schemaVersion === 2
        ? []
        : (definition.config.graph?.map((n) => n.stage) ?? requiredFor(definition.config))),
      ...(definition.config.assetQuality ? ['IMAGE_REVIEW' as const] : []),
    ]);
    if (
      await action('/workflows/' + w.id, {
        ...definition,
        bindings: definition.bindings.filter((b) => stageSet.has(b.stage)),
      })
    ) {
      setCanvasDraft(null);
    }
  }
  function newDraft(adopt = false, version: 1 | 2 = 2, from = source) {
    const selected = legacy.find((a) => a.id === from);
    const config = structuredClone(selected?.config ?? blank);
    config.name = selected ? selected.name + (adopt ? '' : ' workflow') : '';
    setAdoptId(adopt ? (selected?.id ?? null) : null);
    if (version === 2) {
      config.dag = upgrade(config, []);
      config.graph = undefined;
      config.parallelCreative = false;
    } else config.dag = undefined;
    setDraft({ schemaVersion: version, kind: 'workflow', config, bindings: [] });
    setId(null);
    setAdvanced(false);
    setAudioPending(false);
    setEditTab('canvas');
    setConfigEpoch((n) => n + 1);
    setError('');
    setNotice('');
    if (switcher.current) switcher.current.open = false;
  }
  function load(w: ComposedWorkflow, clone: boolean) {
    const definition = structuredClone(w.definition);
    if (clone) definition.config.name += ' copy';
    setSelectedId(w.id);
    setDraft(definition);
    setId(clone ? null : w.id);
    setAdoptId(null);
    setAdvanced(false);
    setAudioPending(false);
    setEditTab(clone ? 'canvas' : 'general');
    setConfigEpoch((n) => n + 1);
    setError('');
    setNotice('');
  }
  function workflowActions(w: ComposedWorkflow) {
    return (
      <details className="relative">
        <summary
          aria-label="Workflow actions"
          title="Workflow actions"
          className="cursor-pointer list-none rounded-lg border border-border px-3 py-1.5 text-sm font-semibold"
        >
          ···
        </summary>
        <div className="absolute right-0 top-full z-30 mt-1 flex w-56 flex-col gap-1 rounded-xl border border-border bg-panel p-2 shadow-lg">
          <Button size="sm" disabled={busy || canvasDirty || w.enabled} onClick={() => load(w, false)}>
            Edit workflow
          </Button>
          <Button size="sm" disabled={canvasDirty} onClick={() => load(w, true)}>
            Clone workflow
          </Button>
          <Button
            size="sm"
            disabled={busy || canvasDirty || w.enabled}
            onClick={() => {
              if (
                window.confirm(
                  'Delete this workflow? Past runs, assets and shared agents are preserved. Stop unresolved runs first.',
                )
              )
                void action('/workflows/' + w.id + '/delete', {});
            }}
          >
            Delete workflow
          </Button>
          <Button
            size="sm"
            disabled={canvasDirty}
            onClick={() => download(w.definition, 'kemokem-workflow.json')}
          >
            Export workflow JSON
          </Button>
          <Button
            size="sm"
            disabled={canvasDirty}
            onClick={() => {
              const allBindings = [
                ...w.definition.bindings.map((b) => ({
                  ...b,
                  nodeId: undefined as string | undefined,
                })),
                ...(w.definition.config.dag ?? []).map((n) => ({
                  stage: n.stage,
                  nodeId: n.id,
                  agentId: n.agentId,
                  revision: n.revision,
                })),
              ];
              const selected = allBindings.map((binding) => {
                const role = roles.find((r) => r.id === binding.agentId && r.revision === binding.revision);
                return { binding, role };
              });
              if (selected.some((x) => !x.role)) {
                setError('A pinned role revision is unavailable.');
                return;
              }
              download(
                {
                  schemaVersion: w.definition.schemaVersion,
                  kind: 'workflow-bundle',
                  agents: selected.map(({ binding, role }) => ({
                    key: binding.nodeId ?? binding.stage,
                    agent: {
                      name: role!.name,
                      stage: role!.stage,
                      instructions: role!.instructions,
                    },
                  })),
                  workflow: {
                    config: w.definition.config,
                    bindings: selected.map(({ binding }) => ({
                      stage: binding.stage,
                      nodeId: binding.nodeId,
                      agentKey: binding.nodeId ?? binding.stage,
                    })),
                  },
                },
                'kemokem-workflow-bundle.json',
              );
            }}
          >
            Export bundle
          </Button>
        </div>
      </details>
    );
  }
  return (
    <section className="min-w-0 space-y-3">
      {!draft && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-panel px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <details ref={switcher} className="relative">
              <summary className="flex max-w-[min(420px,80vw)] cursor-pointer list-none items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-semibold">
                <Workflow className="size-4 shrink-0" />
                <span className="truncate" title={selected?.name}>
                  {selected?.name ?? 'Choose workflow'}
                </span>
                <ChevronRight className="size-4 shrink-0 rotate-90" />
              </summary>
              <div className="absolute left-0 top-full z-30 mt-1 w-[min(390px,85vw)] space-y-2 rounded-xl border border-border bg-panel p-3 shadow-lg">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Workflow library</h2>
                    <p className="text-xs text-muted">
                      {workflows.length} workflows · {workflows.filter((w) => w.enabled).length} enabled
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy || canvasDirty}
                    onClick={() => newDraft(false, 2, '')}
                  >
                    <Plus className="size-4" />
                    New
                  </Button>
                </div>
                <input
                  className={field}
                  aria-label="Search workflows"
                  placeholder="Search name or creator"
                  disabled={canvasDirty}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    className={field}
                    aria-label="Creator filter"
                    value={creator}
                    disabled={canvasDirty}
                    onChange={(e) => setCreator(e.target.value)}
                  >
                    <option value="">All creators</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <select
                    className={field}
                    aria-label="Status filter"
                    value={status}
                    disabled={canvasDirty}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="ALL">All statuses</option>
                    <option value="ENABLED">Enabled</option>
                    <option value="DISABLED">Disabled</option>
                  </select>
                </div>
                <div className="max-h-72 space-y-1 overflow-auto">
                  {visible.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      disabled={canvasDirty || busy}
                      aria-pressed={selected?.id === w.id}
                      onClick={() => {
                        setSelectedId(w.id);
                        setView('Canvas');
                        if (switcher.current) switcher.current.open = false;
                      }}
                      className={
                        'w-full rounded-lg border p-2 text-left ' +
                        (selected?.id === w.id ? 'border-accent bg-panel2' : 'border-border hover:bg-panel2')
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 break-words text-sm font-medium">{w.name}</span>
                        <Badge tone={w.enabled ? 'ok' : 'warn'}>{w.enabled ? 'Enabled' : 'Disabled'}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {brands.find((b) => b.id === w.definition.config.brandId)?.name ?? 'Unknown creator'}{' '}
                        · rev {w.revision} · Schema v{w.definition.schemaVersion}
                      </p>
                    </button>
                  ))}
                  {!visible.length && <p className="p-3 text-xs text-muted">No matching workflows.</p>}
                </div>
              </div>
            </details>
            {selected && (
              <>
                <Button
                  size="sm"
                  disabled={busy || canvasDirty || (!selected.enabled && !exclusive)}
                  onClick={() =>
                    void action('/workflows/' + selected.id + '/enable', { enabled: !selected.enabled })
                  }
                >
                  {selected.enabled ? 'Disable schedule' : 'Enable schedule'}
                </Button>
                <Badge tone={selected.enabled ? 'ok' : 'warn'}>
                  {selected.enabled ? 'Enabled' : 'Disabled'}
                </Badge>
                <span className="text-xs text-muted">
                  Rev {selected.revision} · Schema v{selected.definition.schemaVersion}
                </span>
              </>
            )}
          </div>
          {selected && (
            <div className="flex flex-wrap items-center gap-1">
              <div className="flex rounded-lg border border-border bg-panel2 p-0.5">
                {(['Canvas', 'Configuration', 'Run History'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    onClick={() => setView(v)}
                    className={
                      'rounded-md px-2.5 py-1.5 text-xs font-medium ' +
                      (view === v ? 'bg-panel text-accent shadow-sm' : 'text-muted')
                    }
                  >
                    {v}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                disabled={busy || canvasDirty}
                onClick={() => void inspectReadiness(selected)}
              >
                Check readiness
              </Button>
              {workflowActions(selected)}
              <Button
                size="sm"
                variant="primary"
                disabled={
                  busy ||
                  canvasDirty ||
                  !exclusive ||
                  !subscriptions.some((s) => s.id === selected.definition.config.subscriptionId)
                }
                onClick={() => void runWorkflow(selected)}
              >
                Run workflow
              </Button>
            </div>
          )}
        </div>
      )}
      {!draft && !canvasDirty && (
        <details className="rounded-lg border border-border bg-panel px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-muted">
            Import / Templates · New from legacy
          </summary>
          <div className="mt-3 space-y-3">
            <section className="space-y-3 rounded-lg border border-border p-3">
              <h3 className="font-medium">Smart workflow import</h3>
              <p className="text-xs text-muted">
                Upload a workflow or bundle. Kemokem resolves the creator, GPU and reusable agents. No UUIDs
                or external tools needed.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block text-sm">
                  Import destination creator
                  <select
                    className={field}
                    value={importCreator}
                    disabled={busy}
                    onChange={(e) => {
                      setImportCreator(e.target.value);
                      setBundle(null);
                    }}
                  >
                    <option value="">Match creator name from file</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  Import GPU worker
                  <select
                    className={field}
                    value={importWorker}
                    disabled={busy}
                    onChange={(e) => {
                      setImportWorker(e.target.value);
                      setBundle(null);
                    }}
                  >
                    <option value="">Use file configuration</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-sm">
                Portable workflow JSON
                <input
                  className={field}
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  onChange={(e) => {
                    setImportFile(e.target.files?.[0] ?? null);
                    setBundle(null);
                  }}
                />
              </label>
              <Button
                disabled={!importFile || busy}
                busy={busy}
                variant="primary"
                onClick={async () => {
                  if (!importFile) return;
                  setBusy(true);
                  setError('');
                  setBundle(null);
                  try {
                    const result = await post<ImportPreview>(base + '/workflows/smart-import-preview', {
                      file: await readJson(importFile),
                      creatorId: importCreator || undefined,
                      workerId: importWorker || undefined,
                    });
                    setBundle(result);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Cannot resolve this workflow.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Resolve and preview workflow
              </Button>
            </section>
            <div className="flex flex-wrap items-end gap-2">
              <label className="block text-sm grow min-w-0">
                Start from
                <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">Blank configuration</option>
                  {legacy.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button disabled={!source || busy} onClick={() => newDraft()}>
                Create from selection
              </Button>
              <Button disabled={busy} onClick={() => newDraft(false, 1)}>
                New legacy workflow
              </Button>
              <Button disabled={!source || busy} onClick={() => newDraft(true)}>
                Convert legacy agent
              </Button>
            </div>
            <label className="block text-sm">
              Import independent workflow JSON
              <input
                type="file"
                className={field}
                accept=".json,application/json"
                disabled={busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setBusy(true);
                  setError('');
                  try {
                    const raw = await readJson(file);
                    await post(base + '/workflows/import-preview', raw);
                    setDraft(raw as Definition);
                    setId(null);
                    setAdoptId(null);
                    setAdvanced(false);
                    setAudioPending(false);
                    setEditTab('canvas');
                    setConfigEpoch((n) => n + 1);
                    setNotice('Workflow validated. Save to create a disabled workflow.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Invalid workflow JSON.');
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            <label className="block text-sm">
              Import workflow bundle (workflow and new reusable agents)
              <input
                type="file"
                className={field}
                accept=".json,application/json"
                disabled={busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setBusy(true);
                  setError('');
                  setBundle(null);
                  try {
                    const raw = await readJson(file);
                    const result = await post<{ name: string; roles: number; stages: number }>(
                      base + '/workflow-bundles/import-preview',
                      raw,
                    );
                    setBundle({ raw, ...result });
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Invalid bundle JSON.');
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
          </div>
        </details>
      )}
      {bundle && !canvasDirty && (
        <div className="rounded-lg border border-border p-3 space-y-2">
          <p className="font-medium">{bundle.name}</p>
          <p className="text-sm text-muted">
            Create {bundle.roles} new reusable roles and a disabled workflow with {bundle.stages} stages.
          </p>
          {bundle.creatorName && (
            <div className="space-y-1 text-sm">
              <p>Creator: {bundle.creatorName}</p>
              <p>Existing reusable roles: {bundle.reusedRoles ?? 0}</p>
              <p>
                Execution subscription: {bundle.subscriptionAssigned ? 'Resolved' : 'Select after import'}
              </p>
              <p className="text-xs text-muted">
                Nothing will run or publish until you explicitly start a run.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              busy={busy}
              variant="primary"
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  await post(
                    base + (bundle.creatorName ? '/workflows/smart-import' : '/workflow-bundles'),
                    bundle.raw,
                  );
                  await onSaved();
                  setSearch(bundle.name);
                  setCreator('');
                  setStatus('ALL');
                  setSelectedId('');
                  setBundle(null);
                  setImportFile(null);
                  setNotice('Bundle imported.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Cannot import bundle.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create from bundle
            </Button>
            <Button onClick={() => setBundle(null)}>Cancel bundle</Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      )}
      {draft && (
        <div className="min-w-0 rounded-xl border border-border bg-panel p-3 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-medium">
                {id
                  ? 'Edit workflow revision'
                  : adoptId
                    ? 'Convert existing agent to workflow'
                    : 'Create workflow'}
              </h3>
              <p className="text-sm text-muted">
                {draft.config.name || 'Untitled workflow'} · Draft changes stay local until saved.
              </p>
            </div>
            <Button disabled={busy} onClick={() => setDraft(null)}>
              Back to workflows
            </Button>
          </div>
          <nav
            aria-label="Workflow editor sections"
            className="flex flex-wrap gap-1 rounded-lg border border-border bg-panel2 p-1"
          >
            {(
              [
                ['canvas', 'Canvas'],
                ['general', 'General'],
                ['production', 'Production & budgets'],
                ['audio', 'Audio & voice'],
                ['schedule', 'Schedule'],
                ['knowledge', 'Skills & memory'],
                ['advanced', 'Advanced JSON'],
              ] as const
            ).map(([tab, title]) => (
              <button
                key={tab}
                type="button"
                aria-pressed={editTab === tab}
                className={
                  'rounded-md px-3 py-2 text-sm font-medium ' +
                  (editTab === tab ? 'bg-panel text-accent shadow-sm' : 'text-muted hover:text-foreground')
                }
                disabled={advanced && tab !== 'advanced'}
                onClick={() => setEditTab(tab)}
              >
                {title}
                {tab === 'audio' && audioPending ? ' •' : ''}
              </button>
            ))}
          </nav>
          <div className="flex flex-wrap gap-2 text-xs text-muted">
            <span className="rounded border border-border px-2 py-1">
              {draft.config.dag?.length ?? graph.length} nodes
            </span>
            <span className="rounded border border-border px-2 py-1">
              Source: {draft.config.research === 'BACKLOG' ? 'Content Backlog' : draft.config.research}
            </span>
            <span className="rounded border border-border px-2 py-1">
              Approved draft voice:{' '}
              {draft.config.ttsAudio?.provider === 'VOICESTUDIO'
                ? 'VoiceStudio · ' +
                  draft.config.ttsAudio.profileId +
                  ' · ' +
                  draft.config.ttsAudio.speed +
                  'x'
                : draft.config.ttsAudio
                  ? 'Legacy Qwen'
                  : 'No generated narration'}
            </span>
          </div>
          <div hidden={editTab !== 'canvas'} className="space-y-3">
            {draft.schemaVersion === 2 ? (
              <WorkflowDagBuilder
                nodes={draft.config.dag ?? []}
                required={required}
                roles={roles}
                onChange={(dag) => updateConfig({ dag })}
              />
            ) : (
              <>
                <Button
                  onClick={() =>
                    setDraft({
                      ...draft,
                      schemaVersion: 2,
                      config: {
                        ...draft.config,
                        dag: upgrade(draft.config, draft.bindings),
                        graph: undefined,
                        parallelCreative: false,
                      },
                      bindings: draft.bindings.filter((b) => b.stage === 'IMAGE_REVIEW'),
                    })
                  }
                >
                  Upgrade to V2 DAG
                </Button>
                <AgentWorkflowBuilder
                  required={required}
                  graph={draft.config.graph}
                  onChange={(value) => updateConfig({ graph: value })}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!draft.config.parallelCreative}
                    onChange={(e) => updateConfig({ parallelCreative: e.target.checked, graph })}
                  />
                  Allow dependency-ready creative tasks to run in parallel
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!draft.config.skipOptionalAnalytics}
                    disabled={
                      draft.config.workflow === 'ANALYTICS' ||
                      !graph.some((n) => n.stage === 'ANALYTICS_REVIEW')
                    }
                    onChange={(e) => updateConfig({ skipOptionalAnalytics: e.target.checked, graph })}
                  />
                  Skip optional analytics if verified publication data is unavailable
                </label>
              </>
            )}
          </div>
          <div hidden={editTab !== 'general'} className="space-y-3">
            <label className="block text-sm">
              Workflow name
              <input
                className={field}
                value={draft.config.name}
                onChange={(e) => updateConfig({ name: e.target.value })}
              />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm">
                Creator
                <select
                  className={field}
                  value={draft.config.brandId}
                  disabled={!!id || !!adoptId}
                  onChange={(e) =>
                    updateConfig({
                      brandId: e.target.value,
                      creatorStyleFileIds: [],
                      inheritCreatorVoice: false,
                      assetMode: undefined,
                      projectId: null,
                      learningIds: [],
                      ltx: undefined,
                      h3Audio: undefined,
                      referenceAudio: undefined,
                      referenceFromResearch: undefined,
                      ttsAudio: undefined,
                      durationMode: undefined,
                    })
                  }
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
                Production type
                <select
                  className={field}
                  value={draft.config.workflow}
                  onChange={(e) => {
                    setAudioPending(false);
                    const workflow = e.target.value as Config['workflow'];
                    const video = ['H3_SHORT', 'LTX_SHORT'].includes(workflow);
                    const wasVideo = ['H3_SHORT', 'LTX_SHORT'].includes(draft.config.workflow);
                    const voice =
                      video &&
                      wasVideo &&
                      (workflow === 'LTX_SHORT' || draft.config.ttsAudio?.provider === 'VOICESTUDIO')
                        ? draft.config.ttsAudio
                        : undefined;
                    updateConfig({
                      workflow,
                      workerMode: video ? 'AUTO' : 'PINNED',
                      workerId: null,
                      graph: undefined,
                      parallelCreative: false,
                      skipOptionalAnalytics: false,
                      assetQuality:
                        workflow === 'LTX_SHORT' || (video && wasVideo ? !!draft.config.assetQuality : false),
                      maxSceneAssets: workflow === 'LTX_SHORT' ? 1 : draft.config.maxSceneAssets,
                      imageReviewInstructions:
                        video && wasVideo ? draft.config.imageReviewInstructions : undefined,
                      h3Audio: undefined,
                      referenceAudio: undefined,
                      referenceFromResearch: undefined,
                      ttsAudio: voice,
                      inheritCreatorVoice: voice ? draft.config.inheritCreatorVoice : false,
                      assetMode: video && wasVideo ? draft.config.assetMode : undefined,
                      creatorStyleFileIds:
                        video || workflow === 'IMAGE' ? draft.config.creatorStyleFileIds : [],
                      durationMode: voice ? draft.config.durationMode : undefined,
                      research:
                        !video && draft.config.research === 'BACKLOG' ? 'NONE' : draft.config.research,
                      maxRegenerations: 0,
                      projectId: null,
                      ltx:
                        workflow === 'LTX_SHORT'
                          ? (draft.config.ltx ?? { audioStartSec: 0, loraName: '', loraStrength: 0.75 })
                          : undefined,
                    });
                    if (workflow === 'LTX_SHORT') {
                      setAudioPending(!!voice && voice.provider !== 'VOICESTUDIO');
                      setEditTab('audio');
                      setNotice(
                        'Select an installed LTX LoRA and approve VoiceStudio or a library audio source before saving.',
                      );
                    }
                  }}
                >
                  {['STRATEGY', 'SCRIPT', 'IMAGE', 'H3_SHORT', 'LTX_SHORT', 'ANALYTICS'].map((w) => (
                    <option key={w} value={w}>
                      {label(w)}
                    </option>
                  ))}
                </select>
              </label>
              {['H3_SHORT', 'LTX_SHORT'].includes(draft.config.workflow) && (
                <label className="block text-sm">
                  GPU assignment
                  <select
                    className={field}
                    value={draft.config.workerMode ?? 'PINNED'}
                    onChange={(e) =>
                      updateConfig({ workerMode: e.target.value as 'AUTO' | 'PINNED', workerId: null })
                    }
                  >
                    <option value="PINNED">Pinned worker</option>
                    <option value="AUTO">Auto — prefer RTX 3090, then compatible available GPU</option>
                  </select>
                </label>
              )}
              <label className="block text-sm">
                Worker
                <select
                  className={field}
                  disabled={draft.config.workerMode === 'AUTO'}
                  value={draft.config.workerId ?? ''}
                  onChange={(e) => updateConfig({ workerId: e.target.value || null })}
                >
                  <option value="">No worker</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Subscription
                <select
                  className={field}
                  value={draft.config.subscriptionId}
                  onChange={(e) => updateConfig({ subscriptionId: e.target.value })}
                >
                  <option value="">Disconnected draft</option>
                  {subscriptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id.slice(0, 12)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Schedule
                <select
                  className={field}
                  value={draft.config.schedule.kind}
                  onChange={(e) =>
                    updateConfig({
                      schedule: {
                        ...draft.config.schedule,
                        kind: e.target.value as Config['schedule']['kind'],
                      },
                    })
                  }
                >
                  {['MANUAL', 'DAILY', 'WEEKLY', 'ON_RUN_COMPLETED', 'ON_RUN_BLOCKED'].map((s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Time (Vancouver)
                <input
                  type="time"
                  className={field}
                  value={draft.config.schedule.time}
                  onChange={(e) =>
                    updateConfig({ schedule: { ...draft.config.schedule, time: e.target.value } })
                  }
                />
              </label>
            </div>
            <label className="block text-sm">
              Workflow instructions
              <textarea
                className={field}
                rows={4}
                value={draft.config.instructions}
                onChange={(e) => updateConfig({ instructions: e.target.value })}
              />
            </label>
          </div>
          <div hidden={!(['production', 'audio', 'schedule', 'knowledge'] as string[]).includes(editTab)}>
            <WorkflowConfigurationFields
              key={(id ?? adoptId ?? draft.config.brandId) + ':' + draft.config.workflow + ':' + configEpoch}
              section={
                editTab === 'production' ||
                editTab === 'audio' ||
                editTab === 'schedule' ||
                editTab === 'knowledge'
                  ? editTab
                  : undefined
              }
              audioPending={audioPending}
              onAudioPendingChange={setAudioPending}
              config={draft.config}
              update={updateConfig}
              skills={skills}
              projects={projects}
              workers={workers}
              sourceAgents={[
                ...legacy,
                ...workflows.map((w) => ({ id: w.executorId, name: w.name, config: w.definition.config })),
              ]}
            />
          </div>
          <div hidden={editTab !== 'canvas'} className="space-y-3">
            {bindingStages.length > 0 && (
              <h4 className="font-medium text-sm">
                {draft.schemaVersion === 2
                  ? 'Bind mandatory image review role'
                  : 'Bind reusable agents to stages'}
              </h4>
            )}
            {bindingStages.length > 0 && (
              <>
                <p className="text-xs text-muted">
                  Drag a role from the palette to a matching stage, or use the revision selector.
                </p>
                <div className="flex flex-wrap gap-2">
                  {roles.map((r) => (
                    <div
                      key={r.id + ':' + r.revision}
                      draggable
                      className="cursor-grab rounded border border-border bg-panel2 p-2 text-xs"
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-kemokem-role', r.id + ':' + r.revision);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                    >
                      {r.name} · v{r.revision}
                    </div>
                  ))}
                </div>
                {bindingStages.map((stage) => (
                  <label
                    key={stage}
                    className="block text-sm rounded border border-border p-2"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const role = roles.find(
                        (r) =>
                          r.id + ':' + r.revision === e.dataTransfer.getData('application/x-kemokem-role'),
                      );
                      if (!role || role.stage !== stage) {
                        setError('Drop a reusable agent with the matching capability.');
                        return;
                      }
                      setDraft((old) =>
                        old
                          ? {
                              ...old,
                              bindings: [
                                ...old.bindings.filter((b) => b.stage !== stage),
                                { stage, agentId: role.id, revision: role.revision },
                              ],
                            }
                          : old,
                      );
                      setError('');
                    }}
                  >
                    {label(stage)}
                    <select
                      className={field}
                      value={
                        draft.bindings.find((b) => b.stage === stage)
                          ? draft.bindings
                              .filter((b) => b.stage === stage)
                              .map((b) => b.agentId + ':' + b.revision)[0]
                          : ''
                      }
                      onChange={(e) => {
                        const role = roles.find((r) => r.id + ':' + r.revision === e.target.value);
                        setDraft((old) =>
                          old
                            ? {
                                ...old,
                                bindings: [
                                  ...old.bindings.filter((b) => b.stage !== stage),
                                  ...(role
                                    ? [{ stage: stage, agentId: role.id, revision: role.revision }]
                                    : []),
                                ],
                              }
                            : old,
                        );
                        setNotice('');
                      }}
                    >
                      <option value="">Choose reusable agent revision</option>
                      {roles
                        .filter((r) => r.stage === stage)
                        .map((r) => (
                          <option key={r.id + ':' + r.revision} value={r.id + ':' + r.revision}>
                            {r.name} · v{r.revision}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
              </>
            )}
          </div>
          <div hidden={editTab !== 'advanced'} className="space-y-3">
            <Button
              onClick={() => {
                setAdvancedJson(JSON.stringify(draft.config, null, 2));
                setAdvanced(!advanced);
              }}
            >
              {advanced ? 'Discard unapplied' : 'Edit'} advanced configuration JSON
            </Button>
            {advanced && (
              <div className="space-y-2">
                <p className="text-xs text-muted">
                  Set exact budgets, research opt-in, creator audio/LoRA, project, skills, learning and
                  schedule details here. Apply before saving.
                </p>
                <textarea
                  className={field}
                  rows={12}
                  aria-label="Advanced workflow configuration"
                  value={advancedJson}
                  onChange={(e) => setAdvancedJson(e.target.value)}
                />
                <Button
                  busy={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const raw: unknown = JSON.parse(advancedJson);
                      const config = await post<Config>(base + '/agents/import-preview', {
                        schemaVersion: 1,
                        config: raw,
                      });
                      setDraft({ ...draft, config });
                      setConfigEpoch((n) => n + 1);
                      setAudioPending(false);
                      setAdvanced(false);
                      setEditTab('audio');
                      setNotice('JSON applied to draft. Review the voice and save the workflow.');
                      setError('');
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Invalid JSON.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Apply advanced configuration
                </Button>
              </div>
            )}
          </div>
          <div className="sticky bottom-0 z-10 space-y-2 rounded-lg border border-border bg-panel p-3 shadow-sm">
            {error && (
              <p role="alert" className="break-words text-sm text-bad">
                {error}
              </p>
            )}
            {ltxIncomplete && (
              <p role="alert" className="text-sm text-bad">
                LTX needs an installed LoRA and one approved audio source. Open Audio &amp; voice to complete
                these fields.
              </p>
            )}
            {audioPending && (
              <p role="status" className="text-sm text-warn">
                Approve the new voice in Audio & voice before saving. The previous configuration is still
                intact.
              </p>
            )}
            {advanced && (
              <p className="text-sm text-warn">Apply or close the advanced JSON editor before saving.</p>
            )}
            {draft.config.ttsAudio && !draft.config.ttsAudio.provider && (
              <p className="text-sm text-warn">
                This draft uses an implicit legacy Qwen preset. Explicitly approve a speech provider in Audio
                & voice before saving.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted">Save creates a new workflow revision.</span>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={
                    audioPending ||
                    advanced ||
                    !!ltxIncomplete ||
                    (!!draft.config.ttsAudio && !draft.config.ttsAudio.provider)
                  }
                  onClick={() =>
                    void action(
                      '/workflows' + (id ? '/' + id : adoptId ? '/adopt/' + adoptId : ''),
                      {
                        ...draft,
                        bindings: draft.bindings.filter((b) => bindingStages.includes(b.stage)),
                      },
                      true,
                    )
                  }
                >
                  Save workflow
                </Button>
                <Button disabled={busy} onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
      {!draft && (
        <div className="min-w-0">
          <section aria-label="Workflow inspector" className="min-w-0">
            {(selected ? [selected] : []).map((w) => (
              <article key={w.id} className="min-w-0 space-y-3">
                {w.lastError && (
                  <p role="alert" className="rounded-lg border border-border bg-panel p-2 text-sm text-bad">
                    {w.lastError}
                  </p>
                )}
                {preflight?.id === w.id && preflight.revision === w.revision && (
                  <section
                    className="rounded-lg border border-border p-3 space-y-2"
                    aria-label="Workflow readiness"
                  >
                    <div className="flex justify-between gap-2">
                      <h3 className="font-medium">Workflow readiness</h3>
                      <Badge tone={preflight.canStart ? 'ok' : 'bad'}>
                        {preflight.canStart ? 'Can accept run' : 'Admission blocked'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted">
                      Snapshot of current configuration. Warnings describe future stage checks or queue waits;
                      they do not prevent admission.
                    </p>
                    {preflight.checks.map((check, index) => (
                      <div
                        key={index}
                        className="flex flex-wrap gap-2 items-start border-t border-border pt-2 text-sm"
                      >
                        <Badge
                          tone={check.status === 'PASS' ? 'ok' : check.status === 'WARNING' ? 'warn' : 'bad'}
                        >
                          {check.status}
                        </Badge>
                        <div className="min-w-0 flex-1">
                          <strong>{check.stage}</strong>
                          <p className="text-xs break-words text-muted">{check.message}</p>
                        </div>
                      </div>
                    ))}
                  </section>
                )}
                {w.enabled && <p className="text-xs text-muted">Disable the schedule before editing.</p>}
                {(!exclusive || !subscriptions.some((s) => s.id === w.definition.config.subscriptionId)) && (
                  <p className="text-xs text-muted">
                    Running requires exclusive mode and a connected execution subscription.
                  </p>
                )}
                {canvasDirty && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent p-3">
                    <p className="text-sm font-medium">Unsaved canvas changes</p>
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={busy} onClick={() => setCanvasDraft(null)}>
                        Discard changes
                      </Button>
                      <Button
                        variant="primary"
                        busy={busy}
                        disabled={w.enabled}
                        onClick={() => void saveCanvas(w)}
                      >
                        Save canvas revision
                      </Button>
                    </div>
                  </div>
                )}
                {view === 'Canvas' && canvasDefinition ? (
                  <div className="min-w-0 space-y-3">
                    {canvasDefinition.schemaVersion === 2 ? (
                      <WorkflowDagBuilder
                        key={w.id + ':' + w.revision}
                        nodes={canvasDefinition.config.dag ?? []}
                        required={requiredFor(canvasDefinition.config)}
                        roles={roles}
                        readOnly={w.enabled || busy}
                        onTestNode={
                          !canvasDirty && !busy && onTestNode
                            ? (nodeId) => onTestNode(w.id, nodeId)
                            : undefined
                        }
                        onChange={(dag) => editCanvas(w, { dag })}
                      />
                    ) : (
                      <>
                        {w.enabled && (
                          <p className="text-xs text-muted">Disable the schedule before editing.</p>
                        )}
                        <fieldset disabled={w.enabled || busy} className="min-w-0">
                          <AgentWorkflowBuilder
                            key={w.id + ':' + w.revision}
                            required={requiredFor(canvasDefinition.config)}
                            graph={canvasDefinition.config.graph}
                            onChange={(graph) => editCanvas(w, { graph })}
                          />
                        </fieldset>
                      </>
                    )}
                    {canvasDefinition.bindings.length > 0 && (
                      <details className="rounded-lg border border-border p-3">
                        <summary className="cursor-pointer text-sm font-medium">
                          Additional pinned roles
                        </summary>
                        <div className="mt-2 space-y-1">
                          {canvasDefinition.bindings.map((b) => (
                            <p key={b.stage} className="text-sm break-words">
                              {label(b.stage)} ·{' '}
                              {roles.find((r) => r.id === b.agentId && r.revision === b.revision)?.name ??
                                'Pinned role unavailable'}{' '}
                              · v{b.revision}
                            </p>
                          ))}
                          <p className="text-xs text-muted">Use Edit workflow to change these bindings.</p>
                        </div>
                      </details>
                    )}
                  </div>
                ) : view === 'Run History' ? (
                  <section className="mx-auto max-w-5xl space-y-3 rounded-xl border border-border bg-panel p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-semibold">Run history</h3>
                        <p className="text-xs text-muted">Saved executions for {w.name}</p>
                      </div>
                      <Button size="sm" disabled={canvasDirty} onClick={() => onHistory(w.executorId)}>
                        Execution centre
                      </Button>
                    </div>
                    <div className="overflow-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-border bg-panel2 text-xs text-muted">
                          <tr>
                            <th className="p-3">Run ID</th>
                            <th className="p-3">Status</th>
                            <th className="p-3">Revision</th>
                            <th className="p-3">Trigger</th>
                            <th className="p-3">Created</th>
                            <th className="p-3">Elapsed</th>
                            <th className="p-3">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {runs
                            .filter((r) => r.agentId === w.executorId)
                            .map((r) => (
                              <tr key={r.id} className="border-b border-border">
                                <td className="p-3 font-mono text-xs" title={r.id}>
                                  {r.id.slice(0, 8)}
                                </td>
                                <td className="p-3">
                                  <Badge
                                    tone={
                                      r.state === 'COMPLETED'
                                        ? 'ok'
                                        : ['FAILED', 'BLOCKED', 'CANCELLED'].includes(r.state)
                                          ? 'bad'
                                          : 'warn'
                                    }
                                  >
                                    {r.state}
                                  </Badge>
                                </td>
                                <td className="p-3">{r.revision}</td>
                                <td className="p-3 text-xs">
                                  {r.triggerRunId
                                    ? 'Workflow event'
                                    : r.slot.includes(':')
                                      ? 'Manual'
                                      : 'Scheduled'}
                                </td>
                                <td className="p-3 text-xs text-muted">
                                  {r.createdAt ? new Date(r.createdAt).toLocaleString() : r.slot}
                                </td>
                                <td
                                  className="p-3 text-xs text-muted"
                                  title="Wall-clock elapsed time, including queue waits"
                                >
                                  {r.createdAt &&
                                  r.updatedAt &&
                                  ['COMPLETED', 'FAILED', 'CANCELLED'].includes(r.state)
                                    ? Math.max(
                                        0,
                                        Math.round(
                                          (Date.parse(r.updatedAt) - Date.parse(r.createdAt)) / 1000,
                                        ),
                                      ) + 's'
                                    : '—'}
                                </td>
                                <td className="p-3">
                                  <Button
                                    size="sm"
                                    disabled={canvasDirty}
                                    onClick={() => onHistory(w.executorId, r.id)}
                                  >
                                    View logs
                                  </Button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    {!runs.some((r) => r.agentId === w.executorId) && (
                      <p className="p-4 text-sm text-muted">No executions recorded for this workflow.</p>
                    )}
                  </section>
                ) : (
                  <div className="mx-auto max-w-4xl space-y-3 rounded-xl border border-border bg-panel p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold">Workflow configuration</h4>
                      <Button
                        variant="primary"
                        disabled={w.enabled || busy || canvasDirty}
                        onClick={() => load(w, false)}
                      >
                        Edit configuration
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        ['Production', label(w.definition.config.workflow)],
                        ['Trigger', label(w.definition.config.schedule.kind)],
                        ['Research source', label(w.definition.config.research)],
                        [
                          'Execution subscription',
                          subscriptions.some((s) => s.id === w.definition.config.subscriptionId)
                            ? 'Connected'
                            : 'Disconnected',
                        ],
                        [
                          'Speech provider',
                          w.definition.config.ttsAudio?.provider === 'VOICESTUDIO'
                            ? 'VoiceStudio'
                            : w.definition.config.ttsAudio
                              ? 'Qwen (legacy)'
                              : 'No generated narration',
                        ],
                        [
                          'Voice profile',
                          w.definition.config.ttsAudio?.provider === 'VOICESTUDIO'
                            ? w.definition.config.ttsAudio.profileId
                            : '—',
                        ],
                      ].map(([key, value]) => (
                        <div key={key} className="rounded-lg border border-border p-3">
                          <p className="text-xs text-muted">{key}</p>
                          <p className="break-words text-sm font-medium">{value}</p>
                        </div>
                      ))}
                    </div>
                    <h4 className="text-sm font-semibold">Saved instructions</h4>
                    <p className="text-xs text-muted">
                      Schedule time (Vancouver): {w.definition.config.schedule.time}
                    </p>
                    <p className="text-sm whitespace-pre-wrap break-words">
                      {w.definition.config.instructions || 'No workflow instructions.'}
                    </p>
                    <details className="rounded-lg border border-border p-3">
                      <summary className="cursor-pointer text-sm font-medium">
                        Full configuration JSON
                      </summary>
                      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">
                        {JSON.stringify(w.definition, null, 2)}
                      </pre>
                    </details>
                  </div>
                )}
              </article>
            ))}
            {!selected && (
              <p className="rounded-lg border border-border p-6 text-sm text-muted">
                Select a workflow to inspect its stages and configuration.
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
