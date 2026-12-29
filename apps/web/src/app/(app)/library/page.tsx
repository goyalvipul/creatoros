'use client';

import clsx from 'clsx';
import { COUNT_DEFINITIONS } from '@creatoros/domain';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Copy, FileVideo, Film, FileAudio, FileImage, File as FileIcon, Plus, Search } from 'lucide-react';
import { useMe } from '@/components/shell';
import {
  ActionButton,
  Async,
  Badge,
  Button,
  Card,
  CardTitle,
  DefinitionTip,
  Dialog,
  EmptyState,
  Field,
  FormDialog,
  Input,
  KV,
  Notice,
  Options,
  PageHeader,
  Select,
  Spinner,
  Stat,
  StateBadge,
  Table,
  Tabs,
  Td,
  useToast,
} from '@/components/ui';
import { FileDownload } from '@/components/file-download';
import { VideoTrim } from '@/components/video-trim';
import { SizedFrame, VideoThumb } from '@/components/video-thumb';
import { LibraryImage } from '@/components/library-image';
import { uxV5 } from '@/components/ux-v5-flag';
import { SwipeDeleteRow } from '@/components/swipe-delete';
import { del, post, put, refresh, useApi } from '@/lib/api';
import { ago, bytes, copy, title as titleCase, when } from '@/lib/format';
import { ASSET_KINDS, VARIANT_TYPES, useBrands, useRoots } from '@/lib/options';

const KINDS = ['VIDEO', 'AUDIO', 'IMAGE', 'DOCUMENT', 'PROJECT', 'OTHER'];
const AVAIL = [
  'AVAILABLE',
  'DEVICE_OFFLINE',
  'ROOT_UNREACHABLE',
  'MISSING_CANDIDATE',
  'CONFIRMED_MISSING',
  'PERMISSION_DENIED',
  'INCOMPLETE',
];
const kindIcon = {
  VIDEO: FileVideo,
  AUDIO: FileAudio,
  IMAGE: FileImage,
  DOCUMENT: FileIcon,
  PROJECT: Film,
  OTHER: FileIcon,
} as const;

export default function LibraryPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Library />
    </Suspense>
  );
}

function Library() {
  const sp = useSearchParams();
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);
  const [tab, setTab] = useState<'files' | 'duplicates' | 'assets'>(
    sp.get('file') || sp.get('linked') ? 'files' : 'assets',
  );
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [availability, setAvailability] = useState('');
  const [orientation, setOrientation] = useState('');
  const [pending, setPending] = useState('');
  const [extra, setExtra] = useState('exclude');
  const [rootId, setRootId] = useState('');
  const [linked, setLinked] = useState(sp.get('linked') ?? '');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [openFile, setOpenFile] = useState<string | null>(sp.get('file'));
  const [fileView, setFileView] = useState<'table' | 'gallery'>('table');
  const counts = useApi<any>('/library/counts', { refreshInterval: 30_000 });
  const roots = useRoots();

  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setCursors([undefined]);
    };
  const filters = {
    q: q.trim() || undefined,
    kind: kind || undefined,
    availability: availability || undefined,
    orientation: orientation || undefined,
    pending: pending || undefined,
    extra: extra || undefined,
    rootId: rootId || undefined,
    linked: linked || undefined,
  };

  return (
    <>
      <PageHeader
        title="Library"
        subtitle="Everything your scanner agents have indexed. Files stay where they are; this is a read-only catalogue."
        actions={
          <Button
            variant="primary"
            busy={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                const result = await post<{ roots: number }>('/library/sync');
                toast.ok(
                  result.roots
                    ? `Sync started for ${result.roots} folder${result.roots === 1 ? '' : 's'}. New files show up as each PC reports them.`
                    : 'No folders are set to scan.',
                );
                await refresh('/library', '/assets');
              } catch (e) {
                toast.error(e);
              } finally {
                setSyncing(false);
              }
            }}
          >
            Sync now
          </Button>
        }
      />
      <Async res={counts}>
        {(c) => (
          <section aria-label="Library counts" className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label={
                <>
                  Physical files
                  <DefinitionTip text={COUNT_DEFINITIONS.physicalInstances} />
                </>
              }
              value={c.total}
            />
            <Stat label="Available now" value={c.byAvailability?.AVAILABLE ?? 0} tone="ok" />
            <Stat
              label={
                <>
                  Exact duplicate groups
                  <DefinitionTip text={COUNT_DEFINITIONS.exactMediaObjects} />
                </>
              }
              value={c.duplicateGroups}
            />
            <Stat
              label="Media not linked to an asset"
              value={c.unlinkedMedia}
              tone={c.unlinkedMedia ? 'warn' : undefined}
            />
          </section>
        )}
      </Async>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          tabs={[
            { id: 'assets', label: 'Assets' },
            { id: 'files', label: 'Files' },
            { id: 'duplicates', label: 'Duplicates' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {uxV5() && tab === 'files' && (
          <div
            className="mb-4 flex rounded-lg border border-border p-0.5"
            role="group"
            aria-label="File layout"
          >
            <Button
              size="sm"
              variant={fileView === 'table' ? 'primary' : 'ghost'}
              onClick={() => setFileView('table')}
            >
              Table
            </Button>
            <Button
              size="sm"
              variant={fileView === 'gallery' ? 'primary' : 'ghost'}
              onClick={() => setFileView('gallery')}
            >
              Gallery
            </Button>
          </div>
        )}
      </div>

      {tab === 'files' && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <div className="relative col-span-2 lg:col-span-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" />
              <Input
                aria-label="Search files"
                placeholder="Search name or path"
                className="w-full pl-8"
                value={q}
                onChange={(e) => reset(setQ)(e.target.value)}
              />
            </div>
            <Select aria-label="Kind" value={kind} onChange={(e) => reset(setKind)(e.target.value)}>
              <Options values={KINDS} none="Any kind" />
            </Select>
            <Select
              aria-label="Availability"
              value={availability}
              onChange={(e) => reset(setAvailability)(e.target.value)}
            >
              <Options values={AVAIL} none="Any availability" />
            </Select>
            <Select
              aria-label="Orientation"
              value={orientation}
              onChange={(e) => reset(setOrientation)(e.target.value)}
            >
              <option value="">All orientations</option>
              <option value="landscape">Normal 16:9</option>
              <option value="portrait">Shorts 9:16</option>
              <option value="square">Square</option>
              <option value="unknown">Unknown</option>
            </Select>
            <Select aria-label="Pending" value={pending} onChange={(e) => reset(setPending)(e.target.value)}>
              <option value="">Not pending</option>
              <option value="youtube">Pending YouTube</option>
              <option value="instagram">Pending Instagram</option>
              <option value="tiktok">Pending TikTok</option>
            </Select>
            <Select aria-label="Extra" value={extra} onChange={(e) => reset(setExtra)(e.target.value)}>
              <option value="exclude">Hide extra</option>
              <option value="include">Show extra too</option>
              <option value="only">Extra only</option>
            </Select>
            <Select aria-label="Folder" value={rootId} onChange={(e) => reset(setRootId)(e.target.value)}>
              <option value="">Any folder</option>
              {(roots.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
            <Select aria-label="Linked" value={linked} onChange={(e) => reset(setLinked)(e.target.value)}>
              <option value="">Linked or not</option>
              <option value="true">Linked to an asset</option>
              <option value="false">Not linked</option>
            </Select>
          </div>
          {cursors.map((c, i) => (
            <FilePage
              key={`${i}-${JSON.stringify(filters)}`}
              filters={filters}
              cursor={c}
              first={i === 0}
              view={uxV5() ? fileView : 'table'}
              onOpen={setOpenFile}
              onMore={(n) => setCursors((cs) => (cs.length === i + 1 ? [...cs, n] : cs))}
              last={i === cursors.length - 1}
            />
          ))}
        </>
      )}
      {tab === 'duplicates' && <Duplicates onOpen={setOpenFile} />}
      {tab === 'assets' && <Assets onOpen={setOpenFile} />}
      {openFile && <FileDetail id={openFile} onClose={() => setOpenFile(null)} />}
    </>
  );
}

function FilePage({
  filters,
  cursor,
  first,
  last,
  onOpen,
  onMore,
  onAttach,
  view = 'table',
}: {
  filters: Record<string, unknown>;
  cursor?: string;
  first: boolean;
  last: boolean;
  onOpen: (id: string) => void;
  onMore: (c: string) => void;
  onAttach?: (file: any) => void;
  view?: 'table' | 'gallery';
}) {
  const res = useApi<{ items: any[]; nextCursor: string | null }>('/library', {
    query: { ...filters, cursor, limit: 50 },
  });
  const me = useMe();
  const toast = useToast();
  const isOwner = me.data?.user?.role === 'OWNER';
  const tz = me.data?.organization?.timezone;
  const [confirmDelete, setConfirmDelete] = useState<{
    id: string;
    fileName: string;
    displayPath?: string;
    deviceName?: string;
  } | null>(null);
  return (
    <>
      <Async res={res}>
        {(page) => (
          <>
            {first && page.items.length === 0 && (
              <EmptyState title="No files match">
                Pair a PC and add a folder in Storage & Devices, or loosen the filters.
              </EmptyState>
            )}
            {page.items.length > 0 && (
              <ul
                className={clsx(
                  view === 'gallery'
                    ? 'flex flex-wrap items-start gap-3'
                    : 'divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel',
                  !first && view !== 'gallery' && 'mt-px',
                  !first && view === 'gallery' && 'mt-3',
                )}
              >
                {page.items.map((f) => {
                  const Icon = kindIcon[f.fileType as keyof typeof kindIcon] ?? FileIcon;
                  const platforms = ['youtube', 'instagram', 'facebook', 'tiktok'] as const;
                  const tags: { name?: string }[] = Array.isArray(f.tags) ? f.tags : [];
                  const published = new Set(
                    (Array.isArray(f.publishedPlatforms) ? f.publishedPlatforms : []).map((name: string) =>
                      String(name).toLowerCase(),
                    ),
                  );
                  const places = (Array.isArray(f.places) ? f.places : []) as {
                    kind?: string;
                    id: string;
                    title: string;
                  }[];
                  const hasMark = (platform: string) =>
                    tags.some((t) => t.name?.toLowerCase() === `uploaded:${platform}`);
                  const isExtra = tags.some((t) => t.name?.toLowerCase() === 'extra');
                  const canSwipeDelete = isOwner && f.effectiveAvailability !== 'CONFIRMED_MISSING';
                  return (
                    <li key={f.id}>
                      <SwipeDeleteRow
                        enabled={canSwipeDelete}
                        onDelete={() =>
                          setConfirmDelete({
                            id: f.id,
                            fileName: f.fileName,
                            displayPath: f.displayPath,
                            deviceName: f.deviceName,
                          })
                        }
                      >
                        <div
                          className={clsx(
                            view === 'gallery'
                              ? 'w-max overflow-hidden rounded-xl border border-border bg-panel'
                              : 'flex items-stretch',
                          )}
                        >
                          <button
                            type="button"
                            className={clsx(
                              'min-w-0 text-left hover:bg-panel2',
                              view === 'gallery'
                                ? 'grid w-max gap-2 p-2'
                                : 'flex flex-1 items-center gap-3 px-3 py-2.5',
                            )}
                            onClick={() => onOpen(f.id)}
                          >
                            {f.fileType === 'VIDEO' || f.fileType === 'IMAGE' ? (
                              view === 'gallery' ? (
                                <SizedFrame
                                  fileId={f.id}
                                  kind={f.fileType}
                                  online={f.effectiveAvailability === 'AVAILABLE'}
                                />
                              ) : (
                                <span className="relative inline-block size-16 shrink-0 overflow-hidden rounded bg-panel2">
                                  {f.fileType === 'IMAGE' && f.effectiveAvailability === 'AVAILABLE' ? (
                                    <LibraryImage fileId={f.id} className="size-16" compact />
                                  ) : f.fileType === 'VIDEO' ? (
                                    <VideoThumb
                                      fileId={f.id}
                                      online={f.effectiveAvailability === 'AVAILABLE'}
                                      interactive={false}
                                      compact
                                      className="size-16"
                                    />
                                  ) : (
                                    <span className="grid size-16 place-items-center text-muted">
                                      <Icon className="size-5" />
                                    </span>
                                  )}
                                </span>
                              )
                            ) : (
                              <span
                                className={clsx(
                                  'grid shrink-0 place-items-center rounded bg-panel2 text-muted',
                                  view === 'gallery' ? 'size-16' : 'size-10',
                                )}
                              >
                                <Icon className="size-5" />
                              </span>
                            )}
                            <span
                              className={clsx(
                                'min-w-0',
                                view === 'gallery' ? 'w-full overflow-hidden' : 'flex-1',
                              )}
                            >
                              <span className="block truncate text-sm font-medium">{f.fileName}</span>
                              <span className="block truncate text-xs text-muted">
                                {f.deviceName} · {f.rootLabel} · {bytes(f.size)} · {when(f.mtime, tz, false)}
                              </span>
                              <span className="mt-1 flex flex-wrap gap-1">
                                {f.orientation && f.orientation !== 'UNKNOWN' && (
                                  <Badge tone="info" className="text-xs">
                                    {f.width}×{f.height}{' '}
                                    {f.orientation === 'LANDSCAPE'
                                      ? '16:9'
                                      : f.orientation === 'PORTRAIT'
                                        ? '9:16'
                                        : '1:1'}
                                  </Badge>
                                )}
                                {platforms.map((p) => {
                                  const posted = published.has(p);
                                  const on = posted || hasMark(p);
                                  const className = `rounded border px-2 py-1 text-xs ${
                                    on
                                      ? 'border-accent bg-accent text-white'
                                      : 'border-border bg-panel2 text-muted hover:border-accent'
                                  }`;
                                  if (posted) {
                                    return (
                                      <span key={p} className={className} title="Published">
                                        {p}
                                      </span>
                                    );
                                  }
                                  return (
                                    <button
                                      key={p}
                                      type="button"
                                      className={className}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        put(`/library/marks`, {
                                          fileInstanceId: f.id,
                                          tag: `uploaded:${p}`,
                                          on: !hasMark(p),
                                        })
                                          .then(() => refresh('/library'))
                                          .catch((err) => console.error(err));
                                      }}
                                      title="Manual mark: I uploaded it"
                                    >
                                      {p}
                                    </button>
                                  );
                                })}
                                {isExtra && <Badge tone="warn">Extra</Badge>}
                              </span>
                            </span>
                          </button>
                          <span className="flex shrink-0 flex-col items-end gap-1 px-2 py-2">
                            <StateBadge state={f.effectiveAvailability} />
                            {f.otherCopies > 0 && <Badge tone="info">{f.otherCopies + 1} copies</Badge>}
                            {places.map((place) => (
                              <Link
                                key={`${place.kind}-${place.id}`}
                                href={
                                  place.kind === 'project'
                                    ? `/production/${place.id}`
                                    : `/publishing/${place.id}`
                                }
                                className="max-w-36 truncate rounded border border-accent bg-accent px-2 py-1 text-xs text-white"
                                title={place.title}
                              >
                                {place.title}
                              </Link>
                            ))}
                            {onAttach && f.fileType === 'VIDEO' && places.length === 0 && (
                              <button
                                type="button"
                                className="rounded border border-border px-2 py-1 text-xs hover:border-accent"
                                onClick={() => onAttach(f)}
                              >
                                Add to title
                              </button>
                            )}
                          </span>
                          {f.effectiveAvailability === 'AVAILABLE' && (
                            <span className="pr-2">
                              <FileDownload
                                href={`/api/v1/files/${f.id}/stream?download=1`}
                                name={f.fileName}
                              />
                            </span>
                          )}
                        </div>
                      </SwipeDeleteRow>
                    </li>
                  );
                })}
              </ul>
            )}
            {last && page.nextCursor && (
              <div className="mt-3 text-center">
                <Button onClick={() => onMore(page.nextCursor!)}>Load more</Button>
              </div>
            )}
          </>
        )}
      </Async>
      <FormDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete from this PC?"
        submitLabel="Delete file"
        danger
        onSubmit={async () => {
          if (!confirmDelete) return;
          await post(`/files/${confirmDelete.id}/operations`, { kind: 'DELETE' });
          toast.ok('Delete queued on this PC');
          setConfirmDelete(null);
          await refresh('/library', `/files/${confirmDelete.id}`);
        }}
      >
        <Notice tone="warn" title="This deletes the file from the disk">
          It does not go to the Recycle Bin. Posts that already went out stay.
          {confirmDelete?.deviceName ? ` Runs on ${confirmDelete.deviceName}.` : ''}
        </Notice>
        <p className="break-all font-mono text-xs text-muted">
          {confirmDelete?.displayPath || confirmDelete?.fileName}
        </p>
      </FormDialog>
    </>
  );
}

function parentPath(p: string) {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i <= 0 ? '' : p.slice(0, i);
}

function FileOnDisk({ file, fileId, onChanged }: { file: any; fileId: string; onChanged: () => void }) {
  const me = useMe();
  const toast = useToast();
  const owner = me.data?.user?.role === 'OWNER';
  const pending = file.pendingOp as
    | {
        id: string;
        kind: string;
        status: string;
        fromPath: string;
        toPath: string | null;
        error: string | null;
      }
    | null
    | undefined;
  const waiting = pending?.status === 'PENDING' || pending?.status === 'RUNNING';
  const [mode, setMode] = useState<'rename' | 'move' | 'delete' | null>(null);
  const [name, setName] = useState(file.fileName ?? '');
  const [folder, setFolder] = useState(parentPath(file.copyPaths?.local || file.displayPath || ''));
  const folders = useApi<{ folders: string[] }>(mode === 'move' ? `/files/${fileId}/folders` : null);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      void refresh(`/files/${fileId}`, '/library');
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, fileId]);
  if (!owner) return null;
  if (file.effectiveAvailability === 'CONFIRMED_MISSING') {
    return (
      <Card>
        <CardTitle>On this PC</CardTitle>
        <p className="text-sm text-muted">
          This file is no longer on {file.deviceName}. Posts that already went out stay.
        </p>
      </Card>
    );
  }
  const path = file.copyPaths?.local || file.displayPath;
  const submit = async (
    body: { kind: 'RENAME'; name: string } | { kind: 'MOVE'; folder: string } | { kind: 'DELETE' },
  ) => {
    await post(`/files/${fileId}/operations`, body);
    setMode(null);
    onChanged();
  };
  return (
    <Card>
      <CardTitle>On this PC</CardTitle>
      <p className="text-sm text-muted">
        {file.deviceName} keeps the original. A move stays on the same drive, in a folder this PC is already
        indexing. Delete removes the file from that disk. It does not go to the Recycle Bin. Posts that
        already went out stay.
      </p>
      {waiting && (
        <Notice
          tone="info"
          title={pending?.status === 'RUNNING' ? 'This PC is changing the file' : 'Waiting for this PC'}
        >
          {pending?.kind === 'DELETE' ? 'Delete' : pending?.kind === 'MOVE' ? 'Move' : 'Rename'} is queued
          {pending?.toPath ? ` to ${pending.toPath}` : ''}. It runs when {file.deviceName} is on and its agent
          is the updated one.
          {pending?.status === 'PENDING' && (
            <div className="mt-2">
              <ActionButton
                size="sm"
                onAction={async () => {
                  await post(`/files/${fileId}/operations/cancel`, {});
                  onChanged();
                }}
                success="Cancelled"
              >
                Cancel
              </ActionButton>
            </div>
          )}
        </Notice>
      )}
      {pending?.status === 'FAILED' && (
        <Notice tone="warn" title="The PC did not change the file">
          {pending.error || 'Try again once the file is not in use.'}
        </Notice>
      )}
      {!waiting && mode === null && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              setName(file.fileName ?? '');
              setMode('rename');
            }}
          >
            Rename
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setFolder(parentPath(path || ''));
              setMode('move');
            }}
          >
            Move
          </Button>
          <Button size="sm" variant="danger" onClick={() => setMode('delete')}>
            Delete
          </Button>
        </div>
      )}
      {mode === 'rename' && (
        <form
          className="mt-3 space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await submit({ kind: 'RENAME', name });
              toast.ok('Rename queued on this PC');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          <Field label="New file name">
            <Input aria-label="New file name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">
            {parentPath(path || '')}
            {path?.includes('\\') ? '\\' : '/'}
            {name || '…'}
          </p>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={!name.trim() || name.trim() === file.fileName}>
              Rename on this PC
            </Button>
            <Button type="button" onClick={() => setMode(null)}>
              Back
            </Button>
          </div>
        </form>
      )}
      {mode === 'move' && (
        <form
          className="mt-3 space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await submit({ kind: 'MOVE', folder });
              toast.ok('Move queued on this PC');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          <Field label="Folder on this PC">
            <Input
              aria-label="Destination folder"
              list="move-folders"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            />
            <datalist id="move-folders">
              {(folders.data?.folders ?? []).map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </Field>
          <p className="text-xs text-muted">
            The file name stays {file.fileName}. Pick a folder that already exists.
          </p>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={!folder.trim()}>
              Move on this PC
            </Button>
            <Button type="button" onClick={() => setMode(null)}>
              Back
            </Button>
          </div>
        </form>
      )}
      <FormDialog
        open={mode === 'delete'}
        onClose={() => setMode(null)}
        title="Delete from this PC?"
        submitLabel="Delete file"
        danger
        onSubmit={async () => {
          await submit({ kind: 'DELETE' });
          toast.ok('Delete queued on this PC');
        }}
      >
        <Notice tone="warn" title="This deletes the file from the disk">
          It does not go to the Recycle Bin. Posts that already went out stay.
        </Notice>
        <p className="break-all font-mono text-xs text-muted">{path}</p>
      </FormDialog>
    </Card>
  );
}

function FileDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const res = useApi<any>(`/files/${id}`);
  const sugg = useApi<any[]>(`/files/${id}/suggestions`);
  const toast = useToast();
  const [tags, setTags] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [trim, setTrim] = useState(false);
  const f = res.data;
  const playable =
    f && (f.fileType === 'VIDEO' || f.fileType === 'AUDIO') && f.effectiveAvailability === 'AVAILABLE';
  const reload = () => refresh(`/files/${id}`, '/library');
  return (
    <Dialog open onClose={onClose} title={f?.fileName ?? 'File'} wide>
      <Async res={res}>
        {(file) => (
          <div className="space-y-4">
            {file.effectiveAvailability !== 'AVAILABLE' && (
              <Notice
                tone={file.effectiveAvailability === 'DEVICE_OFFLINE' ? 'info' : 'warn'}
                title={titleCase(file.effectiveAvailability)}
              >
                {file.effectiveAvailability === 'DEVICE_OFFLINE'
                  ? 'The PC holding this file is offline. It is temporarily unavailable, not missing.'
                  : file.effectiveAvailability === 'MISSING_CANDIDATE'
                    ? 'It was not found in the last full scan. It will be confirmed missing only after repeated complete scans.'
                    : 'This file cannot be opened right now.'}
              </Notice>
            )}
            {file.fileType === 'IMAGE' && (
              <SizedFrame fileId={id} kind="IMAGE" online={file.effectiveAvailability === 'AVAILABLE'} />
            )}
            {playable &&
              (file.fileType === 'VIDEO' ? (
                <SizedFrame
                  fileId={id}
                  kind="VIDEO"
                  online={file.effectiveAvailability === 'AVAILABLE'}
                  interactive
                />
              ) : (
                <audio className="w-full" controls preload="metadata" src={`/api/v1/files/${id}/stream`} />
              ))}
            {file.effectiveAvailability === 'AVAILABLE' && (
              <div className="flex flex-wrap gap-2">
                <FileDownload href={`/api/v1/files/${id}/stream?download=1`} name={file.fileName} />
                {file.fileType === 'VIDEO' ? (
                  <Button size="sm" onClick={() => setTrim(true)}>
                    Edit video
                  </Button>
                ) : null}
              </div>
            )}

            <Card>
              <CardTitle>Where it lives</CardTitle>
              <ul className="space-y-2 text-sm">
                {(
                  [
                    ['Original path', file.copyPaths.local],
                    ['SMB / network path', file.copyPaths.smb],
                    ['Server mount path', file.copyPaths.mount],
                  ] as const
                ).map(
                  ([label, p]) =>
                    p && (
                      <li key={label} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-muted">{label}</div>
                          <code className="block break-all text-xs">{p}</code>
                        </div>
                        <Button
                          size="sm"
                          aria-label={`Copy ${label}`}
                          onClick={async () => {
                            await copy(p);
                            toast.ok('Path copied');
                          }}
                        >
                          <Copy className="size-4" />
                        </Button>
                      </li>
                    ),
                )}
              </ul>
              <p className="mt-2 text-xs text-muted">
                Paste the path into Explorer or your editing tool. Rename, move, and delete run on this PC,
                inside a folder it already indexes. The file stays put until that PC is on.
              </p>
            </Card>

            <FileOnDisk file={file} fileId={id} onChanged={reload} />

            <Card>
              <CardTitle>Details</CardTitle>
              <KV
                items={[
                  ['Device', file.deviceName],
                  ['Folder', file.rootLabel],
                  ['Size', bytes(file.size)],
                  ['Type', `${titleCase(file.fileType)}${file.mime ? ` (${file.mime})` : ''}`],
                  ['Modified', when(file.mtime)],
                  ['First seen', ago(file.firstSeenAt)],
                  ['Probe', titleCase(file.probeState)],
                  [
                    'Fingerprint',
                    file.fullHash ? (
                      <code className="break-all text-xs">sha256 {file.fullHash.slice(0, 24)}…</code>
                    ) : (
                      'Not fully hashed (provisional identity)'
                    ),
                  ],
                  ...(file.tech
                    ? Object.entries(file.tech)
                        .slice(0, 8)
                        .map(([k, v]) => [titleCase(k), String(v)] as [string, string])
                    : []),
                ]}
              />
            </Card>

            {file.copies.length > 0 && (
              <Card>
                <CardTitle>Identical copies ({file.copies.length})</CardTitle>
                <ul className="space-y-1 text-sm">
                  {file.copies.map((c: any) => (
                    <li key={c.id}>
                      <span className="text-xs text-muted">{c.deviceName}</span>{' '}
                      <code className="break-all text-xs">{c.displayPath}</code>{' '}
                      <StateBadge state={c.effectiveAvailability} />
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card>
              <CardTitle
                action={
                  <Button size="sm" onClick={() => setLinking(true)}>
                    Link to asset
                  </Button>
                }
              >
                Linked assets
              </CardTitle>
              {file.assets.length === 0 ? (
                <p className="text-sm text-muted">Not linked to any asset yet.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {file.assets.map((a: any) => (
                    <li key={a.versionId}>
                      {a.title} <span className="text-muted">· {a.versionLabel}</span>{' '}
                      <Badge>{a.linkReason}</Badge>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 border-t border-border pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium">Suggestions</span>
                  <ActionButton
                    size="sm"
                    onAction={async () => {
                      await post(`/files/${id}/suggestions`, {});
                      await sugg.mutate();
                    }}
                  >
                    Find matches
                  </ActionButton>
                </div>
                {(sugg.data ?? []).filter((s) => !s.outcome || s.outcome === 'PENDING').length === 0 ? (
                  <p className="text-xs text-muted">
                    No pending suggestions. Suggestions are never linked automatically.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {(sugg.data ?? [])
                      .filter((s) => !s.outcome || s.outcome === 'PENDING')
                      .map((s) => (
                        <li key={s.id} className="rounded-lg border border-border p-2 text-sm">
                          <div className="font-medium">
                            {s.title}{' '}
                            <span className="text-xs font-normal text-muted">
                              {Math.round(s.confidence * 100)}% match
                            </span>
                          </div>
                          <div className="text-xs text-muted">{(s.reasons ?? []).join(' · ')}</div>
                          <div className="mt-2 flex gap-2">
                            <ActionButton
                              size="sm"
                              variant="primary"
                              onAction={async () => {
                                await post(`/suggestions/${s.id}/accept`, {});
                                await reload();
                                await sugg.mutate();
                              }}
                              success="Linked"
                            >
                              Accept
                            </ActionButton>
                            <ActionButton
                              size="sm"
                              onAction={async () => {
                                await post(`/suggestions/${s.id}/reject`, {});
                                await sugg.mutate();
                              }}
                            >
                              Reject
                            </ActionButton>
                          </div>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </Card>

            <Card>
              <CardTitle>Tags</CardTitle>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {file.tags.length === 0 ? (
                  <span className="text-sm text-muted">No tags.</span>
                ) : (
                  file.tags.map((t: any) => (
                    <Badge key={t.id} tone="info">
                      {t.name}
                    </Badge>
                  ))
                )}
              </div>
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const next = [
                    ...file.tags.map((t: any) => t.name),
                    ...(tags ?? '')
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  ];
                  try {
                    await put(`/files/${id}/tags`, { tags: [...new Set(next)] });
                    setTags('');
                    await reload();
                  } catch (err) {
                    toast.error(err);
                  }
                }}
              >
                <Input
                  aria-label="Add tags"
                  placeholder="Add tags, comma separated"
                  value={tags ?? ''}
                  onChange={(e) => setTags(e.target.value)}
                />
                <Button type="submit">Add</Button>
              </form>
            </Card>
          </div>
        )}
      </Async>
      {linking && <LinkToAsset fileId={id} onClose={() => setLinking(false)} onLinked={reload} />}
      {trim ? <VideoTrim fileId={id} onClose={() => setTrim(false)} /> : null}
    </Dialog>
  );
}

function LinkToAsset({
  fileId,
  onClose,
  onLinked,
}: {
  fileId: string;
  onClose: () => void;
  onLinked: () => unknown;
}) {
  const assets = useApi<any[]>('/assets', { query: { limit: 200 } });
  const [assetId, setAssetId] = useState('');
  const detail = useApi<any>(assetId ? `/assets/${assetId}` : null);
  const [versionId, setVersionId] = useState('');
  return (
    <FormDialog
      open
      onClose={onClose}
      title="Link file to an asset version"
      submitLabel="Link"
      onSubmit={async () => {
        await post(`/versions/${versionId}/files`, { fileInstanceId: fileId, reason: 'manual' });
        await onLinked();
        onClose();
      }}
    >
      <Field label="Asset">
        <Select
          required
          value={assetId}
          onChange={(e) => {
            setAssetId(e.target.value);
            setVersionId('');
          }}
        >
          <option value="">Choose…</option>
          {(assets.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </Select>
      </Field>
      {assetId && (
        <Field label="Version">
          <Select required value={versionId} onChange={(e) => setVersionId(e.target.value)}>
            <option value="">Choose…</option>
            {(detail.data?.versions ?? []).map((v: any) => (
              <option key={v.id} value={v.id}>
                {v.label} ({titleCase(v.variantType)})
              </option>
            ))}
          </Select>
        </Field>
      )}
    </FormDialog>
  );
}

function Duplicates({ onOpen }: { onOpen: (id: string) => void }) {
  const exact = useApi<any[]>('/duplicates/exact');
  const cand = useApi<any[]>('/duplicates/candidates', { query: { state: 'SUGGESTED' } });
  return (
    <div className="space-y-5">
      <Notice tone="info" title="Nothing is merged or deleted for you">
        Duplicates are shown so you can decide. Exact duplicates share the same content fingerprint;
        “possible” ones are only similar by name, size or duration.
      </Notice>
      <Card>
        <CardTitle
          action={
            <ActionButton
              size="sm"
              onAction={async () => {
                await post('/duplicates/detect', {});
                await refresh('/duplicates');
              }}
              success="Duplicate check queued"
            >
              Re-check
            </ActionButton>
          }
        >
          Exact duplicates
        </CardTitle>
        <Async res={exact} empty={<p className="text-sm text-muted">No exact duplicates found.</p>}>
          {(groups) => (
            <ul className="space-y-3">
              {groups.map((g) => (
                <li key={g.mediaObjectId} className="rounded-lg border border-border p-3">
                  <div className="mb-1 text-sm font-medium">
                    {g.copies} copies · {bytes(g.size)} each ·{' '}
                    <span className="text-warn">{bytes(g.wastedBytes)} reclaimable</span>
                  </div>
                  <ul className="space-y-1">
                    {g.files.map((f: any) => (
                      <li key={f.id} className="flex items-center gap-2 text-xs">
                        <button
                          className="min-w-0 flex-1 truncate text-left text-accent hover:underline"
                          onClick={() => onOpen(f.id)}
                        >
                          {f.displayPath}
                        </button>
                        <span className="text-muted">{f.deviceName}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Card>
      <Card>
        <CardTitle>Possible duplicates</CardTitle>
        <Async res={cand} empty={<p className="text-sm text-muted">No suggestions to review.</p>}>
          {(rows) => (
            <ul className="space-y-3">
              {rows.map((c) => (
                <li key={c.id} className="rounded-lg border border-border p-3 text-sm">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <Badge>{titleCase(c.method)}</Badge>
                    <span className="text-xs text-muted">
                      {Math.round(c.score * 100)}% similar · {(c.reasons ?? []).join(', ')}
                    </span>
                  </div>
                  {[c.a, c.b].map((side: any[] | null, i) => (
                    <div key={i} className="truncate text-xs">
                      <code>{side?.[0]?.path ?? '—'}</code>{' '}
                      <span className="text-muted">{bytes(side?.[0]?.size)}</span>
                    </div>
                  ))}
                  <div className="mt-2 flex gap-2">
                    <ActionButton
                      size="sm"
                      onAction={async () => {
                        await post(`/duplicates/candidates/${c.id}/review`, { state: 'CONFIRMED' });
                        await cand.mutate();
                      }}
                    >
                      Same content
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      onAction={async () => {
                        await post(`/duplicates/candidates/${c.id}/review`, { state: 'DISMISSED' });
                        await cand.mutate();
                      }}
                    >
                      Not a duplicate
                    </ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Card>
    </div>
  );
}

const ASSET_CATS = [
  { id: 'VIDEO', label: 'Videos' },
  { id: 'IMAGE', label: 'Images' },
  { id: 'AUDIO', label: 'Audio' },
  { id: 'DOCUMENT', label: 'Document' },
  { id: 'PROJECT', label: 'Project' },
] as const;

function Assets({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<(typeof ASSET_CATS)[number]['id']>('VIDEO');
  const [deviceId, setDeviceId] = useState('');
  const [assetLayout, setAssetLayout] = useState<'gallery' | 'list'>('gallery');
  const machines = useApi<{ id: string; name: string }[]>('/assets/machines');
  const assets = useApi<any[]>('/assets', {
    query: { q: q || undefined, kind, deviceId: deviceId || undefined, limit: 200 },
  });
  const [view, setView] = useState<any | null>(null);
  const [versions, setVersions] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const brands = useBrands();
  const [f, setF] = useState({ title: '', kind: 'VIDEO', brandId: '' });
  const cat = ASSET_CATS.find((c) => c.id === kind)?.label ?? 'Assets';
  if (view) {
    return (
      <>
        <AssetFiles
          asset={view}
          onBack={() => setView(null)}
          onOpen={onOpen}
          onVersions={() => setVersions(view.id)}
        />
        {versions && <AssetDetail id={versions} onClose={() => setVersions(null)} />}
      </>
    );
  }
  return (
    <>
      <Tabs tabs={[...ASSET_CATS]} value={kind} onChange={setKind} />
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Input
          aria-label="Search assets"
          placeholder="Search assets"
          className="col-span-2 w-full lg:col-span-2"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select aria-label="Machine" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
          <option value="">All machines</option>
          {(machines.data ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Plus className="size-4" /> New asset
        </Button>
      </div>
      {(kind === 'IMAGE' || kind === 'VIDEO') && (
        <div className="mb-3 flex justify-end gap-1" role="group" aria-label="Asset layout">
          <Button
            size="sm"
            variant={assetLayout === 'gallery' ? 'primary' : 'ghost'}
            onClick={() => setAssetLayout('gallery')}
          >
            Gallery
          </Button>
          <Button
            size="sm"
            variant={assetLayout === 'list' ? 'primary' : 'ghost'}
            onClick={() => setAssetLayout('list')}
          >
            List
          </Button>
        </div>
      )}
      <Async
        res={assets}
        empty={
          <EmptyState title={`No ${cat.toLowerCase()} yet`}>
            Files already scanned are grouped by the folder they sit in and the machine that holds them. The
            name is folder_machine, for example Music_12GB.
          </EmptyState>
        }
      >
        {(rows) =>
          (kind === 'IMAGE' || kind === 'VIDEO') && assetLayout === 'gallery' ? (
            <ul
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
              aria-label={`${cat} gallery`}
            >
              {rows.map((a) => (
                <li key={a.id} className="min-w-0 overflow-hidden rounded-xl border border-border bg-panel">
                  <button
                    type="button"
                    onClick={() => setView(a)}
                    className="block w-full text-left hover:bg-panel2"
                    aria-label={`Open ${a.title}`}
                  >
                    <div className="aspect-square w-full overflow-hidden bg-panel2">
                      {a.previewFileId ? (
                        kind === 'IMAGE' ? (
                          <LibraryImage
                            fileId={a.previewFileId}
                            alt={a.title}
                            className="h-full w-full"
                            compact
                          />
                        ) : (
                          <VideoThumb
                            fileId={a.previewFileId}
                            interactive={false}
                            compact
                            className="h-full w-full"
                          />
                        )
                      ) : (
                        <span className="flex h-full items-center justify-center text-muted">
                          {kind === 'IMAGE' ? (
                            <FileImage className="size-8" />
                          ) : (
                            <FileVideo className="size-8" />
                          )}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 space-y-1 p-2.5">
                      <div className="truncate text-sm font-medium" title={a.title}>
                        {a.title}
                      </div>
                      <div className="truncate text-xs text-muted">
                        {a.deviceName ?? '—'} · {a.fileCount ?? 0} files
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Table head={['Asset', 'Machine', 'Modified', 'Files']}>
              {rows.map((a) => (
                <tr key={a.id} className="hover:bg-panel2">
                  <Td>
                    <button
                      className="text-left font-medium text-accent hover:underline"
                      onClick={() => setView(a)}
                    >
                      {a.title}
                    </button>
                  </Td>
                  <Td>{a.deviceName ?? '—'}</Td>
                  <Td>{a.lastModified ? when(a.lastModified) : '—'}</Td>
                  <Td>{a.fileCount}</Td>
                </tr>
              ))}
            </Table>
          )
        }
      </Async>
      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title="New asset"
        submitLabel="Create"
        onSubmit={async () => {
          await post('/assets', { title: f.title.trim(), kind: f.kind, brandId: f.brandId || undefined });
          setF({ title: '', kind: 'VIDEO', brandId: '' });
          await refresh('/assets');
        }}
      >
        <Field label="Title">
          <Input required autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Kind">
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <Options values={ASSET_KINDS} />
            </Select>
          </Field>
          <Field label="Brand">
            <Select value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}>
              <option value="">None</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </FormDialog>
    </>
  );
}

function AssetFiles({
  asset,
  onBack,
  onOpen,
  onVersions,
}: {
  asset: {
    id: string;
    title: string;
    kind?: string;
    deviceName?: string;
    fileCount?: number;
    source?: string;
    folderPath?: string | null;
  };
  onBack: () => void;
  onOpen: (id: string) => void;
  onVersions: () => void;
}) {
  const me = useMe();
  const toast = useToast();
  const [confirmFolder, setConfirmFolder] = useState(false);
  const [q, setQ] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [fileLayout, setFileLayout] = useState<'gallery' | 'table'>(
    asset.kind === 'IMAGE' || asset.kind === 'VIDEO' ? 'gallery' : 'table',
  );
  const [attach, setAttach] = useState<any | null>(null);
  const filters = {
    assetId: asset.id,
    kind: asset.kind || undefined,
    q: q.trim() || undefined,
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button onClick={onBack}>← Assets</Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{asset.title}</h2>
          <p className="text-xs text-muted">
            {asset.deviceName ? `${asset.deviceName} · ` : ''}
            {asset.fileCount ?? 0} files. Click a file for the same details as the Files tab.
          </p>
        </div>
        <Button onClick={onVersions}>Versions</Button>
        {me.data?.user?.role === 'OWNER' && asset.source === 'folder' && asset.folderPath ? (
          <Button onClick={() => setConfirmFolder(true)}>Delete folder</Button>
        ) : null}
      </div>
      <div className="relative mb-4 max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" />
        <Input
          aria-label="Search files in this asset"
          placeholder="Search name or path"
          className="w-full pl-8"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursors([undefined]);
          }}
        />
      </div>
      <FormDialog
        open={confirmFolder}
        onClose={() => setConfirmFolder(false)}
        title="Delete this folder from the PC?"
        submitLabel="Delete folder"
        danger
        onSubmit={async () => {
          await post(`/assets/${asset.id}/delete-folder`);
          toast.ok('Folder delete queued on this PC');
          setConfirmFolder(false);
        }}
      >
        <Notice tone="warn" title="This deletes the folder and every file inside it">
          Nothing goes to the Recycle Bin. Subfolders go too. Posts that already went out stay.
          {asset.deviceName ? ` Runs on ${asset.deviceName} when that PC is on.` : ''}
        </Notice>
        <p className="break-all font-mono text-xs text-muted">{asset.folderPath}</p>
      </FormDialog>
      {(asset.kind === 'IMAGE' || asset.kind === 'VIDEO') && (
        <div className="mb-3 flex justify-end gap-1" role="group" aria-label="File layout">
          <Button
            size="sm"
            variant={fileLayout === 'gallery' ? 'primary' : 'ghost'}
            onClick={() => setFileLayout('gallery')}
          >
            Gallery
          </Button>
          <Button
            size="sm"
            variant={fileLayout === 'table' ? 'primary' : 'ghost'}
            onClick={() => setFileLayout('table')}
          >
            List
          </Button>
        </div>
      )}
      {cursors.map((cursor, i) => (
        <FilePage
          view={fileLayout}
          key={`${i}-${asset.id}-${q}`}
          filters={filters}
          cursor={cursor}
          first={i === 0}
          last={i === cursors.length - 1}
          onOpen={onOpen}
          onAttach={setAttach}
          onMore={(next) => setCursors((rows) => (rows.length === i + 1 ? [...rows, next] : rows))}
        />
      ))}
      {attach && (
        <AttachToTitle
          file={attach}
          assetId={asset.id}
          assetTitle={asset.title}
          onClose={() => setAttach(null)}
        />
      )}
    </>
  );
}

function AttachToTitle({
  file,
  assetId,
  assetTitle,
  onClose,
}: {
  file: { id: string; fileName: string };
  assetId: string;
  assetTitle: string;
  onClose: () => void;
}) {
  const variants = useApi<any[]>('/variants', { query: { assetId } });
  const [variantId, setVariantId] = useState('');
  const [titleMaster, setTitleMaster] = useState(String(file.fileName ?? '').replace(/\.[^.]+$/, ''));
  const [type, setType] = useState('MASTER');
  const rows = variants.data ?? [];
  const creating = rows.length === 0 || variantId === '';
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Add ${file.fileName} to a title`}
      submitLabel={creating ? 'Create and attach' : 'Attach'}
      onSubmit={async () => {
        let id = variantId;
        if (creating) {
          const name = titleMaster.trim();
          if (!name) throw new Error('Enter a title.');
          const created = await post<{ id: string }>('/variants', {
            assetId,
            titleMaster: name,
            type,
          });
          id = created.id;
        }
        await post(`/variants/${id}/files`, { fileInstanceId: file.id });
        await refresh('/publishing', '/variants', `/variants/${id}/publish`);
      }}
    >
      <p className="text-sm text-muted">
        Titles for {assetTitle}. Attaching does not post anything. The title shows on Publishing.
      </p>
      {rows.length > 0 && (
        <Field label="Title">
          <Select value={variantId} onChange={(e) => setVariantId(e.target.value)}>
            <option value="">New title</option>
            {rows.map((variant) => (
              <option key={variant.id} value={variant.id}>
                {variant.titleMaster || variant.title_master}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {creating && (
        <>
          <Field label="New title">
            <Input required value={titleMaster} onChange={(e) => setTitleMaster(e.target.value)} />
          </Field>
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value)}>
              <Options values={VARIANT_TYPES} />
            </Select>
          </Field>
        </>
      )}
      {variants.data && rows.length === 0 && (
        <p className="text-sm text-muted">
          This asset has no publishing title yet. This creates the first one.
        </p>
      )}
    </FormDialog>
  );
}

function AssetDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const res = useApi<any>(`/assets/${id}`);
  const reload = () => refresh(`/assets`);
  return (
    <Dialog open onClose={onClose} title={res.data?.title ?? 'Asset'} wide>
      <Async res={res}>
        {(a) => (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <StateBadge state={a.creativeState} />
              <Badge>{titleCase(a.kind)}</Badge>
              {a.isDemo && <Badge tone="info">demo</Badge>}
            </div>
            <h3 className="text-sm font-semibold">Versions</h3>
            <ul className="space-y-2">
              {a.versions.map((v: any) => (
                <li key={v.id} className="rounded-lg border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{v.label}</span>
                    <Badge>{titleCase(v.variantType)}</Badge>
                    {v.isMaster && <Badge tone="info">master</Badge>}
                    {a.selectedVersionId === v.id && <Badge tone="ok">selected final</Badge>}
                    {a.selectedVersionId !== v.id && (
                      <ActionButton
                        size="sm"
                        className="ml-auto"
                        confirm="Mark this version as the selected final?"
                        onAction={async () => {
                          await post(`/assets/${id}/select-version`, { versionId: v.id });
                          await refresh(`/assets/${id}`);
                          await reload();
                        }}
                      >
                        Select as final
                      </ActionButton>
                    )}
                  </div>
                  {v.intendedUse && <div className="mt-1 text-xs text-muted">For {v.intendedUse}</div>}
                  <ul className="mt-2 space-y-1">
                    {v.files.map((f: any) => (
                      <li key={f.id} className="flex items-center gap-2 text-xs">
                        <code className="min-w-0 flex-1 break-all">{f.displayPath ?? f.fileName}</code>
                        {f.effectiveAvailability === 'AVAILABLE' && (
                          <FileDownload
                            href={`/api/v1/files/${f.id}/stream?download=1`}
                            name={f.fileName ?? 'file'}
                          />
                        )}
                        <ActionButton
                          size="sm"
                          confirm="Unlink this file from the version? The file itself is untouched."
                          onAction={async () => {
                            await del(`/versions/${v.id}/files/${f.id}`);
                            await refresh(`/assets/${id}`);
                          }}
                        >
                          Unlink
                        </ActionButton>
                      </li>
                    ))}
                    {v.files.length === 0 && <li className="text-xs text-muted">No files linked.</li>}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Async>
    </Dialog>
  );
}
