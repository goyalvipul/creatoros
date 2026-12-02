'use client';
import Link from 'next/link';
import { useApi } from '@/lib/api';
export function BacklogSource({
  source,
}: {
  source: { id: string; concept: string; styleReferenceId: string | null };
}) {
  const ref = useApi<{ mime: string; base64: string }>(
    source.styleReferenceId ? '/content/backlog/style/' + source.styleReferenceId : null,
    { keepPreviousData: false },
  );
  return (
    <section className="mt-4 rounded-xl border border-border bg-panel p-4">
      <h2 className="font-semibold">Backlog source</h2>
      <p className="text-sm">{source.concept}</p>
      {source.styleReferenceId && (
        <div className="mt-2 flex items-center gap-3">
          {ref.data && (
            <img
              className="h-20 w-24 rounded-md object-contain"
              src={'data:' + ref.data.mime + ';base64,' + ref.data.base64}
              alt="Original backlog style reference"
            />
          )}
          <p className="text-xs text-muted">
            Style reference only · canonical creator identity is separate.
            {ref.error ? ' Preview unavailable.' : ''}
          </p>
        </div>
      )}
      <Link href="/content?tab=backlog" className="mt-2 inline-block text-xs underline text-accent">
        Open backlog
      </Link>
    </section>
  );
}
