'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/api';

type Brand = { id: string; name: string };
type Observation = {
  snapshotId: string;
  publicationId: string;
  platform: string;
  title: string;
  publishedAt: string;
  observedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  impressions: number | null;
  watchTimeSeconds: number | null;
  avgViewPct: number | null;
};
type Run = { id: string; agentId: string; state: string };
type Usage = { agentId: string; tasks: number; images: number; vidiqReserved: number };
export function AgentAnalytics({
  brands,
  agents,
  runs,
  readyCount,
  usage,
}: {
  brands: Brand[];
  agents: { id: string; name: string; config: { brandId: string } }[];
  runs: Run[];
  readyCount: number;
  usage: Usage[];
}) {
  const [brand, setBrand] = useState('');
  const [days, setDays] = useState(30);
  const { data, error } = useApi<Observation[]>(
    brand ? '/integrations/ai-gateway/agent-studio/analytics/' + brand : null,
    { query: { days }, keepPreviousData: false },
  );
  const terminal = runs.filter((r) => ['COMPLETED', 'FAILED', 'STOPPED'].includes(r.state));
  const completed = terminal.filter((r) => r.state === 'COMPLETED').length;
  const usageTotals = usage.reduce(
    (a, b) => ({
      tasks: a.tasks + b.tasks,
      images: a.images + b.images,
      credits: a.credits + b.vidiqReserved,
    }),
    { tasks: 0, images: 0, credits: 0 },
  );
  const fmt = (n: number | null) => (n === null ? '—' : n.toLocaleString());
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Agent analytics</h2>
        <p className="text-sm text-muted">
          Execution outcomes, admitted resources and verified publication observations.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Completed runs', completed + ' / ' + terminal.length],
          ['Linked READY projects', readyCount],
          ['Task admissions today', usageTotals.tasks],
          ['Reserved vidIQ today', usageTotals.credits],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-panel p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-1 text-2xl font-semibold">{value}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        Run figures use the latest dashboard history (up to 100 runs). Usage counts admissions/reservations,
        not provider spend. A completed non-video run is not a READY project.
      </p>
      <div className="rounded-xl border border-border bg-panel p-4">
        <h3 className="font-semibold">Resource usage by agent · today</h3>
        {usage.length ? (
          usage.map((u) => (
            <div key={u.agentId} className="mt-3 border-t border-border pt-3 text-sm">
              <strong>{agents.find((a) => a.id === u.agentId)?.name ?? 'Agent'}</strong>
              <p className="text-muted">
                {u.tasks} task admissions · {u.images} image admissions · {u.vidiqReserved} reserved vidIQ
                credits
              </p>
            </div>
          ))
        ) : (
          <p className="text-sm text-muted">No admitted tasks today.</p>
        )}
      </div>
      <div className="space-y-3 rounded-xl border border-border bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Published content performance</h3>
          <Link href="/analytics" className="text-sm underline">
            Open channel analytics
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            Creator
            <select
              className="mt-1 block w-full rounded-lg border border-border bg-panel p-2"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
            >
              <option value="">Select creator</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Published in last
            <select
              className="mt-1 block w-full rounded-lg border border-border bg-panel p-2"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {[7, 30, 60, 90].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
        </div>
        {!brand && <p className="text-sm text-muted">Choose a creator to see verified post metrics.</p>}
        {brand && !data && !error && (
          <p role="status" className="text-sm text-muted">
            Loading observations…
          </p>
        )}
        {error && (
          <p role="alert" className="text-bad text-sm">
            {error.message}
          </p>
        )}
        {data?.length === 0 && (
          <p className="text-sm text-muted">
            No verified publication snapshots in this window. Sync the creator accounts first.
          </p>
        )}
        {data && data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-xs">
              <thead className="text-muted">
                <tr>
                  {[
                    'Publication',
                    'Views',
                    'Likes',
                    'Comments',
                    'Shares',
                    'Impressions',
                    'Watch time (s)',
                    'Avg view %',
                  ].map((h) => (
                    <th key={h} className="p-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((o) => (
                  <tr key={o.snapshotId} className="border-t border-border">
                    <td className="p-2">
                      <strong>{o.title}</strong>
                      <p className="text-muted">
                        {o.platform} · published {new Date(o.publishedAt).toLocaleDateString()}
                      </p>
                      <p className="text-muted">Observed {new Date(o.observedAt).toLocaleString()}</p>
                    </td>
                    {[
                      o.views,
                      o.likes,
                      o.comments,
                      o.shares,
                      o.impressions,
                      o.watchTimeSeconds,
                      o.avgViewPct,
                    ].map((n, i) => (
                      <td key={i} className="p-2 tabular-nums">
                        {fmt(n)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted">
          Up to 30 latest verified snapshots, one per publication. Missing values stay unknown. Use an
          Analytics agent to generate proposed lessons; review them in Memory.
        </p>
      </div>
    </section>
  );
}
