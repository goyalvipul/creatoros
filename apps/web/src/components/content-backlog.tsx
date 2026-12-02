'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Pencil, Archive, Copy, ExternalLink } from 'lucide-react';
import { Async, Badge, Button, Field, FormDialog, Input, Select } from '@/components/ui';
import { post, patch, useApi } from '@/lib/api';
import { useBrands } from '@/lib/options';
import { useWorkspace } from '@/lib/workspace';

type Fields = { concept: string; details: string; imageDetails: string; dialogueExplanation: string };
type StyleImage = { fileName: string; mime: string; base64: string };
type Item = Fields & {
  styleReferenceId?: string | null;
  id: string;
  brandId: string;
  runId: string | null;
  projectId: string | null;
  status: string;
  createdAt: string;
};
const empty = (): Fields => ({ concept: '', details: '', imageDetails: '', dialogueExplanation: '' });
const fields = [
  [
    'details',
    'Details',
    'What should the video communicate? Describe the situation, intended audience, emotion or story.',
  ],
  [
    'imageDetails',
    'Image details',
    'Wardrobe, background, lighting, props, framing, setting or visual mood. Short hints are enough.',
  ],
  [
    'dialogueExplanation',
    'Dialogue explanation',
    'Topic, talking points, emotional delivery. Put optional exact dialogue in double quotes.',
  ],
] as const;
const statusLabel: Record<string, string> = {
  PENDING: 'Pending',
  QUEUED: 'Queued',
  ACTIVE: 'In production',
  PAUSED: 'Paused',
  BLOCKED: 'Blocked',
  FAILED: 'Failed',
  STOPPED: 'Stopped',
  COMPLETED: 'Completed run',
  READY: 'Ready for review',
  ARCHIVED: 'Archived',
  ASSIGNED: 'Assigned',
};
const compact = (s: string) => (s.length > 160 ? s.slice(0, 157) + '…' : s);

export function ContentBacklog() {
  const brands = useBrands();
  const { id: workspaceId } = useWorkspace();
  const [brandId, setBrandId] = useState(workspaceId ?? '');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('OPEN');
  const [selected, setSelected] = useState<{ id: string | null; brandId: string } | null>(null);
  const [draft, setDraft] = useState<Fields>(empty);
  const [styleId, setStyleId] = useState<string | null>(null);
  const [styleFile, setStyleFile] = useState<File | null>(null);
  const [stylePreview, setStylePreview] = useState('');
  const [styleError, setStyleError] = useState('');
  const storedStyle = useApi<StyleImage>(
    selected && styleId && !styleFile ? '/content/backlog/style/' + styleId : null,
    { keepPreviousData: false },
  );
  useEffect(() => {
    if (!styleFile) {
      setStylePreview('');
      return;
    }
    const url = URL.createObjectURL(styleFile);
    setStylePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [styleFile]);
  const source = styleFile
    ? stylePreview
    : storedStyle.data
      ? 'data:' + storedStyle.data.mime + ';base64,' + storedStyle.data.base64
      : '';
  function chooseStyle(file: File | undefined) {
    if (!file) return;
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size === 0 ||
      file.size > 2 * 1024 * 1024
    ) {
      setStyleError('Choose a PNG, JPG or WebP image up to 2 MiB.');
      return;
    }
    setStyleError('');
    setStyleFile(file);
    setStyleId(null);
  }
  async function stylePayload() {
    if (!styleFile) return { styleReferenceId: styleId };
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(new Error('Unable to read reference image.'));
      reader.readAsDataURL(styleFile);
    });
    const ext = styleFile.type === 'image/png' ? 'png' : styleFile.type === 'image/webp' ? 'webp' : 'jpg';
    return { styleImage: { fileName: 'reference.' + ext, mime: styleFile.type, base64: data } };
  }
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (workspaceId) setBrandId(workspaceId);
  }, [workspaceId]);
  useEffect(() => {
    if (!brandId && brands.length === 1) setBrandId(brands[0]!.id);
  }, [brands, brandId]);
  const items = useApi<Item[]>(brandId ? '/content/backlog' : null, {
    query: { brandId },
    keepPreviousData: false,
    refreshInterval: 10000,
  });
  const open = (item?: Item, duplicate = false) => {
    setStyleId(item?.styleReferenceId ?? null);
    setStyleFile(null);
    setStyleError('');
    setDraft(
      item
        ? {
            concept: item.concept,
            details: item.details,
            imageDetails: item.imageDetails,
            dialogueExplanation: item.dialogueExplanation,
          }
        : empty(),
    );
    setSelected({ id: item && !duplicate ? item.id : null, brandId: item?.brandId ?? brandId });
  };
  async function archive(item: Item) {
    if (!window.confirm('Archive this idea? Existing projects and run history are preserved.')) return;
    setBusy(item.id);
    setError('');
    try {
      await post('/content/backlog/' + item.id + '/archive', {});
      await items.mutate();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to archive idea.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
            Owner ideas · production input
          </p>
          <h1 className="mt-1 font-serif text-3xl tracking-tight">Content backlog</h1>
          <p className="mt-1 text-sm text-muted">
            Capture the idea in four fields. Agents develop the visual direction and original dialogue when
            your backlog workflow runs.
          </p>
        </div>
        <Button variant="primary" disabled={!brandId} onClick={() => open()}>
          <Plus className="size-4" /> Add idea
        </Button>
      </div>
      <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,20rem)_minmax(0,11rem)_minmax(0,14rem)]">
        <Input
          className="min-w-0 sm:col-span-2 lg:col-span-1"
          aria-label="Search backlog"
          placeholder="Search concepts and guidance"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Select
          className="min-w-0"
          aria-label="Backlog status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="OPEN">All except archived</option>
          <option value="PENDING">Pending</option>
          <option value="READY">Ready</option>
          <option value="ASSIGNED">Assigned / other</option>
          <option value="ARCHIVED">Archived</option>
          <option value="ALL">All statuses</option>
        </Select>
        <Select
          className="min-w-0"
          aria-label="Backlog creator"
          value={brandId}
          onChange={(e) => setBrandId(e.target.value)}
        >
          <option value="">Choose creator</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {!brandId ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted">
          Choose a creator to view or add production ideas.
        </div>
      ) : (
        <Async res={items}>
          {(rows) => {
            const visible = rows.filter(
              (row) =>
                (status === 'ALL' ||
                  (status === 'OPEN' && row.status !== 'ARCHIVED') ||
                  (status === 'ASSIGNED' && !['PENDING', 'READY', 'ARCHIVED'].includes(row.status)) ||
                  row.status === status) &&
                (!query.trim() ||
                  [row.concept, row.details, row.imageDetails, row.dialogueExplanation]
                    .join(' ')
                    .toLowerCase()
                    .includes(query.trim().toLowerCase())),
            );
            return (
              <div className="overflow-hidden rounded-2xl border border-border bg-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
                  <div>
                    <h2 className="font-semibold">Production ideas</h2>
                    <p className="text-xs text-muted">
                      Oldest pending first · one idea per video · saving does not start production
                    </p>
                  </div>
                  <span className="text-xs text-muted">
                    {rows.filter((r) => r.status === 'PENDING').length} pending · {visible.length} shown
                  </span>
                </div>
                {!visible.length ? (
                  <div className="p-8 text-center text-sm text-muted">
                    {rows.length
                      ? 'No ideas match these filters.'
                      : 'No backlog ideas yet. Add the first concept to prepare your next video.'}
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    <div className="hidden gap-4 px-4 py-2 text-xs font-semibold text-muted lg:grid lg:grid-cols-[minmax(140px,1.15fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(140px,1fr)_130px]">
                      <span>Concept</span>
                      <span>Details</span>
                      <span>Image details</span>
                      <span>Dialogue explanation</span>
                      <span>Status / actions</span>
                    </div>
                    {visible.map((row) => (
                      <article
                        key={row.id}
                        className="grid gap-3 p-4 lg:grid-cols-[minmax(140px,1.15fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(140px,1fr)_130px]"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            className="text-left font-semibold break-words hover:underline"
                            onClick={() => open(row)}
                          >
                            {row.concept}
                          </button>
                          <p className="mt-1 text-xs text-muted">
                            {new Date(row.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        {fields.map(([key, label]) => (
                          <div key={key} className="min-w-0">
                            <span className="mb-1 block text-xs font-medium text-muted lg:hidden">
                              {label}
                            </span>
                            <p className="whitespace-pre-wrap break-words text-sm">
                              {compact(row[key]) || '—'}
                            </p>
                            {key === 'imageDetails' && row.styleReferenceId && (
                              <span className="mt-1 inline-block text-xs text-accent">
                                Style image attached
                              </span>
                            )}
                          </div>
                        ))}
                        <div className="space-y-2">
                          <Badge
                            tone={
                              row.status === 'READY'
                                ? 'ok'
                                : row.status === 'BLOCKED' || row.status === 'FAILED'
                                  ? 'bad'
                                  : 'neutral'
                            }
                          >
                            {statusLabel[row.status] ?? row.status}
                          </Badge>
                          {row.projectId && (
                            <Link
                              className="flex items-center gap-1 text-xs underline"
                              href={'/production/' + row.projectId}
                            >
                              <ExternalLink className="size-3" /> Project
                            </Link>
                          )}
                          <div className="flex flex-wrap gap-1">
                            {row.status === 'PENDING' && (
                              <Button size="sm" aria-label={'Edit ' + row.concept} onClick={() => open(row)}>
                                <Pencil className="size-3.5" />
                              </Button>
                            )}
                            <Button
                              size="sm"
                              aria-label={'Duplicate ' + row.concept}
                              onClick={() => open(row, true)}
                            >
                              <Copy className="size-3.5" />
                            </Button>
                            {['PENDING', 'READY'].includes(row.status) && (
                              <Button
                                size="sm"
                                aria-label={'Archive ' + row.concept}
                                busy={busy === row.id}
                                onClick={() => void archive(row)}
                              >
                                <Archive className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            );
          }}
        </Async>
      )}
      {selected &&
        (selected.id && items.data?.find((r) => r.id === selected.id)?.status !== 'PENDING' ? (
          <FormDialog
            open
            title="Backlog idea"
            submitLabel="Close"
            onClose={() => setSelected(null)}
            onSubmit={async () => setSelected(null)}
            wide
          >
            <div className="space-y-3">
              <strong>{draft.concept}</strong>
              {fields.map(([key, label]) => (
                <div key={key}>
                  <p className="text-xs font-semibold text-muted">{label}</p>
                  <p className="whitespace-pre-wrap text-sm break-words">{draft[key] || '—'}</p>
                  {key === 'imageDetails' && styleId && (
                    <div className="mt-2">
                      <StylePreview source={source} />
                      {storedStyle.error && <p className="text-xs text-bad">Reference unavailable</p>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </FormDialog>
        ) : (
          <FormDialog
            open
            title={selected.id ? 'Edit backlog idea' : 'Add backlog idea'}
            submitLabel="Save idea"
            onClose={() => setSelected(null)}
            onSubmit={async () => {
              if (!draft.concept.trim()) throw new Error('Concept is required.');
              const attachment = await stylePayload();
              if (selected.id) await patch('/content/backlog/' + selected.id, { ...draft, ...attachment });
              else await post('/content/backlog', { ...draft, ...attachment, brandId: selected.brandId });
              await items.mutate();
              setSelected(null);
            }}
            wide
          >
            <Field label="Concept">
              <Input
                required
                maxLength={240}
                placeholder="Stop explaining yourself to everyone"
                value={draft.concept}
                onChange={(e) => setDraft((d) => ({ ...d, concept: e.target.value }))}
              />
            </Field>
            {fields.map(([key, label, hint]) => (
              <Field key={key} label={label}>
                <textarea
                  aria-label={label}
                  className="w-full rounded-lg border border-border bg-panel p-2 text-sm"
                  rows={4}
                  maxLength={2000}
                  placeholder={hint}
                  value={draft[key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                />
                <p className="text-xs text-muted">{hint}</p>
                {key === 'imageDetails' && (
                  <div className="space-y-2 rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-center gap-3">
                      {(styleId || styleFile) && <StylePreview source={source} />}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Style reference (optional)</p>
                        <p className="text-xs text-muted">
                          Clothing, background, props, lighting and composition only. Never the person's face
                          or identity.
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          <label className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs font-medium text-accent">
                            {styleId || styleFile ? 'Replace image' : 'Attach image'}
                            <input
                              aria-label="Attach style reference"
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="sr-only"
                              onChange={(e) => {
                                chooseStyle(e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {(styleId || styleFile) && (
                            <button
                              type="button"
                              className="text-xs underline"
                              onClick={() => {
                                setStyleId(null);
                                setStyleFile(null);
                                setStyleError('');
                              }}
                            >
                              Remove
                            </button>
                          )}
                          <span className="text-xs text-muted">PNG, JPG, WebP · up to 2 MiB</span>
                        </div>
                      </div>
                    </div>
                    {styleError && (
                      <p role="alert" className="text-xs text-bad">
                        {styleError}
                      </p>
                    )}
                    {storedStyle.error && styleId && (
                      <p className="text-xs text-bad">Saved preview unavailable.</p>
                    )}
                  </div>
                )}
              </Field>
            ))}
            <p className="text-xs text-muted">
              Only the concept is required. Dialogue guidance is not read verbatim; double-quoted phrases may
              be included naturally as exact spoken lines.
            </p>
          </FormDialog>
        ))}
    </section>
  );
}

function StylePreview({ source }: { source: string }) {
  return source ? (
    <img
      src={source}
      alt="Attached style reference"
      className="h-20 w-24 rounded-md border border-border object-contain"
    />
  ) : (
    <span className="text-xs text-muted">Loading reference…</span>
  );
}
