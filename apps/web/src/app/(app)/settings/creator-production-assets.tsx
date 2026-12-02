'use client';

import { useState } from 'react';
import { Button, Card, CardTitle, Field, Input, Notice, Select } from '@/components/ui';
import { post, refresh, useApi } from '@/lib/api';
import { useRoots } from '@/lib/options';

export const imageRoles = ['AVATAR', 'WARDROBE', 'LOCATION', 'PROP', 'BRANDING'] as const;
export const soundRoles = ['VOICE_REFERENCE', 'MUSIC', 'INTRO', 'OUTRO', 'SOUND_EFFECT'] as const;
type Role = typeof imageRoles[number] | typeof soundRoles[number];
export type CreatorAsset = { fileId: string; role: Role; instructions: string };
export type VoiceDefault = {
  provider: 'VOICESTUDIO'; workerId: string; workerMode: 'AUTO' | 'PINNED';
  profileId: string; profileRevision: string; speed: number; rightsConfirmed: true;
};
export type ProductionDefaults = {
  sharedIdentity?: { sourceBrandId: string; shareVoice: boolean } | null;
  assets: CreatorAsset[];
  voiceStudio: VoiceDefault | null;
  preferredEngine: 'H3_SHORT' | 'LTX_SHORT' | null;
  assetMode: 'AUTO' | 'GENERATE_NEW' | 'LIBRARY_ONLY';
};
const emptyDefaults: ProductionDefaults = { assets: [], voiceStudio: null, preferredEngine: null, assetMode: 'AUTO' };
export function readDefaults(value: unknown): ProductionDefaults {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyDefaults;
  const v = value as Partial<ProductionDefaults>;
  return { ...emptyDefaults, ...v, assets: Array.isArray(v.assets) ? v.assets : [] };
}
const roleLabels: Record<Role, string> = {
  AVATAR: 'Profile picture', WARDROBE: 'Wardrobe', LOCATION: 'Locations', PROP: 'Props and equipment',
  BRANDING: 'Branding', VOICE_REFERENCE: 'Voice references', MUSIC: 'Background music', INTRO: 'Intro',
  OUTRO: 'Outro', SOUND_EFFECT: 'Sound effects',
};
type LibraryFile = { id: string; fileName: string; fileType: string };

export function ProfileUpload({ brandId, kind, disabled, onAdded, maxFiles = 80 }: {
  brandId: string; kind: 'IMAGE' | 'AUDIO'; disabled: boolean; maxFiles?: number; onAdded: (id: string) => void;
}) {
  const roots = useRoots();
  const online = (roots.data ?? []).filter((r) => r.state === 'ACTIVE' && r.deviceState === 'ONLINE' && !r.retiredAt);
  const [rootId, setRootId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const selected = online.find((r) => r.id === rootId) ?? (online.length === 1 ? online[0] : undefined);
  async function upload(files: FileList | null) {
    if (!selected || !files?.length || busy || disabled) return;
    if (files.length > maxFiles) { setError('Choose at most ' + maxFiles + ' file(s) for this category.'); return; }
    setBusy(true); setError(''); setMessage('');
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
        const mime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
          wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac' } as Record<string, string>)[ext];
        if (!mime || !mime.startsWith(kind.toLowerCase() + '/')) throw new Error('Unsupported file type.');
        const result = await post<{ fileId: string }>('/ai/profile/media', {
          brandId, rootId: selected.id, kind, fileName: file.name, mime, base64,
        });
        onAdded(result.fileId); count++;
      }
      setMessage(count + ' file(s) indexed in Library. Save the creator profile to attach them.');
    } catch (e) {
      setError((count ? count + ' file(s) indexed. ' : '') + (e instanceof Error ? e.message : 'Upload failed.') +
        ' Inspect Library before retrying an uncertain upload.');
    } finally { setBusy(false); await refresh('/library'); }
  }
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
      <Field label="Upload destination">
        <Select value={selected?.id ?? ''} disabled={busy || disabled} onChange={(e) => setRootId(e.target.value)}>
          <option value="">Select an online indexed folder</option>
          {online.map((r) => <option key={r.id} value={r.id}>{r.label} · {r.deviceName}</option>)}
        </Select>
      </Field>
      {!online.length && <p className="text-xs text-muted">Connect an active scanner in Storage &amp; Devices before uploading.</p>}
      <label className="block rounded-lg border border-dashed border-border p-4 text-center text-sm">
        {busy ? 'Uploading and indexing…' : 'Browse or drop files here'}
        <input className="mt-2 block w-full text-xs" type="file" multiple={maxFiles > 1}
          accept={kind === 'IMAGE' ? '.png,.jpg,.jpeg,.webp' : '.wav,.mp3,.flac'}
          disabled={!selected || busy || disabled} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
      </label>
      <p className="text-xs text-muted">Original file is stored in the selected indexed folder. Maximum 5 MiB per file.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {message && <Notice>{message}</Notice>}
    </div>
  );
}

export function ProfileAssets({ brandId, kind, value, onChange, disabled }: {
  brandId: string; kind: 'IMAGE' | 'AUDIO'; value: ProductionDefaults;
  onChange: (v: ProductionDefaults | ((prev: ProductionDefaults) => ProductionDefaults)) => void; disabled: boolean;
}) {
  const roles = kind === 'IMAGE' ? imageRoles : soundRoles;
  const [role, setRole] = useState<Role>(roles[0]);
  const [source, setSource] = useState<'LIBRARY' | 'UPLOAD'>('LIBRARY');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const library = useApi<{ items: LibraryFile[]; nextCursor: string | null }>(
    !disabled && source === 'LIBRARY' ? '/library' : null,
    { query: { kind, availability: 'AVAILABLE', q: search, limit: 50 }, keepPreviousData: false },
  );
  const add = (fileId: string) => onChange((previous) => ({
    ...previous, assets: [...previous.assets.filter((a) => !(a.role === role && (a.fileId === fileId || role === 'AVATAR'))),
      { role, fileId, instructions: '' }].slice(0, 80),
  }));
  return (
    <Card>
      <CardTitle>{kind === 'IMAGE' ? 'Additional image references' : 'Reusable sounds'}</CardTitle>
      <p className="text-xs text-muted">These are separate from permanent canonical identity. Use them only for their specified role.</p>
      {roles.map((r) => (
        <section key={r} className="mt-3 rounded-lg border border-border p-3">
          <h3 className="text-sm font-medium">{roleLabels[r]}</h3>
          {value.assets.filter((a) => a.role === r).map((a) => (
            <div key={a.fileId} className="mt-2 flex flex-wrap items-center gap-2">
              {kind === 'IMAGE' ? <img alt={roleLabels[r]} className="size-16 rounded object-cover" src={'/api/v1/files/' + a.fileId + '/stream'} /> :
                <audio controls preload="none" className="max-w-full" src={'/api/v1/files/' + a.fileId + '/stream'} />}
              <div className="min-w-0 flex-1">
                <Input aria-label={roleLabels[r] + ' instructions'} placeholder="Describe intended use" maxLength={1000}
                  value={a.instructions} disabled={disabled} onChange={(e) => onChange({ ...value, assets: value.assets.map((x) =>
                    x.fileId === a.fileId && x.role === r ? { ...x, instructions: e.target.value } : x) })} />
              </div>
              {!disabled && <Button size="sm" onClick={() => onChange({ ...value, assets: value.assets.filter((x) => x.fileId !== a.fileId || x.role !== r) })}>Remove</Button>}
            </div>
          ))}
          {!value.assets.some((a) => a.role === r) && <p className="text-xs text-muted">No assets selected.</p>}
        </section>
      ))}
      {!disabled && <div className="mt-3 space-y-2">
        <Field label="Add asset to category"><Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {roles.map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
        </Select></Field>
        <div className="flex gap-2">
          <Button size="sm" variant={source === 'LIBRARY' ? 'primary' : undefined} onClick={() => setSource('LIBRARY')}>From Library</Button>
          <Button size="sm" variant={source === 'UPLOAD' ? 'primary' : undefined} onClick={() => setSource('UPLOAD')}>Upload</Button>
        </div>
        {source === 'UPLOAD' ? <ProfileUpload brandId={brandId} kind={kind} disabled={value.assets.length >= 80 && role !== 'AVATAR'} maxFiles={role === 'AVATAR' ? 1 : 80 - value.assets.length} onAdded={add} /> : <>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); }}>
            <Input placeholder="Search Library" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} /><Button type="submit">Search</Button>
          </form>
          {library.error && <Notice tone="bad">{library.error.message}</Notice>}
          <div className="grid max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
            {(library.data?.items ?? []).map((f) => <div key={f.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-border p-2">
              {kind === 'IMAGE' && <img alt="" className="size-14 rounded object-cover" src={'/api/v1/files/' + f.id + '/stream'} loading="lazy" />}
              <span className="min-w-0 flex-1 break-all text-xs">{f.fileName}</span>
              <Button size="sm" disabled={value.assets.length >= 80 || value.assets.some((a) => a.role === role && a.fileId === f.id)} onClick={() => add(f.id)}>Add</Button>
            </div>)}
          </div>
          {library.data?.nextCursor && <p className="text-xs text-muted">More matches exist. Narrow the search.</p>}
        </>}
      </div>}
    </Card>
  );
}

type Worker = { id: string; label: string; available: boolean; profiles: { id: string; name: string; revision: string; locked: boolean }[] };
export function ProfileVoice({ value, onChange, disabled }: { value: ProductionDefaults; onChange: (v: ProductionDefaults) => void; disabled: boolean }) {
  const workers = useApi<Worker[]>(disabled ? null : '/comfy/voicestudio/workers');
  const saved = value.voiceStudio;
  const [worker, setWorker] = useState(saved?.workerId ?? '');
  const [profile, setProfile] = useState(saved?.profileId ?? '');
  const [speed, setSpeed] = useState(saved?.speed ?? 1);
  const [mode, setMode] = useState<'AUTO' | 'PINNED'>(saved?.workerMode ?? 'AUTO');
  const [rights, setRights] = useState(!!saved);
  const chosen = workers.data?.find((w) => w.id === worker && w.available);
  const voice = chosen?.profiles.find((p) => p.id === profile && p.locked);
  return <Card>
    <CardTitle>Default VoiceStudio voice</CardTitle>
    {saved && <Notice>Approved profile {saved.profileId} · {saved.speed}x · {saved.workerMode}. Exact revision is retained.</Notice>}
    <p className="text-xs text-muted">Choose a locked voice, then save the profile. Existing workflows keep their explicit audio configuration.</p>
    {workers.error && <Notice tone="bad">{workers.error.message}</Notice>}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <Field label="VoiceStudio worker"><Select value={worker} disabled={disabled} onChange={(e) => { setWorker(e.target.value); setProfile(''); }}>
        <option value="">Choose worker</option>{(workers.data ?? []).map((w) => <option key={w.id} value={w.id} disabled={!w.available}>{w.label}</option>)}
      </Select></Field>
      <Field label="Locked profile"><Select value={profile} disabled={disabled} onChange={(e) => setProfile(e.target.value)}>
        <option value="">Choose locked voice</option>{(chosen?.profiles ?? []).filter((p) => p.locked).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select></Field>
      <Field label="Speech speed"><Input type="number" min={0.75} max={1.25} step={0.05} value={speed} disabled={disabled} onChange={(e) => setSpeed(Number(e.target.value))} /></Field>
      <Field label="Worker assignment"><Select value={mode} disabled={disabled} onChange={(e) => setMode(e.target.value as 'AUTO' | 'PINNED')}><option value="AUTO">Auto compatible</option><option value="PINNED">Selected worker</option></Select></Field>
    </div>
    {!disabled && <div className="mt-3 space-y-2">
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I approve this voice for this creator and confirm usage rights.</label>
      <div className="flex gap-2">
        <Button disabled={!voice || !rights || speed < 0.75 || speed > 1.25 || !Number.isFinite(speed)} onClick={() => {
          if (voice && rights) onChange({ ...value, voiceStudio: { provider: 'VOICESTUDIO', workerId: worker, profileId: voice.id, profileRevision: voice.revision, speed, workerMode: mode, rightsConfirmed: true } });
        }}>Set default</Button>
        <Button disabled={!saved} onClick={() => onChange({ ...value, voiceStudio: null })}>Remove default</Button>
      </div>
    </div>}
  </Card>;
}

export function ProfileProduction({ value, onChange, disabled }: { value: ProductionDefaults; onChange: (v: ProductionDefaults) => void; disabled: boolean }) {
  return <Card>
    <CardTitle>Production preferences</CardTitle>
    <Field label="Preferred engine"><Select value={value.preferredEngine ?? ''} disabled={disabled} onChange={(e) => onChange({ ...value, preferredEngine: (e.target.value || null) as ProductionDefaults['preferredEngine'] })}>
      <option value="">Workflow decides</option><option value="LTX_SHORT">LTX</option><option value="H3_SHORT">MiniMax H3</option>
    </Select></Field>
    <Field label="Default scene acquisition (reviewed video workflows)">
      <Select value={value.assetMode} disabled={disabled} onChange={(e) => onChange({ ...value, assetMode: e.target.value as ProductionDefaults['assetMode'] })}>
        <option value="AUTO">Automatic — reuse or generate</option>
        <option value="GENERATE_NEW">Generate new scene</option>
        <option value="LIBRARY_ONLY">Approved Library scenes only</option>
      </Select>
    </Field>
    <div className="mt-3 rounded-lg border border-border p-3 text-sm">
      <strong>{value.preferredEngine === 'LTX_SHORT' ? 'One coherent starting image per LTX render' : 'Engine-specific image preparation'}</strong>
      <p className="text-xs text-muted">LTX requires one reviewed scene image combining identity and all relevant visual requirements. H3 uses supported reference mapping. The selected workflow controls execution.</p>
    </div>
    <p className="mt-2 text-xs text-muted">ChatGPT may generate new scene assets during authorized workflows. Stored references do not restrict creative direction or become canonical automatically.</p>
  </Card>;
}
