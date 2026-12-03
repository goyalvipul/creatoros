'use client';

import { useState } from 'react';
import { LibraryImage } from './library-image';
import { Button } from '@/components/ui';
import { post, useApi } from '@/lib/api';
import { AgentAudioPicker } from '@/components/agent-audio-picker';
import { AgentContextFields, type SkillVersion } from '@/components/agent-knowledge';
import type { Config } from '@/components/agent-studio-card';
import { readDefaults } from '@/app/(app)/settings/creator-production-assets';

const field = 'block w-full min-w-0 rounded-lg border border-border bg-panel p-2 text-sm';
const base = '/integrations/ai-gateway/agent-studio';
type Project = { id: string; title: string; brandId: string };
type Reference = { fileId: string; fileName: string; durationMs: number };
type NumberField =
  | 'durationSec'
  | 'videosPerRun'
  | 'dailyTasks'
  | 'dailyImages'
  | 'vidiqCredits'
  | 'maxRegenerations'
  | 'maxSceneAssets'
  | 'imageCorrections'
  | 'retrySlots'
  | 'analyticsDays';
export function WorkflowConfigurationFields({
  config: c,
  update,
  skills,
  projects,
  workers = [],
  sourceAgents,
  section,
  audioPending = false,
  onAudioPendingChange,
}: {
  config: Config;
  update: (v: Partial<Config>) => void;
  skills: SkillVersion[];
  projects: Project[];
  workers?: { id: string; name: string }[];
  sourceAgents: { id: string; name: string; config: Config }[];
  section?: 'production' | 'schedule' | 'audio' | 'knowledge';
  audioPending?: boolean;
  onAudioPendingChange?: (pending: boolean) => void;
}) {
  const [mediaPath, setMediaPath] = useState('');
  const [rights, setRights] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [audioMode, setAudioMode] = useState<'NONE' | 'LIBRARY' | 'REFERENCE' | 'RESEARCH' | 'TTS'>(
    c.ttsAudio
      ? 'TTS'
      : c.referenceFromResearch
        ? 'RESEARCH'
        : c.referenceAudio
          ? 'REFERENCE'
          : c.h3Audio || c.workflow === 'LTX_SHORT'
            ? 'LIBRARY'
            : 'NONE',
  );
  const [ttsProvider, setTtsProvider] = useState<'VOICESTUDIO' | 'QWEN'>(
    c.workflow !== 'LTX_SHORT' && c.ttsAudio && c.ttsAudio.provider !== 'VOICESTUDIO'
      ? 'QWEN'
      : 'VOICESTUDIO',
  );
  const vs = c.ttsAudio?.provider === 'VOICESTUDIO' ? c.ttsAudio : undefined;
  const [voiceWorker, setVoiceWorker] = useState(vs?.workerId ?? '');
  const [voiceId, setVoiceId] = useState(vs?.profileId ?? '');
  const [voiceSpeed, setVoiceSpeed] = useState(vs?.speed ?? 1);
  const [voiceAuto, setVoiceAuto] = useState(vs ? vs.workerMode === 'AUTO' : true);
  const [loraWorker, setLoraWorker] = useState('');
  const voiceWorkers = useApi<
    {
      id: string;
      label: string;
      available: boolean;
      reason?: string | null;
      profiles: { id: string; name: string; revision: string; locked: boolean }[];
    }[]
  >(audioMode === 'TTS' && ttsProvider === 'VOICESTUDIO' ? '/comfy/voicestudio/workers' : null, {
    keepPreviousData: false,
  });
  const capableVoiceWorkers = (voiceWorkers.data ?? []).filter((w) => w.available);
  const voiceWorkerId = voiceWorker || (capableVoiceWorkers.length === 1 ? capableVoiceWorkers[0]!.id : '');
  const availableVoices = capableVoiceWorkers.find((w) => w.id === voiceWorkerId)?.profiles ?? [];
  const approvedVoice = availableVoices.find((p) => p.id === voiceId);
  const {
    data: refs,
    error: refsError,
    mutate: refreshRefs,
  } = useApi<Reference[]>(
    c.brandId && c.workflow === 'H3_SHORT' ? base + '/reference-media/' + c.brandId : null,
    { keepPreviousData: false },
  );
  const inventoryWorker = c.workerMode === 'AUTO' ? loraWorker || workers[0]?.id : c.workerId;
  const { data: loras, error: loraError } = useApi<{ loras: string[] }>(
    c.workflow === 'LTX_SHORT' && inventoryWorker ? '/comfy/workers/' + inventoryWorker + '/loras' : null,
    { keepPreviousData: false },
  );
  const video = c.workflow === 'H3_SHORT' || c.workflow === 'LTX_SHORT';
  const profile = useApi<{ productionDefaults?: unknown } | null>(
    c.brandId && (video || c.workflow === 'IMAGE') ? '/ai/profile/effective' : null,
    {
      query: { brandId: c.brandId },
      keepPreviousData: false,
    },
  );
  const defaults = readDefaults(profile.data?.productionDefaults);
  const styles = defaults.assets.filter((a) => ['WARDROBE', 'LOCATION', 'PROP'].includes(a.role));
  const selectedStyles = c.creatorStyleFileIds ?? [];
  const defaultVoice = defaults.voiceStudio;
  function number(name: NumberField, label: string, min: number, max: number, fallback: number) {
    return (
      <label className="block text-sm">
        {label}
        <input
          className={field}
          type="number"
          min={min}
          max={max}
          value={c[name] ?? fallback}
          onChange={(e) => update({ [name]: Number(e.target.value) })}
        />
      </label>
    );
  }
  const graphReset = { graph: undefined, parallelCreative: false, skipOptionalAnalytics: false };
  // Draft voice controls must not clear the approved narration or its DAG while editing.
  function changeVoice() {
    onAudioPendingChange?.(true);
  }
  function approveVoice() {
    onAudioPendingChange?.(false);
  }
  const ltx: NonNullable<Config['ltx']> = c.ltx ?? { audioStartSec: 0, loraName: '', loraStrength: 0.75 };
  const h3Audio = c.h3Audio ?? { audioFileId: '', audioStartSec: 0, rightsConfirmed: true as const };
  const reference = c.referenceAudio ?? { videoFileId: '', startSec: 0, rightsConfirmed: true as const };
  return (
    <div className="space-y-4">
      <section
        hidden={!!section && section !== 'production'}
        className="rounded-lg border border-border p-3 space-y-2"
      >
        <h4 className="font-medium">Production and budgets</h4>
        {(video || c.workflow === 'IMAGE') && (
          <label className="block text-sm">
            Creator identity policy
            <select
              className={field}
              value={c.identityPolicy ?? 'AUTO'}
              onChange={(e) => update({ identityPolicy: e.target.value as Config['identityPolicy'] })}
            >
              <option value="AUTO">Use approved references when available; otherwise generate</option>
              <option value="PRESERVE">Preserve canonical creator identity</option>
              <option value="GENERATE">Generate from scratch</option>
              <option value="FACELESS">No character required</option>
            </select>
            <span className="block text-xs text-muted">
              Scene images are generated during the workflow. Preserve requires approved identity images at
              workflow start; Auto permits original generation when none are configured.
            </span>
          </label>
        )}
        {(video || c.workflow === 'IMAGE') && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">Creator style references</strong>
              <a
                className="text-xs underline"
                href={'/creator-profiles?brandId=' + encodeURIComponent(c.brandId)}
              >
                Manage profile
              </a>
            </div>
            <p className="text-xs text-muted">
              Optional. Select only the wardrobe, location or props needed for this workflow. ChatGPT may
              create new scenes when these are empty.
            </p>
            {profile.error && <p className="text-xs text-bad">{profile.error.message}</p>}
            {styles.map((a) => (
              <label key={a.role + a.fileId} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedStyles.includes(a.fileId)}
                  disabled={!selectedStyles.includes(a.fileId) && selectedStyles.length >= 5}
                  onChange={(e) =>
                    update({
                      creatorStyleFileIds: e.target.checked
                        ? [...selectedStyles, a.fileId]
                        : selectedStyles.filter((id) => id !== a.fileId),
                    })
                  }
                />
                <LibraryImage fileId={a.fileId} className="size-10 shrink-0 rounded" compact />
                <span className="min-w-0 flex-1">
                  {a.role} · {a.instructions || 'Approved style reference'}
                </span>
              </label>
            ))}
            {selectedStyles
              .filter((id) => !styles.some((a) => a.fileId === id))
              .map((id) => (
                <Button
                  key={id}
                  size="sm"
                  onClick={() => update({ creatorStyleFileIds: selectedStyles.filter((v) => v !== id) })}
                >
                  Remove unavailable reference
                </Button>
              ))}
            {!styles.length && <p className="text-xs text-muted">No optional style assets configured.</p>}
            {c.workflow === 'LTX_SHORT' && (
              <p className="text-xs font-medium">
                LTX: one coherent starting image, composed from identity and selected style references.
              </p>
            )}
            {video && c.assetQuality && (
              <label className="block text-sm">
                Scene acquisition policy
                <select
                  className={field}
                  value={c.assetMode ?? ''}
                  onChange={(e) =>
                    update({ assetMode: (e.target.value || undefined) as Config['assetMode'] })
                  }
                >
                  <option value="">Inherit creator profile ({defaults.assetMode})</option>
                  <option value="AUTO">Reuse or generate automatically</option>
                  <option value="GENERATE_NEW">Generate fresh scene</option>
                  <option value="LIBRARY_ONLY">Approved Library scenes only</option>
                </select>
              </label>
            )}
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">
            Aspect ratio
            <select
              className={field}
              value={c.aspect}
              onChange={(e) => update({ aspect: e.target.value as Config['aspect'] })}
            >
              {['9:16', '16:9', '1:1'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {number(
            'durationSec',
            c.durationMode === 'NARRATION'
              ? 'Script target duration (seconds; final follows narration)'
              : 'Total video duration (seconds)',
            3,
            30,
            12,
          )}
          {c.workflow === 'H3_SHORT' && (
            <label className="block text-sm">
              Minimax segment duration
              <select
                className={field}
                value={c.h3SegmentSeconds ?? ''}
                onChange={(e) =>
                  update({ h3SegmentSeconds: e.target.value ? Number(e.target.value) : undefined })
                }
              >
                <option value="">Inherit Queue default</option>
                {[4, 5, 6, 7, 8, 9].map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds} seconds
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted">
                Final segment may be shorter. The total video duration is unchanged.
              </span>
            </label>
          )}
          {video && number('videosPerRun', 'Videos per run', 1, 100, 1)}
          {number('dailyTasks', 'Reserved tasks', 1, 1000, 6)}
          {number('dailyImages', 'Reserved images', 0, 1000, 2)}
          {number('retrySlots', 'Recovery slots', 0, 3, 0)}
          {number('analyticsDays', 'Analytics lookback (days)', 7, 90, 30)}
          {c.workflow === 'H3_SHORT' && number('maxRegenerations', 'H3 corrective renders', 0, 2, 0)}
        </div>
        {c.workflow === 'IMAGE' && (
          <label className="block text-sm">
            Draft project
            <select
              className={field}
              value={c.projectId ?? ''}
              onChange={(e) => update({ projectId: e.target.value || null })}
            >
              <option value="">Choose project</option>
              {projects
                .filter((p) => p.brandId === c.brandId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </label>
        )}
        {video && (
          <>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={!!c.assetQuality}
                onChange={(e) =>
                  update({
                    ...graphReset,
                    assetQuality: e.target.checked,
                    assetMode: e.target.checked ? c.assetMode : undefined,
                    imageReviewInstructions: undefined,
                  })
                }
              />
              Require independent scene asset review
            </label>
            {c.assetQuality && (
              <div className="grid gap-2 sm:grid-cols-2">
                {number('maxSceneAssets', 'Maximum scene assets', 1, c.workflow === 'LTX_SHORT' ? 1 : 3, 1)}
                {number('imageCorrections', 'Image corrections per asset', 0, 1, 1)}
                <label className="block text-sm sm:col-span-2">
                  Image QA instructions
                  <textarea
                    className={field}
                    maxLength={2000}
                    value={c.imageReviewInstructions ?? ''}
                    onChange={(e) => update({ imageReviewInstructions: e.target.value })}
                  />
                </label>
              </div>
            )}
          </>
        )}
        <label className="block text-sm">
          Research provider
          <select
            className={field}
            value={c.research}
            onChange={(e) =>
              update({
                ...graphReset,
                research: e.target.value as Config['research'],
                referenceFromResearch: e.target.value === 'VIDIQ' ? c.referenceFromResearch : undefined,
                vidiqCredits: e.target.value === 'VIDIQ' ? 5 : 0,
                vidiqWatch: false,
                acceptHostCreditRisk: false,
              })
            }
          >
            <option value="NONE">None</option>
            <option value="VIDIQ">vidIQ</option>
            {video && <option value="BACKLOG">Content Backlog (owner ideas)</option>}
          </select>
        </label>
        {c.research === 'BACKLOG' && (
          <div className="rounded-lg border border-border p-3 text-sm">
            <strong>Creator Content Backlog</strong>
            <p className="mt-1 text-xs text-muted">
              One oldest pending idea per video. The run snapshots concept, video details, image hints and
              dialogue guidance; no external research. An empty backlog blocks admission before creating
              projects.
            </p>
            <a className="mt-2 inline-block underline" href="/content?tab=backlog">
              Open Content Backlog
            </a>
          </div>
        )}
        {c.research === 'VIDIQ' && (
          <>
            <label className="block text-sm">
              Research query
              <input
                className={field}
                maxLength={500}
                value={c.researchQuery ?? ''}
                onChange={(e) => update({ researchQuery: e.target.value })}
              />
            </label>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={!!c.vidiqWatch}
                onChange={(e) =>
                  update({
                    vidiqWatch: e.target.checked,
                    vidiqCredits: (c.videosPerRun ?? 1) * (e.target.checked ? 15 : 5),
                  })
                }
              />
              Analyze selected Short (additional 10 credits)
            </label>
            {number('vidiqCredits', 'Reserved vidIQ credits', 0, 100, 5)}
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={!!c.acceptHostCreditRisk}
                onChange={(e) => update({ acceptHostCreditRisk: e.target.checked })}
              />
              Authorize the configured research budget; provider enforcement is host-reported.
            </label>
          </>
        )}
      </section>
      <section
        hidden={!!section && section !== 'schedule'}
        className="rounded-lg border border-border p-3 space-y-2"
      >
        <h4 className="font-medium">Schedule details</h4>
        {c.schedule.kind === 'WEEKLY' && (
          <div className="flex flex-wrap gap-2">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => (
              <label key={day} className="flex gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={c.schedule.weekdays?.includes(i + 1) ?? false}
                  onChange={(e) =>
                    update({
                      schedule: {
                        ...c.schedule,
                        weekdays: e.target.checked
                          ? [...(c.schedule.weekdays ?? []), i + 1]
                          : (c.schedule.weekdays ?? []).filter((v) => v !== i + 1),
                      },
                    })
                  }
                />
                {day}
              </label>
            ))}
          </div>
        )}
        {c.schedule.kind.startsWith('ON_') && (
          <label className="block text-sm">
            Source execution profile
            <select
              className={field}
              value={c.schedule.sourceAgentId ?? ''}
              onChange={(e) =>
                update({ schedule: { ...c.schedule, sourceAgentId: e.target.value || undefined } })
              }
            >
              <option value="">Choose source</option>
              {sourceAgents
                .filter((a) => a.config.brandId === c.brandId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <p className="text-xs text-muted">
          Schedules use Vancouver time and remain disabled until the existing capability and manual-run gates
          pass.
        </p>
      </section>
      {video && (
        <section
          hidden={!!section && section !== 'audio'}
          className="rounded-lg border border-border p-3 space-y-2"
        >
          <h4 className="font-medium">Audio and reference media</h4>
          {c.workflow === 'LTX_SHORT' && (
            <>
              {audioMode === 'LIBRARY' && (
                <>
                  <AgentAudioPicker
                    brandId={c.brandId}
                    value={ltx.audioFileId ?? ''}
                    onChange={(audioFileId) => update({ ltx: { ...ltx, audioFileId } })}
                  />
                  <label className="block text-sm">
                    Audio start (seconds)
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={3600}
                      step="0.1"
                      value={ltx.audioStartSec}
                      onChange={(e) => update({ ltx: { ...ltx, audioStartSec: Number(e.target.value) } })}
                    />
                  </label>
                </>
              )}
              {c.workerMode === 'AUTO' && (
                <label className="block text-sm">
                  Browse installed LoRAs on
                  <select
                    className={field}
                    value={inventoryWorker ?? ''}
                    onChange={(e) => setLoraWorker(e.target.value)}
                  >
                    <option value="">Choose inventory machine</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-muted">
                    Inventory only, not a GPU pin. Runtime checks the chosen LoRA exists on the selected
                    compatible GPU.
                  </span>
                </label>
              )}
              <label className="block text-sm">
                LTX motion prompt (sent verbatim to the renderer)
                <textarea
                  className={field}
                  rows={5}
                  value={ltx.motionPrompt ?? ''}
                  onChange={(e) => update({ ltx: { ...ltx, motionPrompt: e.target.value || undefined } })}
                />
              </label>
              <Button
                size="sm"
                onClick={() =>
                  update({
                    assetQuality: true,
                    assetMode: 'GENERATE_NEW',
                    identityPolicy: 'PRESERVE',
                    maxSceneAssets: 1,
                    aspect: '9:16',
                    ltx: {
                      ...ltx,
                      scenePreset: 'PODCAST',
                      motionPrompt:
                        'young woman speaking passionately into a microphone, looking towards across mic as if someone is sitting in front of her, holding mic and singing, heavy girl voice, mouth open and moving with the music, jaw and lip sync precise and realistic, head moving slightly with the rhythm, eyes expressive and alive, professional recording studio background, warm stage lighting, smooth natural motion, static locked camera, sharp focus on face and lips throughout.',
                    },
                  })
                }
              >
                Use podcast scene and default motion prompt
              </Button>
              {ltx.scenePreset === 'PODCAST' && (
                <p className="text-xs text-muted">
                  Podcast mode: generate and review a new seated three-quarter studio still with visible
                  microphone. Only that image animates in LTX. VoiceStudio narration is required.
                </p>
              )}
              {ltx.scenePreset === 'PODCAST' && (
                <Button size="sm" onClick={() => update({ ltx: { ...ltx, scenePreset: undefined } })}>
                  Remove podcast preset
                </Button>
              )}
              <label className="block text-sm">
                Worker LoRA
                <select
                  className={field}
                  value={ltx.loraName}
                  onChange={(e) => update({ ltx: { ...ltx, loraName: e.target.value } })}
                >
                  <option value="">Choose LoRA</option>
                  {ltx.loraName && !loras?.loras.includes(ltx.loraName) && <option>{ltx.loraName}</option>}
                  {loras?.loras.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {loraError && (
                <p role="alert" className="text-sm text-bad">
                  {loraError.message}
                </p>
              )}
              <label className="block text-sm">
                LoRA strength (0 disables its influence; choose an installed file)
                <input
                  className={field}
                  type="number"
                  min={0}
                  max={2}
                  step="0.05"
                  value={ltx.loraStrength}
                  onChange={(e) => update({ ltx: { ...ltx, loraStrength: Number(e.target.value) } })}
                />
              </label>
            </>
          )}
          <>
            <label className="block text-sm">
              Audio source
              <select
                className={field}
                value={audioMode}
                onChange={(e) => {
                  const mode = e.target.value as typeof audioMode;
                  setAudioMode(mode);
                  if (mode === 'TTS') {
                    if (!c.ttsAudio || c.workflow === 'LTX_SHORT') setTtsProvider('VOICESTUDIO');
                    changeVoice();
                    return;
                  }
                  approveVoice();
                  update({
                    ...graphReset,
                    h3Audio: undefined,
                    referenceAudio: undefined,
                    ttsAudio: undefined,
                    inheritCreatorVoice: false,
                    durationMode: undefined,
                    ...(c.workflow === 'LTX_SHORT'
                      ? { ltx: { ...ltx, audioFileId: undefined, audioStartSec: 0 } }
                      : {}),
                    referenceFromResearch:
                      mode === 'RESEARCH' ? { startSec: 0, rightsConfirmed: true } : undefined,
                  });
                }}
              >
                {c.workflow === 'H3_SHORT' && <option value="NONE">No attached audio</option>}
                {c.dag && (
                  <option value="TTS">
                    {c.workflow === 'LTX_SHORT'
                      ? 'Original narration (VoiceStudio)'
                      : 'Original narration (VoiceStudio / Qwen)'}
                  </option>
                )}
                <option value="LIBRARY">Creator audio library</option>
                {c.workflow === 'H3_SHORT' && (
                  <option value="REFERENCE">Extract from authorized reference MP4</option>
                )}
                {c.workflow === 'H3_SHORT' && c.dag && c.research === 'VIDIQ' && (
                  <option value="RESEARCH">Use authorized media matching researched video</option>
                )}
              </select>
            </label>
            {audioMode === 'TTS' && (
              <div className="space-y-2">
                {defaultVoice && (
                  <div className="rounded-lg border border-border p-3 text-sm">
                    <strong>Creator VoiceStudio default</strong>
                    <p className="text-xs text-muted">
                      {defaultVoice.profileId} · {defaultVoice.speed}x · {defaultVoice.workerMode}
                    </p>
                    <Button
                      size="sm"
                      variant={c.inheritCreatorVoice ? 'primary' : 'secondary'}
                      onClick={() => {
                        setTtsProvider('VOICESTUDIO');
                        setVoiceWorker(defaultVoice.workerId);
                        setVoiceId(defaultVoice.profileId);
                        setVoiceSpeed(defaultVoice.speed);
                        setVoiceAuto(defaultVoice.workerMode === 'AUTO');
                        approveVoice();
                        update({
                          ...graphReset,
                          inheritCreatorVoice: true,
                          ttsAudio: { ...defaultVoice, creatorId: c.brandId },
                          durationMode: c.durationMode ?? (c.ttsAudio ? 'FIXED' : 'NARRATION'),
                          h3Audio: undefined,
                          referenceAudio: undefined,
                          referenceFromResearch: undefined,
                          ...(c.workflow === 'LTX_SHORT'
                            ? { ltx: { ...ltx, audioFileId: undefined, audioStartSec: 0 } }
                            : {}),
                        });
                      }}
                    >
                      {c.inheritCreatorVoice ? 'Using creator default' : 'Use creator default'}
                    </Button>
                    <p className="text-xs text-muted">
                      New runs resolve the current approved profile. Selecting an explicit voice below
                      overrides it.
                    </p>
                  </div>
                )}
                <label className="block text-sm">
                  Speech provider
                  <select
                    className={field}
                    value={ttsProvider}
                    onChange={(e) => {
                      setTtsProvider(e.target.value as typeof ttsProvider);
                      changeVoice();
                    }}
                  >
                    <option value="VOICESTUDIO">VoiceStudio — preferred</option>
                    {c.workflow === 'H3_SHORT' && <option value="QWEN">Qwen — alternative</option>}
                  </select>
                </label>
                {ttsProvider === 'VOICESTUDIO' ? (
                  <>
                    {capableVoiceWorkers.length > 1 ? (
                      <label className="block text-sm">
                        Voice profile catalogue machine
                        <select
                          className={field}
                          value={voiceWorkerId}
                          onChange={(e) => {
                            setVoiceWorker(e.target.value);
                            setVoiceId('');
                            changeVoice();
                          }}
                        >
                          <option value="">Select a paired Windows PC</option>
                          {capableVoiceWorkers.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : capableVoiceWorkers.length === 1 && voiceWorkerId === capableVoiceWorkers[0]!.id ? (
                      <p className="text-sm">Voice profile catalogue: {capableVoiceWorkers[0]!.label}</p>
                    ) : (
                      <p className="text-xs text-muted">No selected VoiceStudio machine confirmed.</p>
                    )}
                    {capableVoiceWorkers.length === 1 && voiceWorkerId !== capableVoiceWorkers[0]!.id ? (
                      <Button
                        onClick={() => {
                          setVoiceWorker(capableVoiceWorkers[0]!.id);
                          setVoiceId('');
                          changeVoice();
                        }}
                      >
                        Use detected machine
                      </Button>
                    ) : null}
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={voiceAuto}
                        onChange={(e) => {
                          setVoiceAuto(e.target.checked);
                          changeVoice();
                        }}
                      />
                      Auto narration GPU — prefer RTX 3090, only when the exact approved voice is present and
                      the GPU is free.
                    </label>
                    <label className="block text-sm">
                      Saved creator voice
                      <select
                        className={field}
                        value={voiceId}
                        onChange={(e) => {
                          setVoiceId(e.target.value);
                          changeVoice();
                        }}
                      >
                        <option value="">Select saved voice</option>
                        {voiceId && !availableVoices.some((p) => p.id === voiceId) && (
                          <option value={voiceId}>Saved profile {voiceId} (catalogue unavailable)</option>
                        )}
                        {availableVoices.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {p.locked ? '' : ' (unlocked)'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm">
                      Speed
                      <input
                        className={field}
                        type="number"
                        min={0.75}
                        max={1.25}
                        step={0.05}
                        value={voiceSpeed}
                        onChange={(e) => {
                          setVoiceSpeed(Number(e.target.value));
                          changeVoice();
                        }}
                      />
                    </label>
                    {voiceWorkers.error ? (
                      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-bad">
                        <span>
                          Voice catalogue unavailable: {voiceWorkers.error.message}. Your approved
                          configuration is retained.
                        </span>
                        <Button size="sm" onClick={() => void voiceWorkers.mutate()}>
                          Retry catalogue
                        </Button>
                      </div>
                    ) : null}
                    {!capableVoiceWorkers.length ? (
                      <div className="text-xs text-muted">
                        {(voiceWorkers.data ?? []).map((w) => (
                          <p key={w.id}>
                            {w.label}: {w.reason ?? 'No capability report'}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {vs &&
                    (!approvedVoice ||
                      approvedVoice.revision !== vs.profileRevision ||
                      vs.creatorId !== c.brandId) ? (
                      <p className="text-xs text-bad">
                        Saved voice unavailable, changed, or belongs to a different creator selection.
                        Reapprove it before running.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-muted">
                    Legacy Qwen preset: MehakNatural.wav. Select and approve VoiceStudio for a
                    creator-specific voice. There is no automatic fallback.
                  </p>
                )}
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={
                      !audioPending &&
                      (ttsProvider === 'VOICESTUDIO'
                        ? !!vs &&
                          vs.creatorId === c.brandId &&
                          vs.profileId === voiceId &&
                          vs.workerId === voiceWorkerId &&
                          vs.speed === voiceSpeed &&
                          (vs.workerMode === 'AUTO') === voiceAuto &&
                          (!approvedVoice || vs.profileRevision === approvedVoice.revision)
                        : c.ttsAudio?.provider === 'QWEN')
                    }
                    disabled={
                      ttsProvider === 'VOICESTUDIO' &&
                      (!approvedVoice ||
                        !voiceWorkerId ||
                        !c.brandId ||
                        !Number.isFinite(voiceSpeed) ||
                        voiceSpeed < 0.75 ||
                        voiceSpeed > 1.25)
                    }
                    onChange={(e) => {
                      if (!e.target.checked) {
                        changeVoice();
                        return;
                      }
                      approveVoice();
                      update({
                        inheritCreatorVoice: false,
                        h3Audio: undefined,
                        referenceAudio: undefined,
                        referenceFromResearch: undefined,
                        ttsAudio: !e.target.checked
                          ? undefined
                          : ttsProvider === 'QWEN'
                            ? { provider: 'QWEN', voice: 'MehakNatural.wav', rightsConfirmed: true }
                            : approvedVoice
                              ? {
                                  provider: 'VOICESTUDIO',
                                  workerId: voiceWorkerId,
                                  workerMode: voiceAuto ? 'AUTO' : 'PINNED',
                                  profileId: approvedVoice.id,
                                  profileRevision: approvedVoice.revision,
                                  creatorId: c.brandId,
                                  speed: voiceSpeed,
                                  rightsConfirmed: true,
                                }
                              : undefined,
                        durationMode: c.durationMode ?? (c.ttsAudio ? 'FIXED' : 'NARRATION'),
                        ...(c.workflow === 'LTX_SHORT'
                          ? { ltx: { ...ltx, audioFileId: undefined, audioStartSec: 0 } }
                          : {}),
                        ...graphReset,
                      });
                    }}
                  />
                  I approve this voice for this creator and have permission to synthesize original speech.
                </label>
                {audioPending && (
                  <div role="status" className="space-y-2 rounded border border-border p-2 text-sm text-warn">
                    <p>
                      Approve the selected voice before saving. Existing audio settings and workflow nodes are
                      retained until approval.
                    </p>
                    {c.ttsAudio && (c.workflow !== 'LTX_SHORT' || vs) && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setTtsProvider(vs ? 'VOICESTUDIO' : 'QWEN');
                          setVoiceWorker(vs?.workerId ?? '');
                          setVoiceId(vs?.profileId ?? '');
                          setVoiceSpeed(vs?.speed ?? 1);
                          setVoiceAuto(vs ? vs.workerMode === 'AUTO' : true);
                          approveVoice();
                        }}
                      >
                        Restore approved voice
                      </Button>
                    )}
                  </div>
                )}
                {c.ttsAudio && !audioPending && (
                  <label className="block text-sm">
                    Video timing
                    <select
                      className={field}
                      value={c.durationMode ?? 'FIXED'}
                      onChange={(e) =>
                        update({ durationMode: e.target.value as Config['durationMode'], ...graphReset })
                      }
                    >
                      <option value="NARRATION">Match measured narration (3–30 seconds)</option>
                      <option value="FIXED">Fixed duration (never cut speech)</option>
                    </select>
                  </label>
                )}
                <p className="text-xs text-muted">
                  The script node supplies dialogue. VoiceStudio waits for its GPU, generates speech and
                  verifies model unload before releasing the GPU. The audio preparation node measures and
                  indexes narration. Match narration rounds up to whole seconds, with silence padding only;
                  clips beyond 30 seconds block instead of cutting speech. LTX waits for both the indexed
                  narration and starting image. Reserves one additional GPU generation per video. No automatic
                  provider fallback.
                </p>
              </div>
            )}
            {audioMode === 'RESEARCH' && (
              <div className="space-y-2">
                <p className="text-xs text-muted">
                  Research must match an explicitly approved video ID in the Queue → Reference sources
                  catalogue.
                </p>
                <label className="block text-sm">
                  Reference audio start (seconds)
                  <input
                    className={field}
                    type="number"
                    min={0}
                    max={600}
                    step="0.1"
                    value={c.referenceFromResearch?.startSec ?? 0}
                    onChange={(e) =>
                      update({
                        referenceFromResearch: { startSec: Number(e.target.value), rightsConfirmed: true },
                      })
                    }
                  />
                </label>
              </div>
            )}
            {c.workflow === 'H3_SHORT' && audioMode === 'LIBRARY' && (
              <>
                <AgentAudioPicker
                  brandId={c.brandId}
                  value={h3Audio.audioFileId}
                  onChange={(audioFileId) => update({ h3Audio: { ...h3Audio, audioFileId }, ...graphReset })}
                />
                <label className="block text-sm">
                  Audio start (seconds)
                  <input
                    className={field}
                    type="number"
                    min={0}
                    step="0.1"
                    value={h3Audio.audioStartSec}
                    onChange={(e) =>
                      update({ h3Audio: { ...h3Audio, audioStartSec: Number(e.target.value) } })
                    }
                  />
                </label>
              </>
            )}
            {audioMode === 'REFERENCE' && (
              <>
                <label className="block text-sm">
                  Reference MP4
                  <select
                    className={field}
                    value={reference.videoFileId}
                    onChange={(e) =>
                      update({
                        referenceAudio: { ...reference, videoFileId: e.target.value },
                        ...graphReset,
                      })
                    }
                  >
                    <option value="">Choose indexed MP4</option>
                    {(refs ?? []).map((f) => (
                      <option key={f.fileId} value={f.fileId}>
                        {f.fileName} · {Math.floor(f.durationMs / 1000)}s
                      </option>
                    ))}
                  </select>
                </label>
                {refsError && (
                  <p role="alert" className="text-sm text-bad">
                    {refsError.message}
                  </p>
                )}
                <label className="block text-sm">
                  Reference audio start (seconds)
                  <input
                    className={field}
                    type="number"
                    min={0}
                    max={600}
                    step="0.1"
                    value={reference.startSec}
                    onChange={(e) =>
                      update({ referenceAudio: { ...reference, startSec: Number(e.target.value) } })
                    }
                  />
                </label>
                <details className="space-y-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    Import authorized MP4 from configured HTTPS origin
                  </summary>
                  <label className="block text-sm">
                    Origin-relative MP4 path
                    <input
                      className={field}
                      placeholder="/references/workout.mp4"
                      value={mediaPath}
                      onChange={(e) => {
                        setMediaPath(e.target.value);
                        setRequestId(null);
                      }}
                    />
                  </label>
                  <label className="flex gap-2 text-sm">
                    <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />I
                    own or have permission to download and reuse this video and audio.
                  </label>
                  <Button
                    busy={busy}
                    disabled={!rights || !mediaPath || !c.brandId}
                    onClick={async () => {
                      setBusy(true);
                      setError('');
                      const id = requestId ?? crypto.randomUUID();
                      setRequestId(id);
                      try {
                        const result = await post<{ fileId: string }>(base + '/reference-media/import', {
                          brandId: c.brandId,
                          projectId: null,
                          path: mediaPath,
                          requestId: id,
                          rightsConfirmed: true,
                        });
                        await refreshRefs();
                        update({
                          referenceAudio: { ...reference, videoFileId: result.fileId },
                          ...graphReset,
                        });
                      } catch (e) {
                        setError(
                          e instanceof Error
                            ? e.message
                            : 'Reference import failed. Inspect the original request before retrying.',
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Import MP4
                  </Button>
                  {error && (
                    <p role="alert" className="text-bad text-sm">
                      {error}
                    </p>
                  )}
                </details>
              </>
            )}
            {audioMode !== 'NONE' && (
              <p className="text-xs text-muted">
                Saving a selected audio source confirms you have the necessary reuse rights. Source audio is
                trimmed for each H3 segment; no platform audio is downloaded without permission.
              </p>
            )}
          </>
        </section>
      )}
      <div hidden={!!section && section !== 'knowledge'} className="space-y-3">
        <AgentContextFields
          brandId={c.brandId}
          skills={skills}
          selected={c.sharedSkills ?? []}
          lessons={c.learningIds ?? []}
          onSkills={(v) => update({ sharedSkills: v })}
          onLessons={(v) => update({ learningIds: v })}
        />
        <section className="rounded-lg border border-border p-3 space-y-2">
          <h4 className="font-medium">Inline skills and memory</h4>
          {c.skills.map((s, i) => (
            <div className="space-y-1" key={i}>
              <label className="block text-sm">
                Skill name
                <input
                  className={field}
                  value={s.name}
                  onChange={(e) =>
                    update({ skills: c.skills.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })
                  }
                />
              </label>
              <label className="block text-sm">
                Instructions
                <textarea
                  className={field}
                  rows={3}
                  value={s.instructions}
                  onChange={(e) =>
                    update({
                      skills: c.skills.map((x, j) => (j === i ? { ...x, instructions: e.target.value } : x)),
                    })
                  }
                />
              </label>
              <Button size="sm" onClick={() => update({ skills: c.skills.filter((_, j) => j !== i) })}>
                Remove skill
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            disabled={c.skills.length >= 5}
            onClick={() => update({ skills: [...c.skills, { name: '', instructions: '' }] })}
          >
            Add inline skill
          </Button>
          {c.memory.map((m, i) => (
            <div className="space-y-1" key={i}>
              <label className="block text-sm">
                Memory key
                <input
                  className={field}
                  value={m.key}
                  onChange={(e) =>
                    update({ memory: c.memory.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)) })
                  }
                />
              </label>
              <label className="block text-sm">
                Memory value
                <textarea
                  className={field}
                  rows={3}
                  value={m.value}
                  onChange={(e) =>
                    update({
                      memory: c.memory.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                    })
                  }
                />
              </label>
              <Button size="sm" onClick={() => update({ memory: c.memory.filter((_, j) => j !== i) })}>
                Remove memory
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            disabled={c.memory.length >= 10}
            onClick={() => update({ memory: [...c.memory, { key: '', value: '' }] })}
          >
            Add memory
          </Button>
        </section>
      </div>
    </div>
  );
}
