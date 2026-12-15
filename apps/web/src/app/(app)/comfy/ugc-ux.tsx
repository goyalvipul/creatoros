'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';

export function UgcRunStatus({
  run,
  busy,
  pollError,
  lastPoll,
}: {
  run?: { id: string; status: string; detail: string; startedAt?: string } | null;
  busy: string;
  pollError: string;
  lastPoll: number | null;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const active = run?.status === 'RUNNING' || run?.status === 'QUEUED';
  if (!run && !busy && !pollError) return null;
  const elapsed =
    run?.startedAt && active ? Math.max(0, Math.floor((now - Date.parse(run.startedAt)) / 1000)) : null;
  const stale = active && lastPoll !== null && now - lastPoll > 15000;
  return (
    <div
      aria-live="polite"
      role="status"
      className={
        'min-w-0 rounded-lg border bg-panel p-3 ' +
        (pollError || run?.status === 'FAILED' ? 'border-amber-500/60' : 'border-border')
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
          {(active || busy) && (
            <span
              className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-accent border-r-transparent"
              aria-hidden="true"
            />
          )}
          {busy
            ? busy + '…'
            : run?.status === 'SUCCEEDED'
              ? 'Production completed'
              : run?.status === 'FAILED'
                ? 'Production failed'
                : run?.status === 'STOPPED'
                  ? 'Production stopped'
                  : run?.status === 'QUEUED'
                    ? 'Waiting for server worker'
                    : 'Production running'}
        </div>
        {elapsed !== null && Number.isFinite(elapsed) && (
          <span className="font-mono text-xs text-muted">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed
          </span>
        )}
      </div>
      {run && <p className="mt-1 break-words text-xs">{run.detail}</p>}
      {active && (
        <p className="mt-1 text-xs text-muted">
          Server-side processing. The current step may take several minutes; no estimated percentage is
          available.
        </p>
      )}
      {pollError || stale ? (
        <p className="mt-1 break-words text-xs text-bad">
          Live status connection interrupted. {pollError} Do not submit a duplicate job; status will reconnect
          automatically.
        </p>
      ) : (
        lastPoll !== null && (
          <p className="mt-1 text-xs text-muted">
            Last status check {new Date(lastPoll).toLocaleTimeString()}
          </p>
        )
      )}
    </div>
  );
}

export function UgcMediaVideo({
  src,
  className = '',
  muted = false,
}: {
  src: string;
  className?: string;
  muted?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');
  return (
    <div className="relative min-w-0 w-full">
      <video
        key={src + ':' + attempt}
        src={src}
        controls
        playsInline
        preload="metadata"
        muted={muted}
        className={className}
        onLoadStart={() => {
          setState('loading');
          setMessage('');
        }}
        onLoadedData={() => setState('ready')}
        onError={(e) => {
          setMessage(e.currentTarget.error?.message || 'The media could not be loaded or decoded.');
          setState('error');
        }}
      />
      {state === 'loading' && (
        <p role="status" className="mt-1 text-center text-xs text-muted">
          Loading video…
        </p>
      )}
      {state === 'error' && (
        <div role="alert" className="mt-2 rounded border border-border bg-panel p-2 text-sm">
          <p className="text-bad">Preview failed. {message}</p>
          <Button size="sm" onClick={() => setAttempt((x) => x + 1)}>
            Retry playback
          </Button>{' '}
          <a className="text-accent text-xs" href={src} target="_blank" rel="noreferrer">
            Open media
          </a>
        </div>
      )}
    </div>
  );
}
