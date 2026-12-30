'use client';

import { useEffect, useRef, useState } from 'react';
import {
  LONG_VIDEO_H3_DEFAULTS,
  clipTitle,
  clipVideoFit,
  h3AspectRatio,
  h3RequestSeconds,
  imageFileKey,
  longVideoOutputFolder,
  matchMotionFile,
  motionVideoRange,
  orderByPlanName,
} from '@creatoros/domain';
import { ApiError, api, del, patch, post, refresh, useApi } from '@/lib/api';
import { readOutbox } from '@/lib/outbox';
import { Button, Card, CardTitle, EmptyState, Field, Input, Notice, Select } from '@/components/ui';
import { AiImageTools, AiPromptTools } from '@/components/ai-tools';
import { FileDownload } from '@/components/file-download';
import { RenderFields, renderDraft, parseRenderDraft, type RenderDraft } from './h3-render-settings';

type Project = {
  id: string;
  title: string;
  status: string;
  aspect: string;
  durationMs: number | null;
  audioName: string | null;
  sceneAudioMode: boolean;
  peaks: number[];
  megapixels: number;
  resolution: string;
  upscaleBy: number;
  samplingMode: string;
  transitionRatio: number;
  lowresScale: number;
  highresTiling: boolean;
  tileCount: number;
  taskMode: string;
  continuity: string;
  refSize: string;
  fps: number;
  workerId: string | null;
  batchState: string;
  exportStatus: string | null;
  exportPath: string | null;
  exportError: string | null;
  targetSceneMs: number;
  sceneUndo: { scenes?: unknown[] } | null;
  motionPlan: {
    sources: { id: string; filename: string }[];
    tracks: {
      id: string;
      sourceId: string;
      songStartMs: number;
      songEndMs: number;
      anchors: { songMs: number; videoMs: number }[];
    }[];
  } | null;
};

function ProjectRenderSettings({
  project,
  disabled,
  onSaved,
}: {
  project: Project;
  disabled: boolean;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(() => renderDraft(project));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(renderDraft(project));
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await patch(`/long-videos/${project.id}`, parseRenderDraft(draft));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save render settings.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <CardTitle>Project render settings</CardTitle>
      <RenderFields value={draft} onChange={setDraft} disabled={disabled || busy} />
      {disabled ? <p className="text-xs text-muted">Stop generation before editing.</p> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={disabled || busy || !dirty} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save render settings'}
        </Button>
        <span className="text-xs text-muted">Existing takes may need regeneration if settings change.</span>
      </div>
    </div>
  );
}

type Scene = {
  id: string;
  audioName: string | null;
  audioDurationMs: number | null;
  position: number;
  startMs: number;
  endMs: number;
  label: string;
  mode: string;
  continuity: string;
  workerId: string | null;
  prompt: string;
  songNotes: string;
  imageNotes: string;
  imageOrder: string[];
  status: string;
  jobId: string | null;
  shownJobId: string | null;
  priorJobId: string | null;
  takePath: string | null;
  priorTakePath: string | null;
  outdated: boolean;
  renderMs: number | null;
  motionTrackId: string | null;
  motionReview: string | null;
  videoName: string | null;
  videoStartMs: number | null;
  videoEndMs: number | null;
  error: string | null;
};
type RefImage = {
  id: string;
  sceneId: string | null;
  kind?: string;
  name: string;
  durationMs?: number | null;
  createdAt?: string;
};
type Detail = {
  stopPending?: number;
  project: Project;
  scenes: Scene[];
  refs: RefImage[];
  workers: Worker[];
};
type Worker = { id: string; label: string; enabled: boolean };

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type PlanResult = {
  sceneCount: number;
  globalImages: string[];
  songDifferenceMs: number;
  unusedImages: string[];
  verifiedScenes: (Pick<
    Scene,
    'id' | 'position' | 'label' | 'prompt' | 'mode' | 'continuity' | 'startMs' | 'endMs' | 'imageOrder'
  > & { ownImages: string[] })[];
};

function planSummary(data: PlanResult) {
  const parts = [
    `Verified ${data.sceneCount}/${data.sceneCount} sections: prompts, timing and picture assignments. Existing takes kept.`,
  ];
  parts.push(
    data.globalImages.length
      ? `Shared pictures: ${data.globalImages.join(', ')}.`
      : 'No picture is on every clip, so each picture stays on its own section.',
  );
  if (data.songDifferenceMs > 0)
    parts.push(`The sections run ${(data.songDifferenceMs / 1000).toFixed(1)}s past the song.`);
  if (data.songDifferenceMs < 0)
    parts.push(
      `The sections end ${(Math.abs(data.songDifferenceMs) / 1000).toFixed(1)}s before the song ends.`,
    );
  parts.push('All new sections default to the 3090. Select the 3060 manually on individual sections.');
  if (data.unusedImages.length) parts.push(`Not used: ${data.unusedImages.join(', ')}.`);
  return parts.join(' ');
}

function verifyAppliedPlan(detail: Detail, result: PlanResult) {
  const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const attached = (id: string | null) =>
    detail.refs
      .filter((ref) => ref.sceneId === id && ref.kind !== 'motion')
      .map((ref) => imageFileKey(ref.name))
      .sort();
  if (
    detail.scenes.length !== result.sceneCount ||
    !same(attached(null), result.globalImages.map(imageFileKey).sort())
  )
    throw new Error('The refreshed project does not match the imported plan. Do not regenerate.');
  for (const expected of result.verifiedScenes) {
    const row = detail.scenes.find((scene) => scene.id === expected.id);
    if (
      !row ||
      row.position !== expected.position ||
      row.label !== expected.label ||
      row.prompt !== expected.prompt ||
      row.mode !== expected.mode ||
      row.continuity !== expected.continuity ||
      row.startMs !== expected.startMs ||
      row.endMs !== expected.endMs ||
      !same((row.imageOrder ?? []).map(imageFileKey), expected.imageOrder.map(imageFileKey)) ||
      !same(attached(row.id), expected.ownImages)
    )
      throw new Error(`Section ${expected.position} does not match the imported plan. Do not regenerate.`);
  }
}

async function readUploadError(res: Response, fallback: string) {
  const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return json?.error?.message ?? fallback;
}

function uploadMotionFile(projectId: string, file: File) {
  const body = new FormData();
  body.append('file', file);
  return fetch(`/api/v1/long-videos/${projectId}/motion`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  }).then(async (res) => {
    if (!res.ok)
      throw new ApiError(res.status, 'ERROR', await readUploadError(res, 'The video did not upload.'));
  });
}

function uploadSong(projectId: string, file: File) {
  const body = new FormData();
  body.append('file', file);
  return fetch(`/api/v1/long-videos/${projectId}/audio`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  }).then(async (res) => {
    if (!res.ok)
      throw new ApiError(res.status, 'ERROR', await readUploadError(res, 'The song did not upload.'));
  });
}

function applyClipPlan(projectId: string, planFile: File, images: File[]) {
  const body = new FormData();
  body.append('plan', planFile);
  for (const image of images) body.append('images', image);
  return fetch(`/api/v1/long-videos/${projectId}/plan`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  }).then(async (res) => {
    const json = (await res.json()) as { data?: PlanResult; error?: { message?: string } };
    if (!res.ok || !json.data)
      throw new ApiError(res.status, 'ERROR', json.error?.message ?? 'That plan did not apply.');
    if (json.data.verifiedScenes?.length !== json.data.sceneCount || !json.data.sceneCount)
      throw new Error(
        'The server did not verify all sections. Do not regenerate; update the app and reapply the plan.',
      );
    return json.data;
  });
}

export function LongVideos({ active = true }: { active?: boolean }) {
  const list = useApi<Project[]>('/long-videos');
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    const saved = sessionStorage.getItem('cos-long-video');
    if (saved) setOpenId(saved);
  }, []);
  const choose = (id: string | null) => {
    setOpenId(id);
    if (id) sessionStorage.setItem('cos-long-video', id);
    else sessionStorage.removeItem('cos-long-video');
  };
  const [title, setTitle] = useState('Price Tag');
  const [render, setRender] = useState<RenderDraft>(() => renderDraft(LONG_VIDEO_H3_DEFAULTS));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [song, setSong] = useState<File | null>(null);
  const [sceneAudioMode, setSceneAudioMode] = useState(false);
  const [librarySong, setLibrarySong] = useState<{ id: string; fileName: string } | null>(null);
  const [motion, setMotion] = useState<File | null>(null);
  const [libraryMotion, setLibraryMotion] = useState<{ id: string; fileName: string } | null>(null);
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [images, setImages] = useState<File[]>([]);
  const songInput = useRef<HTMLInputElement>(null);
  const motionInput = useRef<HTMLInputElement>(null);
  const planInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const create = () => {
    const name = title.trim();
    if (!name) {
      setError('Name the project.');
      return;
    }
    if (!sceneAudioMode && (planFile || images.length > 0) && !song && !librarySong) {
      setError('Choose the song as well. The sections are timed from it.');
      return;
    }
    if (images.length > 0 && !planFile) {
      setError('Choose the clip JSON for these pictures.');
      return;
    }
    let settings;
    try {
      settings = parseRenderDraft(render);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid render settings.');
      return;
    }
    setBusy(true);
    setError(null);
    post<Project>('/long-videos', { title: name, sceneAudioMode, ...settings })
      .then(async (row) => {
        try {
          if (!sceneAudioMode && song) await uploadSong(row.id, song);
          else if (!sceneAudioMode && librarySong)
            await post(`/long-videos/${row.id}/library`, { fileId: librarySong.id });
          if (motion) await uploadMotionFile(row.id, motion);
          else if (libraryMotion) await post(`/long-videos/${row.id}/library`, { fileId: libraryMotion.id });
          if (planFile)
            sessionStorage.setItem(
              'cos-long-plan-note',
              planSummary(await applyClipPlan(row.id, planFile, images)),
            );
        } catch (err) {
          await del(`/long-videos/${row.id}`).catch(() => undefined);
          throw err;
        }
        refresh('/long-videos');
        choose(row.id);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'That project was not created.'))
      .finally(() => setBusy(false));
  };
  if (openId) return <Editor id={openId} active={active} onBack={() => choose(null)} />;
  return (
    <div className="space-y-4 p-4">
      <Card>
        <CardTitle>New long video</CardTitle>
        <p className="mt-1 text-sm text-muted">
          Name the project, then add the song from the library or an upload, the dance video, the clip JSON,
          and the pictures. Create builds every section from that file.
        </p>
        <div className="mt-3 space-y-3">
          <Field label="Project name">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={sceneAudioMode}
              disabled={busy}
              onChange={(event) => setSceneAudioMode(event.target.checked)}
            />
            Not a music video
          </label>
          {sceneAudioMode && (
            <p className="text-xs text-muted">
              Create sections from the clip plan. Upload audio separately on each section after creation.
            </p>
          )}
          <RenderFields value={render} onChange={setRender} disabled={busy} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!sceneAudioMode && (
            <>
              <Button size="sm" type="button" disabled={busy} onClick={() => songInput.current?.click()}>
                Song
              </Button>
              <input
                ref={songInput}
                className="sr-only"
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.flac"
                onChange={(e) => {
                  setSong(e.target.files?.[0] ?? null);
                  setLibrarySong(null);
                  e.target.value = '';
                }}
              />
              <LibraryPick
                kind="AUDIO"
                label="Library song"
                onPick={(file) => {
                  setLibrarySong(file);
                  setSong(null);
                }}
              />
            </>
          )}
          <Button size="sm" type="button" disabled={busy} onClick={() => motionInput.current?.click()}>
            Video
          </Button>
          <input
            ref={motionInput}
            className="sr-only"
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            onChange={(e) => {
              setMotion(e.target.files?.[0] ?? null);
              setLibraryMotion(null);
              e.target.value = '';
            }}
          />
          <LibraryPick
            kind="VIDEO"
            label="Library video"
            onPick={(file) => {
              setLibraryMotion(file);
              setMotion(null);
            }}
          />
          <Button size="sm" type="button" disabled={busy} onClick={() => planInput.current?.click()}>
            Clip plan
          </Button>
          <input
            ref={planInput}
            className="sr-only"
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              setPlanFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
          <Button size="sm" type="button" disabled={busy} onClick={() => imageInput.current?.click()}>
            Pictures
          </Button>
          <input
            ref={imageInput}
            className="sr-only"
            type="file"
            accept="image/*,.png,.jpg,.jpeg,.webp"
            multiple
            onChange={(e) => {
              setImages([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <Button type="button" disabled={busy} onClick={create}>
            {busy ? 'Creating' : 'Create project'}
          </Button>
          <span className="text-xs text-muted">
            {librarySong ? librarySong.fileName : song ? song.name : 'No song'} ·{' '}
            {libraryMotion ? libraryMotion.fileName : motion ? motion.name : 'No video'} ·{' '}
            {planFile ? planFile.name : 'No JSON'} ·{' '}
            {images.length ? `${images.length} pictures` : 'no pictures yet'}
          </span>
        </div>
        {error ? <Notice tone="bad">{error}</Notice> : null}
      </Card>
      {list.data?.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {list.data.map((project) => (
            <Card key={project.id}>
              <div className="font-medium">{project.title}</div>
              <div className="mt-1 text-sm text-muted">
                {project.aspect} · {project.durationMs ? clock(project.durationMs) : 'No song yet'} ·{' '}
                {project.status}
                {['planning', 'run'].includes(project.batchState) ? ' · generating' : ''}
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={() => choose(project.id)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Delete ${project.title}? A render that is still going is stopped. The song file on the PC is left where it is.`,
                      )
                    )
                      return;
                    setError(null);
                    del(`/long-videos/${project.id}`)
                      .then(() => refresh('/long-videos'))
                      .catch((e: ApiError) => setError(e.message));
                  }}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState title="No long videos yet">
          Create a project and upload the song. The MiniMax form on the other tab is left alone.
        </EmptyState>
      )}
    </div>
  );
}

function Editor({ id, active, onBack }: { id: string; active: boolean; onBack: () => void }) {
  const detail = useApi<Detail>(`/long-videos/${id}`, { refreshInterval: 4000 });
  const audio = useRef<HTMLAudioElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [sectionSeconds, setSectionSeconds] = useState<string | null>(null);
  const [planEpoch, setPlanEpoch] = useState(() => planEpochLive);
  const [planApplying, setPlanApplying] = useState(false);
  const [planUnverified, setPlanUnverified] = useState(false);
  const [planNote, setPlanNote] = useState<string | null>(null);
  const [batchStarting, setBatchStarting] = useState(false);
  useEffect(() => {
    setPlanUnverified(sessionStorage.getItem(`cos-long-plan-unverified:${id}`) === '1');
    setSectionSeconds(null);
    const note = sessionStorage.getItem('cos-long-plan-note');
    if (!note) return;
    setPlanNote(note);
    sessionStorage.removeItem('cos-long-plan-note');
  }, [id]);
  const project = detail.data?.project;
  const scenes = detail.data?.scenes ?? [];
  const refs = detail.data?.refs ?? [];
  const workers = (detail.data?.workers ?? []).filter((worker) => worker.enabled);
  const ai = useApi<{ settings?: { enabled?: boolean } }>('/ai/status');
  const aiOn = !!ai.data && ai.data.settings?.enabled !== false;
  useEffect(() => {
    const node = audio.current;
    if (!node) return;
    const stop = () => {
      const scene = scenes.find((s) => s.id === playing);
      if (scene && node.currentTime >= scene.endMs / 1000 - 0.05) {
        node.pause();
        setPlaying(null);
      }
    };
    node.addEventListener('timeupdate', stop);
    return () => node.removeEventListener('timeupdate', stop);
  }, [playing, scenes]);
  const act = (work: Promise<unknown>) => {
    setError(null);
    work.then(() => refresh(`/long-videos/${id}`)).catch((e: ApiError) => setError(e.message));
  };
  const playScene = (scene: Scene, offsetSec = 0) => {
    const node = audio.current;
    if (!node || !project?.durationMs) return;
    const start = scene.startMs / 1000 + Math.max(0, offsetSec);
    if (start >= scene.endMs / 1000 - 0.05) {
      node.pause();
      return;
    }
    node.currentTime = start;
    void node.play();
    setPlaying(scene.id);
  };
  const stopAudio = () => {
    audio.current?.pause();
    setPlaying(null);
  };
  if (!project) return <div className="p-4 text-sm text-muted">Loading the project…</div>;
  const ready = scenes.filter((s) => s.status === 'READY').length;
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <input
          className="min-w-40 flex-1 rounded-md border bg-transparent px-2 py-1 text-lg font-semibold"
          aria-label="Project name"
          value={title ?? project.title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            const next = (title ?? project.title).trim();
            if (!next || next === project.title) {
              setTitle(null);
              return;
            }
            act(patch(`/long-videos/${id}`, { title: next }));
            setTitle(null);
          }}
        />
        <span className="text-sm text-muted">
          {ready}/{scenes.length || 0} scenes ready
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              if (
                !window.confirm(
                  `Delete ${project.title}? A render that is still going is stopped. The song file on the PC is left where it is.`,
                )
              )
                return;
              del(`/long-videos/${id}`)
                .then(onBack)
                .catch((e: ApiError) => setError(e.message));
            }}
          >
            Delete
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (
                !window.confirm(
                  'Stop all active and queued renders for this project on both GPUs? Finished takes will be kept.',
                )
              )
                return;
              act(post(`/long-videos/${id}/batch`, { state: 'stop' }));
            }}
          >
            Stop
          </Button>
          <Button
            busy={batchStarting || ['planning', 'run'].includes(project.batchState)}
            disabled={planApplying || planUnverified || Boolean(detail.data?.stopPending)}
            onClick={() => {
              setBatchStarting(true);
              setError(null);
              post(`/long-videos/${id}/batch`, { state: 'run' })
                .then(() => refresh(`/long-videos/${id}`))
                .catch((e: unknown) =>
                  setError(e instanceof ApiError ? e.message : 'Generate all did not start.'),
                )
                .finally(() => setBatchStarting(false));
            }}
          >
            {batchStarting || ['planning', 'run'].includes(project.batchState)
              ? 'Generating…'
              : 'Generate all'}
          </Button>
          {aiOn ? (
            <Button
              variant="ghost"
              onClick={() => {
                if (
                  !window.confirm(
                    'Generate images only for scenes that have none? Up to 4, one at a time. Cost estimate unavailable — this may be billable. MiniMax will not start.',
                  )
                )
                  return;
                act(post(`/ai/images/missing`, { projectId: id, acceptBillable: true }));
              }}
            >
              Generate missing images
            </Button>
          ) : null}
          {scenes.some((scene) => sceneDownload(id, scene)) ? (
            <FileDownload
              href={`/api/v1/long-videos/${id}/scenes.zip`}
              name={`${project.title.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'long-video'}.zip`}
              label="Download all scenes"
              busyLabel="Downloading…"
            />
          ) : null}
        </div>
      </div>
      <p className="text-sm text-muted">
        Videos are saved on the PC that renders them, in easy_media/projects/
        {longVideoOutputFolder(project.title)}. Production and Publishing use this same name. A finished video
        is linked there after that PC is scanned.
      </p>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {detail.data?.stopPending ? (
        <Notice tone="bad">
          Stop requested; {detail.data.stopPending} GPU cancellation(s) await confirmation. No new project
          batch can start until confirmed.
        </Notice>
      ) : null}
      <Notice>
        Vocal and B-roll are labels for you. Every scene sends its slice of the song with the MiniMax fields
        below, and the prompt is sent as you wrote it. Generate all uses independent GPU queues; context
        groups split at a GPU change. Stop cancels queued and active project renders on both machines.
        Finished takes are kept.
      </Notice>
      <Card>
        <ProjectRenderSettings
          key={JSON.stringify([project.id, renderDraft(project)])}
          project={project}
          disabled={
            ['planning', 'run'].includes(project.batchState) ||
            scenes.some((s) => s.status === 'QUEUED' || s.status === 'RUNNING')
          }
          onSaved={() => refresh(`/long-videos/${id}`)}
        />
      </Card>
      <Card>
        <div className="mb-3 flex justify-end">
          <Button
            size="sm"
            variant="ghost"
            disabled={
              ['planning', 'run'].includes(project.batchState) ||
              scenes.some((scene) => ['QUEUED', 'RUNNING'].includes(scene.status))
            }
            onClick={() => {
              if (
                window.confirm(
                  'Reset all scene GPU overrides to RTX 3090? Existing finished takes are unchanged.',
                )
              )
                act(post(`/long-videos/${id}/reset-gpu-assignments`, {}));
            }}
          >
            Reset all GPU assignments to 3090
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Default PC">
            <Select
              disabled={
                ['planning', 'run'].includes(project.batchState) ||
                scenes.some((scene) => ['QUEUED', 'RUNNING'].includes(scene.status))
              }
              value={project.workerId ?? ''}
              onChange={(e) => act(patch(`/long-videos/${id}`, { workerId: e.target.value || null }))}
            >
              <option value="">Choose a PC</option>
              {(detail.data?.workers ?? [])
                .filter((w) => w.enabled)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Size">
            <Select
              value={project.refSize || 'max'}
              onChange={(e) => act(patch(`/long-videos/${id}`, { refSize: e.target.value }))}
            >
              <option value="max">Max</option>
              <option value="match">Match</option>
            </Select>
          </Field>
          <Field label="Mode">
            <Select
              value={project.taskMode || 'ref'}
              onChange={(e) => act(patch(`/long-videos/${id}`, { taskMode: e.target.value }))}
            >
              <option value="ref">R2V</option>
              <option value="i2v">I2V</option>
              <option value="v2v">V2V</option>
              <option value="l2v">L2V</option>
            </Select>
          </Field>
          <Field label="Export frames">
            <Select
              value={String(project.fps)}
              onChange={(e) => act(patch(`/long-videos/${id}`, { fps: Number(e.target.value) }))}
            >
              <option value="30">30 fps</option>
              <option value="24">24 fps</option>
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-2">
          {!project.sceneAudioMode && (
            <>
              <FileButton
                label={project.audioName ? 'Replace song' : 'Upload song'}
                accept="audio/*,.mp3,.wav,.m4a,.flac"
                onFile={(file) => uploadAudio(id, file, setError)}
              />
              <LibraryPick
                kind="AUDIO"
                onPick={(file) => act(post(`/long-videos/${id}/library`, { fileId: file.id }))}
              />
              {project.audioName ? (
                <span className="text-sm text-muted">
                  {project.audioName} · {clock(project.durationMs ?? 0)}
                </span>
              ) : null}
            </>
          )}
          <FileButton
            label="Upload dance video"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            onFile={(file) => uploadMotion(id, file, setError)}
          />
          {project.sceneUndo?.scenes?.length ? (
            <Button size="sm" type="button" onClick={() => act(post(`/long-videos/${id}/undo`, {}))}>
              Undo section change
            </Button>
          ) : null}
          <label className="flex items-center gap-1 text-xs text-muted">
            Each section
            <input
              className="w-16 rounded-md border bg-transparent px-2 py-1 text-sm"
              inputMode="decimal"
              aria-label="Seconds for each section"
              value={sectionSeconds ?? String((project.targetSceneMs || 10000) / 1000)}
              onChange={(e) => setSectionSeconds(e.target.value)}
            />
            s
          </label>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const sec = Number(sectionSeconds ?? (project.targetSceneMs || 10000) / 1000);
              if (!Number.isFinite(sec) || sec < 4 || sec > 15) {
                setError('Each section can be from 4 to 15 seconds.');
                return;
              }
              act(post(`/long-videos/${id}/rebalance`, { seconds: sec }));
            }}
          >
            Rebuild scenes
          </Button>
          <PlanImport
            projectId={id}
            hasSong={project.sceneAudioMode || !!project.durationMs}
            onBegin={async () => {
              planEpochLive += 1;
              setPlanApplying(true);
              setPlanNote(null);
              sessionStorage.setItem(`cos-long-plan-unverified:${id}`, '1');
              await Promise.allSettled([...sceneWrites]);
              if (readOutbox().some((item) => item.path.startsWith(`/long-videos/${id}/scenes/`)))
                throw new Error('Sync or discard pending offline scene edits before applying the plan.');
              for (const scene of scenes) sessionStorage.removeItem(sceneDraftKey(scene.id));
            }}
            onAbort={async () => {
              setPlanUnverified(true);
              setPlanApplying(false);
              setPlanEpoch(planEpochLive);
              await detail.mutate();
            }}
            onMessage={async (result) => {
              const fresh = await api<Detail>(`/long-videos/${id}`);
              verifyAppliedPlan(fresh, result);
              await detail.mutate(fresh, { revalidate: false });
              for (const scene of fresh.scenes) sessionStorage.removeItem(sceneDraftKey(scene.id));
              setError(null);
              setPlanNote(planSummary(result));
              setPlanEpoch(planEpochLive);
              sessionStorage.removeItem(`cos-long-plan-unverified:${id}`);
              setPlanUnverified(false);
              setPlanApplying(false);
            }}
            onError={setError}
          />
          <FileButton
            label="Add picture"
            accept="image/*"
            onFile={(file) => uploadRef(id, null, file, setError)}
          />
          <LibraryPick
            kind="IMAGE"
            onPick={(file) => act(post(`/long-videos/${id}/library`, { fileId: file.id }))}
          />
          <RefRow projectId={id} refs={refs.filter((r) => r.sceneId == null)} />
        </div>
        {refs.some((ref) => ref.kind === 'motion') ? (
          <ul className="mt-2 space-y-1 text-sm text-muted">
            {refs
              .filter((ref) => ref.kind === 'motion')
              .map((ref) => (
                <li key={ref.id}>
                  Dance video {ref.name}
                  {ref.durationMs ? ` · ${clock(ref.durationMs)}` : ''}
                </li>
              ))}
          </ul>
        ) : null}
        {project.peaks?.length ? (
          <div className="mt-4 flex h-16 items-end gap-px" aria-hidden>
            {project.peaks.map((n, i) => (
              <span
                key={i}
                className="w-1 rounded-sm bg-current opacity-70"
                style={{ height: `${Math.max(4, n)}%` }}
              />
            ))}
          </div>
        ) : null}
        {planNote ? <p className="mt-3 text-sm text-muted">{planNote}</p> : null}
        {project.durationMs ? (
          <audio
            ref={audio}
            src={active && !project.sceneAudioMode ? `/api/v1/long-videos/${id}/audio` : undefined}
            preload={active ? 'auto' : 'none'}
          />
        ) : null}
      </Card>
      {planApplying ? (
        <p className="text-sm text-muted">Applying and verifying all sections. Rendering is paused.</p>
      ) : null}
      {planUnverified ? (
        <p className="text-sm text-muted">Plan not verified. Reapply the plan before rendering.</p>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-3">
        {!planApplying &&
          !planUnverified &&
          scenes.map((scene, index) => (
            <SceneCard
              key={`${scene.id}-${planEpoch}`}
              planEpoch={planEpoch}
              projectId={id}
              scene={scene}
              first={index === 0}
              last={index === scenes.length - 1}
              projectTitle={project.title}
              workers={workers}
              projectWorkerId={project.workerId}
              sceneAudioMode={project.sceneAudioMode}
              active={active}
              portrait={shownAspect(project.aspect).startsWith('9:16')}
              canPlay={!project.sceneAudioMode && !!project.durationMs}
              own={refs.filter((r) => r.sceneId === scene.id)}
              shared={refs.filter((r) => r.sceneId == null && r.kind !== 'motion')}
              motion={motionLine(project.motionPlan, refs, scene)}
              referenceSrc={referenceSrc(id, refs, scene)}
              onPlay={(offset) => playScene(scene, offset)}
              onStop={stopAudio}
              onError={setError}
              run={(work) => act(work)}
            />
          ))}
      </div>
    </div>
  );
}

function sectionFileName(scene: Scene) {
  const clean = (scene.label.trim() || `scene-${String(scene.position).padStart(2, '0')}`)
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40);
  return `${String(scene.position).padStart(2, '0')}-${clean || 'scene'}.mp4`;
}

function sceneDownload(projectId: string, scene: Scene) {
  const name = sectionFileName(scene);
  if (scene.takePath?.startsWith('long-videos/'))
    return { href: `/api/v1/long-videos/${projectId}/scenes/${scene.id}/video?download=1`, name };
  const jobId = scene.shownJobId ?? (scene.status === 'READY' ? scene.jobId : null);
  return jobId ? { href: `/api/v1/comfy/jobs/${jobId}/video?download=1`, name } : null;
}

function scenePreview(projectId: string, scene: Scene, prior: boolean) {
  if (prior) {
    if (scene.priorTakePath?.startsWith('long-videos/'))
      return `/api/v1/long-videos/${projectId}/scenes/${scene.id}/video?take=prior`;
    if (scene.priorJobId) return `/api/v1/comfy/jobs/${scene.priorJobId}/video`;
    return null;
  }
  if (scene.takePath?.startsWith('long-videos/'))
    return `/api/v1/long-videos/${projectId}/scenes/${scene.id}/video`;
  const jobId = scene.shownJobId ?? (scene.status === 'READY' ? scene.jobId : null);
  return jobId ? `/api/v1/comfy/jobs/${jobId}/video` : null;
}

function sceneSeconds(scene: Scene) {
  return ((scene.endMs - scene.startMs) / 1000).toFixed(1);
}

type SceneDraft = {
  base: string;
  label: string;
  prompt: string;
  seconds: string;
  mode: 'vocal' | 'broll';
  continuity: 'shot' | 'context';
};

function sceneDraftKey(id: string) {
  return `cos-long-scene:${id}`;
}

function sceneDraftBase(scene: Scene) {
  return JSON.stringify([
    scene.label,
    scene.prompt,
    scene.mode,
    scene.continuity,
    scene.startMs,
    scene.endMs,
  ]);
}

function readSceneDraft(scene: Scene): SceneDraft | null {
  try {
    const raw = sessionStorage.getItem(sceneDraftKey(scene.id));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<SceneDraft>;
    if (d.base !== sceneDraftBase(scene)) {
      sessionStorage.removeItem(sceneDraftKey(scene.id));
      return null;
    }
    if (typeof d.label !== 'string' || typeof d.prompt !== 'string' || typeof d.seconds !== 'string')
      return null;
    return {
      base: d.base,
      label: d.label,
      prompt: d.prompt,
      seconds: d.seconds,
      mode: d.mode === 'broll' ? 'broll' : 'vocal',
      continuity: d.continuity === 'context' ? 'context' : 'shot',
    };
  } catch {
    return null;
  }
}

function sceneText(d: {
  label: string;
  prompt: string;
  mode: string;
  continuity: string;
  first: boolean;
  serverLabel: string;
  serverPrompt: string;
  serverMode: string;
  serverContinuity: string;
}) {
  const text: { label?: string; prompt?: string; mode?: 'vocal' | 'broll'; continuity?: 'shot' | 'context' } =
    {};
  if (d.label !== d.serverLabel) text.label = d.label;
  if (d.prompt !== d.serverPrompt) text.prompt = d.prompt;
  if (d.mode !== d.serverMode && (d.mode === 'vocal' || d.mode === 'broll')) text.mode = d.mode;
  if (
    !d.first &&
    d.continuity !== d.serverContinuity &&
    (d.continuity === 'shot' || d.continuity === 'context')
  )
    text.continuity = d.continuity;
  return text;
}

function sceneSave(
  d: {
    label: string;
    prompt: string;
    seconds: string;
    mode: string;
    continuity: string;
    first: boolean;
    status: string;
    serverLabel: string;
    serverPrompt: string;
    serverMode: string;
    serverContinuity: string;
    serverSeconds: string;
  },
  timing: boolean,
) {
  const text = sceneText(d);
  if (text.label != null && text.label.length > 160)
    return { error: 'The section name can be 160 characters.' };
  const sec = Number(d.seconds);
  const current = Number(d.serverSeconds);
  const duration =
    !timing &&
    d.status !== 'QUEUED' &&
    d.status !== 'RUNNING' &&
    Number.isFinite(sec) &&
    Math.abs(sec - current) >= 0.05;
  if (duration && (sec < 1 || sec > 120)) return { error: 'A section can be from 1 to 120 seconds.' };
  return { text, duration: duration ? sec : null };
}

function fieldError(e: unknown) {
  if (!(e instanceof ApiError)) return 'That did not save.';
  const issue = Array.isArray(e.details)
    ? (e.details[0] as { path?: string; message?: string } | undefined)
    : undefined;
  if (issue?.message) return issue.path ? `${issue.path}: ${issue.message}` : issue.message;
  return e.message;
}

let planEpochLive = 0;
const sceneWrites = new Set<Promise<unknown>>();
function trackSceneWrite<T>(work: Promise<T>): Promise<T> {
  sceneWrites.add(work);
  void work.then(
    () => sceneWrites.delete(work),
    () => sceneWrites.delete(work),
  );
  return work;
}

function flushScene(projectId: string, sceneId: string, epoch: number) {
  const live = sceneLive.get(sceneId);
  if (!live || live.epoch !== epoch || epoch !== planEpochLive) return;
  const plan = sceneSave(live, false);
  if ('error' in plan) return;
  if (Object.keys(plan.text).length)
    void trackSceneWrite(
      patch(`/long-videos/${projectId}/scenes/${sceneId}`, plan.text, { keepalive: true }),
    ).catch(() => undefined);
  if (plan.duration != null)
    void trackSceneWrite(
      patch(
        `/long-videos/${projectId}/scenes/${sceneId}`,
        { durationSec: plan.duration },
        { keepalive: true },
      ),
    ).catch(() => undefined);
}

const sceneLive = new Map<
  string,
  {
    epoch: number;
    label: string;
    prompt: string;
    seconds: string;
    mode: string;
    continuity: string;
    first: boolean;
    status: string;
    serverLabel: string;
    serverPrompt: string;
    serverMode: string;
    serverContinuity: string;
    serverSeconds: string;
  }
>();

function shownAspect(value: string) {
  return h3AspectRatio(value) ?? '16:9 (Widescreen)';
}

function SceneCard({
  projectId,
  planEpoch,
  scene,
  projectTitle,
  workers,
  projectWorkerId,
  sceneAudioMode,
  active,
  first,
  last,
  portrait,
  canPlay,
  own,
  shared,
  motion,
  referenceSrc,
  onPlay,
  onStop,
  onError,
  run,
}: {
  projectId: string;
  planEpoch: number;
  scene: Scene;
  projectTitle: string;
  workers: Worker[];
  projectWorkerId: string | null;
  sceneAudioMode: boolean;
  active: boolean;
  first: boolean;
  last: boolean;
  portrait: boolean;
  canPlay: boolean;
  own: RefImage[];
  shared: RefImage[];
  motion: string | null;
  referenceSrc: string | null;
  onPlay: (offsetSec?: number) => void;
  onStop: () => void;
  onError: (message: string | null) => void;
  run: (work: Promise<unknown>) => void;
}) {
  const [label, setLabel] = useState(scene.label.trim() ? scene.label : clipTitle(scene.position));
  const [prompt, setPrompt] = useState(scene.prompt);
  const [seconds, setSeconds] = useState(sceneSeconds(scene));
  const [mode, setMode] = useState(scene.mode === 'broll' ? 'broll' : 'vocal');
  const [continuity, setContinuity] = useState(scene.continuity === 'context' ? 'context' : 'shot');
  const [showPrior, setShowPrior] = useState(false);
  const [animationOpen, setAnimationOpen] = useState(false);
  const [animationId, setAnimationId] = useState('');
  const animationRenders = useApi<{ id: string; name: string; aspect: string; durationFrames: number }[]>(
    animationOpen ? '/long-videos/' + projectId + '/animations' : null,
  );
  const matchingAnimations = (animationRenders.data ?? []).filter(
    (a) =>
      a.aspect === (portrait ? '9:16' : '16:9') &&
      a.durationFrames / 30 + 1 / 30 >= (scene.endMs - scene.startMs) / 1000,
  );

  const [previewError, setPreviewError] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [previewRevision, setPreviewRevision] = useState(0);
  const previewUrl = scenePreview(projectId, scene, showPrior);
  const localContext =
    (showPrior ? scene.priorTakePath : scene.takePath)?.startsWith('long-videos/') === true;
  useEffect(() => {
    setPreviewError(false);
  }, [previewUrl, showPrior, previewRevision]);
  async function repairPreview() {
    setRepairing(true);
    onError(null);
    try {
      await post(`/long-videos/${projectId}/scenes/${scene.id}/repair-preview`, { prior: showPrior });
      refresh(`/long-videos/${projectId}`);
      setPreviewRevision((n) => n + 1);
      setPreviewError(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Preview repair failed.');
    } finally {
      setRepairing(false);
    }
  }
  const [timing, setTiming] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const saved = useRef({
    label: scene.label,
    prompt: scene.prompt,
    mode: scene.mode,
    continuity: scene.continuity,
  });
  const live = useRef({
    epoch: planEpoch,
    label,
    prompt,
    seconds,
    mode,
    continuity,
    first,
    status: scene.status,
    serverLabel: scene.label,
    serverPrompt: scene.prompt,
    serverMode: scene.mode,
    serverContinuity: scene.continuity,
    serverSeconds: sceneSeconds(scene),
  });
  live.current = {
    epoch: planEpoch,
    label,
    prompt,
    seconds,
    mode,
    continuity,
    first,
    status: scene.status,
    serverLabel: scene.label,
    serverPrompt: scene.prompt,
    serverMode: scene.mode,
    serverContinuity: scene.continuity,
    serverSeconds: sceneSeconds(scene),
  };
  sceneLive.set(scene.id, live.current);
  useEffect(() => {
    const draft = readSceneDraft(scene);
    if (draft) {
      setLabel(draft.label);
      setPrompt(draft.prompt);
      setSeconds(draft.seconds);
      setMode(draft.mode);
      setContinuity(first ? 'shot' : draft.continuity);
    }
    setHydrated(true);
  }, [scene.id, first]);
  useEffect(() => {
    if (label === saved.current.label && scene.label !== saved.current.label) setLabel(scene.label);
    saved.current.label = scene.label;
  }, [scene.label, label]);
  useEffect(() => {
    if (prompt === saved.current.prompt && scene.prompt !== saved.current.prompt) setPrompt(scene.prompt);
    saved.current.prompt = scene.prompt;
  }, [scene.prompt, prompt]);
  useEffect(() => {
    if (mode === saved.current.mode && scene.mode !== saved.current.mode)
      setMode(scene.mode === 'broll' ? 'broll' : 'vocal');
    saved.current.mode = scene.mode;
  }, [scene.mode, mode]);
  useEffect(() => {
    if (continuity === saved.current.continuity && scene.continuity !== saved.current.continuity)
      setContinuity(scene.continuity === 'context' ? 'context' : 'shot');
    saved.current.continuity = scene.continuity;
  }, [scene.continuity, continuity]);
  useEffect(() => {
    if (timing) return;
    if (seconds !== sceneSeconds(scene) && sessionStorage.getItem(sceneDraftKey(scene.id))) return;
    setSeconds(sceneSeconds(scene));
  }, [scene.startMs, scene.endMs, timing, seconds, scene.id]);
  useEffect(() => {
    if (!hydrated || planEpoch !== planEpochLive) return;
    const dirty =
      label !== scene.label ||
      prompt !== scene.prompt ||
      mode !== scene.mode ||
      continuity !== scene.continuity ||
      seconds !== sceneSeconds(scene);
    if (!dirty) sessionStorage.removeItem(sceneDraftKey(scene.id));
    else
      sessionStorage.setItem(
        sceneDraftKey(scene.id),
        JSON.stringify({
          base: sceneDraftBase(scene),
          label,
          prompt,
          seconds,
          mode,
          continuity: first ? 'shot' : continuity,
        }),
      );
  }, [hydrated, label, prompt, seconds, mode, continuity, first, scene]);
  useEffect(() => {
    if (!hydrated || !active) return;
    const timer = window.setTimeout(() => {
      if (live.current.epoch !== planEpochLive) return;
      const plan = sceneSave(live.current, timing);
      if ('error' in plan) {
        onError(plan.error ?? 'That did not save.');
        return;
      }
      if (!Object.keys(plan.text).length && plan.duration == null) return;
      const done = () => refresh(`/long-videos/${projectId}`);
      const fail = (e: unknown) => onError(fieldError(e));
      onError(null);
      if (Object.keys(plan.text).length) {
        trackSceneWrite(patch(`/long-videos/${projectId}/scenes/${scene.id}`, plan.text))
          .then(done)
          .catch(fail);
      }
      if (plan.duration != null) {
        trackSceneWrite(patch(`/long-videos/${projectId}/scenes/${scene.id}`, { durationSec: plan.duration }))
          .then(done)
          .catch(fail);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    active,
    hydrated,
    timing,
    label,
    prompt,
    seconds,
    mode,
    continuity,
    projectId,
    scene.id,
    scene.label,
    scene.prompt,
    scene.mode,
    scene.continuity,
    scene.startMs,
    scene.endMs,
    scene.status,
    onError,
  ]);
  useEffect(() => {
    const id = scene.id;
    const hide = () => flushScene(projectId, id, planEpoch);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      flushScene(projectId, id, planEpoch);
      if (sceneLive.get(id)?.epoch === planEpoch) sceneLive.delete(id);
    };
  }, [projectId, scene.id, planEpoch]);
  const applyLength = () => {
    setTiming(false);
    const next = Number(seconds);
    const current = (scene.endMs - scene.startMs) / 1000;
    if (!Number.isFinite(next) || Math.abs(next - current) < 0.05) return;
    run(trackSceneWrite(patch(`/long-videos/${projectId}/scenes/${scene.id}`, { durationSec: next })));
  };
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium">Scene {String(scene.position).padStart(2, '0')}</div>
        <span className="text-xs text-muted">
          {scene.status}
          {scene.outdated ? ' · old take' : ''}
        </span>
      </div>
      <div className="mt-1 text-sm text-muted">
        {clock(scene.startMs)}–{clock(scene.endMs)} · {((scene.endMs - scene.startMs) / 1000).toFixed(1)}s
        song
      </div>
      {sceneAudioMode && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <FileButton
            label={scene.audioName ? 'Replace scene audio' : 'Upload scene audio'}
            accept="audio/*,.mp3,.wav,.m4a,.flac"
            onFile={(file) => run(uploadSceneAudio(projectId, scene.id, file))}
          />
          {scene.audioName && <span className="text-xs text-muted">{scene.audioName}</span>}
          {scene.audioName && (
            <audio
              controls
              preload="none"
              className="w-full"
              src={`/api/v1/long-videos/${projectId}/scenes/${scene.id}/audio`}
            />
          )}
        </div>
      )}
      {!sceneAudioMode && (
        <p className="text-xs text-muted">
          {audioLine(scene)}
          {last ? ' Changing the last section takes time from the sections before it.' : ''}
        </p>
      )}
      {motion ? <p className="text-xs text-muted">{motion}</p> : null}
      <Input
        className="mt-2"
        aria-label="Clip title"
        placeholder={clipTitle(scene.position)}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Field label="PC">
        <Select
          value={scene.workerId ?? projectWorkerId ?? ''}
          disabled={scene.status === 'QUEUED' || scene.status === 'RUNNING'}
          onChange={(e) => {
            const value = e.target.value;
            run(
              patch(`/long-videos/${projectId}/scenes/${scene.id}`, {
                workerId: value && value !== (projectWorkerId ?? '') ? value : null,
              }),
            );
          }}
        >
          {projectWorkerId ? null : <option value="">Choose a PC</option>}
          {workers.map((worker) => (
            <option key={worker.id} value={worker.id}>
              {worker.label}
            </option>
          ))}
        </Select>
      </Field>
      {previewUrl ? (
        <video
          key={`${previewUrl}:${showPrior ? scene.priorTakePath : scene.takePath}:${previewRevision}`}
          className={`mt-2 w-full rounded-lg bg-black ${portrait ? 'mx-auto aspect-[9/16] max-h-72' : 'aspect-video'}`}
          src={`${previewUrl}${previewUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent((showPrior ? scene.priorTakePath : scene.takePath) ?? '')}-${previewRevision}`}
          preload="metadata"
          onLoadedData={() => setPreviewError(false)}
          onError={() => setPreviewError(true)}
          controls
          playsInline
          muted
          onPlay={(event) => onPlay(event.currentTarget.currentTime)}
          onPause={(event) => {
            const video = event.currentTarget;
            const limit = (scene.endMs - scene.startMs) / 1000;
            if (video.currentTime < limit - 0.2 && !video.ended) onStop();
          }}
          onTimeUpdate={(event) => {
            const limit = (scene.endMs - scene.startMs) / 1000;
            if (event.currentTarget.currentTime >= limit - 0.05) event.currentTarget.pause();
          }}
        />
      ) : referenceSrc && scene.videoStartMs != null && scene.videoEndMs != null ? (
        <TrimPlayer
          src={referenceSrc}
          startMs={scene.videoStartMs}
          endMs={scene.videoEndMs}
          portrait={portrait}
        />
      ) : (
        <div
          className={`mt-2 flex items-center justify-center rounded-lg bg-black/5 text-xs text-muted ${portrait ? 'mx-auto aspect-[9/16] max-h-72' : 'aspect-video'}`}
        >
          {scene.status === 'QUEUED' || scene.status === 'RUNNING'
            ? 'Generating'
            : scene.videoName
              ? `Upload ${scene.videoName}`
              : 'Preview'}
        </div>
      )}
      {previewError ? (
        <Notice tone="bad">
          Video preview could not load.{' '}
          {localContext
            ? 'Repair preview rebuilds the clip from its completed context render.'
            : 'Check the rendering PC and try reloading.'}
        </Notice>
      ) : null}
      {(localContext || (!scene.takePath && scene.jobId && scene.error?.includes('Context preview'))) &&
      !['QUEUED', 'RUNNING'].includes(scene.status) ? (
        <Button size="sm" variant="ghost" disabled={repairing} onClick={() => void repairPreview()}>
          {repairing ? 'Repairing preview…' : 'Repair preview (no GPU render)'}
        </Button>
      ) : null}
      <div className="mt-2 flex gap-2">
        <Button
          variant={mode === 'vocal' ? 'primary' : 'ghost'}
          onClick={() => {
            setMode('vocal');
            run(patch(`/long-videos/${projectId}/scenes/${scene.id}`, { mode: 'vocal' }));
          }}
        >
          Vocal
        </Button>
        <Button
          variant={mode === 'broll' ? 'primary' : 'ghost'}
          onClick={() => {
            setMode('broll');
            run(patch(`/long-videos/${projectId}/scenes/${scene.id}`, { mode: 'broll' }));
          }}
        >
          B-roll
        </Button>
        <Button variant="ghost" onClick={() => onPlay()} disabled={!canPlay}>
          Play
        </Button>
      </div>
      <details className="mt-2 rounded-md border border-border px-2 py-1">
        <summary className="cursor-pointer text-sm">Details</summary>
        <div className="mt-2 space-y-2 pb-1">
          <div>
            <div className="text-xs text-muted">Song</div>
            <p className="whitespace-pre-wrap text-sm">
              {scene.songNotes?.trim() ? scene.songNotes : 'No song lines in the plan.'}
            </p>
          </div>
          <div>
            <div className="text-xs text-muted">Pictures</div>
            <p className="whitespace-pre-wrap text-sm">
              {scene.imageNotes?.trim() ? scene.imageNotes : 'No picture order in the plan.'}
            </p>
          </div>
        </div>
      </details>
      <textarea
        className="mt-2 min-h-20 w-full rounded-md border bg-transparent p-2 text-sm"
        placeholder={mode === 'vocal' ? 'How this person sings in this moment' : 'What the camera sees'}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <AiPromptTools
        targetType="long_scene"
        targetId={scene.id}
        mode={mode === 'broll' ? 'broll' : 'vocal'}
        currentPrompt={prompt}
        context={{
          projectTitle,
          sceneNumber: scene.position,
          timeRange: `${clock(scene.startMs)}–${clock(scene.endMs)}`,
          idea: prompt,
          currentPrompt: prompt,
        }}
        onApply={(text) => setPrompt(text)}
      />
      <AiImageTools projectId={projectId} sceneId={scene.id} prompt={prompt} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={continuity === 'context' ? 'primary' : 'ghost'}
          disabled={first}
          title={
            first
              ? 'The first scene is always a new shot.'
              : 'Generate includes this section and walks back through Context to the shot that starts the chain.'
          }
          onClick={() => {
            const next = continuity === 'context' ? 'shot' : 'context';
            setContinuity(next);
            run(patch(`/long-videos/${projectId}/scenes/${scene.id}`, { continuity: next }));
          }}
        >
          Context
        </Button>
        {scene.priorJobId || scene.priorTakePath ? (
          <Button size="sm" variant="ghost" onClick={() => setShowPrior((value) => !value)}>
            {showPrior ? 'Current take' : 'Previous take'}
          </Button>
        ) : null}
        {scene.status === 'QUEUED' || scene.status === 'RUNNING' ? (
          <span className="text-xs text-muted">A new take is rendering.</span>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-start gap-1.5">
        <RefRow
          projectId={projectId}
          refs={
            scene.imageOrder?.length
              ? orderByPlanName([...own, ...shared], scene.imageOrder)
              : [...own, ...shared].sort(pictureOrder)
          }
        />
        <FileButton
          label="Add"
          accept="image/*"
          onFile={(file) => uploadRef(projectId, scene.id, file, onError)}
        />
        <LibraryPick
          kind="IMAGE"
          onPick={(file) =>
            run(post(`/long-videos/${projectId}/library`, { fileId: file.id, sceneId: scene.id }))
          }
        />
      </div>
      {scene.error ? <p className="mt-2 text-sm text-red-500">{scene.error}</p> : null}
      <div className="mt-3 rounded border border-border p-2">
        <Button size="sm" onClick={() => setAnimationOpen(!animationOpen)}>
          {animationOpen ? 'Close animations' : '+ Add Animation'}
        </Button>
        {animationOpen && (
          <div className="space-y-2 mt-2">
            <p className="text-xs text-muted">
              Use a rendered animation as this section’s visual take. The song and section timing are
              preserved; audio from the animation is not used in the long-video export.
            </p>
            <button
              className="text-accent text-xs"
              onClick={() => {
                window.location.hash = 'animation';
              }}
            >
              Open Animation Studio
            </button>
            {animationRenders.error && <p className="text-xs text-bad">{animationRenders.error.message}</p>}
            <Select value={animationId} onChange={(e) => setAnimationId(e.target.value)}>
              <option value="">Choose a matching ready animation</option>
              {matchingAnimations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {(a.durationFrames / 30).toFixed(2)}s
                </option>
              ))}
            </Select>
            {animationRenders.data && !matchingAnimations.length && (
              <p className="text-xs text-muted">
                Render a clip for this creator, at least {((scene.endMs - scene.startMs) / 1000).toFixed(2)}s,
                in {portrait ? '9:16' : '16:9'}.
              </p>
            )}
            <Button
              size="sm"
              disabled={
                !matchingAnimations.some((a) => a.id === animationId) ||
                scene.status === 'QUEUED' ||
                scene.status === 'RUNNING'
              }
              onClick={() => {
                if (
                  window.confirm(
                    'Use this animation as the scene’s visual take? The previous take is retained. This section becomes B-roll.',
                  )
                )
                  run(
                    post('/long-videos/' + projectId + '/scenes/' + scene.id + '/animation', { animationId }),
                  );
              }}
            >
              Use in this scene
            </Button>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          onClick={() => run(post(`/long-videos/${projectId}/scenes/${scene.id}/generate`))}
          disabled={scene.status === 'QUEUED' || scene.status === 'RUNNING'}
          title={
            first || continuity !== 'context'
              ? 'Generate this section.'
              : 'Generate this section with the Context chain back to the shot.'
          }
        >
          {scene.takePath ? 'Regenerate' : 'Generate'}
        </Button>
        {scene.status === 'QUEUED' || scene.status === 'RUNNING' ? (
          <Button
            variant="ghost"
            onClick={() => {
              if (
                !window.confirm(
                  'Stop this render? Sections sent in the same MiniMax job stop with it. A finished video stays.',
                )
              )
                return;
              run(post(`/long-videos/${projectId}/scenes/${scene.id}/cancel`));
            }}
          >
            Stop
          </Button>
        ) : null}
        <label className="flex items-center gap-1 text-xs text-muted">
          Seconds
          <input
            className="w-16 rounded-md border bg-transparent px-2 py-1 text-sm"
            inputMode="decimal"
            value={seconds}
            aria-label="Scene length in seconds"
            onFocus={() => setTiming(true)}
            onChange={(e) => setSeconds(e.target.value)}
            onBlur={applyLength}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        {scene.takePath?.startsWith('long-videos/') ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              sessionStorage.setItem(
                'cos-face-source',
                JSON.stringify({
                  longVideoId: projectId,
                  sceneId: scene.id,
                  label: `Scene ${scene.position} — current take`,
                }),
              );
              window.location.hash = 'face';
            }}
          >
            Refine Face
          </Button>
        ) : null}
        {sceneDownload(projectId, scene) ? (
          <FileDownload
            href={sceneDownload(projectId, scene)!.href}
            name={sceneDownload(projectId, scene)!.name}
            label="Download"
          />
        ) : null}
        <Button
          variant="ghost"
          onClick={() => run(post(`/long-videos/${projectId}/scenes/${scene.id}/split`))}
        >
          Split
        </Button>
        <Button variant="ghost" onClick={() => run(del(`/long-videos/${projectId}/scenes/${scene.id}`))}>
          Remove
        </Button>
      </div>
      <p className="mt-1 text-[11px] text-muted">
        {last
          ? 'The last scene takes extra time from the one before it.'
          : 'A shorter length gives the spare seconds to the next scene.'}
      </p>
    </Card>
  );
}

function LibraryPick({
  kind,
  label = 'Library',
  onPick,
}: {
  kind: 'AUDIO' | 'IMAGE' | 'VIDEO';
  label?: string;
  onPick: (file: { id: string; fileName: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const list = useApi<{ items: { id: string; fileName: string }[] }>(open ? '/library' : null, {
    query: { kind, q: q.trim() || undefined, limit: 20 },
  });
  return (
    <div>
      <Button size="sm" type="button" variant="ghost" onClick={() => setOpen((value) => !value)}>
        {label}
      </Button>
      {open ? (
        <div className="mt-1 w-64 max-w-full rounded-lg border border-border bg-panel p-2">
          <Input
            value={q}
            placeholder={
              kind === 'AUDIO' ? 'Search songs' : kind === 'VIDEO' ? 'Search videos' : 'Search images'
            }
            onChange={(e) => setQ(e.target.value)}
          />
          <ul className="mt-1 max-h-40 overflow-auto">
            {(list.data?.items ?? []).map((file) => (
              <li key={file.id}>
                <button
                  type="button"
                  className="w-full truncate px-1 py-1 text-left text-sm hover:bg-panel2"
                  onClick={() => {
                    onPick(file);
                    setOpen(false);
                  }}
                >
                  {file.fileName}
                </button>
              </li>
            ))}
          </ul>
          {list.data && list.data.items.length === 0 ? (
            <p className="px-1 py-1 text-xs text-muted">Nothing matched.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function FileButton({
  label,
  accept,
  onFile,
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size="sm" type="button" onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        className="sr-only"
        type="file"
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </>
  );
}

function pictureOrder(a: RefImage, b: RefImage) {
  return new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime();
}

function RefRow({ projectId, refs }: { projectId: string; refs: RefImage[] }) {
  if (!refs.length) return null;
  return (
    <>
      {refs.map((ref) => {
        const shared = ref.sceneId == null;
        return (
          <span key={ref.id} className="relative inline-flex">
            <img
              src={`/api/v1/long-videos/${projectId}/refs/${ref.id}`}
              alt={ref.name}
              title={shared ? `Shared · ${ref.name}` : ref.name}
              className={`size-12 rounded-md object-cover ${shared ? 'ring-2 ring-border' : 'ring-2 ring-accent'}`}
            />
            <button
              type="button"
              className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full border border-border bg-panel text-xs"
              aria-label={`Remove ${ref.name}`}
              onClick={() => {
                const message = shared
                  ? `Remove the shared picture ${ref.name}? Scenes that use it will no longer have it.`
                  : `Remove ${ref.name}?`;
                if (!window.confirm(message)) return;
                del(`/long-videos/${projectId}/refs/${ref.id}`)
                  .then(() => refresh(`/long-videos/${projectId}`))
                  .catch(() => undefined);
              }}
            >
              ×
            </button>
          </span>
        );
      })}
    </>
  );
}

function PlanImport({
  projectId,
  hasSong,
  onBegin,
  onAbort,
  onMessage,
  onError,
}: {
  projectId: string;
  hasSong: boolean;
  onBegin: () => Promise<void>;
  onAbort: () => Promise<void>;
  onMessage: (result: PlanResult) => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const jsonInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [images, setImages] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const apply = () => {
    if (!hasSong) {
      onError('Upload the song before applying a clip plan.');
      return;
    }
    if (!planFile) {
      onError('Choose the clip JSON file.');
      return;
    }
    if (
      !window.confirm(
        'Apply this clip plan? It replaces the sections and pictures on this long video. A video already rendered stays on a section that is still in the plan.',
      )
    )
      return;
    setBusy(true);
    onError(null);
    onBegin()
      .then(() => applyClipPlan(projectId, planFile, images))
      .then(onMessage)
      .catch(async (err: unknown) => {
        await onAbort().catch(() => undefined);
        onError(err instanceof Error ? err.message : 'That plan did not apply. Do not regenerate.');
      })
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <Button size="sm" type="button" disabled={busy} onClick={() => jsonInput.current?.click()}>
        Clip plan
      </Button>
      <input
        ref={jsonInput}
        className="sr-only"
        type="file"
        accept="application/json,.json"
        onChange={(e) => {
          setPlanFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <Button size="sm" type="button" disabled={busy} onClick={() => imageInput.current?.click()}>
        Pictures
      </Button>
      <input
        ref={imageInput}
        className="sr-only"
        type="file"
        accept="image/*,.png,.jpg,.jpeg,.webp"
        multiple
        onChange={(e) => {
          setImages([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <Button size="sm" type="button" disabled={busy} onClick={apply}>
        {busy ? 'Applying' : 'Apply plan'}
      </Button>
      <span className="text-xs text-muted">
        {planFile ? planFile.name : 'No JSON'} ·{' '}
        {images.length ? `${images.length} pictures` : 'no pictures yet'}
      </span>
      <p className="w-full text-xs text-muted">
        JSON list of clips. song_start_ms and song_end_ms set each section. clip_duration is not used for
        those boundaries. video_start_ms null means that section has no reference video. When video_start_ms
        is set, the file named in video_attached is trimmed from video_start_ms to video_end_ms and attached
        to that section.
      </p>
    </div>
  );
}

function uploadMotion(projectId: string, file: File, setError: (m: string | null) => void) {
  const body = new FormData();
  body.append('file', file);
  setError(null);
  fetch(`/api/v1/long-videos/${projectId}/motion`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  })
    .then(async (res) => {
      if (!res.ok)
        throw new ApiError(res.status, 'ERROR', (await res.json()).error?.message ?? 'Upload failed');
      refresh(`/long-videos/${projectId}`);
    })
    .catch((err: ApiError) => setError(err.message));
}

function referenceSrc(projectId: string, refs: RefImage[], scene: Scene) {
  if (scene.videoStartMs == null) return null;
  const ref = matchMotionFile(
    refs.filter((item) => item.kind === 'motion'),
    scene.videoName,
  );
  return ref ? `/api/v1/long-videos/${projectId}/refs/${ref.id}` : null;
}

function TrimPlayer({
  src,
  startMs,
  endMs,
  portrait,
}: {
  src: string;
  startMs: number;
  endMs: number;
  portrait: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const start = startMs / 1000;
  const end = endMs / 1000;
  return (
    <div className="mt-2">
      <video
        ref={video}
        className={`w-full rounded-lg bg-black ${portrait ? 'mx-auto aspect-[9/16] max-h-72' : 'aspect-video'}`}
        src={src}
        playsInline
        preload="metadata"
        onLoadedMetadata={(event) => {
          event.currentTarget.currentTime = start;
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => {
          if (event.currentTarget.currentTime >= end - 0.03) {
            event.currentTarget.pause();
            event.currentTarget.currentTime = start;
          }
        }}
      />
      <Button
        className="mt-2"
        variant="ghost"
        onClick={() => {
          const el = video.current;
          if (!el) return;
          if (!el.paused) {
            el.pause();
            return;
          }
          if (el.currentTime < start || el.currentTime >= end - 0.05) el.currentTime = start;
          void el.play();
        }}
      >
        {playing ? 'Pause trim' : 'Play trim'}
      </Button>
    </div>
  );
}

function audioLine(scene: Scene) {
  const asked = h3RequestSeconds(scene.endMs - scene.startMs, scene.renderMs);
  return `H3 audio ${asked.audioSec.toFixed(1)}s from ${(scene.startMs / 1000).toFixed(1)}s · render ${asked.renderSec.toFixed(1)}s`;
}

function motionLine(plan: Project['motionPlan'], refs: RefImage[], scene: Scene) {
  if (scene.videoStartMs != null && scene.videoEndMs != null) {
    const file = matchMotionFile(
      refs.filter((item) => item.kind === 'motion'),
      scene.videoName,
    );
    const status = clipVideoFit(scene.videoStartMs, scene.videoEndMs, file);
    return `${file?.name ?? scene.videoName ?? 'Video'} ${(scene.videoStartMs / 1000).toFixed(1)}s–${(scene.videoEndMs / 1000).toFixed(1)}s · ${status}`;
  }
  if (!scene.motionTrackId || !plan) return scene.motionReview ? `Motion: ${scene.motionReview}` : null;
  const track = plan.tracks.find((item) => item.id === scene.motionTrackId);
  const source = plan.sources.find((item) => item.id === track?.sourceId);
  const ref = source
    ? refs.find((item) => item.kind === 'motion' && imageFileKey(item.name) === imageFileKey(source.filename))
    : undefined;
  if (!track) return 'Motion: missing track';
  const range = motionVideoRange(track, scene.startMs, scene.endMs, ref?.durationMs ?? null);
  const status = scene.motionReview ?? range.status;
  return `Motion ${track.id} ${(range.videoStartMs / 1000).toFixed(1)}s–${(range.videoEndMs / 1000).toFixed(1)}s · ${status}`;
}

function uploadSceneAudio(projectId: string, sceneId: string, file: File) {
  const body = new FormData();
  body.append('file', file);
  return fetch(`/api/v1/long-videos/${projectId}/scenes/${sceneId}/audio`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  }).then(async (res) => {
    if (!res.ok)
      throw new ApiError(res.status, 'ERROR', await readUploadError(res, 'Scene audio did not upload.'));
  });
}

function uploadAudio(projectId: string, file: File, setError: (m: string | null) => void) {
  const body = new FormData();
  body.append('file', file);
  setError(null);
  fetch(`/api/v1/long-videos/${projectId}/audio`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  })
    .then(async (res) => {
      if (!res.ok)
        throw new ApiError(res.status, 'ERROR', (await res.json()).error?.message ?? 'Upload failed');
      refresh(`/long-videos/${projectId}`);
    })
    .catch((err: ApiError) => setError(err.message));
}

function uploadRef(
  projectId: string,
  sceneId: string | null,
  file: File | undefined,
  setError: (m: string | null) => void,
) {
  if (!file) return;
  const body = new FormData();
  body.append('file', file);
  const query = sceneId ? `?sceneId=${sceneId}` : '';
  setError(null);
  fetch(`/api/v1/long-videos/${projectId}/refs${query}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'creatoros' },
    body,
  })
    .then(async (res) => {
      if (!res.ok)
        throw new ApiError(res.status, 'ERROR', (await res.json()).error?.message ?? 'Upload failed');
      refresh(`/long-videos/${projectId}`);
    })
    .catch((err: ApiError) => setError(err.message));
}
