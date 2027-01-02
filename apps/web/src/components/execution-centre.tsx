'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Activity, CheckCircle2, ChevronRight, Clock3, Cpu, ImageIcon, Search } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { ImageThumb, VideoThumb } from '@/components/video-thumb';
import { useApi } from '@/lib/api';
import type { Board, Run } from './agent-studio-card';
import { ReferenceClipEditor } from './reference-clip-editor';
import { ComfyLivePreview } from './comfy-live-preview';
import { runTone, runMatches, stageRows, taskMatchesStage, runTrigger } from './execution-centre-model';

const pretty = (v: string) =>
  v
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
const field = 'w-full min-w-0 rounded-lg border border-border bg-panel px-2.5 py-2 text-xs';

function OnDemandVideo({ label, fileId }: { label: string; fileId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer underline">{label}</summary>
      {open && (
        <video
          controls
          preload="none"
          className="mt-2 max-h-72 w-full max-w-sm rounded-lg bg-black"
          src={'/api/v1/files/' + fileId + '/stream'}
        />
      )}
    </details>
  );
}

export function ExecutionCentre({
  data,
  selectedWorkflow,
  setSelectedWorkflow,
  selectedRun,
  setSelectedRun,
  busy,
  perform,
  onAgents,
  ScenePreview,
}: {
  data: Board;
  selectedWorkflow: string;
  setSelectedWorkflow: (id: string) => void;
  selectedRun: string;
  setSelectedRun: (id: string) => void;
  busy: boolean;
  perform: (path: string, body?: unknown) => Promise<boolean>;
  onAgents: () => void;
  ScenePreview: React.ComponentType<{ result: unknown; brandId: string | null }>;
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [listOpen, setListOpen] = useState(true);
  const [telegramId, setTelegramId] = useState('');
  const telegram = data.telegramRequests?.find((r) => r.id === telegramId);
  const name = (r: Run) => data.agents.find((a) => a.id === r.agentId)?.name ?? 'Agent run';
  const scoped = data.runs.filter((r) => !selectedWorkflow || r.agentId === selectedWorkflow);
  const searched = scoped.filter((r) => runMatches(r, name(r), search, 'All'));
  const visible = searched.filter((r) => runMatches(r, name(r), '', status));
  const run = visible.find((r) => r.id === selectedRun) ?? visible[0];
  const displayedRun = telegram ? data.runs.find((r) => r.id === telegram.runId) : run;
  return (
    <section
      aria-label="Execution centre"
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-panel lg:flex lg:items-start"
    >
      <aside
        className={
          'min-w-0 shrink-0 border-b border-border lg:border-b-0 lg:border-r ' +
          (listOpen ? 'lg:w-[268px]' : 'lg:w-12')
        }
      >
        <div className="flex items-center justify-between gap-2 border-b border-border p-3">
          {listOpen && (
            <div>
              <h2 className="text-sm font-semibold">Execution centre</h2>
              <p className="text-xs text-muted">
                {scoped.filter((r) => r.state === 'ACTIVE').length} active · {scoped.length} recent runs
              </p>
            </div>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label={listOpen ? 'Collapse run list' : 'Expand run list'}
            aria-expanded={listOpen}
            onClick={() => setListOpen(!listOpen)}
          >
            {listOpen ? '‹' : '›'}
          </Button>
        </div>
        {listOpen && (
          <>
            {!!data.telegramRequests?.length && (
              <section className="border-b border-border p-3" aria-label="Telegram requests">
                <h3 className="text-sm font-semibold">Telegram requests</h3>
                <div className="mt-2 max-h-48 space-y-1 overflow-auto">
                  {data.telegramRequests.map((request) => (
                    <button
                      type="button"
                      key={request.id}
                      aria-pressed={telegram?.id === request.id}
                      onClick={() => {
                        setTelegramId(request.id);
                        setSelectedRun(request.runId ?? '');
                      }}
                      className={
                        'w-full rounded-lg border p-2 text-left text-xs ' +
                        (telegram?.id === request.id ? 'border-accent bg-panel2' : 'border-border')
                      }
                    >
                      <span className="block break-words font-medium">
                        {request.workflowName ?? request.command}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        <Badge tone={runTone(request.runState ?? request.state)}>
                          {pretty(request.runState ?? request.state)}
                        </Badge>
                        <span className="text-muted">{new Date(request.createdAt).toLocaleString()}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            <div className="space-y-2 border-b border-border p-3">
              <select
                aria-label="Filter runs by agent"
                className={field}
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
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted" />
                <input
                  aria-label="Search runs"
                  className={field + ' pl-8'}
                  placeholder="Search run ID or workflow..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {['All', 'Active', 'Queued', 'Blocked', 'Paused', 'Completed', 'Stopped', 'Failed'].map(
                  (v) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={status === v}
                      onClick={() => setStatus(v)}
                      className={
                        'rounded-md px-2 py-1 text-[11px] font-medium ' +
                        (status === v ? 'bg-accent text-accentfg' : 'bg-panel2 text-muted')
                      }
                    >
                      {v} ({searched.filter((r) => runMatches(r, name(r), '', v)).length})
                    </button>
                  ),
                )}
              </div>
            </div>
            <div className="max-h-[42vh] space-y-2 overflow-auto p-2 lg:max-h-[calc(100dvh-280px)]">
              {visible.map((r) => {
                const stages = stageRows(r, data.nodeRuns, data.tasks);
                const done = stages.filter((n) => ['COMPLETED', 'SKIPPED'].includes(n.state)).length;
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={!telegram && run?.id === r.id}
                    onClick={() => {
                      setTelegramId('');
                      setSelectedRun(r.id);
                    }}
                    className={
                      'w-full rounded-lg border p-3 text-left ' +
                      (!telegram && run?.id === r.id
                        ? 'border-accent bg-panel2'
                        : 'border-border hover:bg-panel2')
                    }
                  >
                    <div className="flex items-start justify-between gap-1">
                      <strong className="min-w-0 break-words text-xs">{name(r)}</strong>
                      <Badge tone={runTone(r.state)}>{pretty(r.state)}</Badge>
                    </div>
                    <p className="mt-1 break-words text-[11px] text-muted">
                      {r.id.slice(0, 8)} · rev {r.revision} · {runTrigger(r)} · {r.slot.slice(0, 10)}
                    </p>
                    {!!stages.length && (
                      <div
                        className="mt-2 flex gap-0.5"
                        aria-label={done + ' of ' + stages.length + ' recorded stages settled'}
                      >
                        {stages.map((n) => (
                          <span
                            key={n.key}
                            title={pretty(n.label) + ': ' + pretty(n.state)}
                            className={
                              'h-1.5 min-w-0 flex-1 rounded-full ' +
                              (runTone(n.state) === 'ok'
                                ? 'bg-ok'
                                : runTone(n.state) === 'bad'
                                  ? 'bg-bad'
                                  : [
                                        'ACTIVE',
                                        'RUNNING',
                                        'WAITING',
                                        'CLAIMED',
                                        'DISPATCHED',
                                        'DELIVERED',
                                      ].includes(n.state)
                                    ? 'bg-warn'
                                    : 'bg-border')
                            }
                          />
                        ))}
                      </div>
                    )}
                    <p className="mt-1 line-clamp-2 break-words text-[11px] text-muted">
                      {stages.length ? done + '/' + stages.length + ' recorded · ' : ''}
                      {r.detail ?? pretty(r.state)}
                    </p>
                  </button>
                );
              })}
              {!visible.length && (
                <p className="p-3 text-xs text-muted">
                  No matching runs. Change filters or start a workflow.
                </p>
              )}
            </div>
          </>
        )}
      </aside>
      <main className="min-w-0 flex-1 bg-panel2/40">
        {telegram && (
          <div className="space-y-2 border-b border-border bg-panel p-4">
            <p className="text-xs font-semibold text-muted">Telegram request · {telegram.id.slice(0, 8)}</p>
            <h3 className="font-semibold">{telegram.workflowName ?? telegram.command}</h3>
            <p className="text-sm">
              {telegram.runId
                ? 'Workflow execution'
                : telegram.detail.startsWith('Reference preparation')
                  ? 'Reference preparation'
                  : telegram.state === 'BLOCKED'
                    ? 'Before workflow start'
                    : 'Request processing'}
              {' · '}
              {pretty(telegram.runState ?? telegram.state)}
            </p>
            <p className="break-words text-sm text-muted">{telegram.runDetail ?? telegram.detail}</p>
          </div>
        )}
        {telegram && !displayedRun ? (
          <div className="p-4 text-sm text-muted">
            {telegram.runId
              ? 'This run is outside the current recent run list.'
              : 'No workflow run was created. Review the request status above before retrying.'}
          </div>
        ) : displayedRun ? (
          <RunDetail
            key={displayedRun.id}
            run={displayedRun}
            data={data}
            busy={busy}
            perform={perform}
            ScenePreview={ScenePreview}
          />
        ) : (
          <div className="space-y-3 p-8 text-center">
            <h3 className="font-medium">No runs to inspect</h3>
            <p className="text-sm text-muted">Select another filter or start a controlled workflow.</p>
            <Button onClick={onAgents}>Go to agents</Button>
          </div>
        )}
      </main>
    </section>
  );
}

function SceneDecisionActions({
  runId,
  taskId,
  canRegenerate = true,
  fingerprint,
  result,
  busy,
  perform,
}: {
  runId: string;
  taskId: string;
  canRegenerate?: boolean;
  fingerprint: string;
  result: unknown;
  busy: boolean;
  perform: (path: string, body?: unknown) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [instructions, setInstructions] = useState('');
  const fileId =
    result && typeof result === 'object' && 'fileId' in result && typeof result.fileId === 'string'
      ? result.fileId
      : null;
  if (!fileId) return null;
  const decide = (action: 'accept' | 'regenerate', correction?: string) =>
    perform('/runs/' + runId + '/scene-decision', {
      reviewTaskId: taskId,
      fingerprint,
      action,
      ...(correction ? { instructions: correction } : {}),
    });
  return (
    <section aria-label="Scene review actions" className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs text-muted">
        Accept this exact image to continue to rendering with its review warnings retained, or generate a new
        candidate. Rendering and regeneration use configured resources.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Accept this exact scene despite QA warnings and continue to rendering?'))
              void decide('accept');
          }}
        >
          Accept and continue
        </Button>
        <Button
          size="sm"
          disabled={busy || !canRegenerate}
          onClick={() => {
            if (window.confirm('Generate a new scene candidate using the configured resources?'))
              void decide('regenerate');
          }}
        >
          Regenerate
        </Button>
        <Button
          size="sm"
          disabled={busy || !canRegenerate}
          onClick={() => setEditing(!editing)}
          aria-expanded={editing}
        >
          Edit instructions and regenerate
        </Button>
      </div>
      {editing && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (instructions.trim()) void decide('regenerate', instructions.trim());
          }}
        >
          <label className="block text-xs">
            Corrections for the new scene
            <textarea
              className={field}
              value={instructions}
              maxLength={3000}
              required
              onChange={(event) => setInstructions(event.target.value)}
              placeholder="Describe what should change in the image."
            />
          </label>
          <Button size="sm" disabled={busy || !instructions.trim()} type="submit">
            Generate corrected scene
          </Button>
        </form>
      )}
    </section>
  );
}

function useBlockedSceneReview(runId: string, state: string) {
  return useApi<BlockedSceneReview | null>(
    ['BLOCKED', 'PAUSED'].includes(state)
      ? '/integrations/ai-gateway/agent-studio/runs/' + runId + '/scene-decision'
      : null,
    { keepPreviousData: false, revalidateOnFocus: true },
  );
}

type BlockedSceneReview = {
  index: number;
  reviewId: string;
  fileId: string;
  canRegenerate: boolean;
  fingerprint: string;
};

function BlockedSceneControls({
  runId,
  state,
  detail,
  busy,
  perform,
}: {
  runId: string;
  state: string;
  detail?: string | null;
  busy: boolean;
  perform: (path: string, body?: unknown) => Promise<boolean>;
}) {
  const { data, error, isLoading, mutate } = useBlockedSceneReview(runId, state);
  if (!['BLOCKED', 'PAUSED'].includes(state)) return null;
  const sceneBlocked =
    /^Scene asset \d+ did not pass review/.test(detail ?? '') ||
    detail === 'Telegram style reference changed before scene approval. Review the extracted frame.';
  if (!data) {
    if (!sceneBlocked) return null;
    return (
      <section aria-label="Blocked scene review" className="space-y-2 rounded-lg border border-border p-3">
        <h4 className="text-sm font-semibold">Scene review actions</h4>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled>
            Accept and continue
          </Button>
          <Button size="sm" disabled>
            Regenerate
          </Button>
          <Button size="sm" disabled>
            Edit instructions and regenerate
          </Button>
        </div>
        <p role={error ? 'alert' : 'status'} className="text-xs text-muted">
          {error
            ? error.message
            : isLoading
              ? 'Loading the reviewed image…'
              : 'The server could not resolve this scene review.'}
        </p>
        {!isLoading && (
          <Button size="sm" onClick={() => void mutate()}>
            Reload scene review
          </Button>
        )}
      </section>
    );
  }
  return (
    <section aria-label="Blocked scene review" className="space-y-2 rounded-lg border border-border p-3">
      <h4 className="text-sm font-semibold">Review scene {data.index + 1}</h4>
      <SceneDecisionActions
        runId={runId}
        taskId={data.reviewId}
        result={{ fileId: data.fileId }}
        busy={busy}
        canRegenerate={data.canRegenerate}
        fingerprint={data.fingerprint}
        perform={async (path, body) => {
          const saved = await perform(path, body);
          if (saved) await mutate();
          return saved;
        }}
      />
    </section>
  );
}

function RunDetail({
  run,
  data,
  busy,
  perform,
  ScenePreview,
}: {
  run: Run;
  data: Board;
  busy: boolean;
  perform: (path: string, body?: unknown) => Promise<boolean>;
  ScenePreview: React.ComponentType<{ result: unknown; brandId: string | null }>;
}) {
  const [tab, setTab] = useState<'Outputs & Review' | 'Compute & GPU' | 'Execution Timeline'>(
    'Outputs & Review',
  );
  const [selectedStage, setSelectedStage] = useState('');
  const stages = stageRows(run, data.nodeRuns, data.tasks);
  const stage = stages.find((n) => n.key === selectedStage);
  const { data: sceneReview } = useBlockedSceneReview(run.id, run.state);
  const runTasks = data.tasks.filter((t) => t.runId === run.id);
  const filteredTasks = stage ? runTasks.filter((t) => taskMatchesStage(t.stageKey, stage)) : runTasks;
  const runEvents = data.events.filter((e) => e.runId === run.id);
  const retryableTasks = runTasks.filter((t) =>
    ['FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED'].includes(t.state),
  );
  const nativeCount = (data.nativeRuns ?? []).filter((n) => n.runId === run.id).length;
  const gpuCount = (data.runGpuJobs ?? []).filter((n) => n.runId === run.id).length;
  const elapsed =
    run.createdAt && run.updatedAt
      ? Math.max(0, Math.round((Date.parse(run.updatedAt) - Date.parse(run.createdAt)) / 1000))
      : null;
  return (
    <div className="min-w-0">
      <header className="space-y-2 border-b border-border bg-panel p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="break-words text-base font-semibold">
              {data.agents.find((a) => a.id === run.agentId)?.name ?? 'Agent run'}
            </h3>
            <Badge tone={runTone(run.state)}>{pretty(run.state)}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {['BLOCKED', 'FAILED', 'STOPPED', 'COMPLETED'].includes(run.state) && (
              <Button
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      'Start a new run using the current saved workflow? This can generate new media and consume configured resources. The original run stays in history.',
                    )
                  )
                    void perform('/runs/' + run.id + '/rerun');
                }}
              >
                Rerun from start
              </Button>
            )}
            {run.state === 'BLOCKED' &&
              (data.runGpuJobs ?? [])
                .filter(
                  (job) =>
                    job.runId === run.id &&
                    job.provider === 'comfyui-h3' &&
                    job.status === 'FAILED' &&
                    (job.error ?? '').startsWith('Shot 1 has no MP4.'),
                )
                .map((job) => (
                  <Button
                    key={job.id}
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          'Continue this render using the already reviewed images and the saved finished shot? Kemokem will verify the files before sending the remaining shots to the GPU.',
                        )
                      )
                        void perform('/runs/' + run.id + '/recover-saved-h3-shot', { jobId: job.id });
                    }}
                  >
                    Use saved images · Continue render
                  </Button>
                ))}
            {run.state === 'BLOCKED' && retryableTasks.length === 1 && (
              <Button
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      'Retry this failed step using a reserved retry slot, or reconcile its original upload? Inspect any uncertain external work first.',
                    )
                  )
                    void perform('/runs/' + run.id + '/recover', { taskId: retryableTasks[0]!.id });
                }}
              >
                Retry failed step
              </Button>
            )}
            {run.state === 'BLOCKED' &&
              (data.nativeRuns ?? [])
                .filter((job) => job.runId === run.id && job.state === 'BLOCKED')
                .map((job) => (
                  <Button
                    key={job.id}
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          'Have you inspected the original native operation and its output for duplicates? Retry ' +
                            pretty(job.kind) +
                            ' only if it is safe to repeat.',
                        )
                      )
                        void perform('/runs/' + run.id + '/retry-native', { jobId: job.id, inspected: true });
                    }}
                  >
                    Retry {pretty(job.kind)}
                  </Button>
                ))}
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
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>
            Run:{' '}
            <span className="font-mono" title={run.id}>
              {run.id.slice(0, 8)}
            </span>
          </span>
          <span>Rev {run.revision}</span>
          <span>Trigger: {runTrigger(run)}</span>
          <span>{run.createdAt ? new Date(run.createdAt).toLocaleString() : run.slot.slice(0, 10)}</span>
          {elapsed !== null && Number.isFinite(elapsed) && (
            <span
              className="inline-flex items-center gap-1"
              title="Time between creation and latest recorded update"
            >
              <Clock3 className="size-3.5" />
              {Math.floor(elapsed / 60)}m {elapsed % 60}s recorded
            </span>
          )}
        </div>
        <p className={'break-words text-sm ' + (runTone(run.state) === 'bad' ? 'text-bad' : 'text-muted')}>
          {run.detail ?? pretty(run.state)}
        </p>
        {data.reservations
          .filter((b) => b.runId === run.id)
          .map((b) => (
            <p key={b.runId} className="rounded bg-panel2 p-2 text-xs">
              Held for {b.localDay}: {b.tasksLeft} tasks · {b.imagesLeft} images · {b.rendersLeft} renders ·{' '}
              {b.creditsLeft} credits
            </p>
          ))}
        {(!sceneReview ||
          !filteredTasks.some(
            (t) =>
              t.stageKey.includes('SCENE_IMAGE') &&
              t.result != null &&
              typeof t.result === 'object' &&
              (('fileId' in t.result && t.result.fileId === sceneReview.fileId) ||
                ('previewFileId' in t.result && t.result.previewFileId === sceneReview.fileId)),
          )) && (
          <BlockedSceneControls
            key={run.id}
            runId={run.id}
            state={run.state}
            detail={run.detail}
            busy={busy}
            perform={perform}
          />
        )}
      </header>
      <section className="border-b border-border bg-panel p-3" aria-label="Workflow stage progress">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold">Workflow stages</h4>
          <span className="text-xs text-muted">
            {stages.length} recorded · Stage {run.stage + 1}
          </span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2">
          {stages.map((n) => (
            <button
              key={n.key}
              type="button"
              aria-pressed={selectedStage === n.key}
              onClick={() => {
                setSelectedStage(n.key);
                setTab('Outputs & Review');
              }}
              className={
                'min-w-[145px] shrink-0 rounded-lg border px-3 py-2 text-left ' +
                (selectedStage === n.key ? 'border-accent bg-panel2' : 'border-border bg-panel')
              }
            >
              <div className="flex items-center gap-1.5">
                {runTone(n.state) === 'ok' ? (
                  <CheckCircle2 className="size-4 shrink-0 text-ok" />
                ) : (
                  <span
                    className={
                      'size-2 shrink-0 rounded-full ' + (runTone(n.state) === 'bad' ? 'bg-bad' : 'bg-muted')
                    }
                  />
                )}
                <span className="text-xs font-medium">{pretty(n.label)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                <Badge tone={runTone(n.state)}>{pretty(n.state)}</Badge>
                <span className="text-[10px] text-muted">
                  {(() => {
                    const image = /SCENE_(?:IMAGE|REVIEW):(\d+)/i.exec(n.label);
                    return image
                      ? `Image ${Number(image[1]) + 1} · Output video ${n.videoIndex}`
                      : `Output video ${n.videoIndex}`;
                  })()}
                </span>
              </div>
            </button>
          ))}
          {!stages.length && (
            <p className="py-2 text-xs text-muted">
              No stage records yet. Execution history will appear as work is recorded.
            </p>
          )}
        </div>
        {stage && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            <div className="min-w-0 text-xs">
              <span className="text-muted">Selected stage · </span>
              <strong>{pretty(stage.label)}</strong> · {pretty(stage.state)}
              <p className="break-words text-muted">{stage.detail ?? stage.nodeId}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelectedStage('')}>
              Clear selection
            </Button>
          </div>
        )}
      </section>
      <nav
        aria-label="Run detail sections"
        className="flex gap-1 overflow-x-auto border-b border-border bg-panel px-3"
      >
        {(['Outputs & Review', 'Compute & GPU', 'Execution Timeline'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={tab === v}
            onClick={() => setTab(v)}
            className={
              'flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-medium ' +
              (tab === v ? 'border-accent text-text' : 'border-transparent text-muted')
            }
          >
            {v}
            <span className="rounded bg-panel2 px-1 text-[10px]">
              {v === 'Outputs & Review'
                ? runTasks.length
                : v === 'Compute & GPU'
                  ? gpuCount + nativeCount
                  : runEvents.length}
            </span>
          </button>
        ))}
      </nav>
      <div className="grid min-w-0 gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_240px]">
        <div className="min-w-0 space-y-3">
          {tab === 'Outputs & Review' && (
            <>
              {run.sourceEvidence && (
                <details className="rounded-xl border border-border bg-panel p-3">
                  <summary className="cursor-pointer text-sm font-semibold">
                    Source video &amp; masking
                  </summary>
                  <div className="mt-2 space-y-2 text-xs text-muted">
                    <p>
                      Source duration:{' '}
                      {run.sourceEvidence.duration != null
                        ? `${run.sourceEvidence.duration} seconds`
                        : 'Not recorded'}
                      {' · '}Sampled frames: {run.sourceEvidence.frameCount ?? 'Not recorded'}
                    </p>
                    <p>
                      Masking: {run.sourceEvidence.motionFileId ? 'Prepared' : 'Not recorded'}
                      {run.sourceEvidence.maskMode ? ` · ${pretty(run.sourceEvidence.maskMode)}` : ''}
                      {run.sourceEvidence.coveragePercent != null
                        ? ` · Reported face detection coverage ${run.sourceEvidence.coveragePercent}%`
                        : ''}
                      {run.sourceEvidence.trackingGapCount != null
                        ? ` · Tracking gaps ${run.sourceEvidence.trackingGapCount}`
                        : ''}
                    </p>
                    {run.sourceEvidence.coveragePercent != null && (
                      <p>
                        Detection coverage describes sampled face detections; it does not verify the mask or
                        prove identity protection.
                      </p>
                    )}
                    {run.sourceEvidence.sourceFileId && (
                      <OnDemandVideo label="View source video" fileId={run.sourceEvidence.sourceFileId} />
                    )}
                    {run.sourceEvidence.motionFileId && (
                      <OnDemandVideo
                        label="View prepared motion video"
                        fileId={run.sourceEvidence.motionFileId}
                      />
                    )}
                  </div>
                </details>
              )}
              {(data.runGpuJobs ?? [])
                .filter(
                  (job) =>
                    job.runId === run.id &&
                    job.provider === 'comfyui-h3' &&
                    ['RUNNING', 'QUEUED'].includes(job.status),
                )
                .map((job) => (
                  <ComfyLivePreview key={job.id} jobId={job.id} status={job.status} />
                ))}
              {data.referenceClipPlans
                ?.filter((p) => p.runId === run.id)
                .map((p) => (
                  <ReferenceClipEditor key={p.runId} plan={p} busy={busy} perform={perform} />
                ))}
              {(data.runGpuJobs ?? [])
                .filter((job) => job.runId === run.id && job.outputVideoFileId)
                .map((job) => (
                  <section key={job.id} className="space-y-2 rounded-xl border border-border bg-panel p-3">
                    <h4 className="text-sm font-semibold">
                      {job.ownerDisposition === 'IMPERFECT'
                        ? 'Accepted as imperfect'
                        : job.ownerDisposition === 'ACCEPTED_FOR_PUBLISHING'
                          ? 'Owner accepted · SEO continuing'
                          : 'Rendered video'}
                    </h4>
                    <video
                      controls
                      preload="metadata"
                      className="max-h-80 w-full max-w-md rounded-lg bg-black"
                      src={'/api/v1/files/' + job.outputVideoFileId + '/stream'}
                    />
                    <a
                      className="text-xs underline"
                      href={'/api/v1/files/' + job.outputVideoFileId + '/stream'}
                      download
                    >
                      Download video
                    </a>
                    {run.state === 'BLOCKED' &&
                      job.status === 'SUCCEEDED' &&
                      job.ownerDisposition !== 'IMPERFECT' &&
                      job.ownerDisposition !== 'ACCEPTED_FOR_PUBLISHING' && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                'Accept this exact rendered video despite review warnings and continue with SEO, thumbnail and Publishing drafts? Nothing will be published automatically.',
                              )
                            )
                              void perform('/runs/' + run.id + '/accept-and-continue', {
                                jobId: job.id,
                                fileId: job.outputVideoFileId,
                              });
                          }}
                        >
                          Accept video · Continue SEO &amp; Publishing
                        </Button>
                      )}
                    {run.state === 'BLOCKED' &&
                      job.status === 'SUCCEEDED' &&
                      job.ownerDisposition !== 'IMPERFECT' &&
                      job.ownerDisposition !== 'ACCEPTED_FOR_PUBLISHING' && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                'Keep this video marked as imperfect and finish without SEO or publishing? This saves your choice and creates no publishing drafts.',
                              )
                            )
                              void perform('/runs/' + run.id + '/accept-imperfect', {
                                jobId: job.id,
                                fileId: job.outputVideoFileId,
                              });
                          }}
                        >
                          Accept as imperfect · Skip SEO
                        </Button>
                      )}
                    <p className="break-all text-xs text-muted">Job {job.id}</p>
                  </section>
                ))}
              {run.fileId && (
                <section className="space-y-2 rounded-xl border border-border bg-panel p-3">
                  <h4 className="flex items-center gap-2 text-sm font-semibold">
                    <ImageIcon className="size-4" />
                    Run output
                  </h4>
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
                        download
                      >
                        Download original output
                      </a>
                    </div>
                  )}
                </section>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">
                  {stage ? 'Selected stage outputs & tasks' : 'Outputs & task evidence'}
                </h4>
                {stage && (
                  <Button size="sm" onClick={() => setSelectedStage('')}>
                    Show all tasks
                  </Button>
                )}
              </div>
              {!filteredTasks.length && (
                <p className="rounded-lg border border-border bg-panel p-3 text-sm text-muted">
                  No matching task records. Native stages may have output in Compute & GPU.
                </p>
              )}
              {filteredTasks
                .slice()
                .reverse()
                .map((t) => (
                  <div key={t.id} className="rounded-xl border border-border bg-panel p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="min-w-0 break-words text-sm">{pretty(t.stageKey)}</strong>
                      <Badge tone={runTone(t.state)}>{pretty(t.state)}</Badge>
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
                          Retry or recover this step
                        </Button>
                      )}
                    {['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(t.state) && (
                      <ScenePreview
                        result={t.result}
                        brandId={data.agents.find((a) => a.id === run.agentId)?.config.brandId ?? null}
                      />
                    )}
                    {sceneReview &&
                      t.stageKey.includes('SCENE_IMAGE') &&
                      t.result != null &&
                      typeof t.result === 'object' &&
                      (('fileId' in t.result && t.result.fileId === sceneReview.fileId) ||
                        ('previewFileId' in t.result && t.result.previewFileId === sceneReview.fileId)) && (
                        <SceneDecisionActions
                          runId={run.id}
                          taskId={sceneReview.reviewId}
                          result={{ fileId: sceneReview.fileId }}
                          fingerprint={sceneReview.fingerprint}
                          canRegenerate={sceneReview.canRegenerate}
                          busy={busy}
                          perform={perform}
                        />
                      )}
                    {t.result != null && (
                      <details className="mt-2 text-xs">
                        <summary className="cursor-pointer text-muted">View result and evidence</summary>
                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-panel2 p-2">
                          {JSON.stringify(t.result, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
            </>
          )}
          {tab === 'Compute & GPU' && (
            <>
              <h4 className="text-sm font-semibold">Native and GPU execution</h4>
              {!nativeCount && !gpuCount && (
                <p className="text-sm text-muted">No native or GPU job records.</p>
              )}
              {(data.nativeRuns ?? [])
                .filter((n) => n.runId === run.id)
                .map((n) => (
                  <div key={n.id} className="rounded-lg border border-border bg-panel p-3 text-sm">
                    <div className="flex justify-between gap-2">
                      <strong>{pretty(n.kind)}</strong>
                      <Badge tone={runTone(n.state)}>{pretty(n.state)}</Badge>
                    </div>
                    <p className="break-words text-xs text-muted">{n.detail}</p>
                  </div>
                ))}
              {(data.runGpuJobs ?? [])
                .filter((n) => n.runId === run.id)
                .map((n) => (
                  <div key={n.id} className="rounded-lg border border-border bg-panel p-3 text-sm">
                    <div className="flex justify-between gap-2">
                      <strong>{n.provider}</strong>
                      <Badge tone={runTone(n.status)}>{pretty(n.status)}</Badge>
                    </div>
                    {n.provider === 'comfyui-h3' &&
                      ['RUNNING', 'QUEUED'].includes(n.status) &&
                      Number.isInteger(n.segmentIndex) &&
                      Number.isInteger(n.segmentCount) &&
                      n.segmentIndex! >= 0 &&
                      n.segmentIndex! < n.segmentCount! && (
                        <p className="text-xs font-medium">
                          Current segment {n.segmentIndex! + 1} of {n.segmentCount}
                        </p>
                      )}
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
            </>
          )}
          {tab === 'Execution Timeline' && (
            <section className="space-y-3 rounded-xl border border-border bg-panel p-3">
              <h4 className="text-sm font-semibold">Execution history</h4>
              {!runEvents.length && <p className="text-sm text-muted">No recorded execution events.</p>}
              {runEvents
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
            </section>
          )}
          <section className="rounded-lg border border-border bg-panel p-3">
            <details className="text-xs text-muted">
              <summary>Technical identifiers</summary>
              <p className="break-all">Run: {run.id}</p>
              {run.triggerRunId && <p className="break-all">Source run: {run.triggerRunId}</p>}
              {run.jobId && <p className="break-all">Render: {run.jobId}</p>}
              {run.fileId && <p className="break-all">Media: {run.fileId}</p>}
            </details>
          </section>
        </div>
        <aside className="min-w-0 space-y-3">
          <section className="rounded-xl border border-border bg-panel p-3 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold">
                <Cpu className="size-4" />
                Motion & GPU
              </h4>
              <Button size="sm" variant="ghost" onClick={() => setTab('Compute & GPU')}>
                Details <ChevronRight className="size-3" />
              </Button>
            </div>
            {(data.runGpuJobs ?? [])
              .filter((n) => n.runId === run.id)
              .map((n) => (
                <div key={n.id} className="space-y-1 rounded-lg border border-border p-2">
                  <p className="break-all text-xs font-medium">{n.provider}</p>
                  <Badge tone={runTone(n.status)}>{pretty(n.status)}</Badge>
                  {n.provider === 'comfyui-h3' &&
                    ['RUNNING', 'QUEUED'].includes(n.status) &&
                    Number.isInteger(n.segmentIndex) &&
                    Number.isInteger(n.segmentCount) &&
                    n.segmentIndex! >= 0 &&
                    n.segmentIndex! < n.segmentCount! && (
                      <p className="text-xs font-medium">
                        Current segment {n.segmentIndex! + 1} of {n.segmentCount}
                      </p>
                    )}
                  <p className="break-all font-mono text-[10px] text-muted">{n.id}</p>
                  {n.error && <p className="break-words text-[11px] text-bad">{n.error}</p>}
                </div>
              ))}
            {(data.nativeRuns ?? [])
              .filter((n) => n.runId === run.id)
              .map((n) => (
                <div key={n.id} className="space-y-1 rounded-lg border border-border p-2">
                  <p className="break-words text-xs font-medium">{pretty(n.kind)}</p>
                  <Badge tone={runTone(n.state)}>{pretty(n.state)}</Badge>
                  <p className="break-words text-[11px] text-muted">{n.detail}</p>
                </div>
              ))}
            {!nativeCount && !gpuCount && <p className="text-xs text-muted">No jobs recorded.</p>}
          </section>
          <section className="rounded-xl border border-border bg-panel p-3 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold">
                <Activity className="size-4" />
                Latest events
              </h4>
              <Button size="sm" variant="ghost" onClick={() => setTab('Execution Timeline')}>
                All
              </Button>
            </div>
            {runEvents.slice(0, 5).map((e) => (
              <div key={e.id} className="border-l-2 border-border pl-2">
                <p className="break-words text-xs">{e.detail}</p>
                <p className="text-[10px] text-muted">
                  {new Date(e.createdAt).toLocaleString()} · {pretty(e.state)}
                </p>
              </div>
            ))}
            {!runEvents.length && <p className="text-xs text-muted">No events recorded.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
