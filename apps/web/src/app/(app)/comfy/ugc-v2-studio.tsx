'use client';
import { animationPresets, animationClipSchema, requiredAnimationSlots } from '@creatoros/domain/animation';
import { captionDownloadDecision } from '@creatoros/domain/ugc-captions';
import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { SmartExport } from './ugc-smart-editor';
import { UgcRunStatus, UgcMediaVideo } from './ugc-ux';
import {
  StoryboardInspector,
  StatusPill,
  shotStatus,
  storyboardFailure,
  ShotThumbnailFallback,
} from './ugc-storyboard-ui';
import storyboardStyles from './ugc-storyboard.module.css';
import { shotProductionState } from './ugc-production-queue';
import {
  AlertCircle,
  ArrowUpRight,
  RefreshCw,
  ImageIcon,
  Upload,
  WandSparkles,
  Plus,
  FolderOpen,
} from 'lucide-react';
import assetStyles from './ugc-assets.module.css';
import audioStyles from './ugc-audio.module.css';
import queueStyles from './ugc-queue.module.css';
import postStyles from './ugc-post.module.css';
import surfaces from './ugc-surfaces.module.css';
import { queueStatus, finalAudioLabel, pendingQueueShot } from './ugc-queue-ui';
import { RecordingPlayer, recordingIdentity, recordingStatus } from './ugc-audio-ui';
import { api, ApiError, post, useApi } from '@/lib/api';
import { studioProjectChoices, type StudioProject } from '@/lib/studio-projects';
import { Button, Card, CardTitle, Input, Field, Select, Notice, Textarea, Dialog } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import {
  AssetCardControls,
  activeAssetJob,
  assetStatus,
  type AssetJobBoard,
} from './ugc-asset-card-controls';
import { ProfileUpload, ProfileLibraryPicker } from '../settings/creator-production-assets';
import {
  filename,
  canEditUgcVisualDraft,
  canEditUgcNextVoice,
  ugcVisualDraft,
  matchAsset,
  parseV2,
  animationRenderKey,
  campaignAssetsReady,
  hydrateImagePlans,
  mergeImagePlans,
  replaceAssetFile,
  reconcileAssetChanges,
  validateImageDependencies,
  campaignAssetUsage,
  isAnimationAsset,
  type AnimationAssetKind,
  promotePhotoAnimations,
  renderReferences,
  defaultBinding,
  dialogueVerified,
  audioRoute,
  lockedH3Shot,
  needsVoice,
  smartPlanIssues,
  routingError,
  speechFits,
  selectSpeechTake,
  resolveVoiceSelection,
  defaultH3Worker,
  mehakVoiceDefault,
  mergeLocalUgcCampaigns,
  assemblyIssues,
  audioDifferences,
  restoreRenderedRoute,
  type AssemblyIssue,
  type VoiceSelection,
  type AudioSource,
  type AudioPurpose,
  type EditAudio,
  type AudioDiagnostic,
  type Campaign,
  type Shot,
} from './ugc-v2-model';

const CaptionStudio = dynamic(() => import('./ugc-caption-studio').then((m) => m.CaptionStudio), {
  ssr: false,
});
const CreativeEditor = dynamic(() => import('./ugc-creative-editor').then((m) => m.CreativeEditor), {
  ssr: false,
});
const SceneAnimationEditor = dynamic(
  () => import('./ugc-scene-animation').then((m) => m.SceneAnimationEditor),
  { ssr: false },
);
const SmartEditor = dynamic(() => import('./ugc-smart-editor').then((m) => m.SmartEditor), { ssr: false });

type SharedRun = {
  id: string;
  campaignId: string;
  status: string;
  detail: string;
  exportId?: string;
  startedAt?: string;
  mode?: string;
  shotId?: string;
  queue?: { id: string; campaignId: string; mode: string; shotId?: string; status: string }[];
  processing?: {
    label: string;
    target: 'ubuntu' | 'windows';
    stage: string;
    phase: string;
    transferredBytes: number;
    reusedBytes: number;
    encoder?: 'cpu' | 'nvenc';
  };
};
type ExportRow = SmartExport;
type SharedWorkspace = {
  revision: number;
  campaignsJson: string;
  run: SharedRun | null;
  exports: ExportRow[];
  animationJobs?: { id: string; status: string; detail: string }[];
};
type Job = {
  id: string;
  status: string;
  durationMs?: number;
  error?: string;
  provider?: string;
  profileName?: string | null;
  profileId?: string | null;
  profileRevision?: string | null;
  workerId?: string | null;
  speed?: number | null;
};
type Voice = { id: string; name: string; revision: string };
type Worker = { id: string; label: string; available: boolean; profiles: Voice[] };
type LibraryFile = { id: string; fileName: string };
const terminal = (j?: Job) => !!j && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status);
const checks = [
  'Correct product and creator identity',
  'Physical handling and continuity',
  'Natural motion, complete speech and lip sync',
  'No unexplained silence or incorrect sound',
  'Disclosure, captions and final playback reviewed',
];
export function UgcV2Studio({
  brandId,
  brandName,
  animationView = false,
}: {
  brandId: string;
  brandName: string;
  animationView?: boolean;
}) {
  const key = 'cos-ugc-v2:' + brandId;
  const [rememberedWorker, setRememberedWorker] = useState<string>();
  useEffect(() => {
    try {
      setRememberedWorker(localStorage.getItem(key + ':preferred-h3') ?? undefined);
    } catch {
      setRememberedWorker(undefined);
    }
  }, [key]);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const current = useRef<Campaign[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeId, setActiveId] = useState('');
  const [shotId, setShotId] = useState('');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<'Storyboard' | 'Assets' | 'Audio' | 'Queue' | 'Final edit' | 'Captions'>(
    animationView ? 'Final edit' : 'Assets',
  );
  const [assetFilter, setAssetFilter] = useState('All');
  const [audioCompare, setAudioCompare] = useState('');
  const [audioFilter, setAudioFilter] = useState<'All' | 'Needs attention'>('All');
  const [assetUploadOpen, setAssetUploadOpen] = useState(false);
  const [animationLibraryOpen, setAnimationLibraryOpen] = useState(false);
  const [queueFilter, setQueueFilter] = useState('All');
  const [inspectorTab, setInspectorTab] = useState('Audio Mixer');
  const [pollError, setPollError] = useState('');
  const [lastPoll, setLastPoll] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expandedAsset, setExpandedAsset] = useState('');
  const [stopping, setStopping] = useState(false);
  const stopRequested = useRef(false);
  const liveJobs = useRef<Job[]>([]);
  const lock = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [shotRequestError, setShotRequestError] = useState<{
    campaignId: string;
    shotId: string;
    message: string;
  } | null>(null);
  const [note, setNote] = useState('');
  const [inspection, setInspection] = useState<
    Record<string, { state: 'running' | 'done' | 'error'; message: string; jobId?: string }>
  >({});
  const [shared, setShared] = useState<SharedWorkspace | null>(null);
  const revision = useRef(0);
  const pendingWrites = useRef(0);
  const writeChain = useRef<Promise<void>>(Promise.resolve());
  const syncFailure = useRef(false);
  const visualConflict = useRef<string | null>(null);
  const [syncError, setSyncError] = useState('');
  const [saving, setSaving] = useState(false);
  const serverPath = '/comfy/ugc/workspaces/' + brandId;
  const assetBoard = useApi<AssetJobBoard>(serverPath + '/asset-jobs', {
    refreshInterval: tab === 'Assets' ? 3000 : 10000,
    keepPreviousData: false,
  });
  const running = shared?.run?.status === 'QUEUED' || shared?.run?.status === 'RUNNING';
  const backgroundH3 = running && ['shot', 'videos', 'complete'].includes(shared?.run?.mode ?? '');
  const [captionDownload, setCaptionDownload] = useState<{ runId: string; campaignId: string } | null>(null);
  const downloadedCaptionRun = useRef('');
  useEffect(() => {
    const decision = captionDownloadDecision(captionDownload, shared?.run, shared?.exports ?? []);
    if (decision.action === 'wait') return;
    setCaptionDownload(null);
    if (
      decision.action === 'clear' ||
      !captionDownload ||
      downloadedCaptionRun.current === captionDownload.runId
    )
      return;
    downloadedCaptionRun.current = captionDownload.runId;
    const a = document.createElement('a');
    a.href = '/api/v1/comfy/ugc/exports/' + encodeURIComponent(decision.id) + '?download=1';
    a.download = 'kemokem-' + decision.id + '.mp4';
    document.body.append(a);
    a.click();
    a.remove();
  }, [captionDownload, shared]);

  useEffect(() => {
    if (animationView || new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('edit') === '1')
      setTab('Final edit');
  }, [animationView]);
  const postProduction = tab === 'Captions' || tab === 'Final edit';
  // Keep cached job/worker data available for settings and validation. Only pause periodic
  // voice/H3 refreshes when post-production has no generation job to monitor.
  const captionOrAssemblyRun =
    running &&
    [
      'assemble',
      'analyze',
      'smart',
      'creative',
      'caption-transcribe',
      'caption-render',
      'caption-depth-preview',
    ].includes(shared?.run?.mode ?? '');
  const slowProviderPolling = postProduction && !settingsOpen && (!running || captionOrAssemblyRun);
  const workspacePollPolicy = useRef({ running: false, postProduction: false });
  workspacePollPolicy.current = { running: !!running, postProduction };
  const pollPaused = useRef(false);
  const [pick, setPick] = useState('');
  const [newAsset, setNewAsset] = useState('');
  const [refChoice, setRefChoice] = useState('');
  const [preview, setPreview] = useState('');
  const [sfxAt, setSfxAt] = useState(20.8);
  pollPaused.current = uploading || stopping;
  const profile = useApi<{
    referenceFileIds: string[];
    productionDefaults?: {
      voiceStudio?: { workerId: string; profileId: string; profileRevision: string; speed: number };
    };
  }>('/ai/profile/effective', { query: { brandId }, keepPreviousData: false });
  const voices = useApi<Worker[]>('/comfy/voicestudio/workers', {
    refreshInterval: slowProviderPolling ? 0 : 10000,
  });
  const speech = useApi<Job[]>('/comfy/voicestudio/creators/' + brandId + '/jobs', {
    refreshInterval: slowProviderPolling ? 0 : 3000,
  });
  const h3 = useApi<{
    ready: boolean;
    workers: { id: string; label: string; enabled: boolean }[];
    jobs: Job[];
  }>('/comfy/h3', { refreshInterval: slowProviderPolling ? 0 : 5000 });
  const projects = useApi<StudioProject[]>('/projects', {
    query: { brandId, limit: 500 },
    keepPreviousData: false,
  });
  const projectChoices = studioProjectChoices(projects.data ?? []);
  const activeProject = campaigns.find((c) => c.id === activeId)?.projectId;
  const projectJobs = useApi<{ jobs: Job[] }>(
    activeProject ? '/comfy/ugc/projects/' + activeProject + '/jobs' : null,
    { refreshInterval: slowProviderPolling ? 0 : 3000, keepPreviousData: false },
  );
  useEffect(() => {
    return () => {
      stopRequested.current = true;
    };
  }, []);
  const adopt = useCallback(
    (data: SharedWorkspace) => {
      const list = JSON.parse(data.campaignsJson) as Campaign[];
      revision.current = data.revision;
      current.current = list;
      setCampaigns(list);
      setShared(data);
      setLastPoll(Date.now());
      setPollError('');
      setActiveId((old) => {
        const requested = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('campaign');
        return list.some((c) => c.id === old)
          ? old
          : list.some((c) => c.id === requested)
            ? requested!
            : (list[0]?.id ?? '');
      });
      // Browser storage is now a recovery cache, not the shared source of truth.
      try {
        localStorage.setItem(key, JSON.stringify(list));
        localStorage.setItem(key + ':revision', String(data.revision));
        localStorage.removeItem(key + ':dirty');
      } catch {}
    },
    [key],
  );
  function preserveLocal() {
    try {
      if (current.current.length) localStorage.setItem(key + ':recovery', JSON.stringify(current.current));
    } catch {}
  }
  useEffect(() => {
    let cancelled = false,
      initialized = false;
    async function initial() {
      try {
        const raw = localStorage.getItem(key);
        const saved = JSON.parse(raw || '[]') as Campaign[];
        const deferred = JSON.parse(localStorage.getItem(key + ':deferred-migration') || '[]') as Campaign[];
        if (!Array.isArray(saved)) throw Error('Invalid browser draft. Preserve site data.');
        let data = await api<SharedWorkspace>(serverPath);
        if (cancelled) return;
        const remote = JSON.parse(data.campaignsJson) as Campaign[];
        if (localStorage.getItem(key + ':dirty') === 'true' && saved.length) {
          localStorage.setItem(key + ':recovery', raw!);
          setNote(
            'Unsynced edits from this browser were preserved in a recovery copy. Shared server state is authoritative.',
          );
        }
        const merged = mergeLocalUgcCampaigns(remote, mergeLocalUgcCampaigns(saved, deferred));
        const missing = merged.length - remote.length;
        if (
          saved.length &&
          localStorage.getItem(key + ':revision') !== String(data.revision) &&
          !localStorage.getItem(key + ':migration-backup')
        )
          localStorage.setItem(key + ':migration-backup', raw!);
        if (missing && ['QUEUED', 'RUNNING'].includes(data.run?.status ?? '')) {
          localStorage.setItem(
            key + ':deferred-migration',
            JSON.stringify(merged.filter((c) => !remote.some((r) => r.id === c.id))),
          );
          setNote('Browser-only campaigns are backed up. Reopen after production stops to migrate them.');
        } else if (missing) {
          data = await api<SharedWorkspace>(serverPath, {
            method: 'PUT',
            body: { revision: data.revision, campaignsJson: JSON.stringify(merged) },
          });
          if (cancelled) return;
          setNote(
            'Migrated ' + missing + ' existing campaign(s), preserving job IDs and original browser backup.',
          );
        }
        if (!missing || !['QUEUED', 'RUNNING'].includes(data.run?.status ?? ''))
          localStorage.removeItem(key + ':deferred-migration');
        adopt(data);
        initialized = true;
        setLoaded(true);
      } catch (e) {
        if (!cancelled) {
          setSyncError(e instanceof Error ? e.message : String(e));
          syncFailure.current = true;
          setLoaded(true);
        }
      }
    }
    void initial();
    let inFlight = false,
      lastRequest = 0;
    function poll(force = false) {
      const policy = workspacePollPolicy.current;
      const interval = policy.postProduction && !policy.running ? 12000 : 3000;
      if (inFlight || (!force && Date.now() - lastRequest < interval) || (!policy.running && document.hidden))
        return;
      if (
        cancelled ||
        !initialized ||
        lock.current ||
        pendingWrites.current ||
        syncFailure.current ||
        pollPaused.current
      )
        return;
      const before = revision.current;
      inFlight = true;
      lastRequest = Date.now();
      void api<SharedWorkspace>(serverPath)
        .then((data) => {
          if (!cancelled) {
            setLastPoll(Date.now());
            setPollError('');
          }
          if (
            !cancelled &&
            !lock.current &&
            !pendingWrites.current &&
            !syncFailure.current &&
            !pollPaused.current &&
            revision.current === before &&
            data.revision !== before
          )
            adopt(data);
        })
        .catch((e: unknown) => {
          if (!cancelled) setPollError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          inFlight = false;
        });
    }
    const timer = setInterval(() => poll(), 3000);
    const onVisible = () => {
      if (!document.hidden) poll(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key, serverPath, adopt]);
  useEffect(
    () => () => {
      if (preview.startsWith('blob:')) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  type VisualEdit = {
    campaignId: string;
    shotId: string;
    before: ReturnType<typeof ugcVisualDraft>;
    after: ReturnType<typeof ugcVisualDraft>;
  };
  type VoiceEdit = { campaignId: string; shotId: string; before?: VoiceSelection; after?: VoiceSelection };
  function save(next: Campaign[], visualEdit?: VisualEdit, voiceEdit?: VoiceEdit) {
    if (syncFailure.current) throw Error('Resolve shared campaign synchronization first.');
    if (running && !backgroundH3 && !visualEdit && !voiceEdit)
      throw Error('This change is locked while server production is active.');
    const draftBaseJson = backgroundH3 ? JSON.stringify(current.current) : undefined;
    localStorage.setItem(key + ':dirty', 'true');
    localStorage.setItem(key, JSON.stringify(next));
    current.current = next;
    setCampaigns(next);
    pendingWrites.current++;
    setSaving(true);
    const snapshot = JSON.stringify(next);
    writeChain.current = writeChain.current
      .then(async () => {
        if (syncFailure.current) return;
        const data = await api<SharedWorkspace>(serverPath, {
          method: 'PUT',
          body: {
            revision: revision.current,
            campaignsJson: snapshot,
            visualEdit: draftBaseJson ? undefined : visualEdit,
            voiceEdit: draftBaseJson ? undefined : voiceEdit,
            draftBaseJson,
          },
        });
        if ((visualEdit || voiceEdit || draftBaseJson) && pendingWrites.current === 1) adopt(data);
        revision.current = data.revision;
        setShared(data);
        localStorage.setItem(key + ':revision', String(data.revision));
      })
      .catch((e) => {
        syncFailure.current = true;
        preserveLocal();
        const message = e instanceof Error ? e.message : String(e);
        if ((visualEdit || voiceEdit || draftBaseJson) && e instanceof ApiError && e.status === 409)
          visualConflict.current = message;
        setSyncError(message);
      })
      .finally(async () => {
        pendingWrites.current--;
        if (!pendingWrites.current) {
          if (visualConflict.current) {
            const message = visualConflict.current;
            visualConflict.current = null;
            try {
              adopt(await api<SharedWorkspace>(serverPath));
              syncFailure.current = false;
              setSyncError('');
              setError(message + ' Unsaved edits are available under Import JSON & recovery.');
            } catch {
              // Keep the ordinary recovery lock if the authoritative workspace cannot be read.
            }
          }
          setSaving(false);
          if (!syncFailure.current) localStorage.removeItem(key + ':dirty');
        }
      });
  }
  async function flush() {
    await writeChain.current;
    if (syncFailure.current)
      throw Error('Changes are not synced. Recover or reload the shared campaign first.');
  }
  function get(id: string) {
    const c = current.current.find((c) => c.id === id);
    if (!c) throw Error('Campaign missing');
    return c;
  }
  function patch(id: string, p: Partial<Campaign>, visualEdit?: VisualEdit, voiceEdit?: VoiceEdit) {
    if (!('review' in p)) {
      setPreview('');
      p = { ...p, review: [] };
    }
    save(
      current.current.map((c) =>
        c.id === id ? (p.assets ? reconcileAssetChanges(c, { ...c, ...p }) : { ...c, ...p }) : c,
      ),
      visualEdit,
      voiceEdit,
    );
  }
  function shot(id: string, sid: string, p: Partial<Shot>) {
    const changed = ['binding', 'references', 'prompt'].some((k) => k in p);
    const c = get(id);
    const target = c.shots.find((s) => s.id === sid);
    const visualEdit =
      running &&
      target &&
      canEditUgcVisualDraft(shared?.run, c, target) &&
      Object.keys(p).every((k) => ['binding', 'references', 'prompt'].includes(k))
        ? {
            campaignId: id,
            shotId: sid,
            before: ugcVisualDraft(target),
            after: ugcVisualDraft({ ...target, ...p }),
          }
        : undefined;
    if (running && !backgroundH3 && !visualEdit) {
      setError('This shot input is locked while server production is active.');
      return;
    }
    const reviewOnly = Object.keys(p).every((k) => ['accepted', 'diagnostic', 'diagnosticJob'].includes(k));
    patch(
      id,
      {
        ...(reviewOnly ? { review: c.review ?? [] } : {}),
        shots: c.shots.map((s) =>
          s.id === sid
            ? {
                ...s,
                ...p,
                ...(changed && !p.pending
                  ? { accepted: false, ...(s.type === 'h3' && s.job ? { imageDirty: true } : {}) }
                  : {}),
              }
            : s,
        ),
      },
      visualEdit,
    );
  }
  function changeRoute(id: string, sid: string, p: Partial<Shot>) {
    const s = get(id).shots.find((x) => x.id === sid);
    if (!s || s.pending || (!backgroundH3 && s.job && !terminal(videoJob(s)))) return;
    const before = audioRoute(s),
      after = audioRoute({ ...s, ...p });
    const changed =
      before.source !== after.source ||
      before.lock !== after.lock ||
      before.purpose !== after.purpose ||
      (after.source === 'library' && s.audioLibraryId !== { ...s, ...p }.audioLibraryId);
    if (!changed && before.edit === after.edit) return;
    shot(id, sid, { ...p, audioDirty: s.audioDirty || (!!s.job && changed), accepted: false });
  }
  function asset(id: string, aid: string, fileId: string) {
    const c = get(id);
    if (campaignAssetUsage(c).locked.has(aid))
      throw Error('Reconcile the uncertain shot submission before changing this image.');
    patch(id, { assets: c.assets.map((a) => (a.id === aid ? replaceAssetFile(a, fileId) : a)) });
  }
  function patchAsset(id: string, aid: string, p: Partial<Campaign['assets'][number]>) {
    const c = get(id);
    const assets = c.assets.map((a) => (a.id === aid ? { ...a, ...p } : a));
    validateImageDependencies(assets);
    patch(id, { assets });
  }
  async function queueAsset(id: string, aid?: string, correction = '') {
    await run(aid ? 'Queueing ' + aid : 'Queueing missing images', async () => {
      await post(serverPath + '/asset-jobs', {
        revision: revision.current,
        campaignId: id,
        assetId: aid,
        correction,
        maxImages: 20,
      });
      adopt(await api<SharedWorkspace>(serverPath));
      await assetBoard.mutate();
      setNote('Image request queued. Ready images are linked automatically.');
    });
  }
  async function controlAsset(jobId: string, action: 'cancel' | 'select') {
    await run(action === 'cancel' ? 'Cancelling image request' : 'Selecting candidate', async () => {
      await post(serverPath + '/asset-jobs/control', { jobId, action });
      adopt(await api<SharedWorkspace>(serverPath));
      await assetBoard.mutate();
    });
  }
  function addAnimationAsset(id: string, fileId: string, name: string, kind: AnimationAssetKind) {
    const c = get(id);
    const existing = c.assets.find((a) => a.fileId === fileId && a.kind === kind);
    if (existing) return existing.id;
    if (c.assets.length >= 200) throw Error('Campaign asset limit reached (200).');
    const aid = crypto.randomUUID();
    patch(id, {
      assets: [
        ...c.assets,
        { id: aid, kind, path: filename(name).slice(0, 500) || 'animation-image', fileId, approved: true },
      ],
    });
    return aid;
  }
  async function run(
    label: string,
    fn: () => Promise<void>,
    shotTarget?: { campaignId: string; shotId: string },
  ) {
    if (lock.current || uploading) return;
    lock.current = true;
    stopRequested.current = false;
    setBusy(label);
    if (shotTarget) setShotRequestError(null);
    setError('');
    setNote('');
    try {
      await flush();
      await fn();
      await flush();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      if (shotTarget) setShotRequestError({ ...shotTarget, message });
    } finally {
      lock.current = false;
      setBusy('');
      liveJobs.current = [];
      void projectJobs.mutate();
    }
  }
  function defaultVoice(c: Campaign) {
    return (
      profile.data?.productionDefaults?.voiceStudio ??
      mehakVoiceDefault(brandName, voices.data ?? []) ??
      mehakVoiceDefault(c.creator, voices.data ?? [])
    );
  }
  function effectiveWorker(c: Campaign) {
    return h3.data?.ready ? defaultH3Worker(c.videoWorker, rememberedWorker, h3.data.workers) : undefined;
  }
  function chooseWorker(c: Campaign, id: string) {
    patch(c.id, { videoWorker: id || undefined });
    setRememberedWorker(id || undefined);
    try {
      if (id) localStorage.setItem(key + ':preferred-h3', id);
      else localStorage.removeItem(key + ':preferred-h3');
    } catch {}
  }
  function videoWorkerPicker(c: Campaign) {
    const value = c.videoWorker || effectiveWorker(c) || '';
    const workers = h3.data?.workers.filter((w) => w.enabled) ?? [];
    return (
      <Field label="H3 video worker">
        <Select
          aria-label="H3 video worker"
          value={value}
          disabled={disabled}
          onChange={(e) => chooseWorker(c, e.target.value)}
        >
          <option value="">Choose H3 worker</option>
          {!!value && !workers.some((w) => w.id === value) && (
            <option value={value} disabled>
              Previously selected worker unavailable
            </option>
          )}
          {workers.map((w) => (
            <option key={w.id} value={w.id}>
              {w.label}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  function voice(c: Campaign, s?: Shot) {
    const d = defaultVoice(c);
    const selection = resolveVoiceSelection(c, s, d);
    const w = voices.data?.find((w) => w.id === selection?.workerId);
    const v = w?.profiles.find(
      (v) => v.id === selection?.profileId && v.revision === selection?.profileRevision,
    );
    return { w, v, speed: d?.speed ?? 1, selection };
  }
  const voiceKey = (v: VoiceSelection) => JSON.stringify([v.workerId, v.profileId, v.profileRevision]);
  function selectedVoice(key: string) {
    for (const w of voices.data ?? []) {
      if (!w.available) continue;
      for (const v of w.profiles) {
        const a = { workerId: w.id, profileId: v.id, profileRevision: v.revision };
        if (voiceKey(a) === key) return a;
      }
    }
    return undefined;
  }
  function voiceOptions() {
    return (voices.data ?? [])
      .filter((w) => w.available)
      .map((w) => (
        <optgroup key={w.id} label={w.label}>
          {w.profiles.map((v) => {
            const k = voiceKey({ workerId: w.id, profileId: v.id, profileRevision: v.revision });
            return (
              <option key={k} value={k}>
                {v.name} · {v.revision.slice(0, 8)}
              </option>
            );
          })}
        </optgroup>
      ));
  }
  function voicePicker(c: Campaign, x?: Shot) {
    const resolved = voice(c, x),
      selected = x ? x.voiceOverride : resolved.selection;
    const value = selected ? voiceKey(selected) : '';
    const exists =
      !!selected &&
      (voices.data ?? []).some(
        (w) =>
          w.available &&
          w.id === selected.workerId &&
          w.profiles.some((v) => v.id === selected.profileId && v.revision === selected.profileRevision),
      );
    const uncertain = (x ? [x] : c.shots).some(
      (s) => (!!s.voiceRequest && !s.voiceJob) || (!!s.speechCandidate && !s.speechCandidate.jobId),
    );
    return (
      <div className="space-y-1">
        <Field label={x ? 'Voice for this shot’s next recording' : 'Default voice for new recordings'}>
          <Select
            value={value}
            disabled={
              hardDisabled ||
              uncertain ||
              (!!running && !backgroundH3 && (!x || !canEditUgcNextVoice(shared?.run, c, x)))
            }
            onChange={(e) => {
              const a = selectedVoice(e.target.value);
              if (x) {
                candidatePatch(c.id, x.id, { voiceOverride: a });
              } else if (a) {
                patch(c.id, {
                  review: c.review ?? [],
                  voiceWorker: a.workerId,
                  voiceId: a.profileId,
                  voiceRevision: a.profileRevision,
                });
              } else {
                patch(c.id, {
                  review: c.review ?? [],
                  voiceWorker: undefined,
                  voiceId: undefined,
                  voiceRevision: undefined,
                });
              }
            }}
          >
            <option value="">
              {x
                ? 'Use campaign voice (' + (voice(c).v?.name ?? 'not selected') + ')'
                : 'Use creator default'}
            </option>
            {selected && !exists && (
              <option value={value} disabled>
                Saved selection unavailable · {selected.profileId}
              </option>
            )}
            {voiceOptions()}
          </Select>
        </Field>
        {!resolved.w?.available || !resolved.v ? (
          <p className="text-xs text-warn">Choose an available saved voice before generating.</p>
        ) : (
          <p className="text-xs text-muted">
            {resolved.v.name} · {resolved.w.label} · {resolved.speed}×
          </p>
        )}
        {uncertain && (
          <p className="text-xs text-muted">
            Resolve the outstanding audio submission before changing its voice.
          </p>
        )}
      </div>
    );
  }
  function voiceJobById(id?: string) {
    return id
      ? (liveJobs.current.find((j) => j.id === id) ??
          projectJobs.data?.jobs.find((j) => j.id === id) ??
          speech.data?.find((j) => j.id === id))
      : undefined;
  }
  function audio(s: Shot) {
    return voiceJobById(s.voiceJob);
  }
  function ready(s: Shot) {
    return !needsVoice(s) || speechFits(audio(s), s.durationSec);
  }
  const animationJob = (s: Shot) => shared?.animationJobs?.find((j) => j.id === s.animationJob);
  const videoJob = (s: Shot): Job | undefined =>
    s.type === 'remotion'
      ? animationJob(s)
        ? {
            id: animationJob(s)!.id,
            status:
              animationJob(s)!.status === 'READY'
                ? 'SUCCEEDED'
                : animationJob(s)!.status === 'STOPPED'
                  ? 'CANCELLED'
                  : animationJob(s)!.status,
            error: animationJob(s)!.detail,
            provider: 'remotion',
          }
        : undefined
      : (liveJobs.current.find((j) => j.id === s.job) ??
        projectJobs.data?.jobs.find((j) => j.id === s.job) ??
        h3.data?.jobs.find((j) => j.id === s.job));
  async function generateAudio(id: string) {
    await startServer(id, 'audio');
  }
  // Alternative takes do not invalidate the active recording, accepted video, or assembled preview until explicitly selected.
  function candidatePatch(id: string, sid: string, p: Partial<Shot>) {
    const c = get(id);
    const target = c.shots.find((s) => s.id === sid);
    const voiceEdit =
      running &&
      target &&
      Object.keys(p).length === 1 &&
      'voiceOverride' in p &&
      canEditUgcNextVoice(shared?.run, c, target)
        ? { campaignId: id, shotId: sid, before: target.voiceOverride, after: p.voiceOverride }
        : undefined;
    if (running && !backgroundH3 && !voiceEdit) {
      setError('This recording preference is locked while production is active.');
      return;
    }
    patch(
      id,
      { review: c.review ?? [], shots: c.shots.map((s) => (s.id === sid ? { ...s, ...p } : s)) },
      undefined,
      voiceEdit,
    );
  }
  async function regenerateSpeech(id: string, sid: string) {
    await startServer(id, 'retake', sid);
  }
  function chooseSpeechTake(id: string, sid: string, jobId: string) {
    const s = get(id).shots.find((x) => x.id === sid);
    if (!s || s.pending || (!backgroundH3 && s.job && !terminal(videoJob(s)))) return;
    if (s.speechCandidate?.jobId !== jobId && !s.previousVoiceJobs?.includes(jobId)) return;
    if (!speechFits(voiceJobById(jobId), s.durationSec)) {
      setError('Choose a completed recording that fits the shot duration.');
      return;
    }
    shot(id, sid, selectSpeechTake(s, jobId));
    setNote(
      sid +
        ' speech selected. ' +
        (s.job && audioRoute(s).source === 'voice'
          ? 'Regenerate only this video shot to use the new recording.'
          : 'No H3 regeneration is required for post-production narration.'),
    );
  }
  function requestShot(id: string, sid: string, retry = false) {
    void run((retry ? 'Retrying ' : 'Rendering ') + sid, () => render(id, sid), {
      campaignId: id,
      shotId: sid,
    });
  }
  async function render(id: string, sid: string) {
    if (shotProductionState(shared?.run, id, sid))
      throw Error(sid + ' already has a scheduled production request.');
    await startServer(id, 'shot', sid);
  }
  async function inspect(id: string, sid: string) {
    const c = get(id),
      s = c.shots.find((x) => x.id === sid),
      key = id + ':' + sid;
    setInspection((prev) => ({
      ...prev,
      [key]: {
        state: 'running',
        jobId: s?.job,
        message: 'Fetching saved H3 input and decoding source/output audio…',
      },
    }));
    try {
      if (!s?.job || !c.projectId || s.pending) throw Error('No confirmed H3 job to inspect.');
      const d = await post<AudioDiagnostic>('/comfy/ugc/audio-diagnostics', {
        projectId: c.projectId,
        jobId: s.job,
        voiceJobId:
          s.audioReceipt?.voiceJob ??
          (audioRoute(s).source === 'voice' && !s.audioDirty ? s.voiceJob : undefined),
      });
      const checked = { ...s, diagnostic: d, diagnosticJob: s.job };
      shot(id, sid, {
        diagnostic: d,
        diagnosticJob: s.job,
        ...(!dialogueVerified(checked) ? { accepted: false } : {}),
      });
      const message =
        d.status !== 'SUCCEEDED'
          ? 'Job is ' + d.status + '.'
          : !d.output?.stream
            ? 'No audio stream in the rendered MP4.'
            : d.output.signal !== true
              ? 'Output is silent or signal unverified.'
              : d.sourceError
                ? 'Output has signal; source comparison unavailable: ' + d.sourceError
                : d.comparison
                  ? 'Audio inspected · waveform correlation ' +
                    d.comparison.correlation.toFixed(2) +
                    '. ' +
                    (d.comparison.correlation >= 0.8
                      ? 'Waveforms resemble each other after alignment; review playback.'
                      : 'Source and output differ; compare playback before approval.')
                  : 'Output has signal; original waveform comparison unavailable.';
      setInspection((prev) => ({ ...prev, [key]: { state: 'done', jobId: s.job, message } }));
      setNote(sid + ' — ' + message);
      return d;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setInspection((prev) => ({ ...prev, [key]: { state: 'error', jobId: s?.job, message } }));
      throw e;
    }
  }
  async function inspectAll(id: string) {
    const failures: string[] = [];
    let count = 0;
    for (const x of get(id).shots.filter(
      (s) => s.type === 'h3' && s.job && !s.pending && videoJob(s)?.status === 'SUCCEEDED',
    )) {
      if (stopRequested.current) break;
      try {
        await inspect(id, x.id);
        count++;
      } catch (e) {
        failures.push(x.id + ': ' + String(e instanceof Error ? e.message : e));
      }
    }
    setNote('Audio inspection completed for ' + count + ' shot(s). Results are beside each shot in Queue.');
    if (failures.length) setError(failures.join('\n'));
  }
  function inspectionResult(c: Campaign, s: Shot) {
    const stored = inspection[c.id + ':' + s.id],
      state = stored?.jobId === s.job ? stored : undefined,
      d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
    if (!state && !d?.inspectedAt) return null;
    return (
      <div
        role="status"
        aria-live="polite"
        className={
          'my-2 rounded-md border p-2 text-xs ' +
          (state?.state === 'error' ? 'border-red-500/40 text-bad' : 'border-border bg-panel2')
        }
      >
        <b>
          {state?.state === 'running'
            ? 'Inspecting…'
            : state?.state === 'error'
              ? 'Inspection failed'
              : 'Inspection result'}
        </b>
        <p>{state?.message ?? 'Saved inspection · ' + new Date(d!.inspectedAt!).toLocaleString()}</p>
        {d?.inspectedAt && <p className="text-muted">Checked {new Date(d.inspectedAt).toLocaleString()}</p>}
      </div>
    );
  }
  function showIssue(x: AssemblyIssue) {
    if (x.shotId) setShotId(x.shotId);
    if (x.action === 'settings') {
      setSettingsOpen(true);
      return;
    }
    setTab(
      x.action === 'assets'
        ? 'Assets'
        : x.action === 'audio'
          ? 'Audio'
          : x.action === 'queue'
            ? 'Queue'
            : 'Storyboard',
    );
  }
  function preflight(c: Campaign) {
    const problems: string[] = [];
    if (c.shots.some((s) => s.type === 'h3') && !effectiveWorker(c))
      problems.push('Select an available H3 worker.');
    if (!campaignAssetsReady(c)) problems.push('Add missing campaign images.');
    if (c.shots.some((s) => !ready(s))) problems.push('Complete speech recordings and duration checks.');
    for (const x of c.shots.filter((s) => s.type === 'remotion')) {
      if (
        !x.animation ||
        !animationClipSchema.safeParse(x.animation).success ||
        requiredAnimationSlots(x.animation.config).some(
          (i) => !c.assets.some((a) => a.id === x.animation!.assets[i] && a.fileId),
        )
      )
        problems.push(x.id + ': save animation configuration and add missing images.');
    }
    for (const x of c.shots) {
      const issue = routingError(x);
      if (issue) problems.push(x.id + ': ' + issue);
    }
    if (c.projectPending) problems.push('Reconcile project creation in Settings.');
    for (const s of c.shots.filter(
      (s) =>
        s.type === 'h3' &&
        (!s.job || ((s.audioDirty || s.imageDirty) && terminal(videoJob(s)))) &&
        !s.pending,
    )) {
      try {
        renderReferences(c, { ...s, binding: defaultBinding(s) }, profile.data?.referenceFileIds?.[0]);
      } catch (e) {
        problems.push(s.id + ': ' + String(e instanceof Error ? e.message : e));
      }
    }
    if (
      !backgroundH3 &&
      c.shots.some((s) => (s.audioDirty || s.imageDirty) && s.job && !terminal(videoJob(s)))
    )
      problems.push('Wait for the previous take before rerendering changed inputs.');
    if (c.shots.some((s) => s.pending))
      problems.push('A shot has uncertain admission; reconcile it before batch generation.');
    return problems;
  }
  async function renderAll(id: string) {
    await startServer(id, 'videos');
  }
  async function stopCampaign(id: string) {
    stopRequested.current = true;
    setStopping(true);
    setError('');
    try {
      // Wait for the current admission to return a receipt; never interrupt unrelated GPU work.
      for (let i = 0; lock.current && i < 120; i++) await new Promise((r) => setTimeout(r, 500));
      if (lock.current)
        throw Error('Admission still in progress. Stop requested; check Queue before retrying.');
      const c = get(id),
        latest = c.projectId
          ? await api<{ jobs: Job[] }>('/comfy/ugc/projects/' + c.projectId + '/jobs')
          : { jobs: [] },
        problems: string[] = [];
      for (const s of c.shots) {
        const voice = latest.jobs.find((j) => j.id === s.voiceJob);
        const alternate = latest.jobs.find((j) => j.id === s.speechCandidate?.jobId);
        if (alternate?.status === 'QUEUED') {
          try {
            await post('/comfy/voicestudio/jobs/' + alternate.id + '/cancel');
          } catch (e) {
            problems.push(s.id + ' alternate speech: ' + String(e instanceof Error ? e.message : e));
          }
        }
        if (voice?.status === 'QUEUED') {
          try {
            await post('/comfy/voicestudio/jobs/' + voice.id + '/cancel');
          } catch (e) {
            problems.push(s.id + ' speech: ' + String(e instanceof Error ? e.message : e));
          }
        }
        const j = latest.jobs.find((j) => j.id === s.job);
        if (j && ['QUEUED', 'RUNNING'].includes(j.status)) {
          try {
            await post('/comfy/production-jobs/' + j.id + '/control', { action: 'cancel_render' });
          } catch (e) {
            problems.push(s.id + ': ' + String(e instanceof Error ? e.message : e));
          }
        }
      }
      liveJobs.current = [];
      await Promise.all([h3.mutate(), projectJobs.mutate()]);
      setTab('Queue');
      setNote('Cancellation requested for identifiable active campaign renders. Check actual status.');
      if (problems.length) setError(problems.join('\n'));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setStopping(false);
    }
  }
  const c = campaigns.find((c) => c.id === activeId);
  const selectedExportId = (shared?.exports ?? []).find(
    (e) => e.campaignId === c?.id && preview.endsWith('/' + e.id),
  )?.id;
  const exportReview = selectedExportId ? (c?.exportReviews?.[selectedExportId] ?? []) : [];
  const s = c?.shots.find((s) => s.id === shotId) ?? c?.shots[0];
  function productionState(c: Campaign, x: Shot) {
    return shotProductionState(
      shared?.run,
      c.id,
      x.id,
      videoJob(x)?.status,
      busy === 'Rendering ' + x.id || busy === 'Retrying ' + x.id,
    );
  }
  const selectedProduction = c && s ? productionState(c, s) : undefined;
  function storyboardStatus(c: Campaign, x: Shot) {
    return productionState(c, x)?.status ?? shotStatus(c, x, videoJob(x)?.status);
  }
  function renderQueueStatus(c: Campaign, x: Shot) {
    return productionState(c, x)?.status ?? queueStatus(c, x, videoJob(x)?.status);
  }
  const hardDisabled = !!busy || uploading || stopping || !!syncError || !shared;
  const disabled = hardDisabled || (running && !backgroundH3);
  const visualDisabled =
    hardDisabled || (!!running && !backgroundH3 && (!c || !s || !canEditUgcVisualDraft(shared?.run, c, s)));
  const blockers = c ? preflight(c) : [];
  const assemblyBlockers = c ? assemblyIssues(c, ready, (s) => videoJob(s)?.status) : [];
  const readyAssets = c?.assets.filter((a) => a.fileId).length ?? 0;
  const audioReady = c?.shots.filter((s) => needsVoice(s) && ready(s)).length ?? 0;
  const h3Shots = c?.shots.filter((s) => s.type === 'h3') ?? [];
  const renderShots = c?.shots.filter((s) => s.type !== 'photo') ?? [];
  const finished = renderShots.filter(
    (s) =>
      !s.audioDirty &&
      !s.imageDirty &&
      videoJob(s)?.status === 'SUCCEEDED' &&
      (s.type !== 'remotion' || s.animationRenderKey === animationRenderKey(c!, s)),
  ).length;
  const failed = renderShots.filter(
    (s) =>
      videoJob(s)?.status === 'FAILED' ||
      (s.type === 'h3' &&
        s.diagnosticJob === s.job &&
        !dialogueVerified(s) &&
        s.diagnostic?.output?.signal === false),
  ).length;
  async function startServer(
    id: string,
    mode:
      | 'complete'
      | 'assemble'
      | 'audio'
      | 'videos'
      | 'shot'
      | 'retake'
      | 'analyze'
      | 'smart'
      | 'creative'
      | 'caption-transcribe'
      | 'caption-render'
      | 'caption-depth-preview',
    shotId?: string,
    downloadCaption = false,
  ) {
    if (running && !backgroundH3)
      throw Error('A server production run is already active. Wait for it to finish.');
    const campaign = get(id);
    if (
      ['complete', 'videos', 'shot'].includes(mode) &&
      campaign.shots.some((s) => s.type === 'h3' && (mode !== 'shot' || s.id === shotId))
    ) {
      const worker = effectiveWorker(campaign);
      if (!worker) throw Error('Select an available H3 worker.');
      // Persist the resolved default before the server admits the run.
      if (campaign.videoWorker !== worker) patch(id, { videoWorker: worker });
    }
    await flush();
    const d = defaultVoice(get(id));
    const data = await post<SharedWorkspace>(serverPath + '/start', {
      revision: revision.current,
      campaignId: id,
      mode,
      shotId,
      defaultVoice: d
        ? {
            workerId: d.workerId,
            profileId: d.profileId,
            profileRevision: d.profileRevision,
            speed: d.speed ?? 1,
          }
        : undefined,
    });
    adopt(data);
    if (downloadCaption && mode === 'caption-render' && data.run?.id && data.run.campaignId === id)
      setCaptionDownload({ runId: data.run.id, campaignId: id });
    if (['caption-transcribe', 'caption-render', 'caption-depth-preview'].includes(mode)) setTab('Captions');
    else if (mode === 'analyze' || mode === 'smart' || mode === 'assemble' || mode === 'creative')
      setTab('Final edit');
    else if (mode === 'audio' || mode === 'retake')
      setTab(mode === 'retake' && tab === 'Queue' ? 'Queue' : 'Audio');
    else if (mode === 'shot') setTab(tab === 'Queue' ? 'Queue' : 'Storyboard');
    else setTab('Queue');
    setNote(
      backgroundH3
        ? 'Added to the production queue without interrupting the active generation.'
        : 'Server production queued. You can close this page; progress is shared across devices.',
    );
  }
  async function assemble(id: string) {
    await startServer(id, 'assemble');
  }
  async function completeDraft(id: string) {
    await startServer(id, 'complete');
  }
  async function stopServer() {
    setStopping(true);
    try {
      adopt(await post<SharedWorkspace>(serverPath + '/stop'));
      setNote(
        'Server continuation stopped and waiting production requests cleared. Already submitted GPU jobs remain in their queue.',
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setStopping(false);
    }
  }
  function downloadRecovery() {
    const raw =
      localStorage.getItem(key + ':recovery') ??
      localStorage.getItem(key + ':migration-backup') ??
      localStorage.getItem(key) ??
      '[]';
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ugc-recovery-' + brandId + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }
  function voiceProvenance(jobId?: string) {
    if (!jobId) return null;
    const job = voiceJobById(jobId);
    if (!job?.profileId)
      return (
        <p className="text-xs text-warn">
          Recording voice: {job?.profileName ?? 'Unverified — no saved profile metadata'}
        </p>
      );
    const worker = voices.data?.find((w) => w.id === job.workerId);
    return (
      <div className="my-1 space-y-1 rounded-md bg-panel2 p-2 text-xs">
        <p>
          <span className="text-muted">Recorded voice: </span>
          <b>{job.profileName ?? job.profileId}</b>
        </p>
        <p className="text-muted">
          {worker?.label ?? job.workerId ?? 'Worker unverified'} ·{' '}
          {typeof job.speed === 'number' ? job.speed + '×' : 'Speed unverified'}
        </p>
        <details>
          <summary className="cursor-pointer text-muted">Saved voice identity</summary>
          <p className="break-all">Profile ID: {job.profileId}</p>
          <p className="break-all">Revision: {job.profileRevision ?? 'Unverified'}</p>
          <p className="break-all">Audio job: {jobId}</p>
        </details>
      </div>
    );
  }
  function voiceConsistency(c: Campaign) {
    const entries = c.shots
      .filter((s) => needsVoice(s) || s.voiceJob)
      .map((s) => {
        const d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
        const attached = d?.attachedVoiceJobId ?? s.audioReceipt?.voiceJob;
        const rendered = s.type === 'h3' && videoJob(s)?.status === 'SUCCEEDED' ? attached : undefined;
        const selected = audio(s),
          used = voiceJobById(rendered);
        return { s, selected, rendered, used };
      });
    const identities = entries
      .filter((e) => e.selected?.status === 'SUCCEEDED')
      .map((e) => recordingIdentity(e.selected));
    const keys = new Set(identities.filter(Boolean)),
      known = identities.filter(Boolean).length;
    const unknown = entries.length - known;
    const mismatches = entries.filter((e) => e.rendered && e.rendered !== e.s.voiceJob);
    const matched = entries.length > 0 && keys.size === 1 && !unknown && !mismatches.length;
    return (
      <section
        className={audioStyles.panel + ' space-y-3'}
        aria-label="Campaign voice consistency"
        data-ugc-surface="controls"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Campaign consistency</h3>
          <StatusPill
            status={{
              label: matched
                ? entries.length + '/' + entries.length + ' matched'
                : keys.size > 1
                  ? 'Mixed voices'
                  : unknown
                    ? 'Incomplete'
                    : mismatches.length
                      ? 'Different rendered takes'
                      : 'No recordings',
              tone: matched ? 'success' : keys.size > 1 || mismatches.length ? 'warning' : 'neutral',
            }}
          />
        </div>
        <p className="text-xs text-muted">
          {keys.size > 1
            ? 'Selected recordings use different voice profiles, revisions, workers or speeds.'
            : matched
              ? 'Selected recordings share the same saved voice metadata.'
              : unknown
                ? 'Some recordings or their saved voice metadata are not available.'
                : mismatches.length
                  ? 'Some rendered shots use an older recording.'
                  : 'No speech recordings to compare.'}
        </p>
        <div className="divide-y divide-border">
          {entries.map(({ s, selected, rendered, used }) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0 flex-1">
                <b className="break-words text-xs">
                  {s.id} · {selected?.profileName ?? (selected?.profileId ? 'Saved profile' : 'Unverified')}
                </b>
                <p className="break-all font-mono text-[11px] text-muted">
                  {selected?.profileRevision?.slice(0, 12) ?? 'No revision'} ·{' '}
                  {typeof selected?.speed === 'number' ? selected.speed + '×' : 'Speed unknown'}
                </p>
                {rendered && rendered !== s.voiceJob && (
                  <p className="text-xs text-warn">Rendered take differs</p>
                )}
                {rendered && used && recordingIdentity(selected) !== recordingIdentity(used) && (
                  <p className="text-xs text-warn">Rendered voice metadata differs</p>
                )}
              </div>
              <Button
                size="sm"
                disabled={
                  !s.voiceJob && !rendered && !s.speechCandidate?.jobId && !s.previousVoiceJobs?.length
                }
                onClick={() => setAudioCompare(s.id)}
              >
                Compare
              </Button>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted">
          Metadata matching is not a listening or speaker-recognition test.
        </p>
      </section>
    );
  }
  function speechBlocked(x: Shot) {
    return !!(
      x.pending ||
      (!backgroundH3 && x.job && !terminal(videoJob(x))) ||
      (x.voiceJob && !terminal(audio(x))) ||
      (x.voiceRequest && !x.voiceJob)
    );
  }
  function retakeDisabled(c: Campaign, x: Shot) {
    const a = x.speechCandidate;
    return (
      disabled ||
      speechBlocked(x) ||
      !!(a?.jobId && !terminal(voiceJobById(a.jobId))) ||
      !x.script.trim() ||
      ((!a || !!a.jobId) && (!voice(c, x).w?.available || !voice(c, x).v))
    );
  }
  function retakeButton(c: Campaign, x: Shot) {
    const a = x.speechCandidate;
    return (
      <Button
        size="sm"
        disabled={retakeDisabled(c, x)}
        onClick={() => void run('Generating speech ' + x.id, () => regenerateSpeech(c.id, x.id))}
      >
        <RefreshCw size={14} aria-hidden="true" />{' '}
        {a && !a.jobId ? 'Retry submission' : x.voiceJob ? 'Regenerate' : 'Generate audio'}
      </Button>
    );
  }
  function speechTakes(c: Campaign, x: Shot, compact = false) {
    const alternate = x.speechCandidate,
      job = voiceJobById(alternate?.jobId);
    const blocked = speechBlocked(x);
    if (!x.script.trim() && !x.voiceJob) return null;
    return (
      <div className="my-2 space-y-2">
        {compact ? (
          <details className={audioStyles.metadata} data-ugc-surface="controls">
            <summary className="cursor-pointer break-words text-xs font-medium">
              Voice override &amp; worker metadata{' '}
              {audio(x)?.workerId
                ? ' · ' + (voices.data?.find((w) => w.id === audio(x)?.workerId)?.label ?? audio(x)?.workerId)
                : ''}{' '}
              {typeof audio(x)?.speed === 'number' ? ' · ' + audio(x)?.speed + '×' : ''}
            </summary>
            <div className="mt-3 space-y-2">
              {voiceProvenance(x.voiceJob)}
              {voicePicker(c, x)}
            </div>
          </details>
        ) : (
          <>
            {voiceProvenance(x.voiceJob)}
            {voicePicker(c, x)}
            {retakeButton(c, x)}
          </>
        )}
        {blocked && (
          <p className="text-xs text-muted">Wait for the active shot or reconcile the original speech job.</p>
        )}
        {alternate && (
          <div className="space-y-1 rounded-md border border-border p-2">
            <div className="flex items-center justify-between">
              <b className="text-xs">New audio take</b>
              <span className="text-xs text-muted">
                {job?.status ?? (alternate.jobId ? 'Awaiting job status' : 'Submission uncertain')}
              </span>
            </div>
            {voiceProvenance(alternate.jobId)}
            {!alternate.jobId && (
              <p className="break-all text-xs text-muted">
                Requested profile: {alternate.profileId} · revision {alternate.profileRevision}
              </p>
            )}
            {job?.status === 'SUCCEEDED' && (
              <audio
                key={alternate.jobId}
                className="w-full"
                controls
                preload="metadata"
                src={'/api/v1/comfy/jobs/' + alternate.jobId + '/audio'}
              />
            )}
            <p className="text-xs text-muted">
              {job?.durationMs ?? '—'} / {x.durationSec * 1000} ms {job?.error ?? ''}
            </p>
            {job?.status === 'SUCCEEDED' && !speechFits(job, x.durationSec) && (
              <p className="text-xs text-bad">
                Recording is too long or duration is unverified. Generate another take.
              </p>
            )}
            <Button
              size="sm"
              variant="primary"
              disabled={disabled || blocked || !speechFits(job, x.durationSec)}
              onClick={() => alternate.jobId && chooseSpeechTake(c.id, x.id, alternate.jobId)}
            >
              Use this take
            </Button>
            <p className="text-xs text-muted">
              Current recording stays selected until you choose another take.
            </p>
          </div>
        )}
        {!!x.previousVoiceJobs?.length && (
          <details className="rounded-md border border-border p-2">
            <summary className="cursor-pointer text-xs">
              Previous audio takes ({x.previousVoiceJobs.length})
            </summary>
            {x.previousVoiceJobs
              .filter((id) => id !== x.voiceJob && id !== alternate?.jobId)
              .map((id) => {
                const j = voiceJobById(id);
                return (
                  <div key={id} className="mt-2 space-y-1">
                    <p className="break-all text-xs text-muted">
                      {j?.status ?? 'Status unavailable'} · {j?.durationMs ?? '—'} ms
                    </p>
                    {voiceProvenance(id)}
                    {j?.status === 'SUCCEEDED' && (
                      <audio
                        className="w-full"
                        controls
                        preload="none"
                        src={'/api/v1/comfy/jobs/' + id + '/audio'}
                      />
                    )}
                    <Button
                      size="sm"
                      disabled={disabled || blocked || !speechFits(j, x.durationSec)}
                      onClick={() => chooseSpeechTake(c.id, x.id, id)}
                    >
                      Use previous take
                    </Button>
                  </div>
                );
              })}
          </details>
        )}
      </div>
    );
  }
  if (!loaded) return <p>Loading V2 campaigns…</p>;
  return (
    <div className={surfaces.scope + ' min-w-0 space-y-3 p-2 sm:p-3'}>
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold">UGC Studio</h2>
          <p className="text-xs text-muted">{brandName} · campaign production</p>
        </div>
        <Button size="sm" disabled={disabled || !c} onClick={() => setSettingsOpen(true)}>
          Settings
        </Button>
      </div>

      <details
        open={!c || !!syncError ? true : undefined}
        className="rounded-lg border border-border bg-panel p-3"
      >
        <summary className="cursor-pointer text-xs font-medium text-muted">
          Import JSON &amp; recovery {shared ? ' · rev ' + shared.revision : ''}
        </summary>
        <div className="mt-3 space-y-2">
          <label className="flex max-w-full flex-wrap items-center gap-2 text-xs text-muted">
            Import JSON{' '}
            <input
              type="file"
              className="min-w-0 max-w-full w-56 text-xs"
              accept=".json,application/json"
              disabled={disabled}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f)
                  void run('Importing', async () => {
                    if (f.size > 5 * 1024 * 1024) throw Error('JSON too large');
                    const incoming = parseV2(JSON.parse(await f.text()));
                    save([
                      ...current.current.map((c) => {
                        const match = incoming.find((x) => x.id === c.id);
                        return match ? mergeImagePlans(c, match) : c;
                      }),
                      ...incoming.filter((x) => !current.current.some((c) => c.id === x.id)),
                    ]);
                    liveJobs.current = [];
                    setActiveId(incoming[0]!.id);
                    setShotId('');
                    setPreview('');
                  });
              }}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={syncError ? 'text-bad' : 'text-muted'}>
              {syncError
                ? 'Not synced'
                : saving
                  ? 'Saving changes…'
                  : shared
                    ? 'Saved to database · revision ' + shared.revision
                    : 'Connecting…'}
            </span>

            {syncError && (
              <>
                <span className="text-bad">{syncError}</span>
                <Button size="sm" onClick={downloadRecovery}>
                  Download local recovery
                </Button>
                <Button size="sm" onClick={() => window.location.reload()}>
                  Reload shared copy
                </Button>
              </>
            )}
            {!syncError && (
              <Button size="sm" onClick={downloadRecovery}>
                Download recovery copy
              </Button>
            )}
          </div>
        </div>
      </details>
      {running && (
        <Button size="sm" disabled={stopping} onClick={() => void stopServer()}>
          Stop server scheduling
        </Button>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-bad/30 bg-red-500/10 p-3 text-sm text-bad whitespace-pre-wrap break-words"
        >
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      <Select
        className="max-w-full sm:max-w-[600px]"
        value={activeId}
        disabled={!!busy || uploading || stopping || !!syncError}
        onChange={(e) => {
          liveJobs.current = [];
          setActiveId(e.target.value);
          setAudioCompare('');
          setAudioFilter('All');
          setShotId('');
          setPick('');
          setRefChoice('');
          setPreview('');
        }}
      >
        <option value="">Select campaign</option>
        {campaigns.map((x) => (
          <option key={x.id} value={x.id}>
            {x.brand} — {x.product}
          </option>
        ))}
      </Select>

      {c && s && (
        <>
          <section
            aria-label="Production workflow"
            data-ugc-surface="workflow"
            className="space-y-3 rounded-xl border p-3 sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs text-muted">
                {c.duration}s · 9:16 · {c.shots.length} shots
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded bg-emerald-500/15 px-2 py-1 text-text">
                  {readyAssets}/{c.assets.length} assets
                </span>
                <span className="rounded bg-sky-500/15 px-2 py-1 text-text">
                  {audioReady}/{c.shots.filter((s) => needsVoice(s)).length} speech
                </span>
                <span className="rounded bg-violet-500/15 px-2 py-1 text-text">
                  {finished}/{renderShots.length} renders
                </span>
                {failed > 0 && <span className="text-bad">{failed} need attention</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              {h3Shots.length > 0 && <div className="min-w-0 w-full sm:w-48">{videoWorkerPicker(c)}</div>}
              <Button
                size="sm"
                disabled={hardDisabled || saving}
                onClick={() =>
                  void run('Opening shared editor', async () => {
                    await flush();
                    window.location.hash =
                      (animationView ? 'ugc' : 'animation') +
                      '?campaign=' +
                      encodeURIComponent(c.id) +
                      (animationView ? '&edit=1' : '');
                  })
                }
              >
                {animationView ? 'Return to UGC Studio' : 'Open same project in Animation Studio'}
              </Button>
              <Button
                variant="primary"
                disabled={
                  disabled || blockers.some((p) => p !== 'Complete speech recordings and duration checks.')
                }
                onClick={() => void run('Generating complete draft', () => completeDraft(c.id))}
              >
                Generate Final Video (draft)
              </Button>
              {tab === 'Storyboard' && (
                <Button
                  disabled={disabled || !!blockers.length}
                  onClick={() => void run('Submitting videos', () => renderAll(c.id))}
                >
                  Render missing / changed ({renderShots.length - finished})
                </Button>
              )}
              {tab === 'Queue' && (
                <Button
                  disabled={disabled || !!assemblyBlockers.length}
                  onClick={() => {
                    setTab('Final edit');
                    void run('Assembling original preview', () => assemble(c.id));
                  }}
                >
                  Assemble preview
                </Button>
              )}
              <Button
                disabled={
                  running ||
                  stopping ||
                  (!busy &&
                    !h3Shots.some((s) => ['QUEUED', 'RUNNING'].includes(videoJob(s)?.status ?? '')) &&
                    !c.shots.some(
                      (s) =>
                        audio(s)?.status === 'QUEUED' ||
                        voiceJobById(s.speechCandidate?.jobId)?.status === 'QUEUED',
                    ))
                }
                onClick={() => void stopCampaign(c.id)}
              >
                Stop production
              </Button>
              {(tab === 'Queue' || tab === 'Audio') && (
                <Button
                  size="sm"
                  disabled={disabled || !h3Shots.some((s) => videoJob(s)?.status === 'SUCCEEDED')}
                  onClick={() => {
                    setTab('Queue');
                    void run('Checking outputs', () => inspectAll(c.id));
                  }}
                >
                  Check rendered audio
                </Button>
              )}
            </div>
            {!!blockers.length && <p className="text-xs text-warn">{blockers.join(' · ')}</p>}
            <nav aria-label="UGC workspace" className="flex flex-wrap gap-1 rounded-lg border p-2">
              {(['Assets', 'Audio', 'Storyboard', 'Queue', 'Final edit', 'Captions'] as const).map((t, i) => (
                <Button
                  key={t}
                  size="sm"
                  aria-current={tab === t ? 'step' : undefined}
                  variant={tab === t ? 'primary' : 'ghost'}
                  className={
                    tab !== t
                      ? (t === 'Assets' && readyAssets === c.assets.length) ||
                        (t === 'Audio' && audioReady === c.shots.filter(needsVoice).length)
                        ? 'bg-emerald-500/10 text-ok'
                        : t === 'Queue' && failed
                          ? 'bg-red-500/10 text-bad'
                          : ''
                      : undefined
                  }
                  disabled={uploading}
                  onClick={() => {
                    setPick('');
                    setTab(t);
                  }}
                >
                  {String(i + 1).padStart(2, '0')}{' '}
                  {t === 'Audio'
                    ? 'Audio & Voice'
                    : t === 'Queue'
                      ? 'Render Queue'
                      : t === 'Final edit'
                        ? 'Final Edit'
                        : t}
                </Button>
              ))}
            </nav>
            <p className="text-xs text-muted">
              {
                {
                  Assets: 'Step 1 of 6 · Add creator, product and shot references.',
                  Audio: 'Step 2 of 6 · Record and compare dialogue and narration.',
                  Storyboard: 'Step 3 of 6 · Route audio and review footage.',
                  Queue: 'Step 4 of 6 · Verify render receipts and resolve failed checks.',
                  'Final edit': 'Step 5 of 6 · Analyze, refine and export your advertisement.',
                  Captions: 'Step 6 of 6 · Transcribe once, style and export professional captions.',
                }[tab]
              }
            </p>
          </section>
          <UgcRunStatus run={shared?.run} busy={busy} pollError={pollError} lastPoll={lastPoll} />

          {running && (
            <Notice tone="info" dismissible={false}>
              {backgroundH3
                ? 'Generation is running in the background. Keep editing; submitted inputs are preserved. New generation requests join the queue.'
                : 'Production is running in the background. Browse shots, play existing takes and review outputs.'}
              {!!shared?.run?.queue?.length && (
                <p className="mt-1 font-medium">
                  {shared.run.queue.length} production request(s) waiting:{' '}
                  {shared.run.queue.map((q) => q.shotId ?? q.mode).join(' · ')}
                </p>
              )}
            </Notice>
          )}
          <fieldset disabled={hardDisabled} className="min-w-0 w-full space-y-3">
            {tab === 'Storyboard' && (
              <>
                <div className={storyboardStyles.shell} data-testid="ugc-storyboard">
                  <div className={storyboardStyles.grid}>
                    <section
                      aria-label="Shots list"
                      className={storyboardStyles.panel + ' ' + storyboardStyles.navigation}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-semibold">Shots ({c.shots.length})</h3>
                        <span className="font-mono text-xs text-muted">{c.duration}s total</span>
                      </div>
                      <div className={storyboardStyles.shots}>
                        {c.shots.map((x) => {
                          const a = c.assets.find(
                            (a) => a.id === (x.firstFrame ?? x.photo ?? x.animation?.assets[0]),
                          );
                          const status = storyboardStatus(c, x);
                          return (
                            <button
                              key={x.id}
                              type="button"
                              aria-pressed={x.id === s.id}
                              data-tone={status.tone}
                              data-shot-kind={
                                x.type === 'h3' ? (x.mode === 'dialogue' ? 'dialogue' : 'broll') : x.type
                              }
                              className={storyboardStyles.shot}
                              onClick={() => {
                                setShotId(x.id);
                                setRefChoice('');
                                setPick('');
                              }}
                            >
                              {a?.fileId ? (
                                <LibraryImage
                                  fileId={a.fileId}
                                  className="h-16 w-11 shrink-0 rounded-md"
                                  contain
                                />
                              ) : (
                                <ShotThumbnailFallback shot={x} />
                              )}
                              <span className="min-w-0 flex-1 space-y-1">
                                <span className="block text-sm font-semibold">
                                  {x.id} ·{' '}
                                  {x.type === 'remotion'
                                    ? 'Remotion'
                                    : x.type === 'photo'
                                      ? 'Photo'
                                      : x.mode === 'dialogue'
                                        ? 'Dialogue'
                                        : 'B-roll'}
                                </span>
                                <span className="block font-mono text-[11px] text-muted">
                                  {x.startSec}–{x.endSec}s
                                </span>
                                <StatusPill status={status} />
                                {needsVoice(x) && (
                                  <span
                                    className={'block text-[11px] ' + (ready(x) ? 'text-ok' : 'text-warn')}
                                  >
                                    {ready(x) ? 'Speech ready' : 'Speech pending'}
                                  </span>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                    <section
                      aria-label="Shot preview"
                      className={storyboardStyles.panel + ' ' + storyboardStyles.previewPanel + ' space-y-3'}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-semibold">{s.id} · Preview</h3>
                        <span className="font-mono text-xs text-muted">9:16 · {s.durationSec}s</span>
                      </div>
                      <StatusPill
                        status={{
                          label:
                            videoJob(s)?.status === 'SUCCEEDED' &&
                            (s.type !== 'remotion' || s.animationRenderKey === animationRenderKey(c, s))
                              ? 'Rendered take'
                              : s.type === 'photo'
                                ? 'Original photo'
                                : s.type === 'remotion'
                                  ? 'Animation preview'
                                  : 'Reference frame',
                          tone: 'neutral',
                        }}
                      />
                      {videoJob(s)?.status === 'FAILED' && (
                        <div role="alert" className={storyboardStyles.failure}>
                          <div className="flex items-start gap-2">
                            <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                              <b className="text-sm">
                                {s.id} · {storyboardFailure(videoJob(s)?.error).title}
                              </b>
                              <p className="mt-1 text-xs leading-relaxed">
                                {storyboardFailure(videoJob(s)?.error).message}
                              </p>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="danger"
                            className="mt-3 w-full bg-panel"
                            disabled={disabled || !!blockers.length || s.pending || !!selectedProduction}
                            onClick={() => requestShot(c.id, s.id, true)}
                          >
                            <RefreshCw size={14} aria-hidden="true" />{' '}
                            {selectedProduction?.status.label ?? 'Retry ' + s.id}
                          </Button>
                          <details className="mt-3 text-xs">
                            <summary className="cursor-pointer font-medium">View technical log</summary>
                            <p className="mt-2 break-all font-mono">
                              {s.job ?? s.animationJob} ·{' '}
                              {videoJob(s)?.error ?? 'Worker returned a failed status.'}
                            </p>
                          </details>
                        </div>
                      )}
                      <div className={storyboardStyles.preview}>
                        {s.type === 'remotion' &&
                        s.animationJob &&
                        s.animationRenderKey === animationRenderKey(c, s) &&
                        videoJob(s)?.status === 'SUCCEEDED' ? (
                          <UgcMediaVideo
                            key={s.animationJob}
                            className="w-full max-h-[65vh] object-contain"
                            src={'/api/v1/comfy/animations/exports/' + s.animationJob}
                          />
                        ) : s.type === 'remotion' ? (
                          <p className="p-6 text-center text-xs text-muted">
                            Live animation preview in the scene editor below.
                          </p>
                        ) : videoJob(s)?.status === 'SUCCEEDED' ? (
                          <UgcMediaVideo
                            key={s.job}
                            className="w-full max-h-[65vh] object-contain"
                            src={'/api/v1/comfy/jobs/' + s.job + '/video'}
                          />
                        ) : c.assets.find((a) => a.id === (s.firstFrame ?? s.photo))?.fileId ? (
                          <LibraryImage
                            fileId={c.assets.find((a) => a.id === (s.firstFrame ?? s.photo))!.fileId!}
                            className={storyboardStyles.still}
                            contain
                          />
                        ) : (
                          <p className="p-6 text-center text-sm text-muted">No reference image yet</p>
                        )}
                      </div>
                      <p className="text-xs text-muted">
                        {s.type === 'remotion'
                          ? 'Remotion visual scene — VoiceStudio narration is mixed during assembly.'
                          : videoJob(s)?.status === 'SUCCEEDED'
                            ? 'Raw H3 output — post-production narration and music are not included.'
                            : s.type === 'photo'
                              ? 'Original photo — no H3 render required.'
                              : 'Prepared reference image — not generated footage.'}
                      </p>
                      {s.imageDirty && (
                        <Notice tone="warn">
                          Reference images changed. This is the previous take.
                          {selectedProduction
                            ? ' A generation request uses the inputs saved when it was submitted.'
                            : ' Regenerate the shot to use the new images.'}
                        </Notice>
                      )}
                      {selectedProduction && (
                        <div role="status" className={storyboardStyles.queueReceipt}>
                          <div className="font-semibold">
                            {s.id} · {selectedProduction.status.label}
                          </div>
                          <p className="mt-1 text-xs">{selectedProduction.message}</p>
                        </div>
                      )}
                      {shotRequestError?.campaignId === c.id &&
                        shotRequestError.shotId === s.id &&
                        !selectedProduction && (
                          <p
                            role="alert"
                            className="rounded-lg border border-bad/30 bg-red-500/10 p-3 text-sm text-bad"
                          >
                            Generation request failed: {shotRequestError.message}
                          </p>
                        )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {s.type === 'remotion' && videoJob(s)?.status !== 'FAILED' && (
                          <Button
                            variant="primary"
                            disabled={
                              disabled ||
                              !!blockers.length ||
                              !!selectedProduction ||
                              ['QUEUED', 'RUNNING'].includes(videoJob(s)?.status ?? '')
                            }
                            onClick={() => requestShot(c.id, s.id)}
                          >
                            {selectedProduction?.status.label ??
                              (s.animationJob ? 'Regenerate animation scene' : 'Generate animation scene')}
                          </Button>
                        )}
                        {s.type === 'h3' && videoJob(s)?.status !== 'FAILED' && (
                          <Button
                            variant="primary"
                            disabled={
                              disabled ||
                              !!blockers.length ||
                              s.pending ||
                              !!selectedProduction ||
                              (!!s.job && !terminal(videoJob(s)))
                            }
                            onClick={() => requestShot(c.id, s.id)}
                          >
                            <RefreshCw size={14} aria-hidden="true" />{' '}
                            {selectedProduction?.status.label ??
                              (s.job
                                ? backgroundH3
                                  ? 'Queue regeneration'
                                  : 'Regenerate shot'
                                : backgroundH3
                                  ? 'Queue generation'
                                  : 'Generate shot')}
                          </Button>
                        )}
                        {s.job && videoJob(s)?.status === 'SUCCEEDED' && (
                          <Button
                            disabled={disabled || s.pending}
                            onClick={() =>
                              void run('Inspecting ' + s.id, async () => {
                                await inspect(c.id, s.id);
                              })
                            }
                          >
                            {inspection[c.id + ':' + s.id]?.state === 'running'
                              ? 'Inspecting…'
                              : 'Inspect audio'}
                          </Button>
                        )}
                      </div>
                      {videoJob(s)?.status === 'SUCCEEDED' &&
                        !s.imageDirty &&
                        !s.audioDirty &&
                        dialogueVerified(s) &&
                        (s.type !== 'remotion' || s.animationRenderKey === animationRenderKey(c, s)) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() => shot(c.id, s.id, { accepted: !s.accepted })}
                          >
                            {s.accepted ? 'Reviewed · undo' : 'Mark take reviewed (optional)'}
                          </Button>
                        )}
                      {s.pending && (
                        <Notice tone="warn">
                          Admission uncertain; reconcile in job history before retrying.
                        </Notice>
                      )}
                      <Button
                        size="sm"
                        disabled={hardDisabled || saving}
                        onClick={() =>
                          void run('Opening shared editor', async () => {
                            await flush();
                            window.location.hash =
                              (animationView ? 'ugc' : 'animation') +
                              '?campaign=' +
                              encodeURIComponent(c.id) +
                              (animationView ? '&edit=1' : '');
                          })
                        }
                      >
                        <ArrowUpRight size={14} aria-hidden="true" />{' '}
                        {animationView ? 'UGC Studio' : 'Animation Studio'}
                      </Button>
                    </section>
                    <StoryboardInspector
                      key={c.id + ':' + s.id}
                      shot={s}
                      status={storyboardStatus(c, s)}
                      audio={
                        <>
                          <section
                            aria-label="Script line"
                            className={storyboardStyles.inspectorCard}
                            data-surface="script"
                          >
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                              Script line
                            </span>
                            <p className="mt-1 text-sm leading-relaxed">{s.script || 'No speech'}</p>
                          </section>
                          <section
                            aria-label="Voice recording"
                            className={storyboardStyles.inspectorCard + ' space-y-2'}
                            data-surface="recording"
                          >
                            <h4 className="text-sm font-semibold">Voice recording</h4>
                            {s.voiceJob && (
                              <audio
                                className="my-2 w-full"
                                controls
                                preload="metadata"
                                key={s.voiceJob}
                                src={'/api/v1/comfy/jobs/' + s.voiceJob + '/audio'}
                              />
                            )}
                            <p className="text-xs text-muted">
                              {audio(s)?.status ?? 'No recording'} · {audio(s)?.durationMs ?? '—'} ms /{' '}
                              {s.durationSec * 1000} ms {audio(s)?.error}
                            </p>
                            {speechTakes(c, s)}
                            {s.type !== 'h3' && needsVoice(s) && !s.voiceJob && (
                              <Field label="VoiceStudio script">
                                <Textarea
                                  rows={3}
                                  value={s.script}
                                  disabled={disabled || !!s.voiceRequest}
                                  onChange={(e) =>
                                    shot(c.id, s.id, { script: e.target.value, accepted: false })
                                  }
                                />
                              </Field>
                            )}
                          </section>
                          {s.type === 'h3' && (
                            <section
                              aria-label="H3 audio input"
                              className={storyboardStyles.inspectorCard + ' space-y-3'}
                              data-surface="routing"
                            >
                              <div className="flex items-center justify-between">
                                <h4 className="text-sm font-semibold">H3 audio input</h4>
                                <span className="text-xs text-muted">Max 1 file</span>
                              </div>
                              <fieldset
                                disabled={
                                  disabled ||
                                  s.pending ||
                                  (!backgroundH3 && !!s.job && !terminal(videoJob(s)))
                                }
                                className="space-y-2"
                              >
                                <Field label="Source">
                                  <Select
                                    value={audioRoute(s).source}
                                    onChange={(e) => {
                                      const source = e.target.value as AudioSource;
                                      changeRoute(c.id, s.id, {
                                        audioSource: source,
                                        audioLock: source !== 'native',
                                        ...(source === 'voice' && s.mode === 'vo'
                                          ? { editAudio: 'clip' as const }
                                          : {}),
                                      });
                                    }}
                                  >
                                    <option value="native" disabled>
                                      Legacy native audio (new renders require locked audio)
                                    </option>
                                    <option value="voice">VoiceStudio recording</option>
                                    <option value="library">Media Library / upload</option>
                                  </Select>
                                </Field>
                                {audioRoute(s).source !== 'native' && (
                                  <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-xs text-ok">
                                    Audio {audioRoute(s).lock ? 'locked' : 'not locked'} · new H3 renders
                                    require locked audio
                                  </p>
                                )}
                                {(!audioRoute(s).lock ||
                                  audioRoute(s).source !== audioRoute(lockedH3Shot(s)).source) && (
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      const next = lockedH3Shot(s);
                                      changeRoute(c.id, s.id, {
                                        audioSource: next.audioSource,
                                        audioLock: true,
                                        editAudio: next.editAudio,
                                      });
                                    }}
                                  >
                                    Use locked audio for next render
                                  </Button>
                                )}
                                {needsVoice(s) && !s.voiceJob && (
                                  <Field label="VoiceStudio script">
                                    <Textarea
                                      rows={3}
                                      value={s.script}
                                      disabled={disabled || !!s.voiceRequest}
                                      onChange={(e) =>
                                        shot(c.id, s.id, { script: e.target.value, accepted: false })
                                      }
                                    />
                                  </Field>
                                )}
                                <Field label="Audio purpose">
                                  <Select
                                    value={audioRoute(s).purpose}
                                    onChange={(e) =>
                                      changeRoute(c.id, s.id, {
                                        audioPurpose: e.target.value as AudioPurpose,
                                      })
                                    }
                                  >
                                    <option value="dialogue">On-camera dialogue</option>
                                    <option value="narration">Off-screen narration</option>
                                    <option value="music">Music</option>
                                    <option value="reference">Natural sound / reference</option>
                                  </Select>
                                </Field>
                                {audioRoute(s).source === 'library' && (
                                  <>
                                    <Button size="sm" onClick={() => setPick('shot-audio:' + s.id)}>
                                      Choose audio file
                                    </Button>
                                    {s.audioLibraryId && (
                                      <audio
                                        controls
                                        className="w-full"
                                        src={'/api/v1/files/' + s.audioLibraryId + '/stream'}
                                      />
                                    )}
                                    {pick === 'shot-audio:' + s.id && (
                                      <div className="space-y-2">
                                        <Button size="sm" onClick={() => setPick('')}>
                                          Close picker
                                        </Button>
                                        <ProfileLibraryPicker
                                          kind="AUDIO"
                                          selectedIds={[]}
                                          disabled={false}
                                          onAdded={(id) => {
                                            changeRoute(c.id, s.id, { audioLibraryId: id });
                                            setPick('');
                                          }}
                                        />
                                        <ProfileUpload
                                          brandId={brandId}
                                          kind="AUDIO"
                                          maxFiles={1}
                                          disabled={false}
                                          onBusyChange={setUploading}
                                          onAdded={(id) => {
                                            changeRoute(c.id, s.id, { audioLibraryId: id });
                                            setPick('');
                                          }}
                                          attachmentHint="One audio file used as H3 input."
                                        />
                                      </div>
                                    )}
                                  </>
                                )}
                              </fieldset>
                              <p className="text-xs text-muted">
                                {audioRoute(s).source === 'native'
                                  ? 'H3 generates its own soundtrack.'
                                  : audioRoute(s).lock
                                    ? 'Locked audio conditioning; verify the actual rendered output.'
                                    : 'Unlocked reference; H3 may generate different speech or sounds.'}
                              </p>
                              {s.audioDirty && (
                                <Notice tone="warn">
                                  Audio settings changed.{' '}
                                  {audioDifferences(s).join(' · ') ||
                                    'Inspect audio to recover the original settings.'}{' '}
                                  Existing take and speech are retained.
                                </Notice>
                              )}
                              {restoreRenderedRoute(s) && (
                                <Button
                                  size="sm"
                                  disabled={disabled}
                                  onClick={() => {
                                    const p = restoreRenderedRoute(s);
                                    if (p) {
                                      shot(c.id, s.id, p);
                                      setNote(
                                        s.id +
                                          ' restored verified rendered audio settings. Review existing take.',
                                      );
                                    }
                                  }}
                                >
                                  Revert to rendered audio
                                </Button>
                              )}
                              {routingError(s) && <p className="text-xs text-bad">{routingError(s)}</p>}
                            </section>
                          )}
                        </>
                      }
                      diagnostics={
                        <>
                          {videoJob(s)?.status !== 'SUCCEEDED' && s.type === 'h3' && (
                            <p className="rounded-lg bg-panel2 p-3 text-xs text-muted">
                              Rendered audio checks become available after a successful video render.
                            </p>
                          )}
                          <AudioRoute shot={s} ready={ready(s)} />
                          {s.diagnosticJob === s.job && s.diagnostic?.attachedVoiceJobId && (
                            <div
                              className={storyboardStyles.inspectorCard + ' mt-2'}
                              data-surface="recording"
                            >
                              <b className="text-xs">Recording actually attached to this H3 take</b>
                              <audio
                                controls
                                preload="metadata"
                                className="w-full"
                                src={'/api/v1/comfy/jobs/' + s.diagnostic.attachedVoiceJobId + '/audio'}
                              />
                              {voiceProvenance(s.diagnostic.attachedVoiceJobId)}
                            </div>
                          )}
                          {inspectionResult(c, s)}
                          {(s.job || s.animationJob) && (
                            <details
                              className={storyboardStyles.inspectorCard + ' text-xs'}
                              data-surface="receipt"
                            >
                              <summary className="cursor-pointer font-medium">
                                Worker receipt and technical log
                              </summary>
                              <p className="mt-2 break-all font-mono text-muted">
                                {s.job ?? s.animationJob} · {videoJob(s)?.status ?? 'Status unavailable'}{' '}
                                {videoJob(s)?.error}
                              </p>
                            </details>
                          )}
                        </>
                      }
                      refs={
                        <>
                          {s.type === 'h3' && (
                            <fieldset disabled={visualDisabled} className="min-w-0 space-y-3">
                              <div className="space-y-3">
                                {' '}
                                <Field label="H3 binding (automatic by default)">
                                  <Select
                                    value={defaultBinding(s)}
                                    disabled={
                                      s.pending || (!backgroundH3 && !!s.job && !terminal(videoJob(s)))
                                    }
                                    onChange={(e) =>
                                      shot(c.id, s.id, {
                                        binding:
                                          e.target.value === 'ref'
                                            ? 'ref'
                                            : e.target.value === 'i2v'
                                              ? 'i2v'
                                              : undefined,
                                      })
                                    }
                                  >
                                    <option value="ref">
                                      All model references (start image is guide only)
                                    </option>
                                    <option value="i2v">
                                      One literal start image (other model refs not attached)
                                    </option>
                                  </Select>
                                </Field>
                                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-2">
                                  {s.references.map((r, i) => {
                                    const a = c.assets.find((a) => a.id === r.asset_id);
                                    return (
                                      <div
                                        key={i}
                                        className={storyboardStyles.inspectorCard + ' space-y-2'}
                                        data-surface="reference"
                                      >
                                        <p className="break-words text-xs">
                                          {r.order} · {r.asset_id} · {r.role} · {r.target}
                                        </p>
                                        {a?.fileId && (
                                          <LibraryImage fileId={a.fileId} className="h-20 w-full" contain />
                                        )}
                                        <p className="text-xs">{a?.fileId ? 'Ready' : 'Missing'}</p>
                                        {!s.pending &&
                                          (backgroundH3 || !s.job || terminal(videoJob(s))) &&
                                          r.target !== 'start_frame' && (
                                            <div className="space-y-1">
                                              <Select
                                                value={r.target}
                                                onChange={(e) =>
                                                  shot(c.id, s.id, {
                                                    references: s.references.map((x, j) =>
                                                      j === i ? { ...x, target: e.target.value } : x,
                                                    ),
                                                  })
                                                }
                                              >
                                                <option value="model_reference">Model reference</option>
                                                <option value="image_generation_only">
                                                  Image generation only
                                                </option>
                                                <option value="qa_only">QA only</option>
                                                <option value="edit_source">Edit source</option>
                                              </Select>
                                              <Input
                                                value={r.role}
                                                onChange={(e) =>
                                                  shot(c.id, s.id, {
                                                    references: s.references.map((x, j) =>
                                                      j === i ? { ...x, role: e.target.value } : x,
                                                    ),
                                                  })
                                                }
                                              />
                                              <div className="flex gap-1">
                                                <Button
                                                  size="sm"
                                                  disabled={i <= 1}
                                                  onClick={() => {
                                                    const refs = [...s.references];
                                                    [refs[i - 1], refs[i]] = [refs[i]!, refs[i - 1]!];
                                                    shot(c.id, s.id, {
                                                      references: refs.map((x, j) => ({
                                                        ...x,
                                                        order: j + 1,
                                                      })),
                                                    });
                                                  }}
                                                >
                                                  Up
                                                </Button>
                                                <Button
                                                  size="sm"
                                                  onClick={() =>
                                                    shot(c.id, s.id, {
                                                      references: s.references
                                                        .filter((_, j) => j !== i)
                                                        .map((x, j) => ({ ...x, order: j + 1 })),
                                                    })
                                                  }
                                                >
                                                  Remove
                                                </Button>
                                              </div>
                                            </div>
                                          )}
                                      </div>
                                    );
                                  })}
                                </div>
                                {!s.pending && (backgroundH3 || !s.job || terminal(videoJob(s))) && (
                                  <div className="flex flex-wrap gap-2">
                                    <Select
                                      className="min-w-0 flex-1"
                                      value={refChoice}
                                      onChange={(e) => setRefChoice(e.target.value)}
                                    >
                                      <option value="">Select another registered asset</option>
                                      {c.assets
                                        .filter((a) => !s.references.some((r) => r.asset_id === a.id))
                                        .map((a) => (
                                          <option key={a.id} value={a.id}>
                                            {filename(a.path)}
                                          </option>
                                        ))}
                                    </Select>
                                    <Button
                                      disabled={
                                        !refChoice ||
                                        !c.assets.some((a) => a.id === refChoice) ||
                                        s.references.some((r) => r.asset_id === refChoice)
                                      }
                                      onClick={() => {
                                        shot(c.id, s.id, {
                                          references: [
                                            ...s.references,
                                            {
                                              asset_id: refChoice,
                                              role: 'additional reference',
                                              target: 'model_reference',
                                              order: s.references.length + 1,
                                            },
                                          ],
                                        });
                                        setRefChoice('');
                                      }}
                                    >
                                      Add reference
                                    </Button>
                                  </div>
                                )}
                                <div className={storyboardStyles.inspectorCard} data-surface="prompt">
                                  <Field label="H3 prompt">
                                    <Textarea
                                      rows={7}
                                      value={s.prompt}
                                      disabled={
                                        s.pending || (!backgroundH3 && !!s.job && !terminal(videoJob(s)))
                                      }
                                      onChange={(e) => shot(c.id, s.id, { prompt: e.target.value })}
                                    />
                                  </Field>
                                </div>
                              </div>
                            </fieldset>
                          )}
                          {s.type === 'photo' && (
                            <>
                              <Button
                                size="sm"
                                disabled={disabled || !s.photo}
                                onClick={() => {
                                  const promoted = promotePhotoAnimations(c),
                                    converted = promoted.shots.find((x) => x.id === s.id);
                                  if (converted?.type === 'remotion') {
                                    patch(c.id, {
                                      shots: promoted.shots,
                                      animationPlan: promoted.animationPlan,
                                    });
                                    return;
                                  }
                                  const config = structuredClone(animationPresets[0]!.config);
                                  const assets = [s.photo!];
                                  const animation = animationClipSchema.parse({
                                    id: crypto.randomUUID(),
                                    startFrame: Math.round(s.startSec * 30),
                                    endFrame: Math.round(s.endSec * 30),
                                    mode: 'replace',
                                    config,
                                    assets,
                                  });
                                  if (
                                    c.animationPlan?.some(
                                      (a) =>
                                        a.startFrame < animation.endFrame &&
                                        a.endFrame > animation.startFrame,
                                    )
                                  ) {
                                    setError(
                                      'An existing research animation overlaps this shot. Resolve the plan in Final Edit first.',
                                    );
                                    return;
                                  }
                                  shot(c.id, s.id, { type: 'remotion', animation, accepted: false });
                                }}
                              >
                                Animate this product photo
                              </Button>
                              <p className="mt-2 text-xs text-muted">
                                Original photo insert · {s.effect}. Narration is added in Final edit.
                              </p>
                              {needsVoice(s) && !s.voiceJob && (
                                <Field label="VoiceStudio script">
                                  <Textarea
                                    rows={3}
                                    value={s.script}
                                    disabled={disabled || !!s.voiceRequest}
                                    onChange={(e) => shot(c.id, s.id, { script: e.target.value })}
                                  />
                                </Field>
                              )}
                            </>
                          )}
                          {s.type === 'remotion' && (
                            <p className="rounded-lg bg-panel2 p-3 text-sm text-muted">
                              Use the scene animation editor below to change layers, images and animation
                              settings.
                            </p>
                          )}
                        </>
                      }
                    />
                  </div>
                </div>
                {s.type === 'remotion' && s.animation && (
                  <SceneAnimationEditor
                    key={c.id + ':' + s.id}
                    campaign={c}
                    shot={s}
                    brandId={brandId}
                    disabled={disabled}
                    onBusyChange={setUploading}
                    onAddAsset={(fileId, name, kind) => addAnimationAsset(c.id, fileId, name, kind)}
                    onSave={(animation) => shot(c.id, s.id, { animation, accepted: false })}
                    canRegenerate={
                      !blockers.length &&
                      !selectedProduction &&
                      !['QUEUED', 'RUNNING'].includes(videoJob(s)?.status ?? '')
                    }
                    onSaveAndRender={(animation) => {
                      shot(c.id, s.id, { animation, accepted: false });
                      requestShot(c.id, s.id);
                    }}
                  />
                )}
                <Timeline
                  campaign={c}
                  selected={s.id}
                  onSelect={setShotId}
                  statusFor={(x) => storyboardStatus(c, x)}
                />
              </>
            )}
            {tab === 'Assets' && (
              <div className={assetStyles.registry + ' space-y-4'} data-testid="ugc-assets-registry">
                <Card data-ugc-surface="rail">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-lg font-semibold">Asset Registry</h3>
                      <p className="mt-1 text-sm text-muted">
                        {readyAssets}/{c.assets.length} images linked · {c.assets.length - readyAssets}{' '}
                        missing. Uploaded images are ready immediately.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={disabled}
                        onClick={() => setAssetUploadOpen((v) => !v)}
                        aria-expanded={assetUploadOpen}
                      >
                        <Upload size={14} aria-hidden="true" />{' '}
                        {assetUploadOpen ? 'Close uploads' : 'Upload assets'}
                      </Button>
                      {(() => {
                        const targets = c.assets.filter(
                          (a) =>
                            !a.fileId &&
                            (['generate', 'cutout', 'composite'].includes(a.imagePlan?.action ?? '') ||
                              (a.kind === 'original_product_photo' &&
                                a.imagePlan?.action === 'original' &&
                                a.imagePlan.sources.length > 0)),
                        );
                        const missing = targets.filter(
                          (a) =>
                            !assetBoard.data?.jobs.some(
                              (j) => j.campaignId === c.id && j.assetId === a.id && activeAssetJob(j),
                            ),
                        );
                        const blocked =
                          targets.length > 20 ||
                          targets.some(
                            (a) =>
                              campaignAssetUsage(c).locked.has(a.id) ||
                              (a.imagePlan?.action === 'generate' && !a.imagePlan.prompt.trim()),
                          );
                        return (
                          <div className="min-w-0">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={disabled || !missing.length || blocked || !!assetBoard.error}
                              onClick={() => void queueAsset(c.id)}
                            >
                              <WandSparkles size={14} aria-hidden="true" /> Generate missing ({missing.length}
                              )
                            </Button>
                            {blocked && (
                              <p className="mt-1 max-w-xs text-xs text-warn">
                                Batch unavailable: resolve missing prompts, uncertain submissions or the
                                20-image batch limit. Individual generation is available.
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="mt-3 space-y-2">
                    {assetBoard.data && (
                      <p className="text-xs text-muted">
                        {Math.max(0, assetBoard.data.headroom.images)} image tasks ·{' '}
                        {Math.max(0, assetBoard.data.headroom.tasks)} total tasks available today ·{' '}
                        {
                          assetBoard.data.jobs.filter((j) => j.campaignId === c.id && activeAssetJob(j))
                            .length
                        }{' '}
                        active requests
                      </p>
                    )}
                    {assetBoard.error && (
                      <Notice tone="bad">Image queue unavailable: {assetBoard.error.message}</Notice>
                    )}
                    {assetUploadOpen && (
                      <ProfileUpload
                        brandId={brandId}
                        kind="IMAGE"
                        disabled={disabled || !!assetBoard.error}
                        onBusyChange={setUploading}
                        onAdded={() => {}}
                        onUploaded={(id, name) => {
                          const matches = get(c.id).assets.filter(
                            (a) => !a.fileId && filename(a.path).toLowerCase() === name.toLowerCase(),
                          );
                          if (
                            matches.length === 1 &&
                            !campaignAssetUsage(get(c.id)).locked.has(matches[0]!.id) &&
                            !assetBoard.data?.jobs.some(
                              (j) =>
                                j.campaignId === c.id && j.assetId === matches[0]!.id && activeAssetJob(j),
                            )
                          )
                            asset(c.id, matches[0]!.id, id);
                          else addAnimationAsset(c.id, id, name, 'animation_detail');
                        }}
                        attachmentHint="Unmatched images are registered as additional animation assets. Ready to use immediately."
                      />
                    )}

                    <details className="rounded-lg border border-border p-3" data-ugc-surface="controls">
                      <summary className="cursor-pointer text-xs font-medium">
                        <FolderOpen size={14} className="mr-1 inline" aria-hidden="true" /> Asset tools ·
                        recover prompts, match filenames, add slots
                      </summary>
                      <div className="mt-3 space-y-3">
                        <Button
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            void run('Recovering image prompts', async () => {
                              const recovered = hydrateImagePlans(get(c.id));
                              patch(c.id, { assets: recovered.assets });
                              setNote(
                                'Recovered saved image prompts and dependencies without changing linked assets.',
                              );
                            })
                          }
                        >
                          Recover prompts from imported JSON
                        </Button>
                        <ExistingMatches
                          campaign={c}
                          disabled={disabled}
                          activeIds={
                            assetBoard.data?.jobs
                              .filter((j) => j.campaignId === c.id && activeAssetJob(j))
                              .map((j) => j.assetId) ?? []
                          }
                          onMatch={(a, id) => asset(c.id, a, id)}
                        />
                        {c.assets.length < 200 && (
                          <div className="flex flex-wrap gap-2">
                            <Input
                              className="min-w-0 flex-1"
                              value={newAsset}
                              placeholder="Additional reference filename"
                              onChange={(e) => setNewAsset(e.target.value)}
                            />
                            <Button
                              disabled={disabled || !newAsset.trim()}
                              onClick={() => {
                                const name = filename(newAsset.trim());
                                if (
                                  c.assets.some((a) => filename(a.path).toLowerCase() === name.toLowerCase())
                                ) {
                                  setError('Asset filename already exists.');
                                  return;
                                }
                                const id = crypto.randomUUID();
                                patch(c.id, {
                                  assets: [...c.assets, { id, kind: 'generated_scene', path: name }],
                                });
                                setNewAsset('');
                                setPick(id);
                              }}
                            >
                              Add asset
                            </Button>
                          </div>
                        )}
                      </div>
                    </details>
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
                      data-ugc-surface="paper"
                    >
                      <div className="flex flex-wrap items-center gap-1" aria-label="Filter assets">
                        {['All', 'Creator', 'Product', 'Shot frames', 'Needs attention'].map((f) => {
                          const match = (a: Campaign['assets'][number]) =>
                            f === 'All' ||
                            (f === 'Needs attention'
                              ? assetStatus(
                                  a.fileId,
                                  assetBoard.data?.jobs.filter(
                                    (j) => j.campaignId === c.id && j.assetId === a.id,
                                  ) ?? [],
                                ).tone !== 'success'
                              : f === 'Creator'
                                ? a.kind === 'creator_reference'
                                : f === 'Product'
                                  ? a.kind.includes('product')
                                  : a.kind !== 'creator_reference' && !a.kind.includes('product'));
                          return (
                            <Button
                              key={f}
                              size="sm"
                              variant={assetFilter === f ? 'primary' : 'ghost'}
                              aria-pressed={assetFilter === f}
                              className="rounded-full"
                              onClick={() => setAssetFilter(f)}
                            >
                              {f} ({c.assets.filter(match).length})
                            </Button>
                          );
                        })}
                      </div>

                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled || c.assets.length >= 200}
                        onClick={() => setAnimationLibraryOpen(true)}
                      >
                        <Plus size={14} aria-hidden="true" /> Add animation images from Library
                      </Button>
                    </div>
                  </div>
                </Card>
                <div className={assetStyles.grid} aria-label="Asset cards">
                  {c.assets
                    .filter(
                      (a) =>
                        assetFilter === 'All' ||
                        (assetFilter === 'Needs attention'
                          ? assetStatus(
                              a.fileId,
                              assetBoard.data?.jobs.filter(
                                (j) => j.campaignId === c.id && j.assetId === a.id,
                              ) ?? [],
                            ).tone !== 'success'
                          : assetFilter === 'Creator'
                            ? a.kind === 'creator_reference'
                            : assetFilter === 'Product'
                              ? a.kind.includes('product')
                              : a.kind !== 'creator_reference' && !a.kind.includes('product')),
                    )
                    .map((a) => {
                      const id =
                        a.fileId ||
                        (a.kind === 'creator_reference' ? profile.data?.referenceFileIds?.[0] : undefined);
                      const jobs =
                        assetBoard.data?.jobs.filter((j) => j.campaignId === c.id && j.assetId === a.id) ??
                        [];
                      const status = assetStatus(id, jobs);
                      const activeJob = jobs.find(activeAssetJob);
                      return (
                        <article
                          key={a.id}
                          className={assetStyles.card}
                          data-testid={'ugc-asset-' + a.id}
                          data-ugc-interactive
                          data-ugc-surface={
                            a.kind === 'creator_reference'
                              ? 'paper'
                              : a.kind.includes('product')
                                ? 'subtle'
                                : 'rail'
                          }
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <h3 className="break-all text-sm font-semibold">{a.id}</h3>
                              <p className="text-xs text-muted">{a.kind.replaceAll('_', ' ')}</p>
                              <p className="break-all font-mono text-[11px] text-muted">{filename(a.path)}</p>
                            </div>
                            <StatusPill status={status} />
                          </div>
                          {id ? (
                            <div
                              className={
                                assetStyles.media +
                                (a.imagePlan?.action === 'cutout' ? ' ' + assetStyles.alpha : '')
                              }
                            >
                              <button
                                type="button"
                                className="h-full w-full"
                                onClick={() => setExpandedAsset(id)}
                                aria-label={'Preview ' + a.id}
                              >
                                <LibraryImage fileId={id} className="h-full w-full" contain />
                              </button>
                            </div>
                          ) : (
                            <div
                              className={
                                assetStyles.media +
                                ' flex flex-col items-center justify-center gap-2 p-4 text-center text-muted'
                              }
                            >
                              <ImageIcon size={30} aria-hidden="true" />
                              <b className="text-sm">Missing image</b>
                              <span className="text-xs">
                                {a.kind === 'original_product_photo'
                                  ? 'Upload the genuine product photo.'
                                  : a.kind === 'creator_reference'
                                    ? 'Choose the canonical creator image.'
                                    : 'Generate or upload this image.'}
                              </span>
                            </div>
                          )}
                          {isAnimationAsset(a) && !campaignAssetUsage(c).used.has(a.id) && (
                            <Button
                              size="sm"
                              disabled={
                                disabled ||
                                !!activeJob ||
                                campaignAssetUsage(c).used.has(a.id) ||
                                campaignAssetUsage(c).locked.has(a.id)
                              }
                              onClick={() => {
                                const latest = get(c.id);
                                if (
                                  campaignAssetUsage(latest).used.has(a.id) ||
                                  campaignAssetUsage(latest).locked.has(a.id)
                                )
                                  return;
                                if (
                                  window.confirm(
                                    'Remove this unused asset from the campaign? The Library file will remain.',
                                  )
                                )
                                  patch(c.id, { assets: latest.assets.filter((x) => x.id !== a.id) });
                              }}
                            >
                              Remove unused animation asset
                            </Button>
                          )}
                          {isAnimationAsset(a) && campaignAssetUsage(c).used.has(a.id) && (
                            <p className="text-xs text-muted">
                              Used by{' '}
                              {c.shots
                                .filter(
                                  (s) =>
                                    s.animation?.assets.includes(a.id) ||
                                    s.photo === a.id ||
                                    s.references.some((r) => r.asset_id === a.id),
                                )
                                .map((s) => s.id)
                                .join(', ') || 'saved edit or image dependency'}{' '}
                              · cannot remove while referenced.
                            </p>
                          )}
                          {campaignAssetUsage(c).locked.has(a.id) && (
                            <p className="text-xs text-muted">
                              Temporarily locked by uncertain shot submission
                            </p>
                          )}
                          <AssetCardControls
                            key={a.id + ':' + (a.fileId ?? 'missing')}
                            asset={a}
                            campaign={c}
                            brandId={brandId}
                            jobs={jobs}
                            disabled={disabled}
                            onPatch={(p) => patchAsset(c.id, a.id, p)}
                            onReplace={(fileId) => asset(c.id, a.id, fileId)}
                            onUploadBusy={setUploading}
                            onGenerate={(correction) => void queueAsset(c.id, a.id, correction)}
                            onControl={(jobId, action) => void controlAsset(jobId, action)}
                            onPreview={setExpandedAsset}
                            displayedFileId={id}
                            onLibrary={() => setPick(a.id)}
                          />
                        </article>
                      );
                    })}
                </div>

                {pick && c.assets.some((a) => a.id === pick) && (
                  <Dialog open wide onClose={() => setPick('')} title={'Choose image · ' + pick}>
                    <ProfileLibraryPicker
                      kind="IMAGE"
                      selectedIds={[]}
                      disabled={
                        disabled ||
                        campaignAssetUsage(c).locked.has(pick) ||
                        !!assetBoard.data?.jobs.some(
                          (j) => j.campaignId === c.id && j.assetId === pick && activeAssetJob(j),
                        )
                      }
                      onAdded={(id) => {
                        asset(c.id, pick, id);
                        setPick('');
                      }}
                    />
                  </Dialog>
                )}

                {animationLibraryOpen && (
                  <Dialog
                    open
                    wide
                    title="Add animation images from Library"
                    onClose={() => setAnimationLibraryOpen(false)}
                  >
                    <ProfileLibraryPicker
                      kind="IMAGE"
                      selectedIds={c.assets.map((a) => a.fileId).filter((v): v is string => !!v)}
                      disabled={disabled || c.assets.length >= 200}
                      onAdded={(id, name) => addAnimationAsset(c.id, id, name, 'animation_detail')}
                    />
                  </Dialog>
                )}
              </div>
            )}
            {tab === 'Audio' && (
              <div className={audioStyles.shell} data-testid="ugc-audio-studio" data-ugc-audio-scope>
                <div className={audioStyles.grid}>
                  <aside aria-label="VoiceStudio identity and consistency" className="min-w-0 space-y-4">
                    <section className={audioStyles.panel + ' space-y-3'} data-ugc-surface="rail">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">VoiceStudio identity</h3>
                        <StatusPill
                          status={{
                            label:
                              voice(c).w?.available && voice(c).v
                                ? 'Available'
                                : voices.error
                                  ? 'Connection error'
                                  : !voices.data
                                    ? 'Loading'
                                    : 'Unavailable',
                            tone: voice(c).w?.available && voice(c).v ? 'success' : 'warning',
                          }}
                        />
                      </div>
                      {voicePicker(c)}
                      {voices.error && (
                        <Notice tone="bad">Voice workers unavailable: {voices.error.message}</Notice>
                      )}
                      <p className="text-xs text-muted">
                        Changing the default affects new recordings only. Existing takes stay unchanged.
                      </p>
                    </section>
                    {voiceConsistency(c)}
                  </aside>
                  <section aria-label="VoiceStudio recordings" className="min-w-0 space-y-3">
                    <div className="rounded-xl border p-3 space-y-2" data-ugc-surface="rail">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-lg font-semibold">
                            VoiceStudio recordings ({c.shots.length} shots)
                          </h3>
                          <p className="mt-1 text-xs text-muted">
                            {audioReady}/{c.shots.filter(needsVoice).length} required recordings ready
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={
                            disabled ||
                            !c.shots.some((x) => needsVoice(x) && !x.voiceJob && x.script.trim()) ||
                            c.shots
                              .filter(needsVoice)
                              .some(
                                (x) =>
                                  (x.voiceJob && !ready(x)) ||
                                  !x.script.trim() ||
                                  (!x.voiceJob && (!voice(c, x).w?.available || !voice(c, x).v)) ||
                                  !!(x.speechCandidate && !x.speechCandidate.jobId) ||
                                  !!(x.voiceRequest && !x.voiceJob && !x.voiceAdmission),
                              )
                          }
                          onClick={() => void run('Generating missing speech', () => generateAudio(c.id))}
                        >
                          <RefreshCw size={14} aria-hidden="true" /> Generate missing audio
                        </Button>
                      </div>
                      <p className="text-xs text-muted">
                        Generate missing speech without replacing existing recordings. Use Regenerate on a
                        shot to compare a new take.
                      </p>
                      {speech.error && (
                        <Notice tone="bad">Recording status unavailable: {speech.error.message}</Notice>
                      )}
                      <div className="flex flex-wrap gap-1" aria-label="Filter recordings">
                        {(['All', 'Needs attention'] as const).map((f) => (
                          <Button
                            key={f}
                            size="sm"
                            variant={audioFilter === f ? 'primary' : 'ghost'}
                            aria-pressed={audioFilter === f}
                            onClick={() => setAudioFilter(f)}
                          >
                            {f} (
                            {f === 'All'
                              ? c.shots.length
                              : c.shots.filter(
                                  (x) =>
                                    (needsVoice(x) && !ready(x)) || !!x.speechCandidate || !!x.audioDirty,
                                ).length}
                            )
                          </Button>
                        ))}
                      </div>
                    </div>
                    {c.shots
                      .filter(
                        (x) =>
                          audioFilter === 'All' ||
                          (needsVoice(x) && !ready(x)) ||
                          !!x.speechCandidate ||
                          !!x.audioDirty,
                      )
                      .map((x) => {
                        const j = audio(x),
                          status = recordingStatus(x, j),
                          route = audioRoute(x);
                        return (
                          <article
                            key={x.id}
                            className={audioStyles.panel + ' space-y-3'}
                            data-ugc-surface="paper"
                            data-testid={'audio-shot-' + x.id}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <b className="text-sm">{x.id}</b>
                                <span className="rounded bg-panel2 px-2 py-1 text-xs text-muted">
                                  {x.mode === 'dialogue'
                                    ? 'Dialogue'
                                    : x.mode === 'vo'
                                      ? 'Voiceover'
                                      : 'Natural audio'}{' '}
                                  · {x.durationSec}s
                                </span>
                                <StatusPill status={status} />
                              </div>
                              {(needsVoice(x) || !!x.voiceJob || !!x.script.trim()) && retakeButton(c, x)}
                            </div>
                            <p
                              data-ugc-surface="script"
                              className="rounded-lg border p-3 whitespace-pre-wrap break-words text-sm leading-relaxed"
                            >
                              {x.script || 'No spoken line.'}
                            </p>
                            {!x.voiceJob && !x.voiceRequest && needsVoice(x) && (
                              <details className={audioStyles.metadata} data-ugc-surface="controls">
                                <summary className="cursor-pointer text-xs font-medium">Edit script</summary>
                                <Textarea
                                  aria-label={'Script for ' + x.id}
                                  className="mt-2"
                                  rows={3}
                                  value={x.script}
                                  disabled={disabled || !!x.speechCandidate}
                                  onChange={(e) =>
                                    shot(c.id, x.id, { script: e.target.value, accepted: false })
                                  }
                                />
                              </details>
                            )}
                            {j?.status === 'SUCCEEDED' && x.voiceJob && (
                              <RecordingPlayer
                                key={x.voiceJob}
                                jobId={x.voiceJob}
                                label={x.id + ' recording'}
                                durationMs={j.durationMs}
                              />
                            )}
                            {status.tone === 'error' || status.tone === 'warning' ? (
                              <div
                                role="status"
                                className={audioStyles.message + ' space-y-1 text-xs'}
                                data-tone={status.tone}
                              >
                                {status.label === 'Too long' ? (
                                  <p>
                                    Recording is {(j!.durationMs! / 1000).toFixed(2)}s; shot allows{' '}
                                    {x.durationSec}s. Generate a shorter take before rendering.
                                  </p>
                                ) : status.label === 'Duration unverified' ? (
                                  <p>
                                    Duration is missing or invalid. Generate a new take or check the saved
                                    recording.
                                  </p>
                                ) : status.label === 'Recording failed' ? (
                                  <p>
                                    {j?.error || 'VoiceStudio did not complete the recording.'} Regenerate
                                    this shot when the worker is available.
                                  </p>
                                ) : status.label === 'Submission uncertain' ? (
                                  <p>
                                    Resolve the original submission before generating again to avoid duplicate
                                    jobs.
                                  </p>
                                ) : status.label === 'Script missing' ? (
                                  <p>Enter a spoken line in Edit script.</p>
                                ) : status.label === 'Status unavailable' ? (
                                  <p>
                                    A recording is linked, but its job status has not been retrieved. Check
                                    the worker or refresh.
                                  </p>
                                ) : status.label === 'Cancelled' ? (
                                  <p>This recording was cancelled. Generate another take.</p>
                                ) : (
                                  <p>No recording yet. Generate this shot or use Generate missing audio.</p>
                                )}
                              </div>
                            ) : null}
                            {x.audioDirty && (
                              <Notice tone="warn">
                                Selected audio changed. Regenerate the affected H3 shot to use this recording.
                              </Notice>
                            )}
                            {!needsVoice(x) && !x.voiceJob && (
                              <p className="text-xs text-muted">
                                No VoiceStudio recording is required for the current audio route (
                                {route.source === 'library'
                                  ? 'Library audio'
                                  : route.edit === 'mute'
                                    ? 'Muted'
                                    : 'Natural audio'}
                                ).
                              </p>
                            )}
                            {speechTakes(c, x, true)}
                            {x.voiceJob && j?.status === 'SUCCEEDED' && (
                              <p className="text-xs text-muted">
                                Recording duration:{' '}
                                {typeof j.durationMs === 'number'
                                  ? (j.durationMs / 1000).toFixed(2) + 's'
                                  : 'Unknown'}{' '}
                                / {x.durationSec}s
                              </p>
                            )}
                          </article>
                        );
                      })}
                    {audioFilter === 'Needs attention' &&
                      !c.shots.some(
                        (x) => (needsVoice(x) && !ready(x)) || !!x.speechCandidate || !!x.audioDirty,
                      ) && (
                        <div className={audioStyles.panel + ' text-sm text-muted'}>
                          No recordings need attention.
                        </div>
                      )}
                  </section>
                </div>
                {audioCompare &&
                  c.shots.some((x) => x.id === audioCompare) &&
                  (() => {
                    const x = c.shots.find((s) => s.id === audioCompare)!;
                    const rendered =
                      videoJob(x)?.status === 'SUCCEEDED'
                        ? ((x.diagnosticJob === x.job ? x.diagnostic?.attachedVoiceJobId : undefined) ??
                          x.audioReceipt?.voiceJob)
                        : undefined;
                    const takes = [
                      ...new Set(
                        [
                          x.voiceJob,
                          rendered,
                          x.speechCandidate?.jobId,
                          ...(x.previousVoiceJobs ?? []),
                        ].filter((id): id is string => !!id),
                      ),
                    ];
                    return (
                      <Dialog
                        open
                        wide
                        title={'Compare recordings · ' + x.id}
                        onClose={() => setAudioCompare('')}
                      >
                        <div className="space-y-3" data-ugc-audio-scope>
                          <p className="text-sm text-muted">
                            Listen to the actual recordings. Selecting a different take preserves the previous
                            one.
                          </p>
                          {takes.map((id) => {
                            const j = voiceJobById(id);
                            return (
                              <div key={id} className={audioStyles.panel + ' space-y-2'}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <b className="text-sm">
                                    {id === x.voiceJob
                                      ? 'Current recording'
                                      : id === rendered
                                        ? 'Used by rendered video'
                                        : id === x.speechCandidate?.jobId
                                          ? 'New take'
                                          : 'Previous take'}
                                  </b>
                                  <span className="text-xs text-muted">
                                    {j?.status ?? 'Status unavailable'}
                                  </span>
                                </div>
                                {voiceProvenance(id)}
                                {j?.status === 'SUCCEEDED' && (
                                  <RecordingPlayer
                                    jobId={id}
                                    label={id === x.voiceJob ? 'current take' : id.slice(0, 8) + ' take'}
                                    durationMs={j.durationMs}
                                  />
                                )}
                                {id !== x.voiceJob &&
                                  (x.previousVoiceJobs?.includes(id) || x.speechCandidate?.jobId === id) && (
                                    <Button
                                      size="sm"
                                      disabled={disabled || speechBlocked(x) || !speechFits(j, x.durationSec)}
                                      onClick={() => {
                                        chooseSpeechTake(c.id, x.id, id);
                                        setAudioCompare('');
                                      }}
                                    >
                                      Use this take
                                    </Button>
                                  )}
                              </div>
                            );
                          })}
                          {videoJob(x)?.status === 'SUCCEEDED' && x.type === 'h3' && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setAudioCompare('');
                                setShotId(x.id);
                                setTab('Storyboard');
                              }}
                            >
                              Open rendered shot
                            </Button>
                          )}
                        </div>
                      </Dialog>
                    );
                  })()}
              </div>
            )}
            {tab === 'Queue' && (
              <div
                data-testid="ugc-render-queue"
                className={queueStyles.shell + ' space-y-4'}
                data-ugc-audio-scope
              >
                {c.shots
                  .filter((x) => x.type === 'remotion')
                  .map((x) => {
                    const j = videoJob(x),
                      status = renderQueueStatus(c, x),
                      narration = audioRoute(x).edit === 'narration',
                      v = audio(x),
                      active = ['QUEUED', 'RUNNING'].includes(j?.status ?? '');
                    return (
                      <article
                        key={x.id}
                        data-testid={'queue-shot-' + x.id}
                        className={queueStyles.card}
                        data-ugc-surface="rail"
                        data-tone={status.tone}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold">{x.id} · Remotion animation scene</h3>
                              <StatusPill status={status} />
                            </div>
                            <p className="break-words text-xs text-muted">
                              {x.animation?.config.name} · {x.durationSec}s · {x.startSec}–{x.endSec}s
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() => {
                                setShotId(x.id);
                                setTab('Storyboard');
                              }}
                            >
                              Open animation scene
                            </Button>
                            {active ? (
                              <Button
                                size="sm"
                                disabled={running || disabled}
                                onClick={() =>
                                  void run('Stopping animation', async () => {
                                    await post(
                                      '/comfy/animations/' + brandId + '/jobs/' + x.animationJob + '/stop',
                                    );
                                    setNote('Animation cancellation requested.');
                                  })
                                }
                              >
                                Stop animation
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={disabled || !!blockers.length || !!productionState(c, x)}
                                onClick={() => requestShot(c.id, x.id)}
                              >
                                {productionState(c, x)?.status.label ??
                                  (status.tone === 'error'
                                    ? 'Retry ' + x.id
                                    : status.tone === 'success'
                                      ? 'Regenerate animation'
                                      : 'Render animation')}
                              </Button>
                            )}
                          </div>
                        </div>
                        {status.tone === 'error' && (
                          <div role="alert" className={queueStyles.failure + ' text-sm'}>
                            <b>{storyboardFailure(j?.error).title}</b>
                            <p className="mt-1">{storyboardFailure(j?.error).message}</p>
                            <details className="mt-2">
                              <summary className="cursor-pointer text-xs">Technical details</summary>
                              <p className="break-all text-xs">{j?.error}</p>
                            </details>
                          </div>
                        )}
                        {active && (
                          <p className="text-xs text-muted">
                            {animationJob(x)?.detail ?? 'Animation worker is processing the scene.'}
                          </p>
                        )}
                        <div className={queueStyles.audio}>
                          <div className="min-w-0 space-y-2 rounded-lg border p-3" data-ugc-surface="paper">
                            <div className="flex flex-wrap items-center gap-2">
                              <b className="text-sm">Scene audio</b>
                              <StatusPill
                                status={
                                  narration
                                    ? recordingStatus(x, v)
                                    : { label: 'No narration', tone: 'neutral' }
                                }
                              />
                            </div>
                            <Field label="Audio in final video">
                              <Select
                                disabled={
                                  disabled ||
                                  speechBlocked(x) ||
                                  !!(x.speechCandidate && !x.speechCandidate.jobId)
                                }
                                value={narration ? 'narration' : 'mute'}
                                onChange={(e) =>
                                  shot(c.id, x.id, {
                                    mode: e.target.value === 'narration' ? 'vo' : 'nat',
                                    editAudio: e.target.value as EditAudio,
                                    audioPurpose: e.target.value === 'narration' ? 'narration' : 'reference',
                                    accepted: false,
                                  })
                                }
                              >
                                <option value="narration">Campaign voice narration</option>
                                <option value="mute">No narration (campaign soundtrack continues)</option>
                              </Select>
                            </Field>
                            {narration ? (
                              <>
                                <Field label="Narration script">
                                  <Textarea
                                    aria-label={'Narration script for ' + x.id}
                                    rows={3}
                                    value={x.script}
                                    disabled={
                                      disabled || !!x.voiceJob || !!x.voiceRequest || !!x.speechCandidate
                                    }
                                    onChange={(e) =>
                                      shot(c.id, x.id, { script: e.target.value, accepted: false })
                                    }
                                  />
                                </Field>
                                {!x.script.trim() && (
                                  <p className="text-xs text-warn">
                                    Add a short line that connects the previous and next shots.
                                  </p>
                                )}
                                {v?.status === 'SUCCEEDED' && x.voiceJob && (
                                  <RecordingPlayer
                                    key={x.voiceJob}
                                    jobId={x.voiceJob}
                                    label={x.id + ' narration'}
                                    durationMs={v.durationMs}
                                  />
                                )}
                                {v?.status === 'FAILED' && (
                                  <p role="alert" className="break-words text-xs text-bad">
                                    {v.error ?? 'Narration generation failed.'}
                                  </p>
                                )}
                                {v?.status === 'SUCCEEDED' && !ready(x) && (
                                  <p className="text-xs text-warn">
                                    Narration is too long or duration is unverified. Generate another take.
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-2">
                                  {retakeButton(c, x)}
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      setShotId(x.id);
                                      setTab('Audio');
                                    }}
                                  >
                                    Open Audio &amp; Voice
                                  </Button>
                                </div>
                                {speechTakes(c, x, true)}
                                <fieldset disabled={disabled}>
                                  <Gain
                                    label="Narration volume"
                                    value={x.narrationGain ?? 1}
                                    onChange={(value) => shot(c.id, x.id, { narrationGain: value })}
                                  />
                                </fieldset>
                                <p className="text-xs text-muted">
                                  Narration is mixed at this scene’s exact position during final assembly. The
                                  existing animation does not need to be regenerated for an audio-only change.
                                </p>
                              </>
                            ) : (
                              <p className="text-xs text-muted">
                                No spoken line. Add narration for a natural transition, or use campaign music
                                and ambience.
                              </p>
                            )}
                          </div>
                          <div
                            className="min-w-0 space-y-2 rounded-lg border p-3"
                            data-ugc-surface="controls"
                          >
                            <b className="text-sm">Continuity</b>
                            <div className={queueStyles.details + ' space-y-2 text-xs'}>
                              {(() => {
                                const i = c.shots.findIndex((s) => s.id === x.id);
                                return (
                                  <>
                                    {c.shots[i - 1] && (
                                      <p className="break-words">
                                        <b>Previous · {c.shots[i - 1]!.id}</b>
                                        <br />
                                        {c.shots[i - 1]!.script || 'No spoken line'}
                                      </p>
                                    )}
                                    {c.shots[i + 1] && (
                                      <p className="break-words">
                                        <b>Next · {c.shots[i + 1]!.id}</b>
                                        <br />
                                        {c.shots[i + 1]!.script || 'No spoken line'}
                                      </p>
                                    )}
                                  </>
                                );
                              })()}
                              <p className="text-muted">
                                Campaign music: {c.music ? 'Selected' : 'Not selected'} · Ambience:{' '}
                                {c.roomtone ? 'Selected' : 'Not selected'}
                              </p>
                              <Button
                                size="sm"
                                onClick={() => {
                                  setShotId(x.id);
                                  setInspectorTab('Audio Mixer');
                                  setTab('Final edit');
                                }}
                              >
                                Soundtrack &amp; ambience
                              </Button>
                            </div>
                            {x.animationJob && status.tone === 'success' && (
                              <details className={queueStyles.details} data-ugc-surface="controls">
                                <summary className="cursor-pointer text-xs font-medium">
                                  Preview animation (visual only)
                                </summary>
                                <UgcMediaVideo
                                  className="mt-2 max-h-48 w-full object-contain"
                                  src={'/api/v1/comfy/animations/exports/' + x.animationJob}
                                />
                              </details>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                {(() => {
                  const filters = [
                    'All',
                    'Failed',
                    'Not submitted',
                    'In progress',
                    'Needs review',
                    'Verified',
                  ];
                  const matches = (x: Shot, f: string) => {
                    const status = renderQueueStatus(c, x);
                    return (
                      f === 'All' ||
                      (f === 'Failed'
                        ? status.tone === 'error' || status.label === 'Cancelled'
                        : f === 'Not submitted'
                          ? status.label === 'Not submitted'
                          : f === 'In progress'
                            ? status.tone === 'active' || status.tone === 'queued'
                            : f === 'Verified'
                              ? status.label === 'Verified'
                              : status.tone === 'warning' && status.label !== 'Cancelled')
                    );
                  };
                  const pending = renderShots.filter(
                    (x) => !productionState(c, x) && pendingQueueShot(c, x, videoJob(x)?.status),
                  ).length;
                  return (
                    <section aria-label="H3 render jobs" className="min-w-0 space-y-3">
                      <div data-ugc-surface="rail" className="rounded-xl border p-3 space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h3 className="text-base font-semibold">H3 render jobs</h3>
                            <p className="text-xs text-muted">
                              Pending H3 and Remotion scenes; failed takes can be retried individually.
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={disabled || !pending || !!blockers.length}
                            onClick={() => void run('Submitting pending renders', () => renderAll(c.id))}
                          >
                            Submit all pending ({pending})
                          </Button>
                        </div>
                        <div aria-label="Filter renders" className="flex flex-wrap gap-1">
                          {filters.map((f) => (
                            <Button
                              key={f}
                              size="sm"
                              variant={queueFilter === f ? 'primary' : 'ghost'}
                              aria-pressed={queueFilter === f}
                              onClick={() => setQueueFilter(f)}
                            >
                              {f === 'All' ? 'All H3 jobs' : f} ({h3Shots.filter((x) => matches(x, f)).length}
                              )
                            </Button>
                          ))}
                        </div>
                      </div>
                      {h3Shots
                        .filter((x) => matches(x, queueFilter))
                        .map((x) => {
                          const j = videoJob(x),
                            status = renderQueueStatus(c, x),
                            route = audioRoute(x),
                            active = ['QUEUED', 'RUNNING'].includes(j?.status ?? '');
                          return (
                            <article
                              key={x.id}
                              data-testid={'queue-shot-' + x.id}
                              className={queueStyles.card}
                              data-ugc-surface="paper"
                              data-tone={status.tone}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="text-base font-semibold">{x.id}</h4>
                                    <StatusPill status={status} />
                                  </div>
                                  <p className="text-xs text-muted">
                                    Final edit: {finalAudioLabel(x)} · {x.durationSec}s
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      setShotId(x.id);
                                      setTab('Storyboard');
                                    }}
                                  >
                                    Open shot
                                  </Button>
                                  {j?.status === 'SUCCEEDED' && (
                                    <Button
                                      size="sm"
                                      disabled={disabled || x.pending}
                                      onClick={() =>
                                        void run('Inspecting ' + x.id, async () => {
                                          await inspect(c.id, x.id);
                                        })
                                      }
                                    >
                                      Inspect audio
                                    </Button>
                                  )}
                                  {(backgroundH3 || !active) && status.label !== 'Verified' && (
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      disabled={
                                        disabled ||
                                        !!blockers.length ||
                                        x.pending ||
                                        !!productionState(c, x) ||
                                        !!(!backgroundH3 && x.job && !terminal(j))
                                      }
                                      onClick={() => requestShot(c.id, x.id)}
                                    >
                                      {productionState(c, x)?.status.label ??
                                        (j?.status === 'FAILED' || j?.status === 'CANCELLED'
                                          ? 'Retry ' + x.id
                                          : x.job
                                            ? 'Regenerate ' + x.id
                                            : 'Submit ' + x.id)}
                                    </Button>
                                  )}
                                </div>
                              </div>
                              {status.tone === 'error' && (
                                <div role="alert" className={queueStyles.failure + ' text-sm'}>
                                  <b>{storyboardFailure(j?.error).title}</b>
                                  <p className="mt-1">{storyboardFailure(j?.error).message}</p>
                                </div>
                              )}
                              {status.label === 'Submission uncertain' && (
                                <p className="text-xs text-warn">
                                  Open shot to reconcile its submission before retrying.
                                </p>
                              )}
                              {status.label === 'Status unavailable' && (
                                <p className="text-xs text-warn">
                                  A take is linked but the job status has not loaded. Check the receipt before
                                  resubmitting.
                                </p>
                              )}
                              {status.label === 'Audio check needed' && (
                                <p className="text-xs text-warn">
                                  Video rendered successfully. Check the saved input and output audio before
                                  assembly.
                                </p>
                              )}
                              <div
                                className="flex flex-wrap gap-2 rounded-lg border p-2"
                                data-ugc-surface="subtle"
                              >
                                <StatusPill
                                  status={{
                                    label: !needsVoice(x)
                                      ? 'VoiceStudio not required'
                                      : ready(x)
                                        ? 'VoiceStudio ready'
                                        : 'VoiceStudio not ready',
                                    tone: !needsVoice(x) ? 'neutral' : ready(x) ? 'success' : 'warning',
                                  }}
                                />
                                <StatusPill
                                  status={{
                                    label: 'Audio lock: ' + (route.lock ? 'ON' : 'OFF'),
                                    tone: route.lock ? 'success' : 'warning',
                                  }}
                                />
                              </div>
                              {j?.status === 'SUCCEEDED' && inspectionResult(c, x)}
                              <details className={queueStyles.details} data-ugc-surface="controls">
                                <summary className="cursor-pointer text-xs font-medium">
                                  Verification checks &amp; job receipt{' '}
                                  {x.job ? '(' + x.job.slice(0, 8) + '…)' : ''}
                                </summary>
                                {!x.job ? (
                                  <p className="mt-2 text-xs text-muted">Checks populate after submission.</p>
                                ) : (
                                  <>
                                    <p className="mt-2 break-all text-xs text-muted">
                                      {x.job} · {j?.error ?? j?.status ?? 'Status unavailable'}
                                    </p>
                                    <AudioRoute shot={x} ready={ready(x)} />
                                  </>
                                )}
                                {!!x.previousJobs?.length && (
                                  <div className="mt-2 space-y-1">
                                    <b className="text-xs">Previous takes ({x.previousJobs.length})</b>
                                    {x.previousJobs.map((id) => (
                                      <a
                                        key={id}
                                        className="block break-all text-xs text-accent"
                                        href={'/api/v1/comfy/jobs/' + id + '/video'}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        {id}
                                      </a>
                                    ))}
                                  </div>
                                )}
                              </details>
                            </article>
                          );
                        })}
                      {!h3Shots.some((x) => matches(x, queueFilter)) && (
                        <div className={queueStyles.card + ' text-sm text-muted'}>
                          No H3 shots in this filter.
                        </div>
                      )}
                    </section>
                  );
                })()}
              </div>
            )}
            {tab === 'Final edit' && (
              <>
                <SmartEditor
                  key={c.id}
                  campaign={c}
                  exports={shared?.exports ?? []}
                  processingRun={shared?.run?.campaignId === c.id ? shared.run : null}
                  disabled={disabled}
                  blockers={assemblyBlockers}
                  onChange={(p) => patch(c.id, { smartPlan: p })}
                  onAnalyze={() => void run('Queueing footage analysis', () => startServer(c.id, 'analyze'))}
                  onApply={() => void run('Queueing smart assembly', () => startServer(c.id, 'smart'))}
                  onIssue={showIssue}
                  onAssemble={() => void run('Assembling original preview', () => assemble(c.id))}
                  statusFor={(x) => (x.type === 'photo' ? storyboardStatus(c, x) : renderQueueStatus(c, x))}
                  onShot={(id) => {
                    setShotId(id);
                    setTab('Storyboard');
                  }}

                  timeline={
                    <>
                      {' '}
                      <Timeline
                        edit
                        statusFor={(x) =>
                          x.type === 'photo' ? storyboardStatus(c, x) : renderQueueStatus(c, x)
                        }
                        campaign={c}
                        selected={s.id}
                        onSelect={(id) => {
                          setShotId(id);
                          setInspectorTab('Audio Mixer');
                        }}
                      />
                      {c.shots.some((x) => !dialogueVerified(x)) && (
                        <Notice tone="warn">
                          Verify required H3 audio renders in Queue before assembly. A successful video job
                          alone does not establish audible speech.
                        </Notice>
                      )}{' '}
                    </>
                  }
                  inspectorTab={inspectorTab}
                  onInspectorTab={setInspectorTab}
                  audioMixer={
                    <fieldset disabled={disabled} className="min-w-0">
                      {' '}
                      <Card data-ugc-surface="rail">
                        <CardTitle>Final edit · audio tracks</CardTitle>
                        <p className="text-xs text-muted">
                          Choose how every clip contributes audio. Locked narration should normally retain
                          clip audio, not add the same recording twice. Mixing native sound under narration
                          retains the entire generated soundtrack, including any unexpected speech.
                        </p>
                        <div className="my-3">
                          <Field label="Shot to mix">
                            <Select value={s.id} onChange={(e) => setShotId(e.target.value)}>
                              {c.shots.map((x) => (
                                <option key={x.id} value={x.id}>
                                  {x.id} · {x.durationSec}s
                                </option>
                              ))}
                            </Select>
                          </Field>
                        </div>
                        <div className="space-y-2">
                          {c.shots.map((x) => (
                            <div
                              key={x.id}
                              className={postStyles.mixerCard + ' space-y-2'}
                              data-ugc-surface="paper"
                              data-selected={x.id === s.id}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <b className="text-sm">
                                  {x.id} · {x.durationSec}s
                                </b>
                                <span className="text-xs text-muted">
                                  {x.type === 'remotion' ? 'Remotion' : x.type === 'photo' ? 'Photo' : 'H3'}
                                </span>
                              </div>
                              <Field label={x.id + ' final audio'}>
                                <Select
                                  disabled={disabled}
                                  value={audioRoute(x).edit}
                                  onChange={(e) =>
                                    shot(c.id, x.id, { editAudio: e.target.value as EditAudio })
                                  }
                                >
                                  {x.type === 'h3' && <option value="clip">Keep generated clip audio</option>}
                                  <option value="narration">Replace with VoiceStudio narration</option>
                                  {x.type === 'h3' && <option value="mix">Mix clip sound + narration</option>}
                                  <option value="mute">Mute clip</option>
                                </Select>
                              </Field>
                              <div className={postStyles.gains}>
                                {x.type === 'h3' && ['clip', 'mix'].includes(audioRoute(x).edit) && (
                                  <Gain
                                    label={x.id + ' clip volume'}
                                    value={x.clipGain ?? 1}
                                    onChange={(v) => shot(c.id, x.id, { clipGain: v })}
                                  />
                                )}
                                {['narration', 'mix'].includes(audioRoute(x).edit) && (
                                  <Gain
                                    label={x.id + ' narration volume'}
                                    value={x.narrationGain ?? 1}
                                    onChange={(v) => shot(c.id, x.id, { narrationGain: v })}
                                  />
                                )}
                              </div>
                              {['narration', 'mix'].includes(audioRoute(x).edit) && !ready(x) && (
                                <p className="text-xs text-warn">
                                  Narration missing or not ready.{' '}
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      setShotId(x.id);
                                      setTab(x.type === 'remotion' ? 'Queue' : 'Audio');
                                    }}
                                  >
                                    Open audio
                                  </Button>
                                </p>
                              )}
                              {routingError(x) && (
                                <p className="text-xs text-bad col-span-2">{routingError(x)}</p>
                              )}
                            </div>
                          ))}
                        </div>
                        <details className="mt-3 rounded-lg border border-border bg-panel2 p-3">
                          <summary className="cursor-pointer text-sm font-medium">
                            Campaign music, room tone &amp; SFX
                          </summary>
                          <div className="mt-3 space-y-3">
                            {(['music', 'roomtone', 'sfx'] as const).map((k) => (
                              <div key={k}>
                                <p>
                                  {k} {c[k] ? 'selected' : 'not selected'}
                                </p>
                                <Button size="sm" disabled={disabled} onClick={() => setPick('audio:' + k)}>
                                  Choose audio
                                </Button>
                                {c[k] && (
                                  <>
                                    <audio
                                      className="w-full"
                                      controls
                                      src={'/api/v1/files/' + c[k] + '/stream'}
                                    />
                                    <Gain
                                      label="Track volume"
                                      fallback={k === 'music' ? 0.12 : k === 'roomtone' ? 0.05 : 0.35}
                                      value={
                                        c[
                                          k === 'music'
                                            ? 'musicGain'
                                            : k === 'roomtone'
                                              ? 'roomtoneGain'
                                              : 'sfxGain'
                                        ] ?? (k === 'music' ? 0.12 : k === 'roomtone' ? 0.05 : 0.35)
                                      }
                                      onChange={(v) =>
                                        patch(c.id, {
                                          [k === 'music'
                                            ? 'musicGain'
                                            : k === 'roomtone'
                                              ? 'roomtoneGain'
                                              : 'sfxGain']: v,
                                        })
                                      }
                                    />
                                    <Button
                                      size="sm"
                                      disabled={disabled}
                                      onClick={() => patch(c.id, { [k]: undefined })}
                                    >
                                      Remove
                                    </Button>
                                  </>
                                )}
                              </div>
                            ))}
                            {pick.startsWith('audio:') && (
                              <Dialog open wide title="Choose soundtrack audio" onClose={() => setPick('')}>
                                <ProfileLibraryPicker
                                  kind="AUDIO"
                                  selectedIds={[]}
                                  disabled={disabled}
                                  onAdded={(id) => {
                                    const k = pick.slice(6);
                                    if (['music', 'roomtone', 'sfx'].includes(k)) patch(c.id, { [k]: id });
                                    setPick('');
                                  }}
                                />
                              </Dialog>
                            )}
                            <Field label="SFX position (seconds; align with accepted footage)">
                              <Input
                                type="number"
                                min={0}
                                max={c.duration}
                                step={0.1}
                                value={c.sfxAt ?? sfxAt}
                                disabled={disabled}
                                onChange={(e) => {
                                  setSfxAt(Number(e.target.value));
                                  patch(c.id, { sfxAt: Number(e.target.value) });
                                }}
                              />
                            </Field>
                          </div>
                        </details>
                      </Card>
                    </fieldset>
                  }
                  exportPanel={
                    <>
                      {' '}
                      <Card>
                        <CardTitle>Saved exports</CardTitle>
                        {(shared?.exports ?? [])
                          .filter((e) => e.campaignId === c.id)
                          .map((e) => (
                            <div key={e.id} className="my-2 flex flex-wrap items-center gap-2">
                              <span className="text-xs text-muted">
                                {e.editKind === 'creative'
                                  ? 'Creative Remotion'
                                  : e.editKind === 'optimized'
                                    ? 'Smart optimized'
                                    : 'Original'}{' '}
                                · {new Date(e.createdAt).toLocaleString()} ·{' '}
                                {(e.byteSize / 1048576).toFixed(1)} MB · revision {e.sourceRevision} ·{' '}
                                {(c.exportReviews?.[e.id] ?? []).length === checks.length
                                  ? 'Reviewed'
                                  : 'Draft'}
                              </span>
                              <Button
                                size="sm"
                                onClick={() => setPreview('/api/v1/comfy/ugc/exports/' + e.id)}
                              >
                                Preview
                              </Button>
                              <a
                                className="text-xs text-accent"
                                href={'/api/v1/comfy/ugc/exports/' + e.id}
                                download={c.id + '-' + e.id + '.mp4'}
                              >
                                Download
                              </a>
                            </div>
                          ))}
                        {!(shared?.exports ?? []).some((e) => e.campaignId === c.id) && (
                          <p className="text-xs text-muted">No saved exports yet.</p>
                        )}
                        {preview && selectedExportId && (
                          <>
                            <UgcMediaVideo
                              key={preview}
                              className="max-h-96 w-full object-contain"
                              src={preview}
                            />
                            <a className="text-accent" href={preview} download={c.id + '.mp4'}>
                              Download assembled MP4
                            </a>
                            <details className="rounded-lg border border-border bg-panel2 p-3">
                              <summary className="cursor-pointer text-sm font-medium">
                                Optional manual quality review ({exportReview.length}/{checks.length})
                              </summary>
                              <div className="mt-2 space-y-2">
                                {checks.map((check) => (
                                  <div
                                    key={check}
                                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <span className="min-w-0 flex-1">{check}</span>
                                    <Button
                                      size="sm"
                                      aria-pressed={exportReview.includes(check)}
                                      disabled={disabled}
                                      onClick={() => {
                                        const review = exportReview.includes(check)
                                          ? exportReview.filter((x) => x !== check)
                                          : [...exportReview, check];
                                        patch(c.id, {
                                          review,
                                          exportReviews: { ...c.exportReviews, [selectedExportId]: review },
                                        });
                                      }}
                                    >
                                      {exportReview.includes(check) ? 'Reviewed · undo' : 'Mark reviewed'}
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            </details>
                            <p>
                              {exportReview.length === checks.length
                                ? 'Manual review complete for this export'
                                : 'Manual review not completed (optional)'}
                            </p>
                          </>
                        )}
                      </Card>
                    </>
                  }
                />
                <details className="rounded-xl border p-3" data-ugc-surface="controls">
                  <summary className="cursor-pointer text-sm font-semibold">
                    Creative post-production · Remotion, overlays &amp; animation
                  </summary>
                  <div className="mt-3 min-w-0">
                    <CreativeEditor
                      key={c.id}
                      campaign={c}
                      brandId={brandId}
                      exports={shared?.exports ?? []}
                      disabled={disabled}
                      onSave={(spec) => patch(c.id, { creative: spec })}
                      onRender={(spec) =>
                        void run('Queueing creative render', async () => {
                          patch(c.id, { creative: spec });
                          await startServer(c.id, 'creative');
                        })
                      }
                    />
                  </div>
                </details>
              </>
            )}
          </fieldset>
          {tab === 'Captions' && (
            <CaptionStudio
              key={c.id}
              campaign={c}
              brandId={brandId}
              exports={shared?.exports ?? []}
              disabled={disabled}
              running={
                !!running &&
                shared?.run?.campaignId === c.id &&
                ['caption-render', 'caption-transcribe', 'caption-depth-preview'].includes(
                  shared.run.mode ?? '',
                )
              }
              onSave={(spec) => {
                const latest = get(c.id);
                patch(c.id, {
                  captionSourceId: spec.sourceExportId,
                  captionDrafts: { ...latest.captionDrafts, [spec.sourceExportId]: spec },
                });
              }}
              progress={shared?.run?.processing?.stage || shared?.run?.detail}
              onRun={(spec, mode, download) =>
                void run(
                  mode === 'caption-transcribe'
                    ? 'Queueing caption transcription'
                    : mode === 'caption-depth-preview'
                      ? 'Queueing foreground matte'
                      : 'Queueing caption render',
                  async () => {
                    const latest = get(c.id);
                    patch(c.id, {
                      captionSourceId: spec.sourceExportId,
                      captionDrafts: { ...latest.captionDrafts, [spec.sourceExportId]: spec },
                    });
                    await startServer(c.id, mode, undefined, download);
                  },
                )
              }
              onStop={() => void stopServer()}
              onOpenFinalEdit={() => setTab('Final edit')}
              processingStatus={
                shared?.run?.campaignId === c.id &&
                ['caption-render', 'caption-transcribe', 'caption-depth-preview'].includes(
                  shared.run.mode ?? '',
                )
                  ? shared.run.status
                  : undefined
              }
            />
          )}
          {settingsOpen && (
            <Dialog open onClose={() => setSettingsOpen(false)} title="Campaign settings">
              <fieldset disabled={disabled}>
                <div className="space-y-3">
                  <Field label="Production project (created on first generation)">
                    <Select
                      value={c.projectId ?? ''}
                      disabled={c.shots.some((s) => !!s.job || !!s.voiceJob || s.pending || !!s.voiceRequest)}
                      onChange={(e) =>
                        patch(c.id, { projectId: e.target.value || undefined, projectPending: false })
                      }
                    >
                      <option value="">Auto-create</option>
                      {c.projectId && !projectChoices.some((p) => p.id === c.projectId) && (
                        <option value={c.projectId} disabled>
                          Existing linked project
                        </option>
                      )}
                      {projectChoices.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {c.projectPending && (
                    <Notice tone="warn">
                      Project admission uncertain; select existing project to reconcile.
                    </Notice>
                  )}
                  {videoWorkerPicker(c)}
                  {voicePicker(c)}
                </div>
              </fieldset>
            </Dialog>
          )}
          {expandedAsset && (
            <Dialog open wide onClose={() => setExpandedAsset('')} title="Reference preview">
              <LibraryImage fileId={expandedAsset} className="max-h-[70vh] w-full" contain />
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}
function ExistingMatches({
  campaign,
  onMatch,
  disabled,
  activeIds,
}: {
  campaign: Campaign;
  disabled: boolean;
  activeIds: string[];
  onMatch: (a: string, id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const library = useApi<{ items: LibraryFile[]; nextCursor: string | null }>(query ? '/library' : null, {
    query: { kind: 'IMAGE', availability: 'AVAILABLE', q: query, limit: 100 },
    keepPreviousData: false,
  });
  const matched = campaign.assets
    .filter((a) => !a.fileId && !activeIds.includes(a.id) && !campaignAssetUsage(campaign).locked.has(a.id))
    .map((a) => ({ a, id: matchAsset(a, library.data?.items ?? []) }))
    .filter((x) => !!x.id);
  return (
    <div className="space-y-2">
      <Input
        value={query}
        placeholder="Search Library for matching filenames (e.g. ysl_libre)"
        onChange={(e) => setQuery(e.target.value)}
      />
      <Button
        disabled={disabled || !matched.length || !!library.data?.nextCursor}
        onClick={() => {
          for (const m of matched) onMatch(m.a.id, m.id!);
        }}
      >
        Match {matched.length} unique exact filenames
      </Button>
      {library.data?.nextCursor && <p className="text-xs">Narrow search to avoid ambiguous matches.</p>}
    </div>
  );
}

function Gain({
  label,
  value,
  onChange,
  fallback = 1,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  fallback?: number;
}) {
  const previous = useRef(value || fallback);
  return (
    <div className="space-y-1">
      <label className="block text-xs text-muted">
        {label} · {Math.round(value * 100)}%
      </label>
      <div className="flex items-center gap-2">
        <input
          aria-label={label}
          type="range"
          min={0}
          max={2}
          step={0.05}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-0 flex-1"
        />
        <Button
          size="sm"
          onClick={() => {
            if (value === 0) onChange(previous.current);
            else {
              previous.current = value;
              onChange(0);
            }
          }}
        >
          {value === 0 ? 'Unmute' : 'Mute'}
        </Button>
      </div>
    </div>
  );
}
function AudioRoute({ shot: s, ready }: { shot: Shot; ready: boolean }) {
  const route = audioRoute(s),
    d = s.diagnosticJob === s.job ? s.diagnostic : undefined;
  const signal = (v: AudioDiagnostic['output']) =>
    !v
      ? 'Unverified'
      : !v.stream
        ? 'No audio stream'
        : v.signal === false
          ? 'Near silent'
          : v.signal === true
            ? 'Signal detected (' + v.peakDb + ' dB peak)'
            : 'Unverified signal';
  const rows = [
    ['VoiceStudio', !needsVoice(s) ? 'Not required' : ready ? 'Recording ready' : 'Missing / not ready'],
    [
      'Planned input',
      s.type !== 'h3'
        ? 'No H3 job'
        : route.source === 'native'
          ? 'Native generated audio'
          : route.source === 'voice'
            ? 'VoiceStudio'
            : route.source === 'library'
              ? 'Library file'
              : 'Unknown',
    ],
    [
      'Saved H3 input',
      s.type !== 'h3'
        ? 'Not applicable'
        : d
          ? d.attached
            ? 'Saved input: ' + (d.audioName ?? d.audioFileId)
            : 'No attachment'
          : s.audioReceipt
            ? 'Transfer receipt: ' + s.audioReceipt.name
            : 'Unverified',
    ],
    ['Requested lock', s.type !== 'h3' ? 'Not applicable' : route.lock ? 'ON' : 'OFF'],
    [
      'Saved lock',
      s.type !== 'h3'
        ? 'Not applicable'
        : d
          ? d.lockRequested === null
            ? 'Unverified'
            : d.lockRequested
              ? 'ON'
              : 'OFF'
          : 'Unverified (inspect job)',
    ],
    [
      'Dispatched graph',
      s.type !== 'h3'
        ? 'Not applicable'
        : d?.dispatch
          ? d.dispatch.matches
            ? 'Matched · ' +
              (d.dispatch.expectedName ?? 'No audio input') +
              ' · lock ' +
              (d.dispatch.expectedLock ? 'ON' : 'OFF')
            : 'Mismatch — inspect job before rerendering'
          : 'Unverified — older or not yet dispatched job',
    ],
    ['Source signal', route.source === 'native' ? 'Not applicable' : signal(d?.source ?? null)],
    [
      'Source / output mean level',
      d?.source?.meanDb != null && d?.output?.meanDb != null
        ? d.source.meanDb +
          ' → ' +
          d.output.meanDb +
          ' dBFS (' +
          (d.output.meanDb - d.source.meanDb).toFixed(1) +
          ' dB change)'
        : 'Unverified',
    ],
    [
      'Waveform comparison',
      d?.comparison
        ? d.comparison.correlation.toFixed(2) +
          ' correlation · ' +
          d.comparison.offsetMs +
          ' ms offset; ' +
          (d.comparison.correlation >= 0.8 ? 'similar waveform' : 'different waveform — listen')
        : 'Unverified',
    ],
    ['Comparison source', d?.sourceIdentity ?? 'Unverified'],
    ...(d?.sourceError ? [['Source check error', d.sourceError]] : []),
    ['Output audio', s.type !== 'h3' ? 'Visual-only insert' : signal(d?.output ?? null)],
    [
      'Final edit',
      route.edit === 'clip'
        ? 'Keep generated soundtrack'
        : route.edit === 'narration'
          ? 'Replace with VoiceStudio narration'
          : route.edit === 'mix'
            ? 'Mix generated sound and narration'
            : 'Mute',
    ],
  ];
  return (
    <div className="mt-3 space-y-1 rounded-lg bg-panel2 p-2">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[100px_1fr] gap-2 border-b border-border py-1 text-xs">
          <span className="text-muted">{k}</span>
          <span
            className={
              'break-all ' +
              (/Missing|Blocked|silent|No audio stream/.test(v)
                ? 'text-bad'
                : /Unverified/.test(v)
                  ? 'text-warn'
                  : '')
            }
          >
            {v}
          </span>
        </div>
      ))}
      {s.audioDirty && (
        <p className="text-xs text-warn">Planned input differs from the existing take. Rerender required.</p>
      )}
    </div>
  );
}
function Timeline({
  campaign: c,
  selected,
  onSelect,
  edit = false,
  statusFor,
}: {
  campaign: Campaign;
  selected: string;
  onSelect: (id: string) => void;
  edit?: boolean;
  statusFor?: (s: Shot) => ReturnType<typeof shotStatus>;
}) {
  const plan = edit && c.smartPlan && !smartPlanIssues(c.smartPlan, c).length ? c.smartPlan : undefined;
  const length = (s: Shot) => {
    const cut = plan?.shots.find((x) => x.id === s.id);
    return cut ? (cut.endFrame - cut.startFrame) / 30 : s.durationSec;
  };
  const rows: { label: string; color: string; value: (s: Shot) => string }[] = [
    {
      label: 'Video',
      value: (s) =>
        statusFor?.(s).tone === 'error'
          ? s.id + ' · Failed'
          : s.id +
            ' · ' +
            (s.type === 'remotion' ? 'Remotion' : s.type === 'photo' ? 'Photo' : 'H3') +
            ' · ' +
            Number(length(s).toFixed(2)) +
            's',
      color: 'bg-panel2',
    },
  ];
  if (edit) {
    rows.push(
      {
        label: 'Clip audio',
        value: (s) =>
          s.type === 'h3' && ['clip', 'mix'].includes(audioRoute(s).edit)
            ? s.id + ' · ' + Math.round((s.clipGain ?? 1) * 100) + '%'
            : '',
        color: 'bg-teal-500/20 text-ok',
      },
      {
        label: 'Narration',
        value: (s) =>
          ['narration', 'mix'].includes(audioRoute(s).edit)
            ? s.id + ' · ' + Math.round((s.narrationGain ?? 1) * 100) + '%'
            : '',
        color: 'bg-emerald-500/15 text-ok',
      },
    );
  } else
    rows.push({
      label: 'H3 audio',
      value: (s) =>
        s.type !== 'h3'
          ? ''
          : audioRoute(s).source === 'native'
            ? 'Native'
            : (audioRoute(s).source === 'voice' ? 'Voice' : 'File') +
              ' · ' +
              (audioRoute(s).lock ? 'Locked' : 'Unlocked'),
      color: 'bg-sky-500/40',
    });
  return (
    <Card className="min-w-0">
      <div className="flex flex-wrap justify-between gap-1">
        <CardTitle>{edit ? 'Final edit timeline' : 'Scene generation timeline'}</CardTitle>
        <span className="text-xs text-muted">
          {Number(c.shots.reduce((n, s) => n + length(s), 0).toFixed(2))}s · {plan ? 'proposed' : 'planned'}{' '}
          durations
        </span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <div className="min-w-[400px] space-y-1">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-muted">{row.label}</span>
              <div className="flex min-w-0 flex-1 gap-px">
                {c.shots.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelect(s.id)}
                    aria-label={row.label + ' · ' + s.id + ' · ' + (row.value(s) || 'No audio')}
                    aria-pressed={selected === s.id}
                    style={{ flex: length(s) }}
                    className={
                      'min-w-0 truncate rounded px-1 py-2 text-xs ' +
                      (row.label === 'Video' && statusFor?.(s).tone === 'error'
                        ? 'bg-red-500/15 text-bad border border-bad/40'
                        : row.label === 'Video' && statusFor?.(s).tone === 'success'
                          ? 'bg-emerald-500/15 text-ok'
                          : row.label === 'Video' && s.type === 'remotion'
                            ? 'bg-blue-500/20 text-info'
                            : row.label === 'H3 audio' && s.type === 'h3' && audioRoute(s).lock
                              ? 'bg-teal-500/15 text-ok'
                              : row.value(s)
                                ? s.type === 'photo' && row.label === 'Video'
                                  ? 'bg-amber-500/30'
                                  : row.color
                                : 'bg-panel2 text-muted') +
                      (selected === s.id ? ' ring-1 ring-accent' : '')
                    }
                  >
                    {row.value(s) || '—'}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {edit &&
            (['music', 'roomtone', 'sfx'] as const).map((k) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-xs text-muted">
                  {k === 'roomtone' ? 'Room tone' : k === 'sfx' ? 'SFX' : 'Music'}
                </span>
                <div
                  className={
                    'flex-1 rounded px-2 py-1.5 text-xs ' +
                    (c[k] ? 'bg-emerald-500/25' : 'bg-panel2 text-muted')
                  }
                >
                  {c[k]
                    ? k === 'sfx'
                      ? 'Placed at ' + (c.sfxAt ?? 20.8) + 's'
                      : 'Selected · post-production'
                    : 'Optional · not selected'}
                </div>
              </div>
            ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {edit
          ? 'Post-production only. Final mix is the MP4 output.'
          : 'One audio input per H3 shot; locked, unlocked reference or native audio. Photo inserts bypass H3.'}
      </p>
    </Card>
  );
}
