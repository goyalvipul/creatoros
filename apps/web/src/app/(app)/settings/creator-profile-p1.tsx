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
export function ProfileReadiness({ brandId, onNavigate }: { brandId: string; onNavigate?: (target: 'Profile' | 'Visuals' | 'Audio') => void }) {
  const result = useApi<Readiness>('/ai/profile/readiness', { query: { brandId }, keepPreviousData: false });
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Production readiness</CardTitle>
        <Button size="sm" disabled={result.isValidating} onClick={() => void result.mutate()}>
          Refresh
        </Button>
      </div>
      <p className="text-xs text-muted">
        Read-only configuration checks. Use workflow preflight for the exact workflow and its current engine
        requirements.
      </p>
      {result.error && <Notice tone="bad">{result.error.message}</Notice>}
      {!result.data && !result.error && <p className="text-sm text-muted">Checking configuration…</p>}
      {result.data?.checks.map((check) => {
        const target = /canonical|identity|reusable assets/i.test(check.label) ? 'Visuals' : /voice/i.test(check.label) ? 'Audio' : /creator profile/i.test(check.label) ? 'Profile' : null;
        return (
        <div key={check.label} className="flex items-start gap-2 border-b border-border py-3">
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
            {target && onNavigate && check.status !== 'PASS' && <Button size="sm" onClick={() => onNavigate(target)}>Review configuration</Button>}
          </div>
        </div>
      ); })}
      {result.data && (
        <p className="mt-2 text-xs text-muted">Checked {new Date(result.data.checkedAt).toLocaleString()}</p>
      )}
    </Card>
  );
}
