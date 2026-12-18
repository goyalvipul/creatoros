'use client';
import { useState, type ReactNode } from 'react';
import { UgcMediaVideo } from './ugc-ux';
import { LibraryImage } from '@/components/library-image';
import { StatusPill, type StoryboardStatus } from './ugc-storyboard-ui';
import styles from './ugc-post.module.css';
import { Player } from '@remotion/player';
import { AbsoluteFill, Html5Video, Sequence } from 'remotion';
import { Button, Card, CardTitle } from '@/components/ui';
import { useApi } from '@/lib/api';
import {
  audioRoute,
  animationProtected,
  smartFrames,
  smartPlanIssues,
  type Campaign,
  type SmartPlan,
  type SmartReport,
  type SmartShot,
  type AssemblyIssue,
} from './ugc-v2-model';

export type SmartExport = {
  id: string;
  campaignId: string;
  createdAt: string;
  byteSize: number;
  sourceRevision: number;
  editKind?: 'original' | 'optimized' | 'creative';
  composition?: import('@creatoros/domain/ugc-creative').CreativeComposition | null;
  report?: SmartReport | null;
};
type PreviewProps = {
  src: string;
  cuts: { sourceStart: number; from: number; duration: number }[];
  muted: boolean;
};
function PreviewComposition({ src, cuts, muted }: PreviewProps) {
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {cuts.map((s, i) => (
        <Sequence key={i} from={s.from} durationInFrames={s.duration}>
          <Html5Video
            src={src}
            trimBefore={s.sourceStart}
            muted={muted}
            pauseWhenBuffering
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
function source(id: string) {
  return '/api/v1/comfy/ugc/exports/' + encodeURIComponent(id);
}
function VideoPreview({ item, label }: { item: SmartExport; label: string }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <b>{label}</b>
        <a className="text-accent" href={source(item.id)} download={item.id + '.mp4'}>
          Download MP4
        </a>
      </div>
      <div className={styles.stage}>
        <UgcMediaVideo
          key={item.id}
          src={source(item.id)}
          className="mx-auto max-h-[48vh] w-full object-contain"
        />
      </div>
      <p className="text-xs text-muted">
        {item.report?.durationSec.toFixed(2) ?? '—'}s · revision {item.sourceRevision}
      </p>
    </div>
  );
}
const sec = (frame: number) => (frame / 30).toFixed(2) + 's';
const rangeText = (ranges: { startFrame: number; endFrame: number }[]) =>
  ranges.length ? ranges.map((r) => sec(r.startFrame) + '–' + sec(r.endFrame)).join(', ') : 'None detected';
export function SmartEditor({
  campaign: c,
  exports,
  processingRun,
  disabled,
  blockers,
  onChange,
  onAnalyze,
  onApply,
  onAssemble,
  statusFor,
  onShot,
  onIssue,
  timeline,
  inspectorTab,
  onInspectorTab,
  audioMixer,
  exportPanel,
}: {
  campaign: Campaign;
  exports: SmartExport[];
  processingRun?: {
    mode?: string;
    status: string;
    detail: string;
    processing?: {
      label: string;
      target: 'ubuntu' | 'windows';
      stage: string;
      phase: string;
      transferredBytes: number;
      reusedBytes: number;
      encoder?: 'cpu' | 'nvenc';
    };
  } | null;
  disabled: boolean;
  blockers: AssemblyIssue[];
  onChange: (p: SmartPlan) => void;
  onAnalyze: () => void;
  onApply: () => void;
  onAssemble: () => void;
  statusFor: (s: Campaign['shots'][number]) => StoryboardStatus;
  onShot: (id: string) => void;
  onIssue: (i: AssemblyIssue) => void;
  timeline: ReactNode;
  inspectorTab: string;
  onInspectorTab: (tab: string) => void;
  audioMixer: ReactNode;
  exportPanel: ReactNode;
}) {
  const p = c.smartPlan;
  const processing = processingRun?.processing;
  const isProcessing =
    ['QUEUED', 'RUNNING'].includes(processingRun?.status ?? '') &&
    ['analyze', 'smart', 'assemble', 'complete', 'creative'].includes(processingRun?.mode ?? '');
  const processingSettings = useApi<{
    settings: { worker: string; rootId: string | null };
    roots: { id: string; label: string; state: string }[];
  }>('/comfy/video-processing/settings');
  const target = processingSettings.data?.settings;
  const configuredWorker = !target
    ? 'Loading settings…'
    : target.worker === 'ubuntu'
      ? 'Ubuntu — CPU'
      : (processingSettings.data?.roots.find((r) => r.id === target.rootId)?.label ?? 'Windows worker');
  const [expanded, setExpanded] = useState('');
  const [previewMode, setPreviewMode] = useState<'original' | 'proposed' | 'optimized'>('original');
  const [fallback, setFallback] = useState(false);
  const [originalChoice, setOriginalChoice] = useState('');
  const [optimizedChoice, setOptimizedChoice] = useState('');
  const rows = exports.filter((e) => e.campaignId === c.id && e.editKind !== 'creative');
  const originals = rows.filter((e) => e.editKind !== 'optimized'),
    optimized = rows.filter((e) => e.editKind === 'optimized');
  const original =
    originals.find((e) => e.id === originalChoice) ??
    originals.find((e) => e.id === p?.analysisExportId) ??
    originals[0];
  const optimizedExport =
    optimized.find((e) => e.id === optimizedChoice) ??
    optimized.find((e) => e.report?.sourceExportId === original?.id) ??
    optimized[0];
  const issues = p ? smartPlanIssues(p, c) : [];
  const hard = blockers.filter((b) => b.action !== 'inspect');
  function patch(id: string, change: Partial<SmartShot>) {
    if (p) onChange({ ...p, shots: p.shots.map((s) => (s.id === id ? { ...s, ...change } : s)) });
  }
  let at = 0,
    from = 0;
  const cuts =
    p?.shots.map((s) => {
      const d = s.endFrame - s.startFrame;
      const v = { sourceStart: at + s.startFrame, from, duration: d };
      at += s.frames;
      from += d;
      return v;
    }) ?? [];
  const sourcePreview = originals.find((e) => e.id === p?.analysisExportId);
  const firstStill = c.shots
    .map((s) => c.assets.find((a) => a.id === (s.firstFrame ?? s.photo ?? s.animation?.assets[0]))?.fileId)
    .find(Boolean);
  const exportCount = exports.filter((e) => e.campaignId === c.id).length;
  const reportExport =
    previewMode === 'optimized' ? optimizedExport : previewMode === 'proposed' ? sourcePreview : original;
  const report = reportExport?.report;
  return (
    <div className={styles.shell + ' space-y-4'} data-testid="ugc-final-edit">
      <div className={styles.finalGrid}>
        <Card
          aria-label="Final video preview"
          className={styles.previewPanel + ' space-y-3'}
          data-ugc-surface="paper"
        >
          <CardTitle>Video preview</CardTitle>
          <div className={styles.tabs} aria-label="Preview mode">
            {(['original', 'proposed', 'optimized'] as const).map((mode) => (
              <Button
                key={mode}
                size="sm"
                aria-pressed={previewMode === mode}
                variant={previewMode === mode ? 'primary' : 'ghost'}
                onClick={() => {
                  setPreviewMode(mode);
                  setFallback(false);
                }}
              >
                {mode === 'original' ? 'Original' : mode === 'proposed' ? 'Proposed' : 'Optimized'}
              </Button>
            ))}
          </div>
          {previewMode === 'original' &&
            (original ? (
              <>
                <label className="mb-2 block text-xs">
                  Original version
                  <select
                    className="block w-full rounded border border-border bg-panel2 p-2 text-xs"
                    value={original.id}
                    onChange={(e) => setOriginalChoice(e.target.value)}
                  >
                    {originals.map((e) => (
                      <option key={e.id} value={e.id}>
                        {new Date(e.createdAt).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
                <VideoPreview item={original} label="Original" />
              </>
            ) : (
              <div className="space-y-2">
                <div className={styles.stage}>
                  {firstStill ? (
                    <LibraryImage fileId={firstStill} className={styles.still} contain />
                  ) : (
                    <div className="flex min-h-48 items-center justify-center text-center text-sm text-muted">
                      No preview frame yet
                    </div>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {firstStill
                    ? 'Reference frame only · not rendered footage.'
                    : 'Add scene images and render your shots.'}
                </p>
              </div>
            ))}
          {previewMode === 'optimized' &&
            (optimizedExport ? (
              <>
                <label className="mb-2 block text-xs">
                  Optimized version
                  <select
                    className="block w-full rounded border border-border bg-panel2 p-2 text-xs"
                    value={optimizedExport.id}
                    onChange={(e) => setOptimizedChoice(e.target.value)}
                  >
                    {optimized.map((e) => (
                      <option key={e.id} value={e.id}>
                        {new Date(e.createdAt).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
                <VideoPreview item={optimizedExport} label="Optimized" />
                {original &&
                  optimizedExport.report?.sourceExportId &&
                  optimizedExport.report.sourceExportId !== original.id && (
                    <p className="text-xs text-muted">
                      Different source snapshot. Select its matching original for comparison.
                    </p>
                  )}
              </>
            ) : (
              <p className="p-6 text-center text-sm text-muted">
                Apply smart edit to produce the optimized MP4.
              </p>
            ))}
          {previewMode === 'proposed' &&
            (p && sourcePreview && !issues.length && cuts.every((s) => s.duration > 0) ? (
              <>
                <div className={styles.stage}>
                  {fallback ? (
                    <UgcMediaVideo
                      key={sourcePreview.id}
                      src={source(sourcePreview.id)}
                      className="mx-auto max-h-[48vh] w-full object-contain"
                    />
                  ) : (
                    <div className="w-full max-w-[240px]">
                      <Player
                        key={sourcePreview.id + JSON.stringify(cuts)}
                        component={PreviewComposition}
                        inputProps={{
                          src: new URL(source(sourcePreview.id), window.location.origin).href,
                          cuts,
                          muted: false,
                        }}
                        fps={30}
                        durationInFrames={Math.max(1, smartFrames(p))}
                        compositionWidth={1080}
                        compositionHeight={1920}
                        controls
                        style={{ width: '100%' }}
                        errorFallback={({ error }) => (
                          <div role="alert" className="bg-panel p-2 text-xs text-bad">
                            Proposed playback failed: {error.message}
                            <Button size="sm" onClick={() => setFallback(true)}>
                              Open original fallback
                            </Button>
                          </div>
                        )}
                      />
                    </div>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted">
                  {fallback
                    ? 'Original source fallback (not the proposed cuts).'
                    : 'Proposed cuts include the source soundtrack. Final loudness, fades and mix are mastered when you apply Smart Edit.'}
                </p>
                <Button size="sm" onClick={() => setFallback((x) => !x)}>
                  {fallback ? 'Retry proposed preview' : 'Preview not loading? Open original'}
                </Button>
              </>
            ) : (
              <p className="p-6 text-center text-sm text-muted">
                Analyze the current footage and resolve plan warnings to preview proposed cuts.
              </p>
            ))}
          <Button
            variant="primary"
            className="w-full"
            disabled={disabled || !!hard.length}
            onClick={onAssemble}
          >
            Assemble original preview
          </Button>
          {!!hard.length && (
            <p className="text-xs text-warn">Resolve the required shot checks before assembly.</p>
          )}
        </Card>
        <Card
          aria-label="Smart Edit and cut protection"
          className={styles.smartPanel}
          data-ugc-surface="rail"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Smart Edit & cut protection</CardTitle>
              <p className="text-xs text-muted">
                Analyze existing footage, protect actions, adjust cuts and assemble without new H3 renders.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={disabled || !!hard.length} onClick={onAnalyze}>
                {isProcessing && processingRun?.mode === 'analyze' ? 'Analyzing footage…' : 'Analyze footage'}
              </Button>
              <Button
                variant="primary"
                disabled={disabled || !p || !!issues.length || !!hard.length}
                onClick={onApply}
              >
                {isProcessing && processingRun?.mode === 'smart'
                  ? 'Applying smart edit…'
                  : 'Apply smart edit'}
              </Button>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-border p-3 text-xs" role="status" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b>Processing: {isProcessing && processing ? processing.label : configuredWorker}</b>
              <a className="text-accent" href="/settings?tab=video-processing">
                Video processing settings
              </a>
            </div>
            {isProcessing && (
              <p className="mt-2 text-sm">
                {processing?.stage ?? processingRun?.detail ?? 'Waiting for processing worker'}
              </p>
            )}
            {isProcessing && processing?.target === 'windows' && (
              <p className="mt-1 text-muted">
                Transferred {(processing.transferredBytes / 1048576).toFixed(1)} MB · reused{' '}
                {(processing.reusedBytes / 1048576).toFixed(1)} MB
              </p>
            )}
            {processingSettings.error && (
              <p className="mt-1 break-words text-bad">
                Processing settings unavailable: {processingSettings.error.message}
              </p>
            )}
            {!isProcessing &&
              processingRun?.status === 'FAILED' &&
              ['analyze', 'smart', 'assemble', 'complete', 'creative'].includes(processingRun.mode ?? '') && (
                <p className="mt-1 break-words text-bad">Processing failed: {processingRun.detail}</p>
              )}
            {!isProcessing && processing && (
              <p className="mt-1 text-muted">
                Last run: {processingRun?.status} · {processing.label}
                {processing.encoder ? ' · ' + processing.encoder.toUpperCase() : ''} · {processingRun?.detail}
              </p>
            )}
          </div>
          <div className={'mt-3 ' + styles.readiness} aria-label="Shot readiness">
            {c.shots.map((s) => {
              const status = statusFor(s);
              const issues = blockers.filter((b) => b.shotId === s.id);
              return (
                <div key={s.id} data-tone={status.tone}>
                  <div className="min-w-0 space-y-1">
                    <b className="text-xs">{s.id}</b> <StatusPill status={status} />
                    {issues.length > 0 && (
                      <p className="break-words text-xs text-muted">
                        {issues[0]!.message}
                        {issues.length > 1 ? ' · ' + (issues.length - 1) + ' more' : ''}
                      </p>
                    )}
                  </div>
                  <Button size="sm" onClick={() => (issues[0] ? onIssue(issues[0]) : onShot(s.id))}>
                    Open {s.id}
                  </Button>
                </div>
              );
            })}
          </div>
          {!!blockers.length && (
            <details className="mt-3 rounded-lg border p-2" data-ugc-surface="controls">
              <summary className="cursor-pointer text-xs font-medium">
                Assembly checks ({blockers.length})
              </summary>
              {blockers.map((b, i) => (
                <div
                  key={i}
                  className="mt-2 flex items-center justify-between gap-2 rounded border border-border p-2 text-xs"
                >
                  <span>
                    <b>{b.shotId ?? 'Campaign'}</b> · {b.message}
                    {b.action === 'inspect' ? ' (worker will recheck)' : ''}
                  </span>
                  <Button size="sm" onClick={() => onIssue(b)}>
                    Open
                  </Button>
                </div>
              ))}
            </details>
          )}
          {issues.map((e, i) => (
            <p key={i} className="mt-1 text-xs text-bad">
              {e}
            </p>
          ))}
          <div className={'mt-3 ' + styles.metrics}>
            {[
              ['Original', c.duration.toFixed(2) + 's'],
              ['Proposed cut', p ? (smartFrames(p) / 30).toFixed(2) + 's' : '—'],
              ['Saved time', p ? Math.max(0, c.duration - smartFrames(p) / 30).toFixed(2) + 's' : '—'],
            ].map(([n, v]) => (
              <div className="rounded bg-panel2 p-2" key={n}>
                <p className="text-xs text-muted">{n}</p>
                <b className="font-mono text-sm tabular-nums">{v}</b>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">
            Local voice activity detection + silence detection and actual frame motion. No claim of semantic
            action recognition. Interior pauses remain; review the sampled frames and playback. Protected
            actions retain the full shot by default.
          </p>
        </Card>
        <div className={styles.inspector + ' space-y-3 rounded-xl border p-3'} data-ugc-surface="subtle">
          <div className={styles.tabs} aria-label="Final edit inspector">
            {['Audio Mixer', 'Quality Report', 'Exports'].map((t) => (
              <Button
                key={t}
                size="sm"
                aria-pressed={inspectorTab === t}
                variant={inspectorTab === t ? 'primary' : 'ghost'}
                onClick={() => onInspectorTab(t)}
              >
                {t}
                {t === 'Exports' ? ' (' + exportCount + ')' : ''}
              </Button>
            ))}
          </div>
          {inspectorTab === 'Audio Mixer' && audioMixer}
          {inspectorTab === 'Exports' && exportPanel}
          {inspectorTab === 'Quality Report' && !report && (
            <Card>
              <p className="text-sm text-muted">
                Analyze footage or assemble an export to see quality checks.
              </p>
            </Card>
          )}
          {inspectorTab === 'Quality Report' && report && (
            <Card>
              <CardTitle>Final quality report</CardTitle>
              <p className="mb-2 text-xs text-muted">
                {previewMode === 'proposed'
                  ? 'Source report only · proposed cuts not rendered'
                  : previewMode === 'optimized'
                    ? 'Optimized export'
                    : 'Original export'}{' '}
                · revision {reportExport?.sourceRevision}
              </p>
              {(() => {
                const r = report;
                return (
                  <>
                    <div className={styles.metrics + ' text-xs'}>
                      <div>
                        Duration
                        <br />
                        <b>{r.durationSec.toFixed(2)}s</b>
                      </div>
                      <div>
                        Loudness
                        <br />
                        <b>{r.integratedLufs ?? '—'} LUFS</b>
                      </div>
                      <div>
                        True peak
                        <br />
                        <b>{r.truePeakDb ?? '—'} dBTP</b>
                      </div>
                    </div>
                    <p className="mt-2 text-xs">Quiet final mix: {rangeText(r.quiet)}</p>
                    {r.boundaryGaps?.map((g) => (
                      <p key={g.afterShot + '/' + g.beforeShot} className="text-xs text-warn">
                        {g.afterShot} → {g.beforeShot}: {g.seconds.toFixed(2)}s activity gap
                        {g.protectedAction ? ' · protected visual action' : ''}; review pacing.
                      </p>
                    ))}
                    <p className="text-xs">Black: {rangeText(r.black)}</p>
                    <p className="text-xs">Frozen: {rangeText(r.freeze)}</p>
                    {r.warnings.map((w, i) => (
                      <p key={i} className="mt-1 text-xs text-warn">
                        {w}
                      </p>
                    ))}
                    <p className="mt-2 text-xs text-muted">
                      Technical report only. Quality, voice identity and product handling still require human
                      review.
                    </p>
                  </>
                );
              })()}
            </Card>
          )}
        </div>
      </div>
      {timeline}
      {p && (
        <Card data-ugc-surface="rail">
          <CardTitle>Editable cut plan</CardTitle>
          <div className="my-2 flex flex-wrap gap-4 text-sm">
            <label className="flex gap-1">
              <input
                type="checkbox"
                checked={p.normalize}
                onChange={(e) => onChange({ ...p, normalize: e.target.checked })}
              />
              Normalize speech loudness
            </label>
            <label className="flex gap-1">
              <input
                type="checkbox"
                checked={p.fade}
                onChange={(e) => onChange({ ...p, fade: e.target.checked })}
              />
              Short audio fades
            </label>
            <Button
              size="sm"
              onClick={() =>
                onChange({
                  ...p,
                  shots: p.shots.map((s) => ({
                    ...s,
                    startFrame: 0,
                    endFrame: s.frames,
                    narrationOffsetFrames: 0,
                  })),
                })
              }
            >
              Reset cuts
            </Button>
          </div>
          {p.shots.map((s) => {
            const shot = c.shots.find((x) => x.id === s.id);
            const lead = s.activity[0]?.startFrame ?? s.frames - 15,
              tail = s.activity.at(-1)?.endFrame ?? 15;
            const lockedAnimation = !!shot && animationProtected(c, shot);
            const canOffset =
              !!shot && !lockedAnimation && shot.mode !== 'dialogue' && audioRoute(shot).edit === 'narration';
            return (
              <div key={s.id} className="my-2 rounded-lg border border-border p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-sm">
                    {s.id} · {sec(s.endFrame - s.startFrame)} / {sec(s.frames)}
                  </b>
                  <label className="flex gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={s.protected || lockedAnimation}
                      disabled={disabled || lockedAnimation}
                      onChange={(e) =>
                        patch(
                          s.id,
                          e.target.checked
                            ? { protected: true, startFrame: 0, endFrame: s.frames }
                            : { protected: false },
                        )
                      }
                    />
                    {lockedAnimation ? 'Animation timing protected' : 'Protect full shot'}
                  </label>
                  <Button size="sm" onClick={() => setExpanded(expanded === s.id ? '' : s.id)}>
                    {expanded === s.id ? 'Hide' : 'Frames & trims'}
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  {s.reason} ·{' '}
                  {s.speechDetector === 'webrtc-vad'
                    ? 'Local VAD'
                    : s.speechDetector === 'not-speech'
                      ? 'Non-speech shot'
                      : 'Energy fallback'}
                </p>
                <div
                  className="relative my-2 h-6 overflow-hidden rounded bg-panel2"
                  aria-label={'Frame ranges for ' + s.id}
                >
                  <div
                    className="absolute inset-y-0 bg-accent/20"
                    style={{
                      left: (s.startFrame / s.frames) * 100 + '%',
                      width: ((s.endFrame - s.startFrame) / s.frames) * 100 + '%',
                    }}
                  />
                  {s.activity.map((a, j) => (
                    <div
                      key={j}
                      className="absolute bottom-0 h-2 bg-sky-400/80"
                      style={{
                        left: (a.startFrame / s.frames) * 100 + '%',
                        width: ((a.endFrame - a.startFrame) / s.frames) * 100 + '%',
                      }}
                    />
                  ))}
                  <span className="absolute inset-0 flex items-center justify-center text-xs">
                    {sec(s.startFrame)} → {sec(s.endFrame)}
                  </span>
                </div>
                {expanded === s.id && (
                  <div className="space-y-2">
                    {/* Sampled private media is a bounded inline JPEG, not a remote optimizer request. */}
                    {s.contactSheet && (
                      <img
                        src={s.contactSheet}
                        alt={s.id + ' sampled actual rendered frames in time order'}
                        className="max-h-64 rounded object-contain"
                      />
                    )}
                    <p className="text-xs text-muted">
                      Eight sampled frames, in time order. Small or brief defects may fall between samples.
                    </p>
                    <label className="block text-xs">
                      Trim start · frame {s.startFrame}
                      <input
                        aria-label={s.id + ' trim start'}
                        className="block w-full"
                        type="range"
                        min={0}
                        max={Math.max(0, Math.min(lead, s.endFrame - 15))}
                        step={1}
                        value={s.startFrame}
                        disabled={disabled || s.protected || lockedAnimation}
                        onChange={(e) => patch(s.id, { startFrame: Number(e.target.value) })}
                      />
                    </label>
                    <label className="block text-xs">
                      Trim end · frame {s.endFrame}
                      <input
                        aria-label={s.id + ' trim end'}
                        className="block w-full"
                        type="range"
                        min={Math.min(s.frames, Math.max(tail, s.startFrame + 15))}
                        max={s.frames}
                        step={1}
                        value={s.endFrame}
                        disabled={disabled || s.protected || lockedAnimation}
                        onChange={(e) => patch(s.id, { endFrame: Number(e.target.value) })}
                      />
                    </label>
                    {canOffset && (
                      <label className="block text-xs">
                        Narration J/L offset · {s.narrationOffsetFrames} frames (
                        {s.narrationOffsetFrames < 0
                          ? 'J-cut / earlier'
                          : s.narrationOffsetFrames > 0
                            ? 'L-cut / later'
                            : 'aligned'}
                        )
                        <input
                          aria-label={s.id + ' narration offset'}
                          className="block w-full"
                          type="range"
                          min={-15}
                          max={15}
                          step={1}
                          value={s.narrationOffsetFrames}
                          disabled={disabled}
                          onChange={(e) => patch(s.id, { narrationOffsetFrames: Number(e.target.value) })}
                        />
                      </label>
                    )}
                    <p className="text-xs text-muted">Protected activity: {rangeText(s.activity)}</p>
                    <p className="text-xs text-muted">Detected speech: {rangeText(s.speechActivity ?? [])}</p>
                    <p className="text-xs text-muted">
                      Black: {rangeText(s.black)} · Frozen: {rangeText(s.freeze)}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
          <p className="text-xs text-muted">
            Terracotta: retained video. Blue: protected audio activity. Trims never remove detected activity.
            J/L shifts only independent narration and reject clipped or overlapping speech.
          </p>
        </Card>
      )}
    </div>
  );
}
