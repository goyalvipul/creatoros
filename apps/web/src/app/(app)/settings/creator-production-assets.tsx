'use client';

import { useState } from 'react';
import { LibraryImage } from '@/components/library-image';
import { Button, Card, CardTitle, Field, Input, Notice, Select } from '@/components/ui';
import { api, post, refresh, useApi } from '@/lib/api';
import { useRoots } from '@/lib/options';

export const imageRoles = ['AVATAR', 'WARDROBE', 'LOCATION', 'PROP', 'BRANDING'] as const;
export const soundRoles = ['VOICE_REFERENCE', 'MUSIC', 'INTRO', 'OUTRO', 'SOUND_EFFECT'] as const;
type Role = (typeof imageRoles)[number] | (typeof soundRoles)[number];
export type CreatorAsset = { fileId: string; role: Role; instructions: string };
export type VoiceDefault = {
  provider: 'VOICESTUDIO';
  workerId: string;
  workerMode: 'AUTO' | 'PINNED';
  profileId: string;
  profileRevision: string;
  speed: number;
  rightsConfirmed: true;
};
export type ProductionDefaults = {
  sharedIdentity?: { sourceBrandId: string; shareVoice: boolean } | null;
  castBrandIds?: string[];
  assetNames?: { fileId: string; role: Role; name: string }[];
  assets: CreatorAsset[];
  voiceStudio: VoiceDefault | null;
  preferredEngine: 'H3_SHORT' | 'LTX_SHORT' | null;
  assetMode: 'AUTO' | 'GENERATE_NEW' | 'LIBRARY_ONLY';
};
const emptyDefaults: ProductionDefaults = {
  assets: [],
  voiceStudio: null,
  preferredEngine: null,
  assetMode: 'AUTO',
};
export function readDefaults(value: unknown): ProductionDefaults {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyDefaults;
  const v = value as Partial<ProductionDefaults>;
  return { ...emptyDefaults, ...v, assets: Array.isArray(v.assets) ? v.assets : [] };
}
const roleLabels: Record<Role, string> = {
  AVATAR: 'Profile picture',
  WARDROBE: 'Wardrobe',
  LOCATION: 'Locations',
  PROP: 'Props and equipment',
  BRANDING: 'Branding',
  VOICE_REFERENCE: 'Voice references',
  MUSIC: 'Background music',
  INTRO: 'Intro',
  OUTRO: 'Outro',
  SOUND_EFFECT: 'Sound effects',
};
type LibraryFile = { id: string; fileName: string; fileType: string; rootLabel?: string };
export function CreatorThumb({ fileId, label = 'Reference image' }: { fileId: string; label?: string }) {
  return <LibraryImage fileId={fileId} alt={label} className="aspect-square rounded-lg" contain />;
}
/** Selected asset labels always resolve from the permanent indexed file ID. */
export function ProfileFileLabel({
  fileId,
  verify = false,
  displayName,
}: {
  fileId: string;
  verify?: boolean;
  displayName?: string;
}) {
  const file = useApi<{ fileName: string; deviceName?: string; effectiveAvailability?: string }>(
    '/files/' + encodeURIComponent(fileId),
    { keepPreviousData: false },
  );
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; detail: string } | null>(null);
  return (
    <div className="mt-1 min-w-0 space-y-1">
      <p className="truncate text-xs font-medium" title={file.data?.fileName ?? fileId}>
        {displayName ||
          file.data?.fileName ||
          (file.error ? 'Indexed file unavailable' : 'Loading filename…')}
      </p>
      {file.data?.deviceName && (
        <p className="truncate text-[11px] text-muted">
          {file.data.deviceName} · {file.data.effectiveAvailability?.replaceAll('_', ' ').toLowerCase()}
        </p>
      )}
      {verify && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              setCheck(null);
              try {
                const result = await api<{ mime: string; bytes: number }>(
                  '/files/' + encodeURIComponent(fileId) + '/reference-check',
                );
                setCheck({
                  ok: true,
                  detail: 'Original verified · ' + Math.ceil(result.bytes / 1024) + ' KiB executor payload',
                });
              } catch (error) {
                setCheck({
                  ok: false,
                  detail: error instanceof Error ? error.message : 'Original unavailable.',
                });
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? 'Checking source…' : 'Verify source'}
          </Button>
          <a
            className="text-xs underline"
            href={'/api/v1/files/' + encodeURIComponent(fileId) + '/stream'}
            target="_blank"
            rel="noreferrer"
          >
            Open original
          </a>
        </div>
      )}
      {check && (
        <p role="status" className={'text-xs ' + (check.ok ? 'text-good' : 'text-bad')}>
          {check.detail}
        </p>
      )}
    </div>
  );
}

export function ProfileLibraryPicker({
  kind,
  selectedIds,
  disabled,
  onAdded,
}: {
  kind: 'IMAGE' | 'AUDIO' | 'VIDEO';
  selectedIds: string[];
  disabled: boolean;
  onAdded: (id: string, name: string) => void;
}) {
  const roots = useRoots();
  const [rootId, setRootId] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const library = useApi<{ items: LibraryFile[]; nextCursor: string | null }>('/library', {
    query: {
      kind,
      availability: 'AVAILABLE',
      q: search,
      rootId: rootId || undefined,
      cursor: cursors[cursors.length - 1],
      limit: 24,
    },
    keepPreviousData: false,
  });
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <form
        className="grid min-w-0 gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))]"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(query.trim());
          setCursors([]);
        }}
      >
        <Input
          aria-label="Search Library"
          placeholder="Search name or path"
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Select
          aria-label="Filter by folder"
          value={rootId}
          onChange={(e) => {
            setRootId(e.target.value);
            setCursors([]);
          }}
        >
          <option value="">All indexed folders</option>
          {(roots.data ?? [])
            .filter((r) => !r.retiredAt)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
        </Select>
        <Button size="sm" type="submit">
          Search
        </Button>
      </form>
      {library.error && <Notice tone="bad">{library.error.message}</Notice>}
      {!library.data && !library.error && (
        <p className="py-6 text-center text-sm text-muted">Loading assets…</p>
      )}
      {library.data && !library.data.items.length && (
        <p className="py-6 text-center text-sm text-muted">No available files match this search.</p>
      )}
      <div
        className={
          kind === 'IMAGE'
            ? 'grid max-h-[420px] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 xl:grid-cols-4'
            : 'grid max-h-[420px] gap-2 overflow-y-auto sm:grid-cols-2'
        }
      >
        {(library.data?.items ?? []).map((file) => (
          <div key={file.id} className="min-w-0 rounded-lg border border-border p-2">
            {(kind === 'IMAGE' || kind === 'VIDEO') && (
              <CreatorThumb fileId={file.id} label={file.fileName} />
            )}
            <p title={file.fileName} className="mt-2 truncate text-xs font-medium">
              {file.fileName}
            </p>
            <p className="truncate text-xs text-muted">{file.rootLabel ?? 'Library'}</p>
            {kind === 'AUDIO' && (
              <audio
                controls
                preload="none"
                className="mt-2 w-full"
                src={'/api/v1/files/' + file.id + '/stream'}
              />
            )}
            <Button
              size="sm"
              className="mt-2 w-full"
              disabled={disabled || selectedIds.includes(file.id)}
              onClick={() => onAdded(file.id, file.fileName)}
            >
              {selectedIds.includes(file.id) ? 'Selected' : 'Add reference'}
            </Button>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <Button size="sm" disabled={!cursors.length} onClick={() => setCursors((v) => v.slice(0, -1))}>
          Previous
        </Button>
        <span className="text-xs text-muted">Page {cursors.length + 1}</span>
        <Button
          size="sm"
          disabled={!library.data?.nextCursor}
          onClick={() => {
            const next = library.data?.nextCursor;
            if (next) setCursors((v) => [...v, next]);
          }}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function ProfileUpload({
  brandId,
  kind,
  disabled,
  onAdded,
  maxFiles = 80,
  onBusyChange,
  onUploaded,
  attachmentHint = 'Save the creator profile to attach them.',
}: {
  brandId: string;
  kind: 'IMAGE' | 'AUDIO';
  disabled: boolean;
  maxFiles?: number;
  onBusyChange?: (busy: boolean) => void;
  onUploaded?: (id: string, name: string) => void;
  attachmentHint?: string;
  onAdded: (id: string) => void;
}) {
  const roots = useRoots();
  const online = (roots.data ?? []).filter(
    (r) => r.state === 'ACTIVE' && r.deviceState === 'ONLINE' && !r.retiredAt,
  );
  const [rootId, setRootId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const selected = online.find((r) => r.id === rootId) ?? (online.length === 1 ? online[0] : undefined);
  async function upload(files: FileList | null) {
    if (!selected || !files?.length || busy || disabled) return;
    if (files.length > maxFiles) {
      setError('Choose at most ' + maxFiles + ' file(s) for this category.');
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    setMessage('');
    let count = 0;
    try {
      for (const file of Array.from(files)) {
        if (file.size === 0 || file.size > 5 * 1024 * 1024)
          throw new Error('Choose files up to 5 MiB each; the server may enforce a smaller limit.');
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('Could not read file.'));
          reader.onload = () => {
            const result = String(reader.result ?? '');
            const comma = result.indexOf(',');
            if (comma === -1) reject(new Error('Could not encode file.'));
            else resolve(result.slice(comma + 1));
          };
          reader.readAsDataURL(file);
        });
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        const mime = (
          {
            png: 'image/png',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            webp: 'image/webp',
            wav: 'audio/wav',
            mp3: 'audio/mpeg',
            flac: 'audio/flac',
          } as Record<string, string>
        )[ext];
        if (!mime || !mime.startsWith(kind.toLowerCase() + '/')) throw new Error('Unsupported file type.');
        const result = await post<{ fileId: string }>('/ai/profile/media', {
          brandId,
          rootId: selected.id,
          kind,
          fileName: file.name,
          mime,
          base64,
        });
        onAdded(result.fileId);
        onUploaded?.(result.fileId, file.name);
        count++;
      }
      setMessage(count + ' file(s) indexed in Library. ' + attachmentHint);
    } catch (e) {
      setError(
        (count ? count + ' file(s) indexed. ' : '') +
          (e instanceof Error ? e.message : 'Upload failed.') +
          ' Inspect Library before retrying an uncertain upload.',
      );
    } finally {
      setBusy(false);
      onBusyChange?.(false);
      await refresh('/library');
    }
  }
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
      <Field label="Upload destination">
        <Select
          value={selected?.id ?? ''}
          disabled={busy || disabled}
          onChange={(e) => setRootId(e.target.value)}
        >
          <option value="">Select an online indexed folder</option>
          {online.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label} · {r.deviceName}
            </option>
          ))}
        </Select>
      </Field>
      {!online.length && (
        <p className="text-xs text-muted">
          Connect an active scanner in Storage &amp; Devices before uploading.
        </p>
      )}
      <label
        className="block rounded-lg border border-dashed border-border p-4 text-center text-sm"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void upload(e.dataTransfer.files);
        }}
      >
        {busy ? 'Uploading and indexing…' : 'Browse or drop files here'}
        <input
          className="mt-2 block w-full text-xs"
          type="file"
          multiple={maxFiles > 1}
          accept={kind === 'IMAGE' ? '.png,.jpg,.jpeg,.webp' : '.wav,.mp3,.flac'}
          disabled={!selected || busy || disabled}
          onChange={(e) => {
            void upload(e.target.files);
            e.target.value = '';
          }}
        />
      </label>
      <p className="text-xs text-muted">
        Original file is stored in the selected indexed folder. Maximum 5 MiB per file.
      </p>
      {error && <Notice tone="bad">{error}</Notice>}
      {message && <Notice>{message}</Notice>}
    </div>
  );
}

export function ProfileAssets({
  brandId,
  kind,
  value,
  onChange,
  disabled,
}: {
  brandId: string;
  kind: 'IMAGE' | 'AUDIO';
  value: ProductionDefaults;
  onChange: (v: ProductionDefaults | ((prev: ProductionDefaults) => ProductionDefaults)) => void;
  disabled: boolean;
}) {
  const roles = kind === 'IMAGE' ? imageRoles : soundRoles;
  const [role, setRole] = useState<Role | null>(null);
  const [filter, setFilter] = useState<Role | ''>('');
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [source, setSource] = useState<'LIBRARY' | 'UPLOAD'>('LIBRARY');
  const add = (fileId: string) => {
    if (!role) return;
    if (replaceId) {
      onChange((previous) => ({
        ...previous,
        assets: previous.assets
          .filter((a) => !(a.role === role && a.fileId === fileId && a.fileId !== replaceId))
          .map((a) => (a.role === role && a.fileId === replaceId ? { ...a, fileId } : a)),
        assetNames: previous.assetNames
          ?.filter((a) => a.role !== role || a.fileId !== fileId || a.fileId === replaceId)
          .map((a) => (a.role === role && a.fileId === replaceId ? { ...a, fileId } : a)),
      }));
      setReplaceId(null);
      setRole(null);
      return;
    }
    onChange((previous) => ({
      ...previous,
      assetNames: previous.assetNames?.filter(
        (a) => role !== 'AVATAR' || a.role !== role || a.fileId === fileId,
      ),
      assets: [
        ...previous.assets.filter((a) => !(a.role === role && (a.fileId === fileId || role === 'AVATAR'))),
        { role, fileId, instructions: '' },
      ].slice(0, 80),
    }));
  };
  return (
    <Card>
      <CardTitle>{kind === 'IMAGE' ? 'Creative assets' : 'Sound library'}</CardTitle>
      <p className="mb-3 text-xs text-muted">Optional references. New scenes can still be generated.</p>
      <Field label="Filter assets">
        <Select value={filter} onChange={(e) => setFilter(e.target.value as Role | '')}>
          <option value="">All assets</option>
          {roles.map((r) => (
            <option key={r} value={r}>
              {roleLabels[r]}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-2 grid items-start gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {roles
          .filter((r) => !filter || r === filter)
          .map((r) => {
            const entries = value.assets.filter((a) => a.role === r);
            return (
              <section key={r} className="min-w-0 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{roleLabels[r]}</h3>
                  <span className="text-xs text-muted">{entries.length}</span>
                </div>
                {entries.map((a, index) => (
                  <div key={a.fileId} className="mt-2 space-y-1">
                    {kind === 'IMAGE' ? (
                      <div className="max-w-24">
                        <CreatorThumb fileId={a.fileId} label={roleLabels[r]} />
                      </div>
                    ) : (
                      <audio
                        controls
                        preload="none"
                        className="w-full"
                        src={'/api/v1/files/' + a.fileId + '/stream'}
                      />
                    )}
                    <ProfileFileLabel
                      fileId={a.fileId}
                      displayName={
                        value.assetNames?.find((n) => n.role === r && n.fileId === a.fileId)?.name ||
                        roleLabels[r] + (entries.length > 1 ? ' ' + (index + 1) : '')
                      }
                    />
                    <Input
                      aria-label={roleLabels[r] + ' display name'}
                      placeholder="Friendly asset name"
                      maxLength={120}
                      value={value.assetNames?.find((n) => n.role === r && n.fileId === a.fileId)?.name ?? ''}
                      disabled={disabled}
                      onChange={(e) => {
                        const name = e.target.value;
                        onChange((previous) => ({
                          ...previous,
                          assetNames: [
                            ...(previous.assetNames ?? []).filter(
                              (n) => n.role !== r || n.fileId !== a.fileId,
                            ),
                            ...(name.trim() ? [{ role: r, fileId: a.fileId, name }] : []),
                          ],
                        }));
                      }}
                    />
                    <Input
                      aria-label={roleLabels[r] + ' instructions'}
                      placeholder="Intended use"
                      maxLength={1000}
                      value={a.instructions}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange({
                          ...value,
                          assets: value.assets.map((x) =>
                            x.fileId === a.fileId && x.role === r
                              ? { ...x, instructions: e.target.value }
                              : x,
                          ),
                        })
                      }
                    />
                    {!disabled && (
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="sm"
                          onClick={() => {
                            setRole(r);
                            setReplaceId(a.fileId);
                            setSource('LIBRARY');
                          }}
                        >
                          Replace
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            onChange({
                              ...value,
                              assets: value.assets.filter((x) => x.fileId !== a.fileId || x.role !== r),
                              assetNames: value.assetNames?.filter(
                                (x) => x.fileId !== a.fileId || x.role !== r,
                              ),
                            })
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {!entries.length && <p className="my-2 text-xs text-muted">No references yet</p>}
                {!disabled && (
                  <Button
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      setRole(r);
                      setReplaceId(null);
                      setSource('LIBRARY');
                    }}
                  >
                    {r === 'AVATAR' && entries.length ? 'Replace' : '+ Add'}
                  </Button>
                )}
              </section>
            );
          })}
      </div>
      {role && !disabled && (
        <div className="mt-3 space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center justify-between">
            <strong className="text-sm">
              {replaceId ? 'Replace in ' : 'Add to '}
              {roleLabels[role]}
            </strong>
            <Button size="sm" onClick={() => setRole(null)}>
              Close
            </Button>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={source === 'LIBRARY' ? 'primary' : undefined}
              onClick={() => setSource('LIBRARY')}
            >
              From Library
            </Button>
            <Button
              size="sm"
              variant={source === 'UPLOAD' ? 'primary' : undefined}
              onClick={() => setSource('UPLOAD')}
            >
              Upload
            </Button>
          </div>
          {source === 'UPLOAD' ? (
            <ProfileUpload
              key={role}
              brandId={brandId}
              kind={kind}
              disabled={!replaceId && value.assets.length >= 80 && role !== 'AVATAR'}
              maxFiles={replaceId || role === 'AVATAR' ? 1 : 80 - value.assets.length}
              onAdded={add}
            />
          ) : (
            <ProfileLibraryPicker
              key={role}
              kind={kind}
              disabled={!replaceId && value.assets.length >= 80 && role !== 'AVATAR'}
              selectedIds={value.assets.filter((a) => a.role === role).map((a) => a.fileId)}
              onAdded={add}
            />
          )}
        </div>
      )}
    </Card>
  );
}

type Worker = {
  id: string;
  label: string;
  available: boolean;
  profiles: { id: string; name: string; revision: string; locked: boolean }[];
};
export function ProfileVoice({
  value,
  onChange,
  disabled,
}: {
  value: ProductionDefaults;
  onChange: (v: ProductionDefaults) => void;
  disabled: boolean;
}) {
  const workers = useApi<Worker[]>(disabled ? null : '/comfy/voicestudio/workers');
  const saved = value.voiceStudio;
  const [worker, setWorker] = useState(saved?.workerId ?? '');
  const [profile, setProfile] = useState(saved?.profileId ?? '');
  const [speed, setSpeed] = useState(saved?.speed ?? 1);
  const [mode, setMode] = useState<'AUTO' | 'PINNED'>(saved?.workerMode ?? 'AUTO');
  const [rights, setRights] = useState(!!saved);
  const chosen = workers.data?.find((w) => w.id === worker && w.available);
  const voice = chosen?.profiles.find((p) => p.id === profile && p.locked);
  return (
    <Card>
      <CardTitle>Default VoiceStudio voice</CardTitle>
      {saved && (
        <Notice>
          Approved profile {saved.profileId} · {saved.speed}x · {saved.workerMode}. Exact revision is
          retained.
        </Notice>
      )}
      <p className="text-xs text-muted">
        Choose a locked voice, then save the profile. Existing workflows keep their explicit audio
        configuration.
      </p>
      {workers.error && <Notice tone="bad">{workers.error.message}</Notice>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="VoiceStudio worker">
          <Select
            value={worker}
            disabled={disabled}
            onChange={(e) => {
              setWorker(e.target.value);
              setProfile('');
            }}
          >
            <option value="">Choose worker</option>
            {worker && !workers.data?.some((w) => w.id === worker) && (
              <option value={worker}>Saved worker (not currently listed)</option>
            )}
            {(workers.data ?? []).map((w) => (
              <option key={w.id} value={w.id} disabled={!w.available}>
                {w.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Locked profile">
          <Select value={profile} disabled={disabled} onChange={(e) => setProfile(e.target.value)}>
            <option value="">Choose locked voice</option>
            {profile && !chosen?.profiles.some((p) => p.id === profile && p.locked) && (
              <option value={profile}>Saved profile ({profile})</option>
            )}
            {(chosen?.profiles ?? [])
              .filter((p) => p.locked)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Speech speed">
          <Input
            type="number"
            min={0.75}
            max={1.25}
            step={0.05}
            value={speed}
            disabled={disabled}
            onChange={(e) => setSpeed(Number(e.target.value))}
          />
        </Field>
        <Field label="Worker assignment">
          <Select
            value={mode}
            disabled={disabled}
            onChange={(e) => setMode(e.target.value as 'AUTO' | 'PINNED')}
          >
            <option value="AUTO">Auto compatible</option>
            <option value="PINNED">Selected worker</option>
          </Select>
        </Field>
      </div>
      {!disabled && (
        <div className="mt-3 space-y-2">
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I approve
            this voice for this creator and confirm usage rights.
          </label>
          <div className="flex gap-2">
            <Button
              disabled={!voice || !rights || speed < 0.75 || speed > 1.25 || !Number.isFinite(speed)}
              onClick={() => {
                if (voice && rights)
                  onChange({
                    ...value,
                    voiceStudio: {
                      provider: 'VOICESTUDIO',
                      workerId: worker,
                      profileId: voice.id,
                      profileRevision: voice.revision,
                      speed,
                      workerMode: mode,
                      rightsConfirmed: true,
                    },
                  });
              }}
            >
              Apply voice to draft
            </Button>
            <Button disabled={!saved} onClick={() => onChange({ ...value, voiceStudio: null })}>
              Remove default
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function ProfileProduction({
  value,
  onChange,
  disabled,
}: {
  value: ProductionDefaults;
  onChange: (v: ProductionDefaults) => void;
  disabled: boolean;
}) {
  return (
    <Card>
      <CardTitle>Production preferences</CardTitle>
      <div className="my-3 grid gap-2 sm:grid-cols-3">
        {(
          [
            { id: null, name: 'Workflow decides', detail: 'Use each workflow’s engine.' },
            { id: 'LTX_SHORT', name: 'LTX', detail: 'One coherent starting image + audio.' },
            { id: 'H3_SHORT', name: 'MiniMax H3', detail: 'Engine-specific reference mapping.' },
          ] as const
        ).map((engine) => (
          <button
            key={engine.name}
            type="button"
            aria-pressed={value.preferredEngine === engine.id}
            disabled={disabled}
            className={
              'rounded-lg border p-3 text-left ' +
              (value.preferredEngine === engine.id
                ? 'border-accent bg-panel2'
                : 'border-border hover:bg-panel2')
            }
            onClick={() => onChange({ ...value, preferredEngine: engine.id })}
          >
            <span className="block text-sm font-semibold">{engine.name}</span>
            <span className="mt-1 block text-xs text-muted">{engine.detail}</span>
          </button>
        ))}
      </div>
      <Field label="Default scene acquisition (reviewed video workflows)">
        <Select
          value={value.assetMode}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...value, assetMode: e.target.value as ProductionDefaults['assetMode'] })
          }
        >
          <option value="AUTO">Automatic — reuse or generate</option>
          <option value="GENERATE_NEW">Generate new scene</option>
          <option value="LIBRARY_ONLY">Approved Library scenes only</option>
        </Select>
      </Field>
      <div className="mt-3 rounded-lg border border-border p-3 text-sm">
        <strong>
          {value.preferredEngine === 'LTX_SHORT'
            ? 'One coherent starting image per LTX render'
            : 'Engine-specific image preparation'}
        </strong>
        <p className="text-xs text-muted">
          LTX requires one reviewed scene image combining identity and all relevant visual requirements. H3
          uses supported reference mapping. The selected workflow controls execution.
        </p>
      </div>
      <p className="mt-2 text-xs text-muted">
        ChatGPT may generate new scene assets during authorized workflows. Stored references do not restrict
        creative direction or become canonical automatically.
      </p>
    </Card>
  );
}
