'use client';

import { useEffect, useRef, useState } from 'react';
import { post, refresh, useApi } from '@/lib/api';
import { useBrands, useRoots } from '@/lib/options';
import { useWorkspace } from '@/lib/workspace';
import { LibraryImage } from '@/components/library-image';
import { Button, Card, CardTitle, Field, Input, Notice, Select } from '@/components/ui';

type Media = {
  fileId?: string;
  uploadName?: string;
  uploadWorkerId?: string;
  longVideoId?: string;
  sceneId?: string;
  label: string;
};
type Mode = 'face' | 'both' | 'upscale';
type Job = {
  id: string;
  status: string;
  error: string | null;
  progress?: { phase: string; detail: string };
  face: {
    sourceName: string;
    creatorId?: string;
    referenceFileId?: string;
    source: { width: number; height: number; fps: string; duration: number };
    index: number;
    chunks: unknown[];
    options: { mode: Mode; scale: number; strategy?: string };
    oomRetries?: number;
    graphVersion?: string;
    noFaceChunks?: number[];
    phase?: string;
    createdMs?: number;
    libraryStatus?: string;
    libraryFileId?: string;
    libraryError?: string;
  };
};
type Studio = { workers: { id: string; label: string; vram: number | null }[]; jobs: Job[] };
const endpoint = '/comfy/face-refinement';
type IdentityProfile = {
  creatorId: string;
  sourceName: string;
  references: { fileId: string; fileName: string | null; available: boolean }[];
};
type IdentityChoice = { workspaceId: string; creatorId: string; referenceId: string };
const identityStorageKey = (workspaceId: string) => `cos-face-identity:${workspaceId}`;
function restoreIdentity(workspaceId: string): IdentityChoice {
  const initial = { workspaceId, creatorId: workspaceId, referenceId: '' };
  try {
    const raw = sessionStorage.getItem(identityStorageKey(workspaceId));
    if (!raw) return initial;
    const saved = JSON.parse(raw) as Partial<IdentityChoice>;
    if (
      saved.workspaceId === workspaceId &&
      typeof saved.creatorId === 'string' &&
      typeof saved.referenceId === 'string'
    )
      return { workspaceId, creatorId: saved.creatorId, referenceId: saved.referenceId };
  } catch {
    /* storage unavailable */
  }
  return initial;
}
function MediaPicker({
  kind,
  worker,
  value,
  onChange,
  disabled,
}: {
  kind: 'video' | 'image';
  worker: string;
  value: Media | null;
  onChange: (value: Media) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const library = useApi<{ items: { id: string; fileName: string }[] }>(query.trim() ? '/library' : null, {
    query: { kind: kind === 'video' ? 'VIDEO' : 'IMAGE', q: query, limit: 10 },
  });
  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(`/api/v1/comfy/face-refinement/upload/${worker}?kind=${kind}`, {
        method: 'POST',
        body,
        headers: { 'x-requested-with': 'creatoros' },
      });
      const result = (await response.json()) as {
        data?: { name: string; workerId: string };
        error?: { message?: string };
      };
      if (!response.ok || !result.data) throw new Error(result.error?.message || 'Upload failed.');
      onChange({ uploadName: result.data.name, uploadWorkerId: result.data.workerId, label: file.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="font-medium">{kind === 'video' ? 'Source video' : 'Canonical identity reference'}</p>
      <Input
        type="file"
        accept={kind === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/png,image/jpeg,image/webp'}
        disabled={disabled || busy || !worker}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
        }}
      />
      {busy ? <p className="text-sm text-muted">Uploading original bytes…</p> : null}
      <Input
        placeholder="Search media Library"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        disabled={disabled || busy}
      />
      {query.trim() ? (
        <div className="max-h-36 space-y-1 overflow-auto">
          {(library.data?.items ?? []).map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant="ghost"
              disabled={disabled || busy}
              onClick={() => {
                onChange({ fileId: item.id, label: item.fileName });
                setQuery('');
              }}
            >
              {item.fileName}
            </Button>
          ))}
        </div>
      ) : null}
      {value ? <p className="break-all text-sm font-medium">{value.label}</p> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}
export function FaceRefinement() {
  const studio = useApi<Studio>(endpoint, { refreshInterval: 4000 });
  const [worker, setWorker] = useState('');
  const [source, setSource] = useState<Media | null>(null);
  const [reference, setReference] = useState<Media | null>(null);
  const workspace = useWorkspace();
  const workspaceId = workspace.id ?? '';
  const [choice, setChoice] = useState<IdentityChoice | null>(null);
  const [rootId, setRootId] = useState('');
  const brands = useBrands().filter((b) => b.active !== false);
  const roots = (useRoots().data ?? []).filter((r) => r.state === 'ACTIVE' && r.deviceState === 'ONLINE');
  const choiceReady = choice?.workspaceId === workspaceId && workspace.ready;
  const creatorId = choiceReady ? choice.creatorId : workspaceId;
  useEffect(() => {
    if (!workspace.ready) return;
    setChoice(restoreIdentity(workspaceId));
    setRootId('');
    setReference(null);
  }, [workspaceId, workspace.ready]);
  function changeIdentity(creator: string, referenceId = '') {
    const next = { workspaceId, creatorId: creator, referenceId };
    setChoice(next);
    try {
      sessionStorage.setItem(identityStorageKey(workspaceId), JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  }
  const profile = useApi<IdentityProfile>(choiceReady && creatorId ? `${endpoint}/identity` : null, {
    query: { creatorId },
    keepPreviousData: false,
  });
  const currentProfile = profile.data?.creatorId === creatorId ? profile.data : undefined;
  const refs = currentProfile?.references ?? [];
  const requestedReference = choiceReady ? choice.referenceId : '';
  const selectedReference = requestedReference
    ? refs.find((item) => item.fileId === requestedReference)
    : refs[0];
  const identityReady = choiceReady && !profile.error && Boolean(selectedReference?.available);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('cos-face-source');
      if (!raw) return;
      sessionStorage.removeItem('cos-face-source');
      const item = JSON.parse(raw) as Media;
      if (item.longVideoId && item.sceneId) setSource(item);
    } catch {
      /* private browsing or invalid handoff */
    }
  }, []);
  const [mode, setMode] = useState<Mode>('face');
  const [denoise, setDenoise] = useState('0.50');
  const [blend, setBlend] = useState('1.00');
  const [preset, setPreset] = useState('original');
  const [sparse, setSparse] = useState(true);
  const [undetected, setUndetected] = useState<'fade_out' | 'skip'>('fade_out');
  const [identity, setIdentity] = useState(false);
  const [absent, setAbsent] = useState<'off' | 'by_identity'>('off');
  const [strategy, setStrategy] = useState<'auto' | 'single' | 'chunk'>('auto');
  const [frameLimit, setFrameLimit] = useState('243');
  const [overlap, setOverlap] = useState('12');
  const [retryOnOom, setRetryOnOom] = useState(true);
  const [seed, setSeed] = useState('');
  function applyPreset(value: string) {
    setPreset(value);
    if (value === 'custom') return;
    setDenoise(value === 'original' ? '0.50' : '0.35');
    setBlend(value === 'original' ? '1.00' : '0.85');
    setSparse(true);
    setUndetected('fade_out');
    setIdentity(value === 'identity');
    setAbsent(value === 'identity' ? 'by_identity' : 'off');
    setCrop('768');
    setVosr(true);
  }
  const [crop, setCrop] = useState('768');
  const [vosr, setVosr] = useState(true);
  const [scale, setScale] = useState('1.5');
  const [crf, setCrf] = useState('16');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const original = useRef<HTMLVideoElement>(null);
  const refined = useRef<HTMLVideoElement>(null);
  const workers = studio.data?.workers ?? [];
  useEffect(() => {
    if (!worker) {
      const preferred = studio.data?.workers.find((w) => (w.vram ?? 0) >= 24);
      if (preferred) setWorker(preferred.id);
    }
  }, [studio.data, worker]);
  const jobs = studio.data?.jobs ?? [];
  const job = jobs.find((j) => j.id === selected) ?? jobs[0];
  const cleanMedia = (m: Media) =>
    m.longVideoId && m.sceneId
      ? { longVideoId: m.longVideoId, sceneId: m.sceneId }
      : m.fileId
        ? { fileId: m.fileId }
        : {
            uploadName: m.uploadName,
            uploadWorkerId: m.uploadWorkerId,
          };
  async function start() {
    if (
      !source ||
      !worker ||
      !choiceReady ||
      (mode !== 'upscale' && (creatorId ? !identityReady : !reference))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const result = await post<{ id: string }>(endpoint, {
        workerId: worker,
        source: cleanMedia(source),
        reference: mode !== 'upscale' && !creatorId && reference ? cleanMedia(reference) : undefined,
        creatorId: creatorId || undefined,
        identityFileId: mode !== 'upscale' && creatorId ? selectedReference?.fileId : undefined,
        seed: seed.trim() ? Number(seed) : undefined,
        library: rootId && creatorId ? { rootId, brandId: creatorId } : undefined,
        options: {
          mode,
          denoise: Number(denoise),
          blend: Number(blend),
          crop: Number(crop),
          vosr,
          scale: Number(scale),
          crf: Number(crf),
          blockSparseAttention: sparse,
          undetectedFrames: undetected,
          explicitIdentityReference: identity,
          absentShots: identity ? absent : 'off',
          strategy,
          singlePassFrames: Number(frameLimit),
          overlapFrames: Number(overlap),
          retryOnOom,
        },
      });
      setSelected(result.id);
      refresh(endpoint);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not queue refinement.');
    } finally {
      setBusy(false);
    }
  }
  async function control(id: string, action: 'retry' | 'cancel') {
    setError(null);
    try {
      await post(`${endpoint}/${id}/control`, { action });
      refresh(endpoint);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update refinement.');
    }
  }
  async function saveLibrary(id: string) {
    if (!rootId || !creatorId) return;
    setError(null);
    try {
      await post(`${endpoint}/${id}/library`, { rootId, brandId: creatorId });
      refresh(endpoint, '/library');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Library save failed.');
      refresh(endpoint);
    }
  }
  async function cleanup(id: string) {
    setError(null);
    try {
      await post(`${endpoint}/${id}/cleanup`, {});
      refresh(endpoint);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleanup failed.');
    }
  }
  return (
    <div className="space-y-4 p-4">
      <Card>
        <div className="space-y-4">
          <CardTitle>Face Refinement</CardTitle>
          <p className="text-sm text-muted">
            Improve a finished video without regenerating its motion. Original files stay unchanged. Supports
            constant-FPS, 8-bit SDR footage up to 180 seconds and 250 MB.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Processing mode">
              <Select value={mode} onChange={(e) => setMode(e.target.value as Mode)} disabled={busy}>
                <option value="face">Face refinement only</option>
                <option value="both">Face refinement + upscale</option>
                <option value="upscale">Upscale only</option>
              </Select>
            </Field>
            <Field label="GPU machine">
              <Select value={worker} onChange={(e) => setWorker(e.target.value)} disabled={busy}>
                <option value="">Choose a 24 GB GPU</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id} disabled={w.vram !== null && w.vram < 24}>
                    {w.label}
                    {w.vram ? ` — ${w.vram} GB` : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Creator">
              <Select
                value={creatorId}
                onChange={(e) => {
                  changeIdentity(e.target.value);
                  setReference(null);
                  setRootId('');
                  setError(null);
                }}
                disabled={busy || !choiceReady}
              >
                <option value="">Custom reference / no creator</option>
                {creatorId && !brands.some((brand) => brand.id === creatorId) ? (
                  <option value={creatorId}>Selected creator (unavailable)</option>
                ) : null}
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Save final output to Library">
              <Select
                value={rootId}
                onChange={(e) => setRootId(e.target.value)}
                disabled={busy || !creatorId}
              >
                <option value="">Keep in refinement history only</option>
                {roots.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.label || root.displayPath}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {creatorId && mode !== 'upscale' ? (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">Canonical identity references</p>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || profile.isValidating}
                  onClick={() => void profile.mutate()}
                >
                  Reload images
                </Button>
              </div>
              {profile.error ? (
                <Notice tone="bad">Could not load creator identity: {profile.error.message}</Notice>
              ) : !currentProfile ? (
                <p className="text-sm text-muted">Loading approved identity images…</p>
              ) : !refs.length ? (
                <Notice>
                  No canonical identity images configured. Add them in Settings → Creator Profiles, then
                  reload images.
                </Notice>
              ) : (
                <>
                  <p className="text-sm text-muted">
                    {refs.length} approved image{refs.length === 1 ? '' : 's'} from{' '}
                    {currentProfile.sourceName}. Select one image for refinement.
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                    {refs.map((item, index) => (
                      <div
                        key={item.fileId}
                        className={`min-w-0 rounded-md border p-1.5 ${selectedReference?.fileId === item.fileId ? 'ring-2 ring-current' : ''}`}
                      >
                        {item.available ? (
                          <LibraryImage
                            fileId={item.fileId}
                            alt={`Canonical reference ${index + 1}`}
                            className="aspect-square w-full rounded"
                            contain
                          />
                        ) : (
                          <div className="grid aspect-square place-items-center rounded bg-panel2 px-1 text-center text-xs text-muted">
                            File unavailable
                          </div>
                        )}
                        <label className="mt-1 flex items-center gap-1 text-xs">
                          <input
                            type="radio"
                            name="face-canonical-reference"
                            checked={selectedReference?.fileId === item.fileId}
                            disabled={busy || !item.available}
                            onChange={() => changeIdentity(creatorId, item.fileId)}
                          />
                          {index === 0 ? 'Primary' : `Reference ${index + 1}`}
                        </label>
                        {item.fileName ? (
                          <p className="truncate text-xs text-muted" title={item.fileName}>
                            {item.fileName}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  {requestedReference && !selectedReference ? (
                    <Notice tone="bad">
                      The previously selected image is no longer approved. Select another approved reference.
                    </Notice>
                  ) : null}
                  {selectedReference && !selectedReference.available ? (
                    <Notice tone="bad">
                      The selected identity image is unavailable. Reconnect its storage or select another
                      approved image.
                    </Notice>
                  ) : null}
                  {identityReady ? (
                    <p className="text-sm font-medium">
                      Using: {selectedReference?.fileName ?? 'Selected canonical image'}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
            <MediaPicker kind="video" worker={worker} value={source} onChange={setSource} disabled={busy} />
            {mode !== 'upscale' && !creatorId ? (
              <MediaPicker
                kind="image"
                worker={worker}
                value={reference}
                onChange={setReference}
                disabled={busy}
              />
            ) : null}
          </div>
          {mode !== 'upscale' ? (
            <Field label="Refinement preset">
              <Select value={preset} onChange={(e) => applyPreset(e.target.value)}>
                <option value="original">Original — machine-tested settings</option>
                <option value="natural">Natural — conservative (experimental)</option>
                <option value="identity">Advanced — identity-aware (experimental)</option>
                <option value="custom">Custom</option>
              </Select>
            </Field>
          ) : null}
          {mode !== 'upscale' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Refinement strength (denoise)">
                <Input
                  type="number"
                  min="0.1"
                  max="0.65"
                  step="0.05"
                  value={denoise}
                  onChange={(e) => {
                    setDenoise(e.target.value);
                    setPreset('custom');
                  }}
                />
              </Field>
              <Field label="Face blend">
                <Input
                  type="number"
                  min="0.3"
                  max="1"
                  step="0.05"
                  value={blend}
                  onChange={(e) => {
                    setBlend(e.target.value);
                    setPreset('custom');
                  }}
                />
              </Field>
              <Field label="Face crop">
                <Select
                  value={crop}
                  onChange={(e) => {
                    setCrop(e.target.value);
                    setPreset('custom');
                  }}
                >
                  <option value="512">512 × 512</option>
                  <option value="768">768 × 768</option>
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={vosr}
                  onChange={(e) => {
                    setVosr(e.target.checked);
                    setPreset('custom');
                  }}
                />{' '}
                VOSR2 facial detail enhancement
              </label>
            </div>
          ) : null}
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Advanced refinement and processing
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {mode !== 'upscale' ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={sparse}
                      onChange={(e) => {
                        setSparse(e.target.checked);
                        setPreset('custom');
                      }}
                    />{' '}
                    BlockSparseAttention (tested configuration; SageAttention off)
                  </label>
                  <Field label="Undetected frames">
                    <Select
                      value={undetected}
                      onChange={(e) => {
                        setUndetected(e.target.value as 'fade_out' | 'skip');
                        setPreset('custom');
                      }}
                    >
                      <option value="fade_out">Fade out</option>
                      <option value="skip">Skip</option>
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={identity}
                      onChange={(e) => {
                        setIdentity(e.target.checked);
                        if (!e.target.checked) setAbsent('off');
                        setPreset('custom');
                      }}
                    />{' '}
                    Explicit reference-based identity tracking
                  </label>
                  <Field label="Absent shots">
                    <Select
                      value={absent}
                      disabled={!identity}
                      onChange={(e) => {
                        setAbsent(e.target.value as 'off' | 'by_identity');
                        setPreset('custom');
                      }}
                    >
                      <option value="off">Off</option>
                      <option value="by_identity">By identity</option>
                    </Select>
                  </Field>
                </>
              ) : null}
              <Field label="Processing strategy">
                <Select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as 'auto' | 'single' | 'chunk')}
                >
                  <option value="auto">Adaptive — recommended</option>
                  <option value="single">Single pass — no automatic splitting</option>
                  <option value="chunk">Chunked — memory priority</option>
                </Select>
              </Field>
              <Field label="Face-only frame budget (at 24 FPS)">
                <Select value={frameLimit} onChange={(e) => setFrameLimit(e.target.value)}>
                  <option value="120">120 (5 seconds)</option>
                  <option value="192">192 (8 seconds)</option>
                  <option value="243">243 (about 10 seconds)</option>
                </Select>
              </Field>
              {strategy !== 'single' ? (
                <>
                  <Field label="Context frames per side">
                    <Select value={overlap} onChange={(e) => setOverlap(e.target.value)}>
                      <option value="0">0</option>
                      <option value="12">12</option>
                      <option value="24">24</option>
                      <option value="36">36</option>
                      <option value="48">48</option>
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={retryOnOom}
                      onChange={(e) => setRetryOnOom(e.target.checked)}
                    />{' '}
                    Retry smaller chunks on explicit GPU memory errors
                  </label>
                </>
              ) : null}
              <Field label="Seed (optional; blank = random)">
                <Input
                  type="number"
                  min="0"
                  step="1"
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                />
              </Field>
            </div>
            <p className="mt-2 text-xs text-muted">
              Adaptive keeps a continuous shot intact within the initial frame budget. Upscale modes use a
              lower resolution-aware budget. Actual GPU capacity must be tested.
            </p>
          </details>
          <div className="grid gap-3 sm:grid-cols-2">
            {mode !== 'face' ? (
              <Field label="Full-frame upscale">
                <Select value={scale} onChange={(e) => setScale(e.target.value)}>
                  <option value="1.25">1.25×</option>
                  <option value="1.5">1.5×</option>
                  <option value="2">2×</option>
                </Select>
              </Field>
            ) : null}
            <Field label="Output quality">
              <Select value={crf} onChange={(e) => setCrf(e.target.value)}>
                <option value="14">Master — CRF 14</option>
                <option value="16">Premium — CRF 16</option>
                <option value="18">High — CRF 18</option>
                <option value="20">Standard — CRF 20</option>
              </Select>
            </Field>
          </div>
          <p className="text-xs text-muted">
            Face only retains dimensions. Optional upscale uses VOSR2 2× and resizes to your selected factor.
            Original FPS and audio streams are verified before completion. Start with a short clip; this
            workflow is experimental.
          </p>
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button
            disabled={
              busy ||
              !worker ||
              !source ||
              !choiceReady ||
              (mode !== 'upscale' && (creatorId ? !identityReady : !reference))
            }
            onClick={() => void start()}
          >
            {busy ? 'Preparing source…' : 'Queue refinement'}
          </Button>
        </div>
      </Card>
      <Card>
        <div className="space-y-3">
          <CardTitle>Refinement history</CardTitle>
          {jobs.length === 0 ? <p className="text-sm text-muted">No refinement jobs yet.</p> : null}
          {jobs.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <Button size="sm" variant="ghost" onClick={() => setSelected(item.id)}>
                {item.face.sourceName}
              </Button>
              <span className="text-sm">
                {item.status} · {item.face.index}/{item.face.chunks.length} chunks
              </span>
              {['QUEUED', 'RUNNING'].includes(item.status) ? (
                <Button size="sm" variant="ghost" onClick={() => void control(item.id, 'cancel')}>
                  Stop after chunk
                </Button>
              ) : null}
              {['FAILED', 'CANCELLED'].includes(item.status) ? (
                <Button size="sm" onClick={() => void control(item.id, 'retry')}>
                  Retry remaining
                </Button>
              ) : null}
              <p className="w-full text-xs text-muted">
                {item.status === 'SUCCEEDED' ? 'Complete' : item.progress?.detail || item.face.phase} ·{' '}
                {item.face.noFaceChunks?.length ?? 0} face-free chunks · {item.face.oomRetries ?? 0} memory
                retries
              </p>
              <progress className="w-full" max={item.face.chunks.length} value={item.face.index} />
              {item.face.graphVersion ? (
                <a className="text-sm text-accent underline" href={`/api/v1${endpoint}/${item.id}/workflow`}>
                  Download execution JSON
                </a>
              ) : null}
              {item.face.graphVersion && item.status === 'SUCCEEDED' ? (
                <a
                  className="text-sm text-accent underline"
                  href={`/api/v1${endpoint}/${item.id}/workflow?attempt=0`}
                >
                  Download first submitted graph
                </a>
              ) : null}
              {item.face.libraryFileId ? (
                <a className="text-sm text-accent" href={`/library?file=${item.face.libraryFileId}`}>
                  Open Library file
                </a>
              ) : null}
              {item.face.libraryStatus && !item.face.libraryFileId ? (
                <span className="text-xs">Library: {item.face.libraryStatus}</span>
              ) : null}
              {item.face.libraryError ? (
                <p className="w-full text-sm text-muted">{item.face.libraryError}</p>
              ) : null}
              {item.status === 'SUCCEEDED' && !item.face.libraryFileId ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!rootId || !creatorId || item.face.libraryStatus === 'SAVING'}
                  onClick={() => void saveLibrary(item.id)}
                >
                  Save to selected Library folder
                </Button>
              ) : null}
              {['FAILED', 'CANCELLED', 'SUCCEEDED'].includes(item.status) ? (
                <Button size="sm" variant="ghost" onClick={() => void cleanup(item.id)}>
                  Clean scratch files
                </Button>
              ) : null}
              {item.error ? <p className="w-full text-sm text-muted">{item.error}</p> : null}
            </div>
          ))}
        </div>
      </Card>
      {job ? (
        <Card>
          <div className="space-y-3">
            <CardTitle>Before / after</CardTitle>
            <p className="text-sm text-muted">
              {job.face.source.width} × {job.face.source.height} · {job.face.source.fps} FPS ·{' '}
              {job.face.source.duration.toFixed(2)}s
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="mb-2 text-sm font-medium">Original</p>
                <video
                  key={job.id}
                  ref={original}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full"
                  src={`/api/v1${endpoint}/${job.id}/video?original=1`}
                />
              </div>
              {job.status === 'SUCCEEDED' ? (
                <div>
                  <p className="mb-2 text-sm font-medium">Refined</p>
                  <video
                    key={job.id}
                    ref={refined}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full"
                    src={`/api/v1${endpoint}/${job.id}/video`}
                  />
                </div>
              ) : (
                <p className="text-sm text-muted">Final output appears after all chunks are verified.</p>
              )}
            </div>
            {job.status === 'SUCCEEDED' ? (
              <div className="flex flex-wrap gap-3">
                <Button
                  size="sm"
                  onClick={() => {
                    if (original.current && refined.current) {
                      refined.current.currentTime = original.current.currentTime;
                      refined.current.muted = true;
                      void original.current.play();
                      void refined.current.play();
                    }
                  }}
                >
                  Play both from same time
                </Button>
                <a
                  className="text-sm text-accent underline"
                  href={`/api/v1${endpoint}/${job.id}/video?download=1`}
                >
                  Download final MP4
                </a>
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
