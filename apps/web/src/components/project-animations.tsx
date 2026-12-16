'use client';
import Link from 'next/link';
import { useApi } from '@/lib/api';
import { Card, CardTitle } from '@/components/ui';
export function ProjectAnimations({ projectId }: { projectId: string }) {
  const jobs = useApi<{ id: string; name: string; status: string; detail: string; aspect: string }[]>(
    '/comfy/animations/projects/' + projectId + '/renders',
    { refreshInterval: 5000 },
  );
  return (
    <Card>
      <CardTitle>Project animations</CardTitle>
      <p className="text-sm text-muted">
        Create a product animation with the shared studio and keep the rendered clip linked to this project.
      </p>
      <Link
        className="inline-block text-sm text-accent my-2"
        href={'/comfy#animation?project=' + encodeURIComponent(projectId)}
      >
        + Add Animation
      </Link>
      {jobs.error && <p className="text-xs text-muted">{jobs.error.message}</p>}
      {jobs.data?.map((j) => (
        <div key={j.id} className="flex flex-wrap items-center gap-2 py-2 border-t border-border text-sm">
          <span className="flex-1">
            {j.name} · {j.aspect} · {j.status}
          </span>
          {j.status === 'READY' ? (
            <a className="text-accent" href={'/api/v1/comfy/animations/exports/' + j.id + '?download=1'}>
              Download MP4
            </a>
          ) : (
            <span className="text-xs text-muted">{j.detail}</span>
          )}
        </div>
      ))}
    </Card>
  );
}
