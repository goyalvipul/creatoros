'use client';

import { useState } from 'react';
import { ApiError, post, refresh, useApi } from '@/lib/api';
import { Button } from '@/components/ui';

type Preview = {
  state: 'preview' | 'waiting' | 'queued' | 'inactive' | 'unavailable';
  revision: string | null;
  mime: string | null;
  step: number | null;
  total: number | null;
  node: string | null;
};

/** Mounted only for the selected active job. ComfyUI previews may be approximate latent frames. */
export function ComfyLivePreview({ jobId, status }: { jobId: string; status: string }) {
  const active = status === 'RUNNING' || status === 'QUEUED';
  const preview = useApi<Preview>(active ? '/comfy/h3/jobs/' + jobId + '/live-preview' : null, {
    refreshInterval: status === 'RUNNING' ? 2000 : 0,
    refreshWhenHidden: false,
    dedupingInterval: 1000,
    keepPreviousData: false,
  });
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  if (!active) return null;
  const p = preview.data;
  const frame = p?.revision
    ? '/api/v1/comfy/h3/jobs/' + jobId + '/live-frame?v=' + encodeURIComponent(p.revision)
    : null;
  return (
    <section className="mt-3 space-y-2 rounded-xl border border-border bg-panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">Live render preview</h4>
        <Button
          size="sm"
          variant="danger"
          busy={stopping}
          onClick={async () => {
            if (!window.confirm('Stop this exact render? The unfinished video may be lost.')) return;
            setStopping(true);
            setError('');
            try {
              await post('/comfy/h3/jobs/' + jobId + '/live-stop');
              await refresh('/comfy/h3', '/comfy/production-runs');
              setError('Stop requested. Waiting for ComfyUI to confirm.');
            } catch (e) {
              setError(e instanceof ApiError ? e.message : 'Stop could not be confirmed.');
            } finally {
              setStopping(false);
            }
          }}
        >
          Stop render
        </Button>
      </div>
      {frame ? (
        p?.mime === 'video/mp4' ? (
          <video
            key={frame}
            src={frame}
            autoPlay
            muted
            loop
            controls
            playsInline
            className="max-h-80 w-full rounded-lg object-contain bg-black"
          />
        ) : (
          <img
            src={frame}
            alt="Current ComfyUI sampler preview"
            className="max-h-80 w-full rounded-lg object-contain bg-black"
          />
        )
      ) : (
        <p className="text-xs text-muted">
          {status === 'QUEUED' || p?.state === 'queued'
            ? 'Waiting for GPU.'
            : p?.state === 'unavailable' || preview.error
              ? 'Preview connection unavailable. The render may still be running.'
              : 'Waiting for a preview frame. ComfyUI must have sampler previews enabled.'}
        </p>
      )}
      {p?.step != null && p.total != null && (
        <p className="text-xs text-muted">
          Sampler step {p.step} / {p.total}
          {p.node ? ' · Node ' + p.node : ''}
        </p>
      )}
      <p className="text-xs text-muted">
        Preview frames can be approximate and may differ from the finished video.
      </p>
      {error && (
        <p role="status" className="text-xs text-muted">
          {error}
        </p>
      )}
    </section>
  );
}
