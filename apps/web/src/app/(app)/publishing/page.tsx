'use client';

import clsx from 'clsx';
import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useMe } from '@/components/shell';
import { useWorkspace } from '@/lib/workspace';
import { uxV5 } from '@/components/ux-v5-flag';
import { ActivityList, PublishStat, VariantBoard } from '@/components/publish-board';
import { VideoThumb } from '@/components/video-thumb';
import { PlatformLogo } from '@/components/platform-logo';
import {
  ActionButton,
  Async,
  Button,
  Card,
  CardTitle,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  FormDialog,
  Input,
  Notice,
  Options,
  PageHeader,
  Provenance,
  Select,
  Spinner,
  StateBadge,
  Tabs,
} from '@/components/ui';
import { PublishFields, publishHashtags, publishPrivacy } from '@/components/publish-fields';
import { del, post, refresh, useApi } from '@/lib/api';
import { dateInput, title as titleCase, when } from '@/lib/format';
import { VARIANT_TYPES, useAccounts } from '@/lib/options';

const cellTone: Record<string, string> = {
  NOT_APPLICABLE: 'text-muted/50',
  PUBLISHED_VERIFIED: 'bg-ok/15 text-ok',
  PUBLISHED_MANUAL: 'bg-ok/10 text-ok',
  READY: 'bg-info/15 text-info',
  SCHEDULED: 'bg-info/15 text-info',
  PLANNED: 'bg-warn/15 text-warn',
  FAILED: 'bg-bad/15 text-bad',
};

/** Convert a datetime-local input value to the "plannedLocal" string the API expects (wall-clock in the owner's time zone). */
const localStamp = (v: string) => (v.length === 16 ? `${v}:00` : v);

type DeskTab = 'variants' | 'matrix' | 'queue' | 'calendar' | 'published' | 'unmatched';

export default function PublishingPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Publishing />
    </Suspense>
  );
}

function Publishing() {
  const me = useMe();
  const tz = me.data?.organization?.timezone;
  const router = useRouter();
  const sp = useSearchParams();
  const initial = sp.get('tab');
  const [tab, setTabState] = useState<DeskTab>(
    initial === 'matrix' ||
      initial === 'queue' ||
      initial === 'calendar' ||
      initial === 'published' ||
      initial === 'unmatched'
      ? initial
      : 'variants',
  );
  const setTab = (next: DeskTab) => {
    setTabState(next);
    router.replace(next === 'variants' ? '/publishing' : `/publishing?tab=${next}`);
  };
  const { id: brandId, brands, select } = useWorkspace();
  const matrix = useApi<any>(brandId ? '/publishing/matrix' : null, { query: { brandId } });
  const unmatched = useApi<any[]>('/publications/unmatched');
  const [cell, setCell] = useState<{ row: any; account: any; cell: any } | null>(null);
  const [addVariant, setAddVariant] = useState(false);
  const [existing, setExisting] = useState(false);

  return (
    <>
      <PageHeader
        title="Publishing"
        subtitle="Start with a variant. Open its videos only when you need them. Schedule any file independently."
        actions={
          <>
            <Select
              aria-label="Workspace"
              value={brandId ?? ''}
              onChange={(e) => select(e.target.value)}
              className="max-w-[14rem]"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Button onClick={() => setExisting(true)}>Add a live post</Button>
            <Button variant="primary" onClick={() => setAddVariant(true)}>
              <Plus className="size-4" /> New variant
            </Button>
          </>
        }
      />
      <Tabs
        tabs={[
          { id: 'variants', label: 'Variants' },
          { id: 'matrix', label: 'Matrix' },
          { id: 'queue', label: 'Queue' },
          { id: 'calendar', label: 'Calendar' },
          { id: 'published', label: 'Published' },
          {
            id: 'unmatched',
            label: 'To match',
            badge: unmatched.data?.length ? (
              <span className="rounded-full bg-warn/20 px-1.5 text-xs">{unmatched.data.length}</span>
            ) : undefined,
          },
        ]}
        value={tab}
        onChange={setTab}
      />

      <Async res={matrix}>
        {(m) => {
          const attached = (m.rows as any[]).reduce((n, r) => n + Number(r.attached ?? 0), 0);
          const scheduled = (m.activity ?? []).filter((a: any) => a.uploadState === 'SCHEDULED').length;
          return (
            <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <PublishStat label="Publishing variants" value={m.rows.length} />
              <PublishStat label="Attached videos" value={attached} />
              <PublishStat label="Scheduled posts" value={scheduled} />
              <PublishStat label="Unmatched imports" value={unmatched.data?.length ?? 0} />
            </div>
          );
        }}
      </Async>

      {tab === 'variants' && (
        <Async res={matrix}>{(m) => <VariantBoard rows={m.rows} accounts={m.accounts} tz={tz} />}</Async>
      )}

      {tab === 'queue' && (
        <Async res={matrix}>
          {(m) => (
            <ActivityList
              tz={tz}
              empty="Nothing is queued or scheduled"
              rows={(m.activity ?? []).filter((a: any) => a.uploadState !== 'PUBLISHED')}
            />
          )}
        </Async>
      )}

      {tab === 'calendar' && (
        <Async res={matrix}>
          {(m) => (
            <div className="space-y-3">
              <p className="text-sm text-muted">
                Times already saved on these variants. The full month, including other plans, is on the
                calendar.
              </p>
              <Link href="/calendar" className="text-sm text-accent hover:underline">
                Open calendar
              </Link>
              <ActivityList
                tz={tz}
                empty="No scheduled posts on these variants"
                rows={(m.activity ?? []).filter((a: any) => a.uploadState === 'SCHEDULED')}
              />
            </div>
          )}
        </Async>
      )}

      {tab === 'published' && (
        <Async res={matrix}>
          {(m) => (
            <ActivityList
              tz={tz}
              empty="Nothing has been published from these variants yet"
              rows={(m.activity ?? []).filter((a: any) => a.uploadState === 'PUBLISHED')}
            />
          )}
        </Async>
      )}

      {tab === 'matrix' && (
        <Async res={matrix}>
          {(m) =>
            m.rows.length === 0 ? (
              <EmptyState
                title="Nothing to plan yet"
                action={
                  <Button variant="primary" onClick={() => setAddVariant(true)}>
                    Create a variant
                  </Button>
                }
              >
                A variant is a publishable version of an asset (a long video, a reel, a short). Plan each one
                per account.
              </EmptyState>
            ) : m.accounts.length === 0 ? (
              <Notice tone="warn" title="No social accounts yet">
                Add brands, channels and accounts in Channels first.
              </Notice>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead className="bg-panel2 text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Content</th>
                      {m.accounts.map((a: any) => (
                        <th key={a.id} className="px-3 py-2 text-left font-medium">
                          <PlatformLogo platform={a.platform} className="size-6" />
                          <div className="mt-1 font-normal">{a.handle}</div>
                        </th>
                      ))}
                      <th className="w-12 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-panel">
                    {m.rows.map((r: any) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2">
                          <Link
                            href={`/publishing/${r.id}`}
                            className="font-medium text-accent hover:underline"
                          >
                            {r.title}
                          </Link>
                          <div className="text-xs text-muted">
                            {titleCase(r.format)} · {r.assetTitle}
                          </div>
                        </td>
                        {m.accounts.map((a: any) => {
                          const c = r.cells.find((x: any) => x.accountId === a.id) ?? {
                            state: 'NOT_APPLICABLE',
                          };
                          const count = (r.attached ?? 0) > 0;
                          const label = count
                            ? `${c.published ?? 0}/${r.attached}`
                            : c.state === 'NOT_APPLICABLE'
                              ? 'Not planned'
                              : titleCase(c.state);
                          return (
                            <td key={a.id} className="px-2 py-2">
                              <button
                                aria-label={`${r.title} on ${a.platform} ${a.handle}: ${label}`}
                                className={clsx(
                                  'w-full rounded-lg border border-border px-2 py-1.5 text-left text-xs hover:border-accent',
                                  cellTone[c.state],
                                )}
                                onClick={() => setCell({ row: r, account: a, cell: c })}
                              >
                                {c.state === 'SCHEDULED' ? 'Scheduled' : label}
                                {(c.scheduledAt || c.plannedAt) &&
                                  c.state !== 'PUBLISHED_MANUAL' &&
                                  c.state !== 'PUBLISHED_VERIFIED' && (
                                    <div className="opacity-80">{when(c.scheduledAt || c.plannedAt, tz)}</div>
                                  )}
                                {c.publishedAt && <div className="opacity-80">{when(c.publishedAt, tz)}</div>}
                              </button>
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 text-right">
                          <ActionButton
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove ${r.title}`}
                            confirm={`Remove “${r.title}” from the plan? The file stays where it is. A post that already went out stays on the platform.`}
                            onAction={async () => {
                              await del(`/variants/${r.id}`);
                              await refresh('/publishing/matrix', '/variants');
                            }}
                          >
                            <X className="size-4" />
                          </ActionButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Async>
      )}

      {tab === 'unmatched' && (
        <Async
          res={unmatched}
          empty={
            <EmptyState title="Nothing to match">
              Posts discovered on your accounts that are not linked to a variant appear here.
            </EmptyState>
          }
        >
          {(rows) => (
            <ul className={uxV5() ? 'post-wall' : 'space-y-2'}>
              {rows.map((r, i) => (
                <MatchRow key={r.id} row={r} plans={matrix.data?.rows ?? []} tint={i} />
              ))}
            </ul>
          )}
        </Async>
      )}

      {cell && <CellDialog ctx={cell} onClose={() => setCell(null)} />}
      <VariantDialog
        open={addVariant}
        brandId={brandId || null}
        brandName={brands.find((b) => b.id === brandId)?.name ?? null}
        onClose={() => setAddVariant(false)}
      />
      <ExistingDialog open={existing} onClose={() => setExisting(false)} />
    </>
  );
}

const POST_NOTES = ['#fff0ca', '#e6eddf', '#f8e2dd'];

function MatchRow({
  row,
  plans,
  tint = 0,
}: {
  row: any;
  plans: { id: string; title: string }[];
  tint?: number;
}) {
  const [variantId, setVariantId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const platform = titleCase(String(row.platform ?? 'platform'));
  const link = async (id: string) => {
    setVariantId(id);
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/publications/${row.id}/link-variant`, { variantId: id });
      await refresh('/publications/unmatched', '/publishing/matrix');
    } catch (e) {
      setError(e);
      setVariantId('');
    } finally {
      setBusy(false);
    }
  };
  const sticky = uxV5();
  return (
    <li
      className={
        sticky
          ? 'post-note rounded-2xl p-5 text-sm text-[#1c1916]'
          : 'rounded-xl border border-border bg-panel p-3 text-sm'
      }
      style={
        sticky
          ? {
              ['--note' as string]: POST_NOTES[tint % POST_NOTES.length],
              backgroundColor: POST_NOTES[tint % POST_NOTES.length],
            }
          : undefined
      }
    >
      <div className={sticky ? 'font-serif text-xl leading-snug tracking-tight' : 'font-medium'}>
        {row.title ?? 'Untitled post'}
      </div>
      {row.fileInstanceId ? (
        <VideoThumb fileId={row.fileInstanceId} interactive={false} className="mt-2 w-full" />
      ) : null}
      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
        <PlatformLogo platform={String(row.platform ?? '')} className="size-4" />
        <span>
          {row.handle}
          {row.publishedAt ? ` · ${when(row.publishedAt)}` : ''}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {row.fileInstanceId ? (
          <Link href={`/library?file=${row.fileInstanceId}`} className="text-accent hover:underline">
            {row.fileName ? `Library file · ${row.fileName}` : 'Open library file'}
          </Link>
        ) : null}
        {row.url ? (
          <a href={row.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            Open on {platform}
          </a>
        ) : null}
        {!row.fileInstanceId && !row.url ? (
          <span className="text-muted">No video link was stored for this post.</span>
        ) : null}
      </div>
      <div className="mt-2">
        <Select
          aria-label={`Plan for ${row.title ?? 'this post'}`}
          className="w-full max-w-56"
          disabled={busy || plans.length === 0}
          value={variantId}
          onChange={(e) => void link(e.target.value)}
        >
          <option value="">
            {busy ? 'Linking…' : plans.length ? 'Choose a plan' : 'No plans for this brand'}
          </option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </Select>
      </div>
      {error ? <ErrorNote error={error} /> : null}
    </li>
  );
}

function VariantDialog({
  open,
  onClose,
  brandId,
  brandName,
}: {
  open: boolean;
  onClose: () => void;
  brandId?: string | null;
  brandName?: string | null;
}) {
  const assets = useApi<any[]>('/assets', { query: { limit: 200 } });
  const [f, setF] = useState({ assetId: '', titleMaster: '', type: 'MASTER' });
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="New variant"
      submitLabel="Create"
      onSubmit={async () => {
        await post('/variants', {
          assetId: f.assetId,
          titleMaster: f.titleMaster.trim(),
          type: f.type,
          ...(brandId ? { brandId } : {}),
        });
        setF({ assetId: '', titleMaster: '', type: 'MASTER' });
        await refresh('/publishing', '/variants');
      }}
    >
      <Field label="Asset">
        <Select required value={f.assetId} onChange={(e) => setF({ ...f, assetId: e.target.value })}>
          <option value="">Choose…</option>
          {(assets.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title">
        <Input required value={f.titleMaster} onChange={(e) => setF({ ...f, titleMaster: e.target.value })} />
      </Field>
      <Field label="Type">
        <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <Options values={VARIANT_TYPES} />
        </Select>
      </Field>
      {brandName && <p className="text-sm text-muted">This title is for {brandName}.</p>}
      {assets.data?.length === 0 && (
        <p className="text-sm text-warn">Create an asset first in Library → Assets.</p>
      )}
    </FormDialog>
  );
}

function ExistingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const accounts = useAccounts();
  const [f, setF] = useState({ socialAccountId: '', url: '', title: '', publishedLocal: '' });
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Add a post that is already live"
      submitLabel="Add"
      onSubmit={async () => {
        await post('/publications/existing', {
          socialAccountId: f.socialAccountId,
          url: f.url.trim(),
          title: f.title.trim() || undefined,
          publishedLocal: f.publishedLocal ? localStamp(f.publishedLocal) : undefined,
        });
        setF({ socialAccountId: '', url: '', title: '', publishedLocal: '' });
        await refresh('/publishing', '/publications', '/analytics', '/calendar');
      }}
    >
      <p className="text-sm text-muted">
        Records that this was published, as entered by you. It is not marked as verified until a platform
        connection confirms it.
      </p>
      <Field label="Account">
        <Select
          required
          value={f.socialAccountId}
          onChange={(e) => setF({ ...f, socialAccountId: e.target.value })}
        >
          <option value="">Choose…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {titleCase(a.platform)} {a.handle}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Link to the post">
        <Input
          required
          type="url"
          placeholder="https://…"
          value={f.url}
          onChange={(e) => setF({ ...f, url: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title">
          <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="Published on">
          <Input
            type="datetime-local"
            max={dateInput(new Date()) + 'T23:59'}
            value={f.publishedLocal}
            onChange={(e) => setF({ ...f, publishedLocal: e.target.value })}
          />
        </Field>
      </div>
    </FormDialog>
  );
}

function wallClockInput(value: unknown, tz?: string) {
  if (!value) return '';
  const d = new Date(String(value).trim().replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

function SchedulePost({
  row,
  account,
  tz,
  onDone,
}: {
  row: { id: string; title: string };
  account: { id: string; platform: string; handle: string };
  tz?: string;
  onDone: () => Promise<void>;
}) {
  const detail = useApi<any>(`/variants/${row.id}/publish`);
  const items: any[] = detail.data?.items ?? [];
  const drafts: any[] = detail.data?.drafts ?? [];
  const acct = (detail.data?.accounts ?? []).find((a: { id: string }) => a.id === account.id) as
    { canPublish?: boolean; reason?: string } | undefined;
  const [itemId, setItemId] = useState('');
  const chosen = items.find((i) => i.id === (itemId || items[0]?.id));
  const draft = drafts.find((d) => d.accountId === account.id && (!chosen || d.itemId === chosen.id));
  const [title, setTitle] = useState(row.title ?? '');
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [privacy, setPrivacy] = useState('');
  const [contentForm, setContentForm] = useState('');
  const [playlistIds, setPlaylistIds] = useState<string[]>([]);
  const [aiUse, setAiUse] = useState('');
  const [whenLocal, setWhenLocal] = useState('');
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!detail.data || seeded) return;
    const first = (detail.data.items ?? [])[0];
    const existing = (detail.data.drafts ?? []).find(
      (d: { accountId: string; itemId: string }) => d.accountId === account.id && d.itemId === first?.id,
    );
    if (existing) {
      setTitle(existing.title ?? row.title ?? '');
      setCaption(existing.caption ?? '');
      setTags((existing.hashtags ?? []).join(', '));
      setPrivacy(existing.privacy ?? '');
      setContentForm(existing.contentForm ?? '');
      setPlaylistIds(existing.playlistIds ?? []);
      setAiUse(existing.aiUse ?? '');
      setWhenLocal(wallClockInput(existing.scheduledAt, tz));
    }
    setSeeded(true);
  }, [detail.data, seeded, account.id, row.title, tz]);

  if (detail.isLoading && !detail.data) return <Spinner />;
  if (items.length === 0) {
    return (
      <Notice tone="warn" title="No video attached">
        Attach a video on the title, then schedule it here.{' '}
        <Link href={`/publishing/${row.id}`} className="text-accent">
          Open {row.title}
        </Link>
      </Notice>
    );
  }

  return (
    <Card>
      <CardTitle>Schedule this post</CardTitle>
      <p className="mb-3 text-sm text-muted">
        {chosen?.fileName ?? items[0].fileName} → {account.handle}. At this time Creator OS sends the file
        with the details below. The original stays on the PC.
      </p>
      {acct && !acct.canPublish && (
        <div className="mb-3">
          <Notice tone="warn">{acct.reason}</Notice>
        </div>
      )}
      {items.length > 1 && (
        <Field label="Video">
          <Select value={itemId || items[0].id} onChange={(e) => setItemId(e.target.value)}>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.fileName}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <PublishFields
        platform={account.platform}
        item={chosen}
        title={title}
        setTitle={setTitle}
        caption={caption}
        setCaption={setCaption}
        tags={tags}
        setTags={setTags}
        privacy={privacy}
        setPrivacy={setPrivacy}
        contentForm={contentForm}
        setContentForm={setContentForm}
        accountId={account.id}
        playlistIds={playlistIds}
        setPlaylistIds={setPlaylistIds}
        aiUse={aiUse}
        setAiUse={setAiUse}
      />
      <Field label="Publish at (your local time)">
        <Input
          type="datetime-local"
          required
          value={whenLocal}
          onChange={(e) => setWhenLocal(e.target.value)}
        />
      </Field>
      {draft?.scheduledAt && (
        <p className="text-xs text-muted">Currently scheduled for {when(draft.scheduledAt, tz)}.</p>
      )}
      <div className="mt-3">
        <ActionButton
          variant="primary"
          disabled={
            !whenLocal ||
            acct?.canPublish === false ||
            (aiUse !== 'YES' && aiUse !== 'NO') ||
            (account.platform === 'tiktok' && !privacy)
          }
          onAction={async () => {
            await post('/publishing/schedule', {
              itemId: (chosen ?? items[0]).id,
              socialAccountId: account.id,
              requestId: crypto.randomUUID(),
              title: title.trim() || null,
              caption: caption.trim() || null,
              hashtags: publishHashtags(account.platform, tags),
              privacy: publishPrivacy(account.platform, privacy),
              contentForm: contentForm || null,
              playlistIds,
              aiUse: aiUse || null,
              plannedLocal: whenLocal.slice(0, 16),
              timezone: tz,
            });
            await refresh(`/variants/${row.id}/publish`, '/publishing/matrix');
            await onDone();
          }}
          success="Scheduled"
        >
          {draft?.uploadState === 'SCHEDULED' ? 'Update schedule' : 'Schedule'}
        </ActionButton>
      </div>
    </Card>
  );
}

function CellDialog({ ctx, onClose }: { ctx: { row: any; account: any; cell: any }; onClose: () => void }) {
  const me = useMe();
  const tz = me.data?.organization?.timezone;
  const { row, account, cell } = ctx;
  const rec = useApi<any>(cell.recordId ? `/publications/${cell.recordId}` : null);
  const [url, setUrl] = useState('');
  const [evidence, setEvidence] = useState('');
  const [m, setM] = useState({ views: '', likes: '', comments: '', shares: '', saves: '', impressions: '' });
  const reload = async () => {
    await refresh('/publishing', '/publications', '/calendar', '/analytics', '/briefing');
  };
  const state = rec.data?.state ?? cell.state;
  const done = state === 'PUBLISHED_MANUAL' || state === 'PUBLISHED_VERIFIED';
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${row.title} → ${titleCase(account.platform)} ${account.handle}`}
      wide
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StateBadge state={state} />
          {rec.data && <Provenance value={rec.data.stateProvenance} />}
          {rec.data?.canonicalUrl && (
            <a className="text-sm text-accent" href={rec.data.canonicalUrl} target="_blank" rel="noreferrer">
              Open post ↗
            </a>
          )}
        </div>

        {!done && (
          <SchedulePost
            row={row}
            account={account}
            tz={tz}
            onDone={async () => {
              await reload();
              onClose();
            }}
          />
        )}

        {cell.recordId && rec.data && !done && (
          <>
            <Card>
              <CardTitle>I published it</CardTitle>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Link to the live post">
                  <Input
                    type="url"
                    placeholder="https://…"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                  />
                </Field>
                <Field label="Note (optional)">
                  <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton
                  variant="primary"
                  onAction={async () => {
                    await post(`/publications/${cell.recordId}/mark-published`, {
                      url: url.trim() || undefined,
                      evidence: evidence.trim() || undefined,
                    });
                    await reload();
                    onClose();
                  }}
                  success="Marked as published (entered by you)"
                >
                  Mark as published
                </ActionButton>
                <ActionButton
                  confirm="Mark this as failed?"
                  onAction={async () => {
                    await post(`/publications/${cell.recordId}/transition`, {
                      to: 'FAILED',
                      failureReason: evidence.trim() || undefined,
                    });
                    await rec.mutate();
                    await reload();
                  }}
                >
                  Mark failed
                </ActionButton>
              </div>
            </Card>
          </>
        )}

        {cell.recordId && rec.data && done && (
          <Card>
            <CardTitle>Statistics</CardTitle>
            {rec.data.metrics.length > 0 ? (
              <ul className="mb-3 space-y-1 text-sm">
                {[...rec.data.metrics]
                  .reverse()
                  .slice(0, 3)
                  .map((x: any) => (
                    <li key={x.id}>
                      {when(x.snapshotAt, tz)} — {x.views ?? '—'} views, {x.likes ?? '—'} likes,{' '}
                      {x.comments ?? '—'} comments <Provenance value={x.provenance} />
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="mb-3 text-sm text-muted">
                No statistics recorded. Numbers you type in are labelled “Entered by you”.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {(['views', 'likes', 'comments', 'shares', 'saves', 'impressions'] as const).map((k) => (
                <Field key={k} label={titleCase(k)}>
                  <Input
                    type="number"
                    min={0}
                    value={m[k]}
                    onChange={(e) => setM({ ...m, [k]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
            <div className="mt-3">
              <ActionButton
                variant="primary"
                onAction={async () => {
                  await post(
                    `/publications/${cell.recordId}/metrics`,
                    Object.fromEntries(
                      Object.entries(m)
                        .map(([k, v]) => [k, num(v)])
                        .filter(([, v]) => v !== undefined),
                    ),
                  );
                  await rec.mutate();
                  await reload();
                }}
                success="Saved"
              >
                Save statistics
              </ActionButton>
            </div>
          </Card>
        )}

        {rec.data?.events?.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">History</summary>
            <ul className="mt-2 space-y-1">
              {rec.data.events.map((e: any) => (
                <li key={e.id} className="text-xs text-muted">
                  {when(e.at, tz)} · {titleCase(e.type ?? e.kind ?? 'event')}
                  {e.toState ? ` → ${titleCase(e.toState)}` : ''}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Dialog>
  );
}
