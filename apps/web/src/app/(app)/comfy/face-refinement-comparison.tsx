'use client';

import { useRef, useState } from 'react';
import { Badge, Button, Card, CardTitle, Notice } from '@/components/ui';

type ComparisonJob = {
  id: string;
  status: string;
  error: string | null;
  progress?: { detail: string };
  face: {
    sourceName: string;
    source: { width: number; height: number; fps: string; duration: number; frames?: number };
    options: { denoise?: number; blend?: number; crop?: number; vosr?: boolean; crf?: number };
  };
};

export function parseComparisonFps(value: string): number | null {
  const [numerator, denominator = '1'] = String(value).split('/');
  const fps = Number(numerator) / Number(denominator);
  return Number.isFinite(fps) && fps > 0 ? fps : null;
}

export function FaceComparison({ job, endpoint }: { job?: ComparisonJob; endpoint: string }) {
  const original = useRef<HTMLVideoElement>(null);
  const refined = useRef<HTMLVideoElement>(null);
  const [view, setView] = useState<'side' | 'split' | 'zoom'>('side');
  const [wipe, setWipe] = useState(50);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [linked, setLinked] = useState(false);
  const linkedRef = useRef(false);
  const [error, setError] = useState('');
  if (!job) {
    return (
      <Card className="min-w-0">
        <CardTitle>Before / after</CardTitle>
        <div className="grid min-h-40 place-items-center rounded-lg border border-dashed border-border bg-panel2 p-4 text-center text-sm text-muted">
          Select a refinement job or queue a source video to inspect the result here.
        </div>
      </Card>
    );
  }
  const complete = job.status === 'SUCCEEDED';
  const fps = parseComparisonFps(job.face.source.fps);
  const duration = Math.max(0, job.face.source.duration);
  const safeTime = Math.max(0, Math.min(time, duration));
  const mode = complete ? view : 'side';
  const aspect =
    job.face.source.width > 0 && job.face.source.height > 0
      ? job.face.source.width / job.face.source.height
      : 16 / 9;
  const seek = (next: number) => {
    const target = Math.max(0, Math.min(next, duration));
    for (const video of [original.current, refined.current]) {
      if (video && video.readyState > 0)
        video.currentTime = Math.min(target, Number.isFinite(video.duration) ? video.duration : target);
    }
    setTime(target);
  };
  const pause = () => {
    original.current?.pause();
    refined.current?.pause();
    setPlaying(false);
  };
  async function playBoth() {
    const left = original.current;
    const right = refined.current;
    if (!left || (complete && !right)) return;
    setError('');
    try {
      if (right) {
        right.muted = true;
        if (right.readyState > 0)
          right.currentTime = Math.min(
            left.currentTime,
            Number.isFinite(right.duration) ? right.duration : left.currentTime,
          );
      }
      linkedRef.current = true;
      setLinked(true);
      await Promise.all([left.play(), ...(right ? [right.play()] : [])]);
      setPlaying(true);
    } catch {
      linkedRef.current = false;
      setLinked(false);
      pause();
      setError('Playback could not start. Wait for both videos to load, then try again.');
    }
  }
  const mediaClass = 'block h-full w-full object-contain';
  return (
    <Card className="min-w-0 !p-0">
      <header className="space-y-2 border-b border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Before / after</h2>
          <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-panel2 p-0.5">
            {(['side', 'split', 'zoom'] as const).map((item) => (
              <Button
                key={item}
                size="sm"
                variant={mode === item ? 'primary' : 'ghost'}
                disabled={!complete && item !== 'side'}
                aria-pressed={mode === item}
                onClick={() => {
                  pause();
                  setView(item);
                }}
              >
                {item === 'side' ? 'Side-by-side' : item === 'split' ? 'Split wipe' : 'Center zoom 2.5×'}
              </Button>
            ))}
          </div>
        </div>
        <p className="break-all text-xs font-medium">{job.face.sourceName}</p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>
            {job.face.source.width} × {job.face.source.height} · {job.face.source.fps} FPS ·{' '}
            {duration.toFixed(2)}s
          </span>
          {job.face.options.denoise !== undefined && <Badge>Denoise {job.face.options.denoise}</Badge>}
          {job.face.options.blend !== undefined && <Badge>Blend {job.face.options.blend}</Badge>}
          {job.face.options.crop !== undefined && <Badge>{job.face.options.crop}px</Badge>}
          {job.face.options.vosr !== undefined && (
            <Badge tone={job.face.options.vosr ? 'accent' : 'neutral'}>
              VOSR2 {job.face.options.vosr ? 'on' : 'off'}
            </Badge>
          )}
        </div>
      </header>
      <div
        className={
          'relative overflow-hidden bg-[#141412] ' +
          (mode === 'side' ? 'grid grid-cols-1 gap-px sm:grid-cols-2' : '')
        }
      >
        <div className="relative min-w-0 overflow-hidden" style={{ aspectRatio: aspect, maxHeight: '52vh' }}>
          <video
            key={job.id + '-original'}
            ref={original}
            controls={mode === 'side'}
            playsInline
            preload="metadata"
            className={mediaClass}
            style={{ transform: mode === 'zoom' ? 'scale(2.5)' : undefined }}
            src={'/api/v1' + endpoint + '/' + encodeURIComponent(job.id) + '/video?original=1'}
            onTimeUpdate={() => {
              const left = original.current;
              const right = refined.current;
              if (!left) return;
              setTime(left.currentTime);
              if (
                linkedRef.current &&
                right &&
                right.readyState > 0 &&
                Math.abs(right.currentTime - left.currentTime) > 0.15
              )
                right.currentTime = left.currentTime;
            }}
            onPlay={() => {
              setPlaying(true);
              const right = refined.current;
              if (linkedRef.current && right?.paused) {
                right.muted = true;
                right.currentTime = original.current?.currentTime ?? 0;
                void right.play().catch(() => {
                  pause();
                  setError('Refined playback could not start.');
                });
              }
            }}
            onPause={() => {
              setPlaying(false);
              if (linkedRef.current) refined.current?.pause();
            }}
            onEnded={() => {
              if (linkedRef.current) refined.current?.pause();
              if (loop) {
                seek(0);
                void playBoth();
              }
            }}
            onError={() => setError('Original video could not be loaded. Check source availability.')}
          />
          <span className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-black/75 px-2 py-1 text-[10px] font-semibold uppercase text-white">
            Original
          </span>
        </div>
        {complete ? (
          <div
            className={
              mode === 'side' ? 'relative min-w-0 overflow-hidden' : 'absolute inset-0 overflow-hidden'
            }
            style={
              mode === 'side'
                ? { aspectRatio: aspect, maxHeight: '52vh' }
                : { clipPath: 'inset(0 0 0 ' + wipe + '%)' }
            }
          >
            <video
              key={job.id + '-refined'}
              ref={refined}
              controls={mode === 'side'}
              playsInline
              preload="metadata"
              className={mediaClass}
              style={{ transform: mode === 'zoom' ? 'scale(2.5)' : undefined }}
              src={'/api/v1' + endpoint + '/' + encodeURIComponent(job.id) + '/video'}
              muted={linked}
              onError={() => setError('Refined video could not be loaded. Check output availability.')}
            />
            <span className="pointer-events-none absolute right-2 top-2 z-10 rounded bg-[#a34529] px-2 py-1 text-[10px] font-semibold uppercase text-white">
              Refined
            </span>
          </div>
        ) : (
          <div className="grid min-h-32 place-items-center p-4 text-center text-sm text-white/80">
            <div>
              <strong>{job.status}</strong>
              <p className="mt-1 text-xs">
                {job.error || job.progress?.detail || 'Final output appears after all chunks are verified.'}
              </p>
            </div>
          </div>
        )}
        {mode !== 'side' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
            style={{ left: wipe + '%' }}
          />
        )}
      </div>
      <div className="space-y-2 bg-[#1d1c19] p-3 text-white">
        {mode !== 'side' && (
          <label className="flex items-center gap-2 text-xs">
            Split position{' '}
            <input
              aria-label="Split position"
              className="min-w-0 flex-1 accent-[#e88b68]"
              type="range"
              min="0"
              max="100"
              value={wipe}
              onChange={(e) => setWipe(Number(e.target.value))}
            />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="rounded bg-white/10 px-3 py-1 text-xs font-medium hover:bg-white/20"
            onClick={() => (playing ? pause() : void playBoth())}
          >
            {playing ? 'Pause' : complete ? 'Play both from same time' : 'Play original'}
          </button>
          <button
            type="button"
            className="rounded bg-white/10 px-2 py-1 text-xs disabled:opacity-40"
            disabled={!fps}
            onClick={() => {
              pause();
              if (fps) seek(safeTime - 1 / fps);
            }}
          >
            −1 frame
          </button>
          <button
            type="button"
            className="rounded bg-white/10 px-2 py-1 text-xs disabled:opacity-40"
            disabled={!fps}
            onClick={() => {
              pause();
              if (fps) seek(safeTime + 1 / fps);
            }}
          >
            +1 frame
          </button>
          <input
            aria-label="Synchronized playback position"
            className="min-w-24 flex-1 accent-[#e88b68]"
            type="range"
            min="0"
            max={duration || 1}
            step={fps ? 1 / fps : 0.01}
            value={safeTime}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span className="font-mono text-xs tabular-nums">
            {safeTime.toFixed(2)} / {duration.toFixed(2)}s
            {fps
              ? ' · Frame ≈ ' +
                Math.min(
                  job.face.source.frames
                    ? job.face.source.frames - 1
                    : Math.max(0, Math.ceil(duration * fps) - 1),
                  Math.floor(safeTime * fps),
                )
              : ''}
          </span>
          <button
            type="button"
            aria-pressed={loop}
            className={'rounded px-2 py-1 text-xs ' + (loop ? 'bg-[#a34529]' : 'bg-white/10')}
            onClick={() => setLoop(!loop)}
          >
            Loop
          </button>
        </div>
      </div>
      <footer className="space-y-2 p-3">
        {error && <Notice tone="bad">{error}</Notice>}
        <p className="text-xs text-muted">
          Frame steps are approximate browser seeks.{' '}
          {mode === 'zoom' ? 'Centered zoom for visual inspection; not automatic face tracking.' : ''}
        </p>
        {complete && linked && mode === 'side' && (
          <Button
            size="sm"
            onClick={() => {
              pause();
              linkedRef.current = false;
              setLinked(false);
              if (refined.current) refined.current.muted = false;
            }}
          >
            Unlink playback
          </Button>
        )}
        {complete && (
          <a
            className="text-sm font-medium text-accent underline"
            href={'/api/v1' + endpoint + '/' + encodeURIComponent(job.id) + '/video?download=1'}
          >
            Download final MP4
          </a>
        )}
      </footer>
    </Card>
  );
}
