'use client';

import { useState } from 'react';
import { Button, Badge } from '@/components/ui';
import { MachineOverviewPanel, type MachineMonitorData } from '@/components/machine-overview';
import { post, useApi } from '@/lib/api';
import type { ReusableRole } from '@/components/independent-agent-workflows';

const base = '/integrations/ai-gateway/agent-studio';
const field = 'block w-full min-w-0 rounded-lg border border-border bg-panel p-2 text-sm';
type Worker = {
  id: string;
  name: string;
  role: string;
  maxConcurrentGpuJobs: 1;
  enabled: boolean;
  online: boolean;
  busy: boolean;
  queued: number;
  configured: boolean;
  priority: number;
  h3MaxSeconds: number | null;
  ltxEnabled: boolean;
};
type Settings = {
  mcpConcurrency: number;
  nativeConcurrency: number;
  paused: boolean;
  h3SegmentSeconds?: number;
};
type NodeRun = {
  runId: string;
  videoIndex: number;
  nodeId: string;
  capability: string;
  state: string;
  detail: string | null;
  output: unknown;
};
type Queue = {
  workers: Worker[];
  monitor: MachineMonitorData;
  settings: Settings;
  nodes: NodeRun[];
  gpuJobs: { id: string; provider: string; status: string; workerId: string; title: string | null }[];
  hosted: { id: string; taskType: string; state: string; runId: string | null; stageKey: string | null }[];
  native: { id: string; runId: string; nodeId: string; kind: string; state: string; detail: string | null }[];
};
type Brand = { id: string; name: string };
type Project = { id: string; title: string; brandId: string };
type Source = { videoId: string; fileId: string | null; originPath: string | null };
function Status({ state }: { state: string }) {
  return (
    <Badge
      tone={
        ['COMPLETED', 'SUCCEEDED', 'ADMITTED', 'CONFIGURED'].includes(state)
          ? 'ok'
          : ['BLOCKED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(state)
            ? 'bad'
            : 'warn'
      }
    >
      {state}
    </Badge>
  );
}
function WorkerPolicy({ worker, onSaved }: { worker: Worker; onSaved: () => Promise<unknown> }) {
  const [priority, setPriority] = useState(worker.priority);
  const [seconds, setSeconds] = useState(
    worker.configured
      ? worker.h3MaxSeconds === null
        ? ''
        : String(worker.h3MaxSeconds)
      : worker.role === 'primary'
        ? '30'
        : '5',
  );
  const [ltx, setLtx] = useState(worker.ltxEnabled);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section aria-label={worker.name + ' allocation policy'} className="space-y-2 min-w-0">
      <div className="flex flex-wrap gap-2 justify-between">
        <h4 className="font-medium">Workflow allocation policy</h4>
        <Status state={worker.configured ? 'CONFIGURED' : 'NOT CONFIGURED'} />
      </div>
      <label className="block text-sm">
        Maximum concurrent GPU jobs
        <input className={field} value={worker.maxConcurrentGpuJobs} readOnly aria-readonly="true" />
      </label>
      <p className="text-xs text-muted">
        {worker.queued} persisted queued jobs. One GPU job per existing worker.
      </p>
      {!worker.configured && (
        <p className="text-xs text-muted">
          Suggested priority and Minimax limit use the existing primary/secondary role. Save to authorize
          automatic assignment; LTX remains disabled until compatibility is confirmed.
        </p>
      )}
      <label className="block text-sm">
        Priority (1 is primary)
        <input
          className={field}
          type="number"
          min={1}
          max={100}
          value={priority}
          onChange={(e) => setPriority(Number(e.target.value))}
        />
      </label>
      <label className="block text-sm">
        Maximum Minimax duration (seconds; blank = incompatible)
        <input
          className={field}
          type="number"
          min={1}
          max={30}
          value={seconds}
          onChange={(e) => setSeconds(e.target.value)}
        />
      </label>
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={ltx} onChange={(e) => setLtx(e.target.checked)} />
        Compatible with LTX generation
      </label>
      <Button
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await post(base + '/queue/workers/' + worker.id, {
              priority,
              h3MaxSeconds: seconds ? Number(seconds) : null,
              ltxEnabled: ltx,
            });
            await onSaved();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save worker policy.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Save worker policy
      </Button>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
function Capacity({ value, onSaved }: { value: Settings; onSaved: () => Promise<unknown> }) {
  const [mcp, setMcp] = useState(value.mcpConcurrency),
    [native, setNative] = useState(value.nativeConcurrency),
    [paused, setPaused] = useState(value.paused),
    [segmentSeconds, setSegmentSeconds] = useState(value.h3SegmentSeconds ?? 8);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="rounded-lg border border-border p-3 space-y-2">
      <h4 className="font-medium">Execution pools</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">
          Concurrent ChatGPT MCP tasks
          <input
            className={field}
            type="number"
            min={1}
            max={16}
            value={mcp}
            onChange={(e) => setMcp(Number(e.target.value))}
          />
        </label>
        <label className="block text-sm">
          Concurrent native media jobs
          <input
            className={field}
            type="number"
            min={1}
            max={8}
            value={native}
            onChange={(e) => setNative(Number(e.target.value))}
          />
        </label>
      </div>
      <label className="block text-sm">
        Default Minimax segment duration (seconds)
        <input
          className={field}
          type="number"
          min={4}
          max={9}
          value={segmentSeconds}
          onChange={(e) => setSegmentSeconds(Number(e.target.value))}
        />
      </label>
      <p className="text-xs text-muted">
        Used by new H3 runs unless a workflow overrides it. This is separate from each GPU's maximum supported
        duration.
      </p>
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
        Pause new queue dispatch (running work can finish)
      </label>
      <p className="text-xs text-muted">
        Daily budgets and administrator environment ceilings remain enforced. Actual ChatGPT concurrency
        depends on the connected host.
      </p>
      <Button
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await post(base + '/queue/settings', {
              mcpConcurrency: mcp,
              nativeConcurrency: native,
              paused,
              h3SegmentSeconds: segmentSeconds,
            });
            await onSaved();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save queue settings.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Save pool settings
      </Button>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
function ReferenceSources({ brands }: { brands: Brand[] }) {
  const [brandId, setBrandId] = useState(''),
    [videoId, setVideoId] = useState(''),
    [fileId, setFileId] = useState(''),
    [path, setPath] = useState(''),
    [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { data, mutate } = useApi<Source[]>(brandId ? base + '/reference-sources/' + brandId : null, {
    keepPreviousData: false,
  });
  const { data: files } = useApi<{ fileId: string; fileName: string; durationMs: number }[]>(
    brandId ? base + '/reference-media/' + brandId : null,
    { keepPreviousData: false },
  );
  return (
    <section className="rounded-lg border border-border p-3 space-y-2">
      <h4 className="font-medium">Reference sources</h4>
      <p className="text-xs text-muted">
        Map an exact researched video ID to an authorized indexed MP4 or direct path on the configured HTTPS
        media origin. No arbitrary platform download.
      </p>
      <label className="block text-sm">
        Creator
        <select
          className={field}
          value={brandId}
          onChange={(e) => {
            setBrandId(e.target.value);
            setFileId('');
            setRights(false);
          }}
        >
          <option value="">Select creator</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        YouTube reference video ID
        <input
          className={field}
          value={videoId}
          maxLength={11}
          onChange={(e) => setVideoId(e.target.value)}
        />
      </label>
      <label className="block text-sm">
        Authorized indexed MP4
        <select
          className={field}
          value={fileId}
          onChange={(e) => {
            setFileId(e.target.value);
            setPath('');
          }}
        >
          <option value="">Select indexed MP4 or enter origin path</option>
          {files?.map((f) => (
            <option key={f.fileId} value={f.fileId}>
              {f.fileName} · {Math.floor(f.durationMs / 1000)}s
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Authorized origin-relative MP4 path
        <input
          className={field}
          disabled={!!fileId}
          placeholder="/references/video.mp4"
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
      </label>
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />I have
        permission to retrieve and reuse this video and its audio.
      </label>
      <Button
        busy={busy}
        disabled={!brandId || videoId.length !== 11 || !rights || (!fileId && !path)}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await post(base + '/reference-sources', {
              brandId,
              videoId,
              fileId: fileId || null,
              originPath: path || null,
              rightsConfirmed: true,
            });
            setRights(false);
            await mutate();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Source approval failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Approve source
      </Button>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {data?.map((s) => (
        <div
          key={s.videoId}
          className="flex flex-wrap justify-between gap-2 rounded border border-border p-2 text-sm"
        >
          <span className="break-all">
            {s.videoId} · {s.originPath ?? s.fileId}
          </span>
          <Button
            size="sm"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await post(base + '/reference-sources/' + brandId + '/revoke', { videoId: s.videoId });
                await mutate();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Revocation failed.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Revoke
          </Button>
        </div>
      ))}
    </section>
  );
}
export function WorkflowExecutionQueue({ brands = [] }: { brands?: Brand[] }) {
  const { data, error, mutate } = useApi<Queue>(base + '/queue', {
    refreshInterval: 10000,
    refreshWhenHidden: false,
  });
  const [runFilter, setRunFilter] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  if (error)
    return (
      <p role="alert" className="text-bad">
        {error.message}
      </p>
    );
  if (!data) return <p className="text-muted">Loading durable queues…</p>;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Resource queue</h2>
        <p className="text-sm text-muted">
          Existing Windows agents and live ComfyUI queues, plus persisted workflow allocation and node state.
        </p>
      </div>
      <Capacity key={JSON.stringify(data.settings)} value={data.settings} onSaved={mutate} />
      <MachineOverviewPanel
        data={data.monitor}
        error={error}
        onRefresh={mutate}
        renderPolicy={(id) => {
          const w = data.workers.find((worker) => worker.id === id);
          return w ? (
            <WorkerPolicy
              key={w.id + ':' + w.configured + ':' + w.priority + ':' + w.h3MaxSeconds + ':' + w.ltxEnabled}
              worker={w}
              onSaved={mutate}
            />
          ) : null;
        }}
      />
      <section className="rounded-lg border border-border p-3 space-y-2">
        <h4 className="font-medium">GPU jobs</h4>
        {!data.gpuJobs.length && <p className="text-sm text-muted">No queued or running video jobs.</p>}
        {data.gpuJobs.map((j) => (
          <div
            key={j.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"
          >
            <span className="min-w-0 break-words">
              {j.title ?? j.id} · {j.provider} ·{' '}
              {data.workers.find((w) => w.id === j.workerId)?.name ?? j.workerId}
            </span>
            <Status state={j.status} />
          </div>
        ))}
        <h4 className="font-medium">Hosted MCP tasks</h4>
        {!data.hosted.length && <p className="text-sm text-muted">No active MCP tasks.</p>}
        {data.hosted.map((t) => (
          <div
            key={t.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"
          >
            <span className="break-all">{t.stageKey ?? t.taskType}</span>
            <Status state={t.state} />
          </div>
        ))}
        <h4 className="font-medium">Native media operations</h4>
        {!data.native.length && <p className="text-sm text-muted">No native media jobs.</p>}
        {data.native.map((t) => (
          <div
            key={t.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"
          >
            <span>
              {t.kind} · {t.nodeId}
            </span>
            <Status state={t.state} />
            {t.detail && <p className="w-full break-words text-xs text-muted">{t.detail}</p>}
          </div>
        ))}
      </section>
      <section className="rounded-lg border border-border p-3 space-y-2">
        <h4 className="font-medium">Workflow node history</h4>
        <label className="block text-sm">
          Filter workflow run
          <select className={field} value={runFilter} onChange={(e) => setRunFilter(e.target.value)}>
            <option value="">All recent runs</option>
            {[...new Set(data.nodes.map((n) => n.runId))].map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        {runFilter && (
          <div className="flex flex-wrap gap-2">
            {(['pause', 'resume', 'stop'] as const).map((action) => (
              <Button
                key={action}
                size="sm"
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  setMessage('');
                  try {
                    await post(base + '/runs/' + runFilter + '/control', { action });
                    await mutate();
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : 'Run control failed.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {action}
              </Button>
            ))}
          </div>
        )}
        {message && (
          <p role="alert" className="text-sm text-bad">
            {message}
          </p>
        )}
        {data.nodes
          .filter((n) => !runFilter || n.runId === runFilter)
          .map((n) => (
            <details
              key={n.runId + ':' + n.videoIndex + ':' + n.nodeId}
              className="rounded border border-border p-2"
            >
              <summary className="cursor-pointer text-sm break-all">
                {n.nodeId} · video {n.videoIndex} · {n.state}
              </summary>
              <p className="text-xs text-muted">{n.detail ?? n.capability}</p>
              {n.output !== null && (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                  {JSON.stringify(n.output, null, 2)}
                </pre>
              )}
            </details>
          ))}
      </section>
      <ReferenceSources brands={brands} />
    </div>
  );
}
type TestRun = {
  id: string;
  name: string;
  revision: number;
  state: string;
  detail: string | null;
  progress: string | null;
  errorCode: string | null;
  result: unknown;
  input: unknown;
  creatorContext: unknown;
  createdAt: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  claimedAt: string | null;
  completedAt: string | null;
  terminalAt: string | null;
};
export function WorkflowPlayground({
  roles,
  brands,
  projects,
  subscriptions,
  exclusive,
}: {
  roles: ReusableRole[];
  brands: Brand[];
  projects: Project[];
  subscriptions: { id: string }[];
  exclusive: boolean;
}) {
  const { data, error, mutate } = useApi<TestRun[]>(base + '/playground', { refreshInterval: 5000 });
  const [roleKey, setRoleKey] = useState(''),
    [brandId, setBrandId] = useState(''),
    [projectId, setProjectId] = useState(''),
    [subscriptionId, setSubscriptionId] = useState(''),
    [fixture, setFixture] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [requestId, setRequestId] = useState<string | null>(null);
  const selected = roles.find((r) => r.id + ':' + r.revision === roleKey);
  function reset() {
    setRequestId(null);
    setConfirmed(false);
  }
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Agent playground</h2>
        <p className="text-sm text-muted">
          Execute an actual pinned ChatGPT agent against a typed fixture. A test never renders video,
          finalizes a production project or publishes. Image tests write only to the selected draft test
          project.
        </p>
      </div>
      {!exclusive && (
        <p className="text-sm text-bad">Connect exclusive hosted execution before launching live tests.</p>
      )}
      <div className="rounded-lg border border-border p-3 space-y-2">
        <label className="block text-sm">
          Agent revision
          <select
            className={field}
            value={roleKey}
            onChange={(e) => {
              setRoleKey(e.target.value);
              const role = roles.find((r) => r.id + ':' + r.revision === e.target.value);
              setFixture(
                JSON.stringify(
                  {
                    taskType: role?.stage === 'THUMBNAIL' ? 'IMAGE_GENERATION' : role?.stage,
                    instructions:
                      role?.stage === 'CONTENT_STRATEGY'
                        ? 'Propose three original 16-second vertical video concepts appropriate for the selected creator. Include a hook, payoff and feasible production brief; rank strongest first. Use the supplied creator context and identify any missing context. No external research.'
                        : role?.stage === 'SCRIPT_GENERATION'
                          ? 'Draft an original 16-second vertical video script appropriate for the selected creator, with a strong opening and clear payoff. State missing context. No external research.'
                          : 'Describe the specific task to test and supply its required typed inputs before authorizing execution.',
                  },
                  null,
                  2,
                ),
              );
              reset();
            }}
          >
            <option value="">Choose hosted role</option>
            {roles
              .filter(
                (r) => !['RENDER', 'FINALIZE', 'AUDIO_PREPARATION', 'REFERENCE_INGESTION'].includes(r.stage),
              )
              .map((r) => (
                <option key={r.id + ':' + r.revision} value={r.id + ':' + r.revision}>
                  {r.name} · v{r.revision}
                </option>
              ))}
          </select>
        </label>
        <label className="block text-sm">
          Creator
          <select
            className={field}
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
            value={subscriptionId}
            onChange={(e) => {
              setSubscriptionId(e.target.value);
              reset();
            }}
          >
            <option value="">Choose subscription</option>
            {subscriptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id.slice(0, 12)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          Typed input fixture
          <textarea
            className={field}
            rows={10}
            value={fixture}
            onChange={(e) => {
              setFixture(e.target.value);
              reset();
            }}
          />
        </label>
        <p className="text-xs text-muted">
          Creator and project selections are applied to the fixture. Add the registered task's required fields
          (for example aspect and referenceFileIds for image generation).
        </p>
        {selected?.stage === 'RESEARCH' && (
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            Authorize the specified vidIQ credit reservation.
          </label>
        )}
        <label className="flex gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          Authorize actual provider execution within the existing budgets.
        </label>
        <Button
          variant="primary"
          busy={busy}
          disabled={
            !exclusive ||
            !selected ||
            !brandId ||
            !subscriptionId ||
            !confirmed ||
            (selected?.stage === 'RESEARCH' && !paid)
          }
          onClick={async () => {
            if (!selected) return;
            setBusy(true);
            setMessage('');
            const id = requestId ?? crypto.randomUUID();
            setRequestId(id);
            try {
              const input = JSON.parse(fixture) as object;
              await post(base + '/playground/' + selected.id, {
                revision: selected.revision,
                subscriptionId,
                requestId: id,
                input: { ...input, brandId, projectId: projectId || null },
                confirmLive: true,
                acceptResearch: paid,
              });
              setConfirmed(false);
              setRequestId(null);
              await mutate();
              setMessage('Test queued. Inspect its actual results below.');
            } catch (e) {
              setMessage(e instanceof Error ? e.message : 'Test admission failed.');
            } finally {
              setBusy(false);
            }
          }}
        >
          Run live test
        </Button>
        {message && (
          <p role="status" className="text-sm">
            {message}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          Could not refresh test history: {error.message}. Displayed results may be stale.{' '}
          <Button size="sm" onClick={() => void mutate()}>
            Refresh
          </Button>
        </p>
      )}
      {(data ?? []).map((t) => (
        <article key={t.id} className="rounded-lg border border-border p-3 space-y-2">
          <div className="flex flex-wrap gap-2 justify-between">
            <h4 className="font-medium">
              {t.name} · v{t.revision}
            </h4>
            <Status state={t.state} />
          </div>
          {t.errorCode && <p className="text-sm text-bad font-medium">Error code: {t.errorCode}</p>}
          {(t.detail || t.progress) && <p className="text-sm break-words">{t.detail ?? t.progress}</p>}
          <p className="text-xs text-muted break-all">Request: {t.id}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {(
              [
                ['Queued', t.createdAt],
                ['Dispatched', t.dispatchedAt],
                ['Delivered', t.deliveredAt],
                ['Claimed', t.claimedAt],
                ['Completed', t.completedAt],
                ['Terminal', t.terminalAt],
              ] as const
            )
              .filter(([, date]) => date)
              .map(([label, date]) => (
                <span key={label}>
                  {label}: {new Date(date!).toLocaleString()}
                </span>
              ))}
          </div>
          {['QUEUED', 'ADMITTED', 'DISPATCHED', 'DELIVERED', 'CLAIMED', 'RUNNING'].includes(t.state) && (
            <Button
              size="sm"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await post(base + '/playground/' + t.id + '/cancel', {});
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
          <details>
            <summary className="cursor-pointer text-sm">Resolved input</summary>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(t.input, null, 2)}
            </pre>
          </details>
          {t.creatorContext != null && (
            <details>
              <summary className="cursor-pointer text-sm">Assigned creator context</summary>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(t.creatorContext, null, 2)}
              </pre>
            </details>
          )}
          {t.result !== null && (
            <details open>
              <summary className="cursor-pointer text-sm">Actual result</summary>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(t.result, null, 2)}
              </pre>
            </details>
          )}
        </article>
      ))}
    </section>
  );
}
