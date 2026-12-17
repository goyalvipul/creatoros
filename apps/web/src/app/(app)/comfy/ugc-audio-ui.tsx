'use client';
import { useRef, useState } from 'react';
import { Pause, Play, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui';
import { needsVoice, speechFits, type Shot } from './ugc-v2-model';
import type { StoryboardStatus } from './ugc-storyboard-ui';
import styles from './ugc-audio.module.css';
export type RecordingJob = {
  id: string;
  status: string;
  durationMs?: number;
  error?: string;
  profileId?: string | null;
  profileRevision?: string | null;
  workerId?: string | null;
  profileName?: string | null;
  speed?: number | null;
};
export function recordingIdentity(j?: RecordingJob) {
  return j?.profileId &&
    j.profileRevision &&
    j.workerId &&
    typeof j.speed === 'number' &&
    Number.isFinite(j.speed)
    ? JSON.stringify([j.workerId, j.profileId, j.profileRevision, j.speed])
    : null;
}
export function recordingStatus(s: Shot, j?: RecordingJob): StoryboardStatus {
  if (!s.voiceJob && !needsVoice(s)) return { label: 'Not required', tone: 'neutral' };
  if (!s.voiceJob && s.voiceRequest) return { label: 'Submission uncertain', tone: 'warning' };
  if (!s.voiceJob && !s.script.trim()) return { label: 'Script missing', tone: 'warning' };
  if (!s.voiceJob) return { label: 'Missing recording', tone: 'warning' };
  if (!j) return { label: 'Status unavailable', tone: 'warning' };
  if (j.status === 'QUEUED' || j.status === 'RUNNING')
    return { label: j.status === 'QUEUED' ? 'Queued' : 'Recording', tone: 'active' };
  if (j.status === 'FAILED') return { label: 'Recording failed', tone: 'error' };
  if (j.status === 'CANCELLED') return { label: 'Cancelled', tone: 'warning' };
  if (j.status === 'SUCCEEDED') {
    if (typeof j.durationMs !== 'number' || !Number.isFinite(j.durationMs) || j.durationMs <= 0)
      return { label: 'Duration unverified', tone: 'warning' };
    if (!speechFits(j, s.durationSec)) return { label: 'Too long', tone: 'error' };
    return { label: 'Ready · ' + j.durationMs + ' ms', tone: 'success' };
  }
  return { label: j.status, tone: 'neutral' };
}
function clock(seconds: number) {
  const n = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
}
export function RecordingPlayer({
  jobId,
  label,
  durationMs,
}: {
  jobId: string;
  label: string;
  durationMs?: number;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState('');
  const total = duration || ((durationMs ?? 0) > 0 ? (durationMs ?? 0) / 1000 : 0);
  async function toggle() {
    const el = ref.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    try {
      setError('');
      // Pause another recording in the current UGC audio page/dialog, not unrelated browser tabs.
      const scope = el.closest('[data-ugc-audio-scope]') ?? el.closest('dialog');
      scope?.querySelectorAll('audio').forEach((a) => {
        if (a !== el) a.pause();
      });
      await el.play();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to play recording.');
    }
  }
  return (
    <div className="min-w-0 space-y-2">
      <audio
        ref={ref}
        preload="none"
        src={'/api/v1/comfy/jobs/' + jobId + '/audio'}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) =>
          setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)
        }
        onError={() => {
          setPlaying(false);
          setError('Recording could not be loaded. Check the saved audio or worker connection.');
        }}
      />
      <div className={styles.player}>
        <button
          type="button"
          className={styles.play}
          aria-label={(playing ? 'Pause ' : 'Play ') + label}
          onClick={() => void toggle()}
        >
          {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
        </button>
        <input
          type="range"
          min={0}
          max={total || 1}
          step={0.01}
          value={Math.min(position, total || 1)}
          disabled={!duration}
          aria-label={'Seek ' + label}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (ref.current) {
              ref.current.currentTime = value;
              setPosition(value);
            }
          }}
        />
        <span className="shrink-0 font-mono text-xs text-muted tabular-nums">
          {clock(position)} / {clock(total)}
        </span>
      </div>
      {error && (
        <div role="alert" className={styles.message + ' space-y-2 text-xs'} data-tone="error">
          <p>{error}</p>
          <Button
            size="sm"
            onClick={() => {
              setError('');
              ref.current?.load();
              void toggle();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" /> Retry playback
          </Button>
        </div>
      )}
    </div>
  );
}
