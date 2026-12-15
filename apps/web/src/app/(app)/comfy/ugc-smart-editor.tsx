'use client';
import { useState } from 'react';
import { Player } from '@remotion/player';
import { AbsoluteFill, Html5Video, Sequence } from 'remotion';
import { Button, Card, CardTitle } from '@/components/ui';
import {
  audioRoute,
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
  editKind?: 'original' | 'optimized';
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
            durationInFrames={s.duration}
            muted={muted}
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
  const frames = Math.max(1, Math.round((item.report?.durationSec ?? 0) * 30));
  return (
    <div className="space-y-2">
      <b className="text-sm">{label}</b>
      <div className="mx-auto max-w-[240px]">
        {item.report ? (
          <Player
            key={item.id}
            component={PreviewComposition}
            inputProps={{
              src: source(item.id),
              cuts: [{ sourceStart: 0, from: 0, duration: frames }],
              muted: false,
            }}
            fps={30}
            durationInFrames={frames}
            compositionWidth={1080}
            compositionHeight={1920}
            controls
            style={{ width: '100%' }}
          />
        ) : (
          <video controls className="w-full" src={source(item.id)} />
        )}
      </div>
      <p className="text-xs text-muted">
        {item.report?.durationSec.toFixed(2) ?? '—'}s · revision {item.sourceRevision}
      </p>
      <a className="text-xs text-accent" href={source(item.id)} download={item.id + '.mp4'}>
        Download MP4
      </a>
    </div>
  );
}
const sec = (frame: number) => (frame / 30).toFixed(2) + 's';
const rangeText = (ranges: { startFrame: number; endFrame: number }[]) =>
  ranges.length ? ranges.map((r) => sec(r.startFrame) + '–' + sec(r.endFrame)).join(', ') : 'None detected';
export function SmartEditor({
  campaign: c,
  exports,
  disabled,
  blockers,
  onChange,
  onAnalyze,
  onApply,
  onIssue,
}: {
  campaign: Campaign;
  exports: SmartExport[];
  disabled: boolean;
  blockers: AssemblyIssue[];
  onChange: (p: SmartPlan) => void;
  onAnalyze: () => void;
  onApply: () => void;
  onIssue: (i: AssemblyIssue) => void;
}) {
  const p = c.smartPlan;
  const [expanded, setExpanded] = useState('');
  const [originalChoice, setOriginalChoice] = useState('');
  const [optimizedChoice, setOptimizedChoice] = useState('');
  const rows = exports.filter((e) => e.campaignId === c.id);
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
  return (
    <div className="space-y-3">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Smart Edit Studio</CardTitle>
            <p className="text-xs text-muted">
              Analyze existing footage, protect actions, adjust cuts and assemble without new H3 renders.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={disabled || !!hard.length} onClick={onAnalyze}>
              Analyze footage + original preview
            </Button>
            <Button
              variant="primary"
              disabled={disabled || !p || !!issues.length || !!hard.length}
              onClick={onApply}
            >
              Apply smart edit
            </Button>
          </div>
        </div>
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
        {issues.map((e, i) => (
          <p key={i} className="mt-1 text-xs text-bad">
            {e}
          </p>
        ))}
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            ['Original', c.duration.toFixed(2) + 's'],
            ['Proposed', p ? (smartFrames(p) / 30).toFixed(2) + 's' : '—'],
            ['Removed', p ? Math.max(0, c.duration - smartFrames(p) / 30).toFixed(2) + 's' : '—'],
          ].map(([n, v]) => (
            <div className="rounded bg-panel2 p-2" key={n}>
              <p className="text-xs text-muted">{n}</p>
              <b className="text-lg">{v}</b>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">
          Local voice activity detection + silence detection and actual frame motion. No claim of semantic
          action recognition. Interior pauses remain; review the sampled frames and playback. Protected
          actions retain the full shot by default.
        </p>
      </Card>
      {p && (
        <Card>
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
          {p.shots.map((s, i) => {
            const shot = c.shots.find((x) => x.id === s.id);
            const lead = s.activity[0]?.startFrame ?? s.frames - 15,
              tail = s.activity.at(-1)?.endFrame ?? 15;
            const canOffset = !!shot && shot.mode !== 'dialogue' && audioRoute(shot).edit === 'narration';
            return (
              <div key={s.id} className="my-2 rounded-lg border border-border p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-sm">
                    {s.id} · {sec(s.endFrame - s.startFrame)} / {sec(s.frames)}
                  </b>
                  <label className="flex gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={s.protected}
                      onChange={(e) =>
                        patch(
                          s.id,
                          e.target.checked
                            ? { protected: true, startFrame: 0, endFrame: s.frames }
                            : { protected: false },
                        )
                      }
                    />
                    Protect full shot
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
                  className="relative my-2 h-8 overflow-hidden rounded bg-panel2"
                  aria-label={'Frame ranges for ' + s.id}
                >
                  <div
                    className="absolute inset-y-0 bg-violet-500/30"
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
                        disabled={disabled || s.protected || i === 0}
                        onChange={(e) => patch(s.id, { startFrame: Number(e.target.value) })}
                      />
                    </label>
                    <label className="block text-xs">
                      Trim end · frame {s.endFrame}
                      <input
                        aria-label={s.id + ' trim end'}
                        className="block w-full"
                        type="range"
                        min={Math.min(
                          s.frames,
                          Math.max(tail, s.startFrame + 15, i === 0 ? Math.min(90, s.frames) : 0),
                        )}
                        max={s.frames}
                        step={1}
                        value={s.endFrame}
                        disabled={disabled || s.protected}
                        onChange={(e) => patch(s.id, { endFrame: Number(e.target.value) })}
                      />
                    </label>
                    {i === 0 && (
                      <p className="text-xs text-muted">Opening frames protected for disclosure.</p>
                    )}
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
            Violet: retained video. Blue: protected audio activity. Trims never remove detected activity. J/L
            shifts only independent narration and reject clipped or overlapping speech.
          </p>
        </Card>
      )}
      {p && sourcePreview && !issues.length && cuts.every((s) => s.duration > 0) && (
        <Card>
          <CardTitle>Proposed visual cuts · Remotion</CardTitle>
          <div className="mx-auto max-w-[240px]">
            <Player
              key={JSON.stringify(cuts)}
              component={PreviewComposition}
              inputProps={{ src: source(sourcePreview.id), cuts, muted: true }}
              fps={30}
              durationInFrames={Math.max(1, smartFrames(p))}
              compositionWidth={1080}
              compositionHeight={1920}
              controls
              style={{ width: '100%' }}
            />
          </div>
          <p className="text-xs text-muted">
            Muted visual preview using the same frame plan as FFmpeg. Apply smart edit to hear the real
            mastered mix and narration overlaps.
          </p>
        </Card>
      )}
      {!!rows.length && (
        <Card>
          <CardTitle>Original versus optimized</CardTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            {original && (
              <div>
                <label className="text-xs">
                  Original version
                  <select
                    className="block w-full rounded border border-border bg-panel2 p-1 text-xs"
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
              </div>
            )}
            {optimizedExport && (
              <div>
                <label className="text-xs">
                  Optimized version
                  <select
                    className="block w-full rounded border border-border bg-panel2 p-1 text-xs"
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
              </div>
            )}
          </div>
          {optimizedExport &&
            original &&
            optimizedExport.report?.sourceExportId &&
            optimizedExport.report.sourceExportId !== original.id && (
              <p className="text-xs text-amber-400">
                These exports use different original snapshots; select the matching original for a fair
                comparison.
              </p>
            )}
        </Card>
      )}
      {(optimizedExport?.report ?? original?.report) && (
        <Card>
          <CardTitle>Final quality report</CardTitle>
          {(() => {
            const r = (optimizedExport?.report ?? original?.report)!;
            return (
              <>
                <div className="grid grid-cols-3 gap-2 text-xs">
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
                  <p key={g.afterShot + '/' + g.beforeShot} className="text-xs text-amber-400">
                    {g.afterShot} → {g.beforeShot}: {g.seconds.toFixed(2)}s activity gap
                    {g.protectedAction ? ' · protected visual action' : ''}; review pacing.
                  </p>
                ))}
                <p className="text-xs">Black: {rangeText(r.black)}</p>
                <p className="text-xs">Frozen: {rangeText(r.freeze)}</p>
                {r.warnings.map((w, i) => (
                  <p key={i} className="mt-1 text-xs text-amber-400">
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
  );
}
