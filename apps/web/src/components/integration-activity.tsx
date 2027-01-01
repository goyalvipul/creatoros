'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnalysisReview } from '@/components/telegram-workflows-card';
import { McpDiagnosticHistory } from '@/components/mcp-events-card';
import { Badge, Button } from '@/components/ui';
import { useApi } from '@/lib/api';
import { when } from '@/lib/format';

type Entry = {
  id: string;
  kind: string;
  label: string;
  status: string;
  detail: string | null;
  result: unknown;
  analysisOnly: boolean;
  createdAt: string;
};

export function IntegrationActivity({ source }: { source: 'telegram' | 'chatgpt' }) {
  const [offset, setOffset] = useState(0);
  const search = useSearchParams();
  const subject = search.get('subject');
  const [analysis, setAnalysis] = useState<string | null>(
    source === 'telegram' && subject && /^[0-9a-f-]{36}$/i.test(subject) ? subject : null,
  );
  const { data, error, isLoading } = useApi<{ items: Entry[]; hasMore: boolean }>(
    '/system/integration-activity',
    { query: { source, offset }, keepPreviousData: false },
  );
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error.message}
        </p>
      )}
      {isLoading && <p className="text-sm text-muted">Loading activity…</p>}
      {data && data.items.length === 0 && <p className="text-sm text-muted">No activity.</p>}
      <ul className="divide-y divide-border">
        {data?.items.map((entry) => (
          <li key={entry.kind + entry.id} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{entry.label.replaceAll('_', ' ')}</span>
              <Badge>{entry.status}</Badge>
              <span className="ml-auto text-xs text-muted">{when(entry.createdAt)}</span>
            </div>
            {entry.detail && <p className="whitespace-pre-wrap text-muted">{entry.detail}</p>}
            {entry.result != null && (
              <details>
                <summary className="cursor-pointer">Result</summary>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                  {JSON.stringify(entry.result, null, 2)}
                </pre>
              </details>
            )}
            {entry.kind === 'telegram' && entry.analysisOnly && entry.status === 'READY' && (
              <>
                <Button size="sm" onClick={() => setAnalysis(analysis === entry.id ? null : entry.id)}>
                  {analysis === entry.id ? 'Close analysis' : 'Review analysis'}
                </Button>
                {analysis === entry.id && <AnalysisReview id={entry.id} />}
              </>
            )}
          </li>
        ))}
      </ul>
      {(offset > 0 || data?.hasMore) && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={offset === 0}
            onClick={() => {
              setOffset(Math.max(0, offset - 50));
              setAnalysis(null);
            }}
          >
            Newer
          </Button>
          <Button
            size="sm"
            disabled={!data?.hasMore}
            onClick={() => {
              setOffset(offset + 50);
              setAnalysis(null);
            }}
          >
            Older
          </Button>
        </div>
      )}
      {source === 'chatgpt' && <McpDiagnosticHistory />}
    </div>
  );
}
