'use client';

import { useEffect, useState } from 'react';
import { useMe } from '@/components/shell';
import { Button, Card, CardTitle, Field, Input, Notice, Textarea } from '@/components/ui';
import { patch, put, refresh, useApi } from '@/lib/api';
import { useCatalog, type Brand } from '@/lib/options';
import { DuplicateProfile, IdentitySharing, ProfileReadiness, ProfileVoiceTest, type EffectiveProfile } from './creator-profile-p1';
import { CreatorThumb, ProfileLibraryPicker, ProfileAssets, ProfileUpload, ProfileVoice, ProfileProduction, readDefaults, type ProductionDefaults } from './creator-production-assets';

const sections = [
  {
    title: 'Identity',
    fields: [
      ['name', 'Public name', 120],
      ['niche', 'Niche', 1000],
      ['characterName', 'Character name', 120],
    ],
  },
  {
    title: 'Personality and voice',
    fields: [
      ['languages', 'Languages', 200],
      ['tone', 'Tone', 1000],
      ['voice', 'Speaking and singing direction', 1000],
    ],
  },
  {
    title: 'Creative direction',
    fields: [
      ['themes', 'Themes', 1000],
      ['characterNotes', 'Canonical identity and proportions', 1000],
      ['visualNotes', 'Visual direction, environments and continuity', 1000],
      ['avoid', 'Avoid / guardrails', 1000],
    ],
  },
  {
    title: 'Publishing context',
    fields: [
      ['hashtags', 'Hashtags', 1000],
      ['links', 'Official links', 1000],
      ['disclosure', 'Internal disclosure instructions', 1000],
    ],
  },
] as const;
const fields = sections.flatMap((section) => [...section.fields]);
type Profile = Record<string, unknown> & { brandId: string | null; referenceFileIds: string[]; productionDefaults: ProductionDefaults };

function normalize(value: Record<string, unknown> | null, brandId: string | null): Profile {
  const result: Profile = { brandId, referenceFileIds: [], productionDefaults: readDefaults(value?.productionDefaults) };
  for (const [key] of fields) result[key] = typeof value?.[key] === 'string' ? value[key] : '';
  if (Array.isArray(value?.referenceFileIds))
    result.referenceFileIds = value.referenceFileIds.filter((id): id is string => typeof id === 'string');
  return result;
}

function importProfile(raw: string, brandId: string | null): Profile {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Choose a single profile JSON object.');
  const row = value as Record<string, unknown>;
  if ('brandId' in row && row.brandId !== brandId)
    throw new Error('This JSON belongs to another creator. Select that creator first.');
  for (const [key, label, limit] of fields) {
    if (key in row && (typeof row[key] !== 'string' || (row[key] as string).length > limit))
      throw new Error(label + ' must be text, at most ' + limit + ' characters.');
  }
  if ('referenceFileIds' in row) {
    const refs = row.referenceFileIds;
    if (
      !Array.isArray(refs) ||
      refs.length > 8 ||
      new Set(refs).size !== refs.length ||
      refs.some(
        (id) =>
          typeof id !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
      )
    )
      throw new Error('Reference IDs must be unique UUIDs (maximum eight).');
  }
  return normalize(row, brandId);
}

export function CreatorProfiles({ initialBrandId }: { initialBrandId: string | null }) {
  const catalog = useCatalog();
  const owner = useMe().data?.user.role === 'OWNER';
  const [selected, setSelected] = useState(initialBrandId ?? '');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const brands = catalog.data ?? [];
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (catalog.error) return <Notice tone="bad">{catalog.error.message}</Notice>;
  if (!catalog.data) return <p className="text-sm text-muted">Loading creators…</p>;
  const brand = brands.find((b) => b.id === selected);
  return (
    <div className="mx-auto max-w-[1440px] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-semibold tracking-tight">Creator profiles</h1>
          <p className="text-sm text-muted">Identity, creative assets and production defaults in one place.</p></div>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="min-w-0 rounded-xl border border-border bg-panel p-2 lg:sticky lg:top-3">
        <p className="px-2 py-2 text-xs font-medium text-muted">CREATORS</p>
        <nav aria-label="Creators" className="flex gap-1 overflow-x-auto lg:flex-col">
          {[{ id: '', name: 'Workspace default' }, ...brands.filter((b) => b.active !== false)].map((b) => <button
            type="button" key={b.id} disabled={saving} aria-current={selected === b.id ? 'page' : undefined}
            className={'flex shrink-0 items-center gap-2 rounded-lg border px-2 py-2 text-left text-sm lg:w-full ' +
              (selected === b.id ? 'border-accent bg-panel2 font-semibold' : 'border-transparent hover:bg-panel2')}
            onClick={() => { if (dirty && !window.confirm('Discard unsaved creator changes?')) return; setDirty(false); setSelected(b.id); }}>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-panel2 text-xs font-semibold">{b.name.slice(0, 1)}</span>
            <span className="min-w-0 truncate">{b.name}</span>
          </button>)}
        </nav>
      </aside>
      <main className="min-w-0">
      {selected && !brand ? (
        <Notice tone="bad">Creator not found. Select an available creator.</Notice>
      ) : (
        <ProfileEditor
          key={selected}
          brand={brand ?? null}
          creators={brands}
          owner={owner}
          onDirty={setDirty}
          onSaving={setSaving}
          onBrandSaved={() => void catalog.mutate()}
        />
      )}
      </main>
      </div>
    </div>
  );
}

function ProfileEditor({
  brand,
  creators,
  owner,
  onDirty,
  onSaving,
  onBrandSaved,
}: {
  brand: Brand | null;
  creators: Brand[];
  owner: boolean;
  onDirty: (value: boolean) => void;
  onSaving: (value: boolean) => void;
  onBrandSaved: () => void;
}) {
  const brandId = brand?.id ?? null;
  const profile = useApi<Record<string, unknown> | null>('/ai/profile', {
    query: { brandId },
    keepPreviousData: false,
  });
  const effective = useApi<EffectiveProfile>(brandId ? '/ai/profile/effective' : null, {
    query: { brandId }, keepPreviousData: false,
  });
  const [draft, setDraft] = useState<Profile | null>(null);
  const [brandDraft, setBrandDraft] = useState<{ description: string; pillars: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<Profile | null>(null);
  const [tab, setTab] = useState('Overview');
  const [referenceSource, setReferenceSource] = useState<'LIBRARY' | 'UPLOAD' | null>(null);
  const dirty = draft !== null || brandDraft !== null;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  if (profile.error) return <Notice tone="bad">{profile.error.message}</Notice>;
  if (profile.data === undefined) return <p className="text-sm text-muted">Loading profile…</p>;
  const value = draft ?? normalize(profile.data, brandId);
  const brandValue = brandDraft ?? {
    description: brand?.description ?? '',
    pillars: (brand?.contentPillars ?? []).join('\n'),
  };
  const update = (key: string, next: unknown) => setDraft({ ...value, [key]: next });
  const updateProduction = (next: ProductionDefaults | ((previous: ProductionDefaults) => ProductionDefaults)) => setDraft((prev) => {
    const current = prev ?? value;
    return { ...current, productionDefaults: typeof next === 'function' ? next(current.productionDefaults) : next };
  });
  const move = (index: number, delta: number) => {
    const refs = [...value.referenceFileIds];
    const target = index + delta;
    if (target < 0 || target >= refs.length) return;
    [refs[index], refs[target]] = [refs[target]!, refs[index]!];
    update('referenceFileIds', refs);
  };
  async function save() {
    setBusy(true);
    onSaving(true);
    setError('');
    setMessage('');
    try {
      if (draft) {
        const saved = await put<Record<string, unknown>>('/ai/profile', draft);
        await profile.mutate(saved, false);
        await refresh('/ai/profile/effective', '/ai/profile/readiness');
        setDraft(null);
      }
      if (brand && brandDraft) {
        const pillars = brandDraft.pillars
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        if (pillars.length > 100 || pillars.some((line) => line.length > 200))
          throw new Error('Use at most 100 content pillars, up to 200 characters each.');
        await patch('/brands/' + brand.id, {
          description: brandDraft.description || null,
          contentPillars: pillars,
        });
        onBrandSaved();
        setBrandDraft(null);
      }
      setMessage('Saved creator profile.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save creator profile.');
    } finally {
      setBusy(false);
      onSaving(false);
    }
  }
  return (
    <div className="space-y-3">
      <header className="rounded-xl border border-border bg-panel p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-16 shrink-0">{value.productionDefaults.assets.find((a) => a.role === 'AVATAR')?.fileId || effective.data?.referenceFileIds[0] || value.referenceFileIds[0] ?
            <CreatorThumb fileId={value.productionDefaults.assets.find((a) => a.role === 'AVATAR')?.fileId ?? effective.data?.referenceFileIds[0] ?? value.referenceFileIds[0]!} /> :
            <div className="grid aspect-square place-items-center rounded-lg bg-panel2 text-xl font-semibold">{(brand?.name ?? 'Workspace').slice(0, 1)}</div>}</div>
          <div className="min-w-0 flex-1"><h2 className="text-lg font-semibold">{brand?.name ?? 'Workspace default'}</h2>
            <p className="truncate text-xs text-muted">{String(value.niche || 'Creator configuration')}</p>
            <p className="mt-1 text-xs text-muted">{dirty ? 'Unsaved changes' : profile.data ? 'Saved configuration' : 'Not configured yet'}</p></div>
          {owner && <div className="flex gap-2"><Button size="sm" disabled={!dirty || busy} onClick={() => { setDraft(null); setBrandDraft(null); setPreview(null); setError(''); setMessage(''); }}>Discard</Button>
            <Button size="sm" variant="primary" busy={busy} disabled={!dirty || busy} onClick={() => void save()}>Save changes</Button></div>}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'Identity', detail: (value.productionDefaults.sharedIdentity ? (effective.data?.referenceFileIds.length ?? 0) : value.referenceFileIds.length) + ' canonical images', target: 'Images' },
            { label: 'Voice', detail: (value.productionDefaults.sharedIdentity?.shareVoice ? effective.data?.productionDefaults.voiceStudio : value.productionDefaults.voiceStudio) ? 'Configured' : 'Not configured', target: 'VoiceStudio' },
            { label: 'Assets', detail: value.productionDefaults.assets.length + ' attached', target: 'Images' },
            { label: 'Engine', detail: value.productionDefaults.preferredEngine === 'LTX_SHORT' ? 'LTX' : value.productionDefaults.preferredEngine === 'H3_SHORT' ? 'MiniMax H3' : 'Workflow decides', target: 'Production' },
          ].map((item) => <button type="button" key={item.label} onClick={() => setTab(item.target)} className="min-w-0 rounded-lg border border-border p-2 text-left hover:bg-panel2"><span className="block text-xs text-muted">{item.label}</span><span className="block truncate text-sm font-medium">{item.detail}</span></button>)}
        </div>
      </header>
      {error && <Notice tone="bad">{error}</Notice>}
      {message && <Notice>{message}</Notice>}
      <div className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-panel p-1.5">
        {['Overview', 'Identity', 'Images', 'Sounds', 'VoiceStudio', 'Production', 'Instructions', ...(owner && brandId ? ['Readiness'] : []), 'JSON'].map((t) => <Button key={t} size="sm" variant={tab === t ? 'primary' : undefined} onClick={() => setTab(t)}>{t}</Button>)}
      </div>
      {tab === 'Overview' && <Card>
        <CardTitle>Creator setup</CardTitle>
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            ['Identity', 'Public name, description and content pillars'], ['Images', 'Canonical identity, wardrobe, locations and props'],
            ['Sounds', 'Reusable audio assets'], ['VoiceStudio', 'Approved voice and sample generation'],
            ['Production', 'Video engine and scene generation policy'], ['Instructions', 'Creative direction and publishing context'],
          ].map(([name, detail]) => <button type="button" key={name} className="rounded-lg border border-border p-3 text-left hover:bg-panel2" onClick={() => setTab(name!)}><strong className="block text-sm">{name}</strong><span className="text-xs text-muted">{detail}</span></button>)}
        </div>
      </Card>}
      {brandId && owner && tab === 'Overview' && <ProfileReadiness brandId={brandId} />}
      {brand && tab === 'Identity' && (
        <Card>
          <CardTitle>Brand details</CardTitle>
          <div className="grid gap-3 md:grid-cols-2">
          <Field label="Description">
            <Textarea
              rows={3}
              maxLength={2000}
              disabled={!owner || busy}
              value={brandValue.description}
              onChange={(e) => setBrandDraft({ ...brandValue, description: e.target.value })}
            />
          </Field>
          <Field label="Content pillars (one per line)">
            <Textarea
              rows={3}
              disabled={!owner || busy}
              value={brandValue.pillars}
              onChange={(e) => setBrandDraft({ ...brandValue, pillars: e.target.value })}
            />
          </Field>
          </div>
          <p className="mt-2 text-xs text-muted">
            Connected accounts:{' '}
            {brand.channels
              .flatMap((c) => c.accounts)
              .map((a) => a.platform + ': ' + a.handle)
              .join(' · ') || 'None'}
          </p>
        </Card>
      )}
      {sections.filter((section) => tab === 'Identity' ? section.title === 'Identity' : tab === 'Instructions' && section.title !== 'Identity').map((section) => (
        <Card key={section.title}>
          <CardTitle>{section.title}</CardTitle>
          <div className="grid gap-3 md:grid-cols-2">
            {section.fields.map(([key, label, limit]) => (
              <Field key={key} label={label}>
                {limit <= 200 ? <Input maxLength={limit} disabled={!owner || busy} value={String(value[key] ?? '')} onChange={(e) => update(key, e.target.value)} /> :
                  <Textarea rows={3} maxLength={limit} disabled={!owner || busy} value={String(value[key] ?? '')} onChange={(e) => update(key, e.target.value)} />}
                <span className="text-xs text-muted">
                  {String(value[key] ?? '').length}/{limit}
                </span>
              </Field>
            ))}
          </div>
        </Card>
      ))}
      {brandId && tab === 'Identity' && (
        <details className="rounded-xl border border-border bg-panel p-3">
          <summary className="cursor-pointer text-sm font-medium">Shared identity and profile duplication</summary>
          <div className="mt-3 space-y-2">
          <IdentitySharing brandId={brandId} creators={creators} value={value.productionDefaults}
            effective={effective.data} disabled={!owner || busy} onChange={updateProduction} />
          {owner && <DuplicateProfile brandId={brandId} creators={creators} disabled={busy}
            onCopy={(source, resolved, options) => {
              const sourceDefaults = readDefaults(source.productionDefaults);
              setDraft((prev) => {
                const current = prev ?? value;
                const next: Profile = { ...current, productionDefaults: { ...current.productionDefaults } };
                if (options.identity) {
                  next.referenceFileIds = [...resolved.referenceFileIds];
                  next.characterName = resolved.characterName;
                  next.characterNotes = resolved.characterNotes;
                  next.productionDefaults.sharedIdentity = null;
                }
                if (options.assets) next.productionDefaults.assets = [...sourceDefaults.assets];
                if (options.voice) {
                  next.productionDefaults.voiceStudio = resolved.productionDefaults.voiceStudio;
                  if (next.productionDefaults.sharedIdentity)
                    next.productionDefaults.sharedIdentity = { ...next.productionDefaults.sharedIdentity, shareVoice: false };
                }
                if (options.instructions) {
                  for (const key of ['languages', 'tone', 'voice', 'themes', 'visualNotes', 'avoid'])
                    next[key] = typeof source[key] === 'string' ? source[key] : '';
                  next.productionDefaults.preferredEngine = sourceDefaults.preferredEngine;
                  next.productionDefaults.assetMode = sourceDefaults.assetMode;
                }
                return next;
              });
            }} />}
          </div>
        </details>
      )}
      {brandId && tab === 'Images' && value.productionDefaults.sharedIdentity && <Card>
        <CardTitle>Inherited canonical references</CardTitle>
        {effective.error && <Notice tone="bad">{effective.error.message}</Notice>}
        <p className="text-xs text-muted">The saved identity source supplies these references. Local references below are retained but inactive while linked.</p>
        <div className="flex flex-wrap gap-2 py-2">
          {(effective.data?.sourceBrandId !== brandId ? effective.data?.referenceFileIds ?? [] : []).map((id) =>
            <div key={id} className="w-24"><CreatorThumb fileId={id} label="Inherited identity" /></div>)}
        </div>
        <a className="text-xs underline" href={'/creator-profiles?brandId=' + encodeURIComponent(value.productionDefaults.sharedIdentity.sourceBrandId)}>Manage source identity</a>
      </Card>}
      {tab === 'Images' && <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Canonical identity ({value.referenceFileIds.length}/8)</CardTitle>
          {owner && <div className="flex gap-1">
            <Button size="sm" disabled={busy || value.referenceFileIds.length >= 8} onClick={() => setReferenceSource(referenceSource === 'LIBRARY' ? null : 'LIBRARY')}>+ From Library</Button>
            {brandId && <Button size="sm" disabled={busy || value.referenceFileIds.length >= 8} onClick={() => setReferenceSource(referenceSource === 'UPLOAD' ? null : 'UPLOAD')}>Upload</Button>}
          </div>}
        </div>
        <p className="mb-3 text-xs text-muted">Keep the primary identity image first. Wardrobe, locations and props belong in creative assets.</p>
        {!value.referenceFileIds.length && <div className="rounded-lg border border-dashed border-border p-5 text-center"><p className="text-sm font-medium">No canonical references selected</p><p className="mt-1 text-xs text-muted">Choose clear images of the creator from Library or upload new files.</p></div>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {value.referenceFileIds.map((id, index) => <div key={id} className="min-w-0 rounded-lg border border-border p-2">
            <CreatorThumb fileId={id} label={'Identity reference ' + (index + 1)} />
            <p className="mt-2 truncate text-xs font-medium">{index === 0 ? 'Primary identity' : 'Reference ' + (index + 1)}</p>
            {owner && <div className="mt-2 flex flex-wrap gap-1">
              <Button size="sm" disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</Button>
              <Button size="sm" disabled={busy || index === value.referenceFileIds.length - 1} onClick={() => move(index, 1)}>↓</Button>
              <Button size="sm" disabled={busy} onClick={() => update('referenceFileIds', value.referenceFileIds.filter((ref) => ref !== id))}>Remove</Button>
            </div>}
          </div>)}
        </div>
        {owner && referenceSource && <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between"><strong className="text-sm">{referenceSource === 'LIBRARY' ? 'Select canonical references' : 'Upload canonical references'}</strong><Button size="sm" onClick={() => setReferenceSource(null)}>Close</Button></div>
          {referenceSource === 'LIBRARY' ? <ProfileLibraryPicker kind="IMAGE" selectedIds={value.referenceFileIds} disabled={busy || value.referenceFileIds.length >= 8} onAdded={(id) => setDraft((prev) => { const current = prev ?? value; return { ...current, referenceFileIds: [...new Set([...current.referenceFileIds, id])].slice(0, 8) }; })} /> :
            brandId && <ProfileUpload brandId={brandId} kind="IMAGE" maxFiles={8 - value.referenceFileIds.length} disabled={busy || value.referenceFileIds.length >= 8} onAdded={(id) => setDraft((prev) => { const current = prev ?? value; return { ...current, referenceFileIds: [...new Set([...current.referenceFileIds, id])].slice(0, 8) }; })} />}
        </div>}
      </Card>}
      {brandId && tab === 'Images' && <ProfileAssets brandId={brandId} kind="IMAGE" value={value.productionDefaults} disabled={!owner || busy} onChange={updateProduction} />}
      {brandId && tab === 'Sounds' && <ProfileAssets brandId={brandId} kind="AUDIO" value={value.productionDefaults} disabled={!owner || busy} onChange={updateProduction} />}
      {brandId && tab === 'VoiceStudio' && <>
        {value.productionDefaults.sharedIdentity?.shareVoice ? <Card>
          <CardTitle>Inherited VoiceStudio voice</CardTitle>
          <p className="text-sm">{effective.data?.productionDefaults.voiceStudio?.profileId ?? 'No resolved voice'} · {effective.data?.sourceName ?? 'Save changes to resolve source'}</p>
          <p className="text-xs text-muted">Turn off shared voice under Identity to configure an independent default.</p>
        </Card> : <ProfileVoice value={value.productionDefaults} disabled={!owner || busy} onChange={updateProduction} />}
        {owner && !dirty && <ProfileVoiceTest brandId={brandId} voice={effective.data?.productionDefaults.voiceStudio ?? null} />}
        {owner && dirty && <Notice>Save the profile before testing the resolved voice.</Notice>}
      </>}
      {brandId && owner && tab === 'Readiness' && <ProfileReadiness brandId={brandId} />}
      {tab === 'Production' && <ProfileProduction value={value.productionDefaults} disabled={!owner || busy} onChange={updateProduction} />}
      {!brandId && ['Sounds', 'VoiceStudio'].includes(tab) && <Notice>Select a specific creator to configure assets or voice.</Notice>}
      {tab === 'JSON' && <Card>
        <CardTitle>Profile JSON</CardTitle>
        <Button
          size="sm"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
            );
            const link = document.createElement('a');
            link.href = url;
            link.download = 'creator-profile-' + (brandId ?? 'default') + '.json';
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          Export JSON
        </Button>
        {owner && (
          <>
            <Field label="Paste a creator profile JSON to preview">
              <Textarea
                rows={5}
                value={raw}
                disabled={busy}
                onChange={(e) => {
                  setRaw(e.target.value);
                  setPreview(null);
                }}
              />
            </Field>
            <Button
              size="sm"
              disabled={busy || !raw.trim()}
              onClick={() => {
                try {
                  setPreview(importProfile(raw, brandId));
                  setError('');
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Invalid JSON.');
                  setPreview(null);
                }
              }}
            >
              Validate and preview
            </Button>
            {preview && (
              <>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                  {JSON.stringify(preview, null, 2)}
                </pre>
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (
                      !window.confirm(
                        'Replace the current profile draft with this JSON? Save is still required.',
                      )
                    )
                      return;
                    setDraft(preview);
                    setPreview(null);
                    setRaw('');
                  }}
                >
                  Apply to draft
                </Button>
              </>
            )}
          </>
        )}
      </Card>}
    </div>
  );
}
