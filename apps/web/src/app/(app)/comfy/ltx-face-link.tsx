'use client';
import { useState } from 'react';
import { useApi } from '@/lib/api';
import { Button, Badge, Notice } from '@/components/ui';
import { FaceComparison } from './face-refinement-comparison';

type LinkedJob = NonNullable<Parameters<typeof FaceComparison>[0]['job']>;
export type LtxFaceInfo = {
  id: string;
  filename: string;
  brandId: string | null;
  sourceWorkerLabel: string;
  target: { id: string; label: string; lastOk: boolean | null } | null;
  jobs: LinkedJob[];
};

export function LtxFaceLink({ jobId }: { jobId: string }) {
  const info = useApi<LtxFaceInfo>(`/comfy/face-refinement/ltx/${jobId}`, {
    refreshInterval: 4000,
    keepPreviousData: false,
  });
  const [compare, setCompare] = useState<string | null>(null);
  const data = info.data?.id === jobId ? info.data : undefined;
  const active = data?.jobs.find((j) => j.status === 'RUNNING' || j.status === 'QUEUED');
  const selected = data?.jobs.find((j) => j.id === compare && j.status === 'SUCCEEDED');
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border bg-panel p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={!data?.target || Boolean(active) || Boolean(info.error)}
          onClick={() => {
            window.location.hash = `face?ltxJobId=${encodeURIComponent(jobId)}`;
          }}
        >
          Refine Face
        </Button>
        <span className="text-xs text-muted">
          {data?.target ? `Refinement on ${data.target.label}` : 'RTX 3090 required'}
        </span>
      </div>
      {info.error ? <Notice tone="bad">{info.error.message}</Notice> : null}
      {active ? (
        <p className="text-xs text-muted" role="status">
          {active.progress?.detail ??
            (active.status === 'QUEUED' ? 'Waiting for RTX 3090' : 'Refining face…')}
        </p>
      ) : null}
      {data?.jobs.map((j) => (
        <div key={j.id} className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={j.status === 'SUCCEEDED' ? 'ok' : j.status === 'FAILED' ? 'bad' : 'neutral'}>
            {j.status}
          </Badge>
          <span>Refinement {j.id.slice(0, 8)}</span>
          {j.status === 'SUCCEEDED' ? (
            <>
              <Button size="sm" onClick={() => setCompare(compare === j.id ? null : j.id)}>
                {compare === j.id ? 'Hide comparison' : 'Before / after'}
              </Button>
              <a className="text-accent" href={`/api/v1/comfy/face-refinement/${j.id}/video?download=1`}>
                Download refined
              </a>
            </>
          ) : null}
          {j.error ? <span className="text-bad">{j.error}</span> : null}
        </div>
      ))}
      {selected ? (
        <FaceComparison key={selected.id} job={selected} endpoint="/comfy/face-refinement" />
      ) : null}
    </div>
  );
}
