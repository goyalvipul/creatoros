'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { CreativeComposition } from '../../../../creative-renderer/CreativeComposition';
import { animationDimensions } from '@creatoros/domain/animation';
import {
  creativeRecipeSchema,
  newCreativeComposition,
  newVideoLayer,
  splitStudioVideo,
  videoTransitions,
  type CreativeComposition as Spec,
  type CreativeRecipe,
  type CreativeTemplate,
  type VideoLayer,
} from '@creatoros/domain/ugc-creative';
import { Button } from '@/components/ui';
import { post, put, useApi } from '@/lib/api';
import { ProfileLibraryPicker } from '../settings/creator-production-assets';
import { TimelineClip } from './ugc-timeline-clip';
import { CaptionTimeline } from './ugc-caption-timeline';
import { UgcAnimationTrack } from './ugc-animation-track';

type Aspect = NonNullable<CreativeRecipe['standaloneAspect']>;
type Source = {
  id: string;
  name: string;
  metadata: {
    durationFrames: number;
    width: number;
    height: number;
    originalWidth: number;
    originalHeight: number;
    aspect: Aspect;
    hasAudio: boolean;
    peaks: number[];
    thumbnailCount: number;
  };
};
type SavedProject = {
  id: string;
  name: string;
  projectId?: string | null;
  revision: number;
  recipe: CreativeRecipe;
};
type ProductionVideo = { id: string; name: string; kind: 'ugc' | 'animation' | 'generated' };
const input = 'w-full min-w-0 rounded border border-border bg-panel2 p-2 text-sm';
const field = 'block min-w-0 space-y-1 text-xs text-muted';
const url = (id: string) => '/api/v1/comfy/animations/video-sources/' + encodeURIComponent(id) + '/stream';
const sec = (f: number) => (f / 30).toFixed(2);
function blank(id: string, durationFrames = 150): Spec {
  const s = newCreativeComposition(id, durationFrames);
  return { ...s, style: { ...s.style, captions: 'none' }, videoLayers: [] };
}
function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  change: (v: number) => void;
}) {
  return (
    <label className={field}>
      {label}
      <input
        className={input}
        type="number"
        value={Number(value.toFixed(3))}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) change(Math.max(min, Math.min(max, n)));
        }}
      />
    </label>
  );
}
function Filmstrip({ source, clip }: { source: Source; clip: VideoLayer }) {
  const m = source.metadata;
  const start = clip.trimBefore / m.durationFrames,
    end = (clip.trimBefore + clip.endFrame - clip.startFrame) / m.durationFrames;
  const peaks = m.peaks.filter((_, i) => i / m.peaks.length >= start && i / m.peaks.length <= end);
  const indices = Array.from({ length: m.thumbnailCount }, (_, i) => i).filter(
    (i) =>
      i / Math.max(1, m.thumbnailCount - 1) >= start - 0.15 &&
      i / Math.max(1, m.thumbnailCount - 1) <= end + 0.15,
  );
  return (
    <div className="space-y-1">
      <div className="flex h-12 overflow-hidden rounded bg-black">
        {(indices.length ? indices : [Math.round(start * (m.thumbnailCount - 1))]).map((i) => (
          <img
            key={i}
            alt={'Source frame ' + (i + 1)}
            loading="lazy"
            className="h-full min-w-0 flex-1 object-cover"
            src={'/api/v1/comfy/animations/video-sources/' + source.id + '/thumb/' + i}
          />
        ))}
      </div>
      {m.hasAudio ? (
        <svg
          role="img"
          aria-label="Decoded source audio waveform"
          viewBox="0 0 240 28"
          preserveAspectRatio="none"
          className="h-7 w-full rounded bg-emerald-950/20"
        >
          {peaks.map((p, i) => (
            <line
              key={i}
              x1={(i * 240) / Math.max(1, peaks.length)}
              x2={(i * 240) / Math.max(1, peaks.length)}
              y1={14 - p * 13}
              y2={14 + p * 13}
              stroke="currentColor"
              strokeWidth={Math.max(1, 180 / Math.max(1, peaks.length))}
            />
          ))}
        </svg>
      ) : (
        <p className="text-xs text-muted">No source audio</p>
      )}
    </div>
  );
}
export function AnimationVideoStudio({
  brandId,
  projectId,
  active,
  saved,
  onRender,
}: {
  brandId: string;
  projectId?: string;
  active: boolean;
  saved: CreativeTemplate[];
  onRender: () => void;
}) {
  const base = '/comfy/animations/' + brandId;
  const sources = useApi<Source[]>(base + '/video-sources');
  const projects = useApi<SavedProject[]>(base + '/video-projects');
  const [picker, setPicker] = useState<'library' | 'production' | 'images' | null>(null);
  const production = useApi<ProductionVideo[]>(picker === 'production' ? base + '/production-videos' : null);
  const [productionId, setProductionId] = useState('');
  const [spec, setSpec] = useState<Spec>(() => blank('00000000-0000-4000-8000-000000000000'));
  const [id, setId] = useState('');
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState('New video project');
  const [link, setLink] = useState<string | undefined>(projectId);
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [photos, setPhotos] = useState<CreativeRecipe['photos']>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rights, setRights] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [sourceChoice, setSourceChoice] = useState('');
  const [selected, setSelected] = useState('');
  const [exportMode, setExportMode] = useState('full');
  const [renderClip, setRenderClip] = useState('');
  const [muted, setMuted] = useState(false);
  const player = useRef<PlayerRef>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    pointer: number;
    left: number;
    top: number;
    x: number;
    y: number;
  } | null>(null);
  const clips = spec.videoLayers ?? [];
  const current = clips.find((c) => c.id === selected) ?? clips[0];
  const [width, height] = animationDimensions({ aspect } as Parameters<typeof animationDimensions>[0]);
  const videoSources = useMemo(
    () => Object.fromEntries((sources.data ?? []).map((s) => [s.id, url(s.id)])),
    [sources.data],
  );
  const photoUrls = useMemo(
    () =>
      Object.fromEntries(
        photos.map((p) => [p.assetId, '/api/v1/files/' + encodeURIComponent(p.fileId) + '/stream']),
      ),
    [photos],
  );
  const audioSources = useMemo(
    () =>
      Object.fromEntries(
        (spec.audioTracks ?? []).map((a) => [
          a.id,
          '/api/v1/files/' + encodeURIComponent(a.fileId) + '/stream',
        ]),
      ),
    [spec.audioTracks],
  );
  useEffect(() => {
    if (!active) player.current?.pause();
  }, [active]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) player.current?.pause();
    };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const frame = () => player.current?.getCurrentFrame() ?? 0;
  const seek = (f: number) => {
    player.current?.pause();
    player.current?.seekTo(Math.max(0, Math.min(spec.durationFrames - 1, f)));
  };
  function change(p: Partial<Spec>) {
    setSpec((s) => ({ ...s, ...p }));
    setDirty(true);
    setError('');
  }
  function ensureId() {
    const key = id || crypto.randomUUID();
    if (!id) {
      setId(key);
      setSpec((s) => ({ ...s, sourceExportId: key }));
    }
    return key;
  }
  function reset() {
    if (dirty && !window.confirm('Discard unsaved video project changes?')) return;
    const key = crypto.randomUUID();
    setId(key);
    setRevision(0);
    setSpec(blank(key));
    setAspect('9:16');
    setPhotos([]);
    setName('New video project');
    setLink(projectId);
    setSelected('');
    setDirty(false);
    setRights(false);
    setError('');
    setMessage('');
  }
  function addSource(s: Source, mode: 'append' | 'layer' = 'append') {
    if (clips.length >= 8) throw Error('Maximum eight video layers.');
    const key = ensureId(),
      first =
        clips.length === 0 &&
        !spec.animations?.length &&
        !spec.tracks.length &&
        !spec.textOverlays?.length &&
        !spec.audioTracks?.length;
    const start = first ? 0 : mode === 'append' ? spec.durationFrames : frame();
    const end = Math.min(3600, start + s.metadata.durationFrames);
    if (end <= start) throw Error('Project duration is limited to 120 seconds.');
    const c = newVideoLayer(s.id, crypto.randomUUID(), start, end);
    if (!s.metadata.hasAudio) c.volume = 0;
    if (first) {
      setAspect(s.metadata.aspect);
      setName(s.name.replace(/\.[^.]+$/, '').slice(0, 100) || 'Video project');
    }
    change({
      sourceExportId: key,
      durationFrames: first ? end : Math.max(spec.durationFrames, end),
      videoLayers: [...clips, c],
    });
    setSelected(c.id);
    setPicker(null);
  }
  async function importSource(kind: ProductionVideo['kind'] | 'library', sourceId: string) {
    setBusy(true);
    setError('');
    try {
      const s = await post<Source>(base + '/video-sources/import', { kind, id: sourceId });
      await sources.mutate((old) => [s, ...(old ?? []).filter((x) => x.id !== s.id)], false);
      addSource(s);
      setMessage('Video imported. Original media was not modified.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    if (file.size > 160 * 1024 * 1024) {
      setError('Maximum upload size is 160 MiB.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/v1' + base + '/video-sources/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-requested-with': 'creatoros' },
        body: form,
      });
      const response = await res.json();
      if (!res.ok || !response.data) throw Error(response.error?.message || 'Video upload failed');
      const s = response.data as Source;
      await sources.mutate((old) => [s, ...(old ?? []).filter((x) => x.id !== s.id)], false);
      addSource(s);
      setMessage('Video imported and prepared.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function updateClip(c: VideoLayer, p: Partial<VideoLayer>, trimLeft = false) {
    if (trimLeft && p.startFrame !== undefined) {
      const delta = Math.max(-c.trimBefore, p.startFrame - c.startFrame);
      p = {
        ...p,
        startFrame: c.startFrame + delta,
        trimBefore: c.trimBefore + delta,
        keyframes: c.keyframes?.map((k) => ({ ...k, frame: k.frame - delta })).filter((k) => k.frame >= 0),
      };
    }
    const next = { ...c, ...p },
      source = sources.data?.find((s) => s.id === c.assetId);
    if (!source) return;
    const available = source.metadata.durationFrames;
    next.trimBefore = Math.max(0, Math.min(available - 1, Math.round(next.trimBefore)));
    next.startFrame = Math.max(0, Math.min(3599, Math.round(next.startFrame)));
    next.endFrame = Math.max(
      next.startFrame + 1,
      Math.min(3600, Math.round(next.endFrame), next.startFrame + available - next.trimBefore),
    );
    next.keyframes = next.keyframes?.filter((k) => k.frame < next.endFrame - next.startFrame);
    change({
      videoLayers: clips.map((v) => (v.id === c.id ? next : v)),
      durationFrames: Math.max(spec.durationFrames, next.endFrame),
    });
  }
  function reorder(c: VideoLayer, delta: number) {
    const i = clips.findIndex((v) => v.id === c.id),
      j = i + delta;
    if (j < 0 || j >= clips.length) return;
    const next = [...clips];
    [next[i], next[j]] = [next[j]!, next[i]!];
    change({ videoLayers: next });
  }
  function setDuration(n: number) {
    const max = Math.max(
      15,
      ...clips.map((c) => c.endFrame),
      ...(spec.animations ?? []).map((c) => c.endFrame),
      ...spec.tracks.map((c) => c.endFrame),
      ...(spec.textOverlays ?? []).map((c) => c.endFrame),
      ...(spec.audioTracks ?? []).map((c) => c.endFrame),
    );
    if (n < max) {
      setError('Trim or remove clips before shortening the project.');
      return;
    }
    change({ durationFrames: Math.max(15, Math.min(3600, n)) });
  }
  function setOutputAspect(a: Aspect) {
    setAspect(a);
    change({ animations: spec.animations?.map((c) => ({ ...c, config: { ...c.config, aspect: a } })) });
  }
  function recipe(key: string, animationOnly = false, keepUnbound = false) {
    let s = { ...spec, sourceExportId: key };
    if (animationOnly) {
      const a = spec.animations?.find((a) => a.id === renderClip);
      if (!a) throw Error('Choose an animation to export separately.');
      const durationFrames = a.endFrame - a.startFrame;
      s = { ...blank(key, durationFrames), animations: [{ ...a, startFrame: 0, endFrame: durationFrames }] };
    }
    const bound = new Set([
      ...(s.animations ?? []).flatMap((a) => a.assets.filter(Boolean)),
      ...s.tracks.flatMap((t) => (t.kind === 'photo' ? [t.assetId] : [])),
    ]);
    return creativeRecipeSchema.parse({
      composition: s,
      standaloneAspect: aspect,
      videoStudio: true,
      photos: keepUnbound ? photos : photos.filter((p) => bound.has(p.assetId)),
    });
  }
  async function saveProject() {
    setBusy(true);
    setError('');
    try {
      const key = ensureId(),
        r = await put<{ id: string; revision: number }>(base + '/video-projects', {
          id: key,
          name,
          revision,
          projectId: link ?? null,
          recipe: recipe(key, false, true),
        });
      setRevision(r.revision);
      setDirty(false);
      await projects.mutate();
      setMessage('Video project saved. Reopen it from Saved video projects.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function reopen(p: SavedProject) {
    if (dirty && !window.confirm('Discard unsaved video project changes?')) return;
    setId(p.id);
    setRevision(p.revision);
    setName(p.name);
    setLink(p.projectId ?? undefined);
    setSpec(p.recipe.composition);
    setAspect(p.recipe.standaloneAspect!);
    setPhotos(p.recipe.photos);
    setSelected('');
    setDirty(false);
    setRights(false);
    setMessage('Opened ' + p.name);
    setError('');
  }
  async function render() {
    setBusy(true);
    setError('');
    try {
      if (!rights) throw Error('Confirm usage rights and verified claims.');
      const key = ensureId();
      await post(base + '/video-render', {
        name,
        projectId: link ?? null,
        recipe: recipe(key, exportMode === 'animation'),
        rightsConfirmed: true,
      });
      setMessage('Render queued.');
      onRender();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const missingSources = clips.some((c) => !sources.data?.some((s) => s.id === c.assetId));
  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-border p-3 space-y-3">
        <h3 className="font-semibold">Start with a video or blank composition</h3>
        <p className="text-xs text-muted">
          Upload an existing video, select Library footage, import completed production footage, or start with
          a blank project. All edits use a private prepared copy. Limit: 160 MiB per video, 120 seconds per
          project, eight video layers.
        </p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <label
            className={
              'cursor-pointer rounded border border-border p-3 text-sm font-medium ' +
              (busy ? 'pointer-events-none opacity-50' : '')
            }
          >
            ↑ Upload Video
            <input
              type="file"
              accept="video/*,.mov,.mkv"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void upload(file);
              }}
            />
            <span className="block text-xs text-muted">Choose from device</span>
          </label>
          <button
            type="button"
            disabled={busy}
            className="text-left rounded border border-border p-3 text-sm font-medium"
            onClick={() => setPicker(picker === 'library' ? null : 'library')}
          >
            Select from Library<span className="block text-xs text-muted">Indexed video files</span>
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-left rounded border border-border p-3 text-sm font-medium"
            onClick={() => setPicker(picker === 'production' ? null : 'production')}
          >
            Production Project<span className="block text-xs text-muted">Ready generated footage</span>
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-left rounded border border-border p-3 text-sm font-medium"
            onClick={reset}
          >
            Blank Composition<span className="block text-xs text-muted">Start from scratch</span>
          </button>
        </div>
        {busy && (
          <p role="status" className="text-sm text-muted">
            Processing request… large source videos require preparation.
          </p>
        )}
        {picker === 'library' && (
          <ProfileLibraryPicker
            kind="VIDEO"
            selectedIds={[]}
            disabled={busy}
            onAdded={(id) => void importSource('library', id)}
          />
        )}
        {picker === 'production' && (
          <div className="flex flex-wrap gap-2">
            <select className={input} value={productionId} onChange={(e) => setProductionId(e.target.value)}>
              <option value="">Select ready production video</option>
              {production.data?.map((s) => (
                <option key={s.kind + ':' + s.id} value={s.kind + ':' + s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={busy || !productionId}
              onClick={() => {
                const s = production.data?.find((s) => s.kind + ':' + s.id === productionId);
                if (s) void importSource(s.kind, s.id);
              }}
            >
              Import selected footage
            </Button>
            {production.error && <p className="text-xs text-bad">{production.error.message}</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <select
            className={input + ' flex-1'}
            value={sourceChoice}
            onChange={(e) => setSourceChoice(e.target.value)}
          >
            <option value="">Previously imported video sources</option>
            {sources.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {sec(s.metadata.durationFrames)}s · {s.metadata.originalWidth}×
                {s.metadata.originalHeight}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            disabled={busy || !sourceChoice}
            onClick={() => {
              try {
                const s = sources.data?.find((s) => s.id === sourceChoice);
                if (s) addSource(s, 'append');
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            Append video
          </Button>
          <Button
            size="sm"
            disabled={busy || !sourceChoice}
            onClick={() => {
              try {
                const s = sources.data?.find((s) => s.id === sourceChoice);
                if (s) addSource(s, 'layer');
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            Add video layer at playhead
          </Button>
        </div>
        {sources.error && <p className="text-xs text-bad">{sources.error.message}</p>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad whitespace-pre-wrap">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-muted">
          {message}
        </p>
      )}
      <details className="rounded border border-border p-3">
        <summary>Saved video projects ({projects.data?.length ?? 0})</summary>
        {projects.data?.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm">
            <span className="flex-1">
              {p.name} · {sec(p.recipe.composition.durationFrames)}s · {p.recipe.standaloneAspect}
            </span>
            <Button size="sm" disabled={busy} onClick={() => reopen(p)}>
              Open
            </Button>
          </div>
        ))}
        {projects.error && <p className="text-bad text-xs">{projects.error.message}</p>}
      </details>
      <div className="flex flex-wrap items-end gap-2">
        <label className={field + ' flex-1'}>
          Project name
          <input
            className={input}
            value={name}
            maxLength={100}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label className={field}>
          Output aspect
          <select
            className={input}
            value={aspect}
            onChange={(e) => setOutputAspect(e.target.value as Aspect)}
          >
            {['9:16', '16:9', '1:1'].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <NumberField
          label="Timeline seconds"
          value={spec.durationFrames / 30}
          min={0.5}
          max={120}
          step={1 / 30}
          change={(v) => setDuration(Math.round(v * 30))}
        />
        <Button
          size="sm"
          disabled={busy || !name.trim() || missingSources}
          onClick={() => void saveProject()}
        >
          {dirty ? 'Save project *' : 'Save project'}
        </Button>
      </div>
      {projectId && !link && (
        <Button
          size="sm"
          onClick={() => {
            setLink(projectId);
            setDirty(true);
          }}
        >
          Link to current production project
        </Button>
      )}
      {link && (
        <p className="text-xs text-muted">
          Linked to production project {link.slice(0, 8)} ·{' '}
          <button
            type="button"
            onClick={() => {
              setLink(undefined);
              setDirty(true);
            }}
            className="text-accent"
          >
            Unlink
          </button>
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(360px,1fr)]">
        <div className="min-w-0 space-y-2">
          <div
            ref={stage}
            className="relative mx-auto max-w-[640px] overflow-hidden rounded-xl bg-black"
            style={{ aspectRatio: width + '/' + height }}
          >
            {active && (
              <Player
                ref={player}
                component={CreativeComposition}
                inputProps={{
                  spec,
                  src: '',
                  photos: photoUrls,
                  videoSources,
                  audioSources,
                  muted,
                  outputAspect: aspect,
                }}
                fps={30}
                durationInFrames={spec.durationFrames}
                compositionWidth={width}
                compositionHeight={height}
                controls
                style={{ width: '100%', height: '100%' }}
              />
            )}
            {active && current && !busy && (
              <button
                type="button"
                aria-label="Drag selected video position"
                title="Drag selected video layer"
                className="absolute z-10 h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none cursor-move rounded-full border-2 border-white bg-accent text-white"
                style={{ left: current.x + '%', top: current.y + '%' }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  player.current?.pause();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = {
                    id: current.id,
                    pointer: e.pointerId,
                    left: current.x,
                    top: current.y,
                    x: e.clientX,
                    y: e.clientY,
                  };
                }}
                onPointerMove={(e) => {
                  const d = drag.current,
                    r = stage.current?.getBoundingClientRect();
                  if (!d || d.pointer !== e.pointerId || d.id !== current.id || !r?.width || !r.height)
                    return;
                  updateClip(current, {
                    x: Math.max(0, Math.min(100, d.left + (100 * (e.clientX - d.x)) / r.width)),
                    y: Math.max(0, Math.min(100, d.top + (100 * (e.clientY - d.y)) / r.height)),
                  });
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                }}
              >
                ✥
              </button>
            )}
          </div>
          <label className="flex gap-2 text-xs">
            <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} /> Mute
            preview only (does not alter export)
          </label>
          <div className="space-y-2 rounded border border-border p-3">
            <h3 className="text-sm font-semibold">Video timeline · {sec(spec.durationFrames)}s</h3>
            <div className="flex justify-between text-xs text-muted">
              <span>0s</span>
              <span>{sec(spec.durationFrames / 2)}s</span>
              <span>{sec(spec.durationFrames)}s</span>
            </div>
            <div className="overflow-x-auto">
              <div className="min-w-[420px] space-y-3 px-3">
                {clips.map((c) => {
                  const source = sources.data?.find((s) => s.id === c.assetId);
                  return (
                    <div
                      key={c.id}
                      className={'rounded p-1 ' + (current?.id === c.id ? 'ring-1 ring-accent' : '')}
                    >
                      <button
                        className="text-xs font-medium"
                        onClick={() => {
                          setSelected(c.id);
                          seek(c.startFrame);
                        }}
                      >
                        {source?.name ?? 'Missing video'} · {sec(c.startFrame)}–{sec(c.endFrame)}s
                      </button>
                      <TimelineClip
                        item={c}
                        name={source?.name ?? 'Video'}
                        duration={spec.durationFrames}
                        color="bg-slate-600 text-white"
                        disabled={busy || !source}
                        seek={seek}
                        change={(r) =>
                          updateClip(c, r, r.endFrame === c.endFrame && r.startFrame !== c.startFrame)
                        }
                      />
                      {source && (
                        <div
                          style={{
                            marginLeft: (100 * c.startFrame) / spec.durationFrames + '%',
                            width: (100 * (c.endFrame - c.startFrame)) / spec.durationFrames + '%',
                          }}
                        >
                          <Filmstrip source={source} clip={c} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {!clips.length && (
              <p className="text-xs text-muted">
                No source video yet. Upload one or add animations to a blank composition.
              </p>
            )}
          </div>
        </div>
        <div className="min-w-0 space-y-3">
          {current && (
            <div className="space-y-3 rounded border border-border p-3">
              <h3 className="text-sm font-semibold">Selected video layer</h3>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={clips.length >= 8}
                  onClick={() => {
                    try {
                      const [a, b] = splitStudioVideo(current, frame(), crypto.randomUUID());
                      change({ videoLayers: clips.flatMap((c) => (c.id === current.id ? [a, b] : [c])) });
                      setSelected(b.id);
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Split at playhead
                </Button>
                <Button size="sm" onClick={() => reorder(current, -1)}>
                  Send backward
                </Button>
                <Button size="sm" onClick={() => reorder(current, 1)}>
                  Bring forward
                </Button>
                <Button
                  size="sm"
                  onClick={() => change({ videoLayers: clips.filter((c) => c.id !== current.id) })}
                >
                  Remove video
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Timeline start (s)"
                  value={current.startFrame / 30}
                  min={0}
                  max={119.96}
                  step={1 / 30}
                  change={(v) =>
                    updateClip(current, {
                      startFrame: Math.round(v * 30),
                      endFrame: Math.round(v * 30) + current.endFrame - current.startFrame,
                    })
                  }
                />
                <NumberField
                  label="Timeline end (s)"
                  value={current.endFrame / 30}
                  min={(current.startFrame + 1) / 30}
                  max={120}
                  step={1 / 30}
                  change={(v) => updateClip(current, { endFrame: Math.round(v * 30) })}
                />
                <NumberField
                  label="Source trim start (s)"
                  value={current.trimBefore / 30}
                  min={0}
                  max={Math.max(
                    0,
                    ((sources.data?.find((s) => s.id === current.assetId)?.metadata.durationFrames ?? 1) -
                      1) /
                      30,
                  )}
                  step={1 / 30}
                  change={(v) => updateClip(current, { trimBefore: Math.round(v * 30) })}
                />
                {(
                  [
                    ['x', 0, 100],
                    ['y', 0, 100],
                    ['width', 1, 200],
                    ['height', 1, 200],
                    ['rotation', -360, 360],
                    ['opacity', 0, 1],
                    ['volume', 0, 1],
                  ] as const
                ).map(([k, min, max]) => (
                  <NumberField
                    key={k}
                    label={k === 'volume' ? 'Source audio volume' : k}
                    value={current[k]}
                    min={min}
                    max={max}
                    step={max === 1 ? 0.05 : 1}
                    change={(v) => updateClip(current, { [k]: v })}
                  />
                ))}
                <label className={field}>
                  Fit
                  <select
                    className={input}
                    value={current.fit}
                    onChange={(e) => updateClip(current, { fit: e.target.value as VideoLayer['fit'] })}
                  >
                    <option>contain</option>
                    <option>cover</option>
                  </select>
                </label>
                {(['enter', 'exit'] as const).map((k) => (
                  <label key={k} className={field}>
                    {k === 'enter' ? 'Entrance transition' : 'Exit transition'}
                    <select
                      className={input}
                      value={current[k]}
                      onChange={(e) => updateClip(current, { [k]: e.target.value as VideoLayer['enter'] })}
                    >
                      {videoTransitions.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <NumberField
                  label="Transition seconds"
                  min={1 / 30}
                  max={3}
                  step={1 / 30}
                  value={current.transitionFrames / 30}
                  change={(v) => updateClip(current, { transitionFrames: Math.round(v * 30) })}
                />
              </div>
              <label className="flex gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={current.volume === 0}
                  onChange={(e) => updateClip(current, { volume: e.target.checked ? 0 : 1 })}
                />{' '}
                Mute this source in export
              </label>
              <details className="rounded border border-border p-2">
                <summary>Video motion keyframes</summary>
                <p className="text-xs text-muted">
                  Set base position and size, move playhead inside the clip, adjust the properties, and
                  capture them. Motion interpolates between saved poses.
                </p>
                <Button
                  size="sm"
                  disabled={(current.keyframes?.length ?? 0) >= 30}
                  onClick={() => {
                    const f = frame() - current.startFrame;
                    if (f < 0 || f >= current.endFrame - current.startFrame) {
                      setError('Seek inside the selected clip first.');
                      return;
                    }
                    const { x, y, width, height, rotation, opacity } = current;
                    updateClip(current, {
                      keyframes: [
                        ...(current.keyframes ?? []).filter((k) => k.frame !== f),
                        { frame: f, x, y, width, height, rotation, opacity },
                      ].sort((a, b) => a.frame - b.frame),
                    });
                  }}
                >
                  Capture pose at playhead
                </Button>
                {(current.keyframes ?? []).map((k) => (
                  <div key={k.frame} className="flex gap-2 text-xs py-1">
                    <button
                      onClick={() => {
                        seek(current.startFrame + k.frame);
                        const { frame: _frame, ...p } = k;
                        updateClip(current, p);
                      }}
                    >
                      {sec(k.frame)}s · {k.x.toFixed(0)}%, {k.y.toFixed(0)}%
                    </button>
                    <Button
                      size="sm"
                      onClick={() =>
                        updateClip(current, {
                          keyframes: current.keyframes?.filter((a) => a.frame !== k.frame),
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </details>
              <p className="text-xs text-muted">
                Video layers can be positioned as picture-in-picture or full-screen animated backgrounds.
                Overlap clips to combine entrance/exit transitions.
              </p>
            </div>
          )}
          <details className="rounded border border-border p-3">
            <summary>Product images and graphics · {photos.length}/12</summary>
            <ProfileLibraryPicker
              kind="IMAGE"
              selectedIds={photos.map((p) => p.fileId)}
              disabled={busy || photos.length >= 12}
              onAdded={(fileId) => {
                setPhotos((p) => [...p, { assetId: fileId, fileId }]);
                setDirty(true);
              }}
            />
            {photos.map((p) => (
              <div key={p.assetId} className="flex items-center gap-2 text-xs py-1">
                <img src={photoUrls[p.assetId]} alt="Product image" className="w-10 h-10 object-contain" />
                <span>{p.assetId.slice(0, 8)}</span>
                <Button
                  size="sm"
                  disabled={spec.tracks.length >= 24}
                  onClick={() => {
                    const startFrame = Math.min(spec.durationFrames - 1, frame());
                    change({
                      tracks: [
                        ...spec.tracks,
                        {
                          id: crypto.randomUUID(),
                          kind: 'photo',
                          assetId: p.assetId,
                          startFrame,
                          endFrame: Math.min(spec.durationFrames, startFrame + 90),
                          x: 50,
                          y: 50,
                          width: 60,
                          animation: 'none',
                        },
                      ],
                    });
                  }}
                >
                  Add image overlay
                </Button>
                <Button
                  size="sm"
                  disabled={
                    spec.animations?.some((a) => a.assets.includes(p.assetId)) ||
                    spec.tracks.some((t) => t.kind === 'photo' && t.assetId === p.assetId)
                  }
                  onClick={() => {
                    setPhotos((a) => a.filter((x) => x.assetId !== p.assetId));
                    setDirty(true);
                  }}
                >
                  Remove
                </Button>
              </div>
            ))}
          </details>
          {!!spec.tracks.length && (
            <section className="rounded border border-border p-3 space-y-2">
              <h3 className="text-sm font-semibold">Image timeline</h3>
              {spec.tracks.map(
                (t) =>
                  t.kind === 'photo' && (
                    <div key={t.id} className="space-y-2">
                      <TimelineClip
                        item={t}
                        name="Image overlay"
                        color="bg-amber-700 text-white"
                        duration={spec.durationFrames}
                        disabled={busy}
                        seek={seek}
                        change={(r) =>
                          change({ tracks: spec.tracks.map((a) => (a.id === t.id ? { ...a, ...r } : a)) })
                        }
                      />
                      <div className="grid grid-cols-3 gap-1">
                        {(['x', 'y', 'width'] as const).map((k) => (
                          <NumberField
                            key={k}
                            label={k}
                            value={t[k]}
                            min={k === 'width' ? 10 : 0}
                            max={100}
                            change={(v) =>
                              change({
                                tracks: spec.tracks.map((a) => (a.id === t.id ? { ...a, [k]: v } : a)),
                              })
                            }
                          />
                        ))}
                      </div>
                      <Button
                        size="sm"
                        onClick={() => change({ tracks: spec.tracks.filter((a) => a.id !== t.id) })}
                      >
                        Remove image overlay
                      </Button>
                    </div>
                  ),
              )}
            </section>
          )}
          <UgcAnimationTrack
            spec={spec}
            assets={photos.map((p, i) => ({
              id: p.assetId,
              name: 'Product image ' + (i + 1),
              url: photoUrls[p.assetId]!,
            }))}
            saved={saved}
            disabled={busy}
            seek={seek}
            frame={frame}
            change={change}
            aspect={aspect}
          />
          <CaptionTimeline spec={spec} disabled={busy} currentFrame={frame} seek={seek} onChange={change} />
          {(spec.audioTracks ?? []).map((a, i) => (
            <AudioWaveform key={a.id} track={a} index={i + 1} />
          ))}
        </div>
      </div>
      <div className="rounded-xl border border-border p-3 space-y-2">
        <h3 className="font-semibold">Export video</h3>
        <label className={field}>
          Export scope
          <select className={input} value={exportMode} onChange={(e) => setExportMode(e.target.value)}>
            <option value="full">Entire edited video</option>
            <option value="animation">One animation only (no source footage)</option>
          </select>
        </label>
        {exportMode === 'animation' && (
          <label className={field}>
            Animation
            <select className={input} value={renderClip} onChange={(e) => setRenderClip(e.target.value)}>
              <option value="">Choose animation</option>
              {spec.animations?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.config.name} · {sec(a.endFrame - a.startFrame)}s
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex gap-2 text-xs">
          <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I confirm
          rights to all media and that advertising claims are verified.
        </label>
        <Button
          disabled={
            busy ||
            !rights ||
            missingSources ||
            !name.trim() ||
            (!clips.length && !spec.animations?.length && !spec.textOverlays?.length) ||
            (exportMode === 'animation' && !renderClip)
          }
          onClick={() => void render()}
        >
          Render MP4 via Kemokem Processing
        </Button>
        <p className="text-xs text-muted">
          Original video and audio remain untouched. Render progress and output appear in Render History.
        </p>
      </div>
    </section>
  );
}

function AudioWaveform({ track, index }: { track: NonNullable<Spec['audioTracks']>[number]; index: number }) {
  const [open, setOpen] = useState(false);
  const audio = useApi<{ durationFrames: number; peaks: number[] }>(
    open ? '/comfy/animations/audio-waveform/' + track.fileId : null,
    { revalidateOnFocus: false },
  );
  const peaks =
    audio.data?.peaks.filter((_, i) => {
      const f = (i * audio.data!.durationFrames) / audio.data!.peaks.length;
      return f >= track.trimBefore && f < track.trimBefore + track.endFrame - track.startFrame;
    }) ?? [];
  return (
    <div className="rounded border border-border p-2">
      <Button size="sm" onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} waveform · Audio {index}
      </Button>
      {open &&
        (audio.error ? (
          <p className="text-xs text-bad">{audio.error.message}</p>
        ) : audio.data ? (
          <svg
            role="img"
            aria-label="Decoded audio waveform"
            className="w-full h-9 text-emerald-600"
            viewBox="0 0 240 36"
            preserveAspectRatio="none"
          >
            {peaks.map((p, i) => (
              <line
                key={i}
                x1={(i * 240) / Math.max(1, peaks.length)}
                x2={(i * 240) / Math.max(1, peaks.length)}
                y1={18 - 17 * p}
                y2={18 + 17 * p}
                stroke="currentColor"
                strokeWidth={Math.max(1, 180 / Math.max(1, peaks.length))}
              />
            ))}
          </svg>
        ) : (
          <p className="text-xs text-muted">Decoding audio…</p>
        ))}
    </div>
  );
}
