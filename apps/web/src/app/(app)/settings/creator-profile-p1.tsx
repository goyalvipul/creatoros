'use client';

import { useRef, useState } from 'react';
import { LibraryImage } from '@/components/library-image';
import { Button, Card, CardTitle, Field, Input, Notice, Select, Textarea } from '@/components/ui';
import { post, useApi } from '@/lib/api';
import type { ProductionDefaults, VoiceDefault } from './creator-production-assets';

export type EffectiveProfile = {
  sourceBrandId: string;
  sourceName: string;
  referenceFileIds: string[];
  characterName: string;
  characterNotes: string;
  productionDefaults: ProductionDefaults;
  profileConfigured: boolean;
};
type Creator = { id: string; name: string; active?: boolean };

export function IdentitySharing({
  brandId,
  creators,
  value,
  effective,
  disabled,
  onChange,
}: {
  brandId: string;
  creators: Creator[];
  value: ProductionDefaults;
  effective?: EffectiveProfile;
  disabled: boolean;
  onChange: (value: ProductionDefaults) => void;
}) {
  const link = value.sharedIdentity;
  const source = useApi<EffectiveProfile>(link ? '/ai/profile/effective' : null, {
    query: { brandId: link?.sourceBrandId },
    keepPreviousData: false,
  });
  return (
    <Card>
      <CardTitle>Shared character identity</CardTitle>
      <p className="text-sm text-muted">
        Share canonical images and character directions without sharing content strategy, channels or
        publishing accounts. Local references remain stored if you unlink later.
      </p>
      <Field label="Identity source">
        <Select
          value={link?.sourceBrandId ?? ''}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              sharedIdentity: e.target.value ? { sourceBrandId: e.target.value, shareVoice: false } : null,
            })
          }
        >
          <option value="">Independent identity</option>
          {creators
            .filter((c) => c.id !== brandId && c.active !== false)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </Select>
      </Field>
      {link && (
        <>
          {source.error && <Notice tone="bad">{source.error.message}</Notice>}
          {source.data && source.data.sourceBrandId !== link.sourceBrandId && (
            <Notice tone="bad">Choose the original identity creator, not a linked creator.</Notice>
          )}
          <div className="flex flex-wrap gap-2 py-2">
            {(source.data?.referenceFileIds ?? []).map((id) => (
              <LibraryImage
                key={id}
                fileId={id}
                alt="Shared canonical reference"
                className="size-16 rounded-lg"
                compact
              />
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={disabled || !source.data?.productionDefaults.voiceStudio}
              checked={link.shareVoice}
              onChange={(e) =>
                onChange({
                  ...value,
                  sharedIdentity: { ...link, shareVoice: e.target.checked },
                })
              }
            />
            Inherit the source creator's approved VoiceStudio voice
          </label>
          <p className="text-xs text-muted">
            Enable voice sharing only if this creator is approved to use that voice. Save changes to activate
            sharing.
          </p>
        </>
      )}
      <p className="mt-2 text-xs text-muted">
        Saved identity source: {effective?.sourceName ?? 'Not yet verified'}
      </p>
    </Card>
  );
}

export function DuplicateProfile({
  brandId,
  creators,
  disabled,
  onCopy,
}: {
  brandId: string;
  creators: Creator[];
  disabled: boolean;
  onCopy: (
    source: Record<string, unknown>,
    effective: EffectiveProfile,
    options: {
      identity: boolean;
      assets: boolean;
      voice: boolean;
      instructions: boolean;
    },
  ) => void;
}) {
  const [sourceId, setSourceId] = useState('');
  const [identity, setIdentity] = useState(true);
  const [assets, setAssets] = useState(true);
  const [voice, setVoice] = useState(false);
  const [instructions, setInstructions] = useState(false);
  const raw = useApi<Record<string, unknown> | null>(sourceId ? '/ai/profile' : null, {
    query: { brandId: sourceId },
    keepPreviousData: false,
  });
  const effective = useApi<EffectiveProfile>(sourceId ? '/ai/profile/effective' : null, {
    query: { brandId: sourceId },
    keepPreviousData: false,
  });
  return (
    <Card>
      <CardTitle>Copy from another creator</CardTitle>
      <p className="text-sm text-muted">
        Create an independent copy in this profile's draft. Library files are referenced, never duplicated.
        Publishing accounts, public links and workspace settings are not copied.
      </p>
      <Field label="Source creator">
        <Select
          value={sourceId}
          disabled={disabled}
          onChange={(e) => {
            setSourceId(e.target.value);
            setVoice(false);
          }}
        >
          <option value="">Select creator</option>
          {creators
            .filter((c) => c.id !== brandId && c.active !== false)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </Select>
      </Field>
      {(raw.error || effective.error) && (
        <Notice tone="bad">{raw.error?.message ?? effective.error?.message}</Notice>
      )}
      <div className="grid gap-2 py-3 sm:grid-cols-2">
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={identity}
            disabled={disabled}
            onChange={(e) => setIdentity(e.target.checked)}
          />{' '}
          Canonical identity
        </label>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={assets}
            disabled={disabled}
            onChange={(e) => setAssets(e.target.checked)}
          />{' '}
          Reusable images and sounds
        </label>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={voice}
            disabled={disabled || !effective.data?.productionDefaults.voiceStudio}
            onChange={(e) => setVoice(e.target.checked)}
          />{' '}
          Approved voice (confirm rights)
        </label>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={instructions}
            disabled={disabled}
            onChange={(e) => setInstructions(e.target.checked)}
          />{' '}
          Creative instructions and preferences
        </label>
      </div>
      <Button
        size="sm"
        disabled={disabled || !raw.data || !effective.data || !(identity || assets || voice || instructions)}
        onClick={() => {
          if (
            raw.data &&
            effective.data &&
            window.confirm(
              'Replace the selected sections of this draft? ' +
                (voice ? 'Confirm that this creator has permission to use the copied voice. ' : '') +
                'Changes are not active until saved.',
            )
          )
            onCopy(raw.data, effective.data, { identity, assets, voice, instructions });
        }}
      >
        Copy selected sections
      </Button>
    </Card>
  );
}

type VoiceWorker = {
  id: string;
  label: string;
  available: boolean;
  ready: boolean;
  profiles: { id: string; revision: string; locked: boolean }[];
};
type VoiceJob = {
  id: string;
  status: string;
  error?: string;
  progress?: { detail: string };
  durationMs?: number;
};

export function ProfileVoiceTest({ brandId, voice }: { brandId: string; voice: VoiceDefault | null }) {
  const workers = useApi<VoiceWorker[]>('/comfy/voicestudio/workers', { refreshInterval: 10000 });
  const [sample, setSample] = useState(
    'You do not need to have everything figured out. Keep showing up, one day at a time.',
  );
  const [speed, setSpeed] = useState(voice?.speed ?? 1);
  const [rights, setRights] = useState(false);
  const [jobId, setJobId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ key: string; id: string } | null>(null);
  const jobs = useApi<VoiceJob[]>(jobId ? '/comfy/voicestudio/creators/' + brandId + '/jobs' : null, {
    refreshInterval: 3000,
    keepPreviousData: false,
  });
  const job = jobs.data?.find((j) => j.id === jobId);
  const active = !!jobId && (!job || ['QUEUED', 'RUNNING'].includes(job.status));
  const compatible = (workers.data ?? [])
    .filter(
      (w) =>
        voice &&
        w.available &&
        (voice.workerMode === 'AUTO' || voice.workerId === w.id) &&
        w.profiles.some((p) => p.locked && p.id === voice.profileId && p.revision === voice.profileRevision),
    )
    .sort((a, b) => Number(/\b3090\b/.test(b.label)) - Number(/\b3090\b/.test(a.label)));
  const worker = compatible[0];
  async function generate() {
    if (
      !voice ||
      !worker ||
      !rights ||
      active ||
      busy ||
      !sample.trim() ||
      !Number.isFinite(speed) ||
      speed < 0.75 ||
      speed > 1.25
    )
      return;
    const body = {
      brandId,
      projectId: null,
      workerId: worker.id,
      profileId: voice.profileId,
      profileRevision: voice.profileRevision,
      text: sample.trim(),
      speed,
      rightsConfirmed: true as const,
    };
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const result = await post<{ job: { id: string } }>('/comfy/audio/voicestudio', {
        ...body,
        requestId: request.current.id,
      });
      setJobId(result.job.id);
      request.current = null;
      await jobs.mutate();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Voice test could not be queued.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardTitle>Voice preview</CardTitle>
      <p className="text-xs text-muted">
        Generate a short standalone sample using the normal GPU queue. This does not start a workflow or
        publish anything.
      </p>
      {!voice && <Notice>Choose and approve a VoiceStudio default first.</Notice>}
      {voice && (
        <p className="text-sm">
          Voice: {voice.profileId} · Worker: {worker?.label ?? 'No compatible locked voice available'}
        </p>
      )}
      <Field label="Sample dialogue">
        <Textarea
          rows={3}
          maxLength={400}
          value={sample}
          disabled={busy || active}
          onChange={(e) => setSample(e.target.value)}
        />
      </Field>
      <Field label="Test speed (does not change saved default)">
        <Input
          type="number"
          min={0.75}
          max={1.25}
          step={0.05}
          value={speed}
          disabled={busy || active}
          onChange={(e) => setSpeed(Number(e.target.value))}
        />
      </Field>
      <label className="my-2 flex gap-2 text-sm">
        <input
          type="checkbox"
          checked={rights}
          disabled={active || busy}
          onChange={(e) => setRights(e.target.checked)}
        />
        I authorize this test and confirm voice usage rights.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          busy={busy}
          disabled={
            !voice ||
            !worker ||
            !rights ||
            active ||
            !sample.trim() ||
            speed < 0.75 ||
            speed > 1.25 ||
            !Number.isFinite(speed)
          }
          onClick={() => void generate()}
        >
          Generate sample
        </Button>
        {job?.status === 'QUEUED' && (
          <Button
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await post('/comfy/voicestudio/jobs/' + job.id + '/cancel');
                await jobs.mutate();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Cancel failed.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Cancel queued test
          </Button>
        )}
      </div>
      {jobId && (
        <p className="mt-2 text-sm">
          {job?.status ?? 'Awaiting job status'} {job?.progress?.detail ?? ''}
        </p>
      )}
      {(error || jobs.error || workers.error || job?.error) && (
        <Notice tone="bad">{error || jobs.error?.message || workers.error?.message || job?.error}</Notice>
      )}
      {job?.status === 'SUCCEEDED' && (
        <audio
          controls
          preload="none"
          className="mt-2 w-full"
          src={'/api/v1/comfy/jobs/' + job.id + '/audio'}
        />
      )}
    </Card>
  );
}

type Readiness = {
  checkedAt: string;
  checks: { label: string; status: 'PASS' | 'WARNING' | 'BLOCKED'; detail: string }[];
};
type WorkflowOption = {
  id: string;
  name: string;
  revision: number;
  definition: { config: { brandId: string } };
};
type WorkflowReadiness = {
  revision: number;
  canStart: boolean;
  checks: { stage: string; status: 'PASS' | 'WARNING' | 'BLOCKED'; message: string }[];
};
const workflowBase = '/integrations/ai-gateway/agent-studio';

function CreatorWorkflowReadiness({ brandId, dirty }: { brandId: string; dirty: boolean }) {
  const dashboard = useApi<{ composedWorkflows: WorkflowOption[] }>(workflowBase);
  const workflows = (dashboard.data?.composedWorkflows ?? []).filter(
    (workflow) => workflow.definition.config.brandId === brandId,
  );
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState<{ id: string; report: WorkflowReadiness } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const workflow = workflows.find((w) => w.id === selected);
  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-medium">Workflow-specific readiness</h3>
      <p className="text-xs text-muted">
        Checks the selected saved workflow without submitting jobs, reserving credits or creating projects.
      </p>
      {dashboard.error && <Notice tone="bad">{dashboard.error.message}</Notice>}
      <Field label="Workflow">
        <Select
          value={selected}
          disabled={busy || dirty}
          onChange={(e) => {
            setSelected(e.target.value);
            setResult(null);
            setError('');
          }}
        >
          <option value="">Choose a saved workflow</option>
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </Select>
      </Field>
      {dashboard.data && !workflows.length && (
        <p className="text-xs text-muted">No saved workflows for this creator.</p>
      )}
      {dirty && <Notice>Save your creator changes before inspecting a workflow.</Notice>}
      <Button
        size="sm"
        busy={busy}
        disabled={!workflow || busy || dirty}
        onClick={async () => {
          if (!workflow) return;
          setBusy(true);
          setResult(null);
          setError('');
          try {
            const report = await post<WorkflowReadiness>(
              workflowBase + '/workflows/' + encodeURIComponent(workflow.id) + '/preflight',
              {},
            );
            setResult({ id: workflow.id, report });
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not inspect workflow readiness.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Check workflow
      </Button>
      {error && <Notice tone="bad">{error}</Notice>}
      {!dirty && result && result.id === workflow?.id && result.report.revision === workflow.revision && (
        <div className="space-y-2 rounded-md border border-border p-2">
          <strong className="text-sm">
            {result.report.canStart ? 'Can accept run' : 'Admission blocked'}
          </strong>
          {result.report.checks.map((check, index) => (
            <div key={index} className="border-t border-border pt-1 text-xs">
              <strong>
                {check.stage} · {check.status}
              </strong>
              <p className="text-muted">{check.message}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProfileReadiness({
  brandId,
  dirty = false,
  onNavigate,
}: {
  brandId: string;
  dirty?: boolean;
  onNavigate?: (target: 'Profile' | 'Visuals' | 'Audio') => void;
}) {
  const result = useApi<Readiness>('/ai/profile/readiness', { query: { brandId }, keepPreviousData: false });
  const [expanded, setExpanded] = useState(false);
  const warnings = result.data?.checks.filter((check) => check.status !== 'PASS').length;
  return (
    <section className="rounded-lg border border-border bg-panel p-3">
      <button
        type="button"
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-sm"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <strong>Production readiness</strong>
        <span className="text-xs text-muted">
          {dirty
            ? 'Unsaved changes · saved-state checks'
            : result.error
              ? 'Check unavailable'
              : warnings === undefined
                ? 'Checking…'
                : warnings
                  ? warnings + ' checks to review'
                  : 'All configuration checks passed'}
          {' · '}
          {expanded ? 'Hide' : 'Details'}
        </span>
      </button>
      {expanded && (
        <div className="mt-2 space-y-2">
          <Button size="sm" disabled={result.isValidating} onClick={() => void result.mutate()}>
            Refresh
          </Button>
          <p className="text-xs text-muted">
            General configuration checks. Optional voice and identity requirements depend on the workflow.
          </p>
          {result.error && <Notice tone="bad">{result.error.message}</Notice>}
          {result.data?.checks.map((check) => {
            const target = /canonical|identity|reusable assets/i.test(check.label)
              ? 'Visuals'
              : /voice/i.test(check.label)
                ? 'Audio'
                : /creator profile/i.test(check.label)
                  ? 'Profile'
                  : null;
            return (
              <div key={check.label} className="flex items-start gap-2 border-t border-border py-2">
                <span
                  aria-label={check.status}
                  className={
                    'mt-1 size-2 shrink-0 rounded-full ' +
                    (check.status === 'PASS' ? 'bg-good' : check.status === 'BLOCKED' ? 'bg-bad' : 'bg-warn')
                  }
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <strong className="text-sm">{check.label}</strong>
                    <span className="text-xs text-muted">{check.status}</span>
                  </div>
                  <p className="text-xs text-muted">{check.detail}</p>
                  {target && onNavigate && check.status !== 'PASS' && (
                    <Button
                      size="sm"
                      onClick={() => {
                        onNavigate(target);
                        setExpanded(false);
                      }}
                    >
                      Review configuration
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
          {result.data && (
            <p className="text-xs text-muted">Checked {new Date(result.data.checkedAt).toLocaleString()}</p>
          )}
          <CreatorWorkflowReadiness
            key={String(dirty) + ':' + (result.data?.checkedAt ?? '')}
            brandId={brandId}
            dirty={dirty}
          />
        </div>
      )}
    </section>
  );
}
