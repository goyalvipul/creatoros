'use client';

import { useEffect, useState } from 'react';
import { useMe } from '@/components/shell';
import { Button, Card, CardTitle, Field, Input, Notice, Textarea } from '@/components/ui';
import { post, put, refresh, useApi } from '@/lib/api';
import {
  brandDetailsFromText,
  mergeCreatorProfileImport,
  type BrandDetails,
} from '@/lib/creator-profile-import';
import { useCatalog, type Brand } from '@/lib/options';
import {
  DuplicateProfile,
  IdentitySharing,
  ProfileReadiness,
  ProfileVoiceTest,
  type EffectiveProfile,
} from './creator-profile-p1';
import {
  CreatorThumb,
  ProfileFileLabel,
  ProfileLibraryPicker,
  ProfileAssets,
  ProfileUpload,
  ProfileVoice,
  ProfileProduction,
  readDefaults,
  type ProductionDefaults,
} from './creator-production-assets';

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
type Profile = Record<string, unknown> & {
  brandId: string | null;
  referenceFileIds: string[];
  productionDefaults: ProductionDefaults;
};

function normalize(value: Record<string, unknown> | null, brandId: string | null): Profile {
  const result: Profile = {
    brandId,
    referenceFileIds: [],
    productionDefaults: readDefaults(value?.productionDefaults),
  };
  for (const [key] of fields) result[key] = typeof value?.[key] === 'string' ? value[key] : '';
  if (Array.isArray(value?.referenceFileIds))
    result.referenceFileIds = value.referenceFileIds.filter((id): id is string => typeof id === 'string');
  return result;
}

const fieldHelp: Record<string, string> = {
  name: 'Name your audience sees, e.g. Ananya Rose.',
  niche: 'Audience, subject and format, e.g. short-form personal growth for English-speaking adults.',
  characterName: 'Consistent character identity used by production agents.',
  languages: 'Preferred spoken and written languages, e.g. English, Punjabi.',
  tone: 'Personality and emotional delivery, e.g. calm, candid, empathetic.',
  voice: 'Accent, pacing, resonance and speaking/singing direction. Select the actual voice in VoiceStudio.',
  themes: 'Recurring topics and creative motifs.',
  characterNotes: 'Permanent visual identity, proportions, distinguishing marks and non-negotiable features.',
  visualNotes: 'Camera, lighting, environments and continuity rules.',
  avoid: 'Unwanted topics, visual defects, actions or styles.',
  hashtags: 'Approved optional hashtags; workflows may generate relevant new tags.',
  links: 'Verified official links only.',
  disclosure: 'Required creator or AI disclosure instructions.',
};
type ProfilePreview = Record<string, unknown> & { brandDetails?: BrandDetails };

export function CreatorProfiles({ initialBrandId }: { initialBrandId: string | null }) {
  const catalog = useCatalog();
  const owner = useMe().data?.user.role === 'OWNER';
  const [selected, setSelected] = useState(initialBrandId ?? '');
  const [search, setSearch] = useState('');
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
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Creator profiles</h1>
          <p className="text-sm text-muted">
            Identity, creative assets and production defaults in one place.
          </p>
        </div>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-w-0 rounded-xl border border-border bg-panel p-2 lg:sticky lg:top-3">
          <p className="px-2 py-2 text-xs font-medium text-muted">CREATORS</p>
          <Input
            aria-label="Search creators"
            placeholder="Search creators…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <nav aria-label="Creators" className="flex gap-1 overflow-x-auto lg:flex-col">
            {[{ id: '', name: 'Workspace default' }, ...brands.filter((b) => b.active !== false)]
              .filter((b) => b.id === selected || b.name.toLowerCase().includes(search.trim().toLowerCase()))
              .map((b) => (
                <button
                  type="button"
                  key={b.id}
                  disabled={saving}
                  aria-current={selected === b.id ? 'page' : undefined}
                  className={
                    'flex shrink-0 items-center gap-2 rounded-lg border px-2 py-2 text-left text-sm lg:w-full ' +
                    (selected === b.id
                      ? 'border-accent bg-panel2 font-semibold'
                      : 'border-transparent hover:bg-panel2')
                  }
                  onClick={() => {
                    if (dirty && !window.confirm('Discard unsaved creator changes?')) return;
                    setDirty(false);
                    setSelected(b.id);
                  }}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-panel2 text-xs font-semibold">
                    {b.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 truncate">{b.name}</span>
                </button>
              ))}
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
    query: { brandId },
    keepPreviousData: false,
  });
  const [draft, setDraft] = useState<Profile | null>(null);
  const [brandDraft, setBrandDraft] = useState<{ description: string; pillars: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const [previewBasis, setPreviewBasis] = useState('');
  const [tab, setTab] = useState('Profile');
  const [advanced, setAdvanced] = useState(false);
  const [advancedTab, setAdvancedTab] = useState('Production');
  const [referenceSource, setReferenceSource] = useState<'LIBRARY' | 'UPLOAD' | null>(null);
  const [replaceReference, setReplaceReference] = useState<string | null>(null);
  const dirty = draft !== null || brandDraft !== null;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  if (profile.error) return <Notice tone="bad">{profile.error.message}</Notice>;
  if (profile.data === undefined) return <p className="text-sm text-muted">Loading profile…</p>;
  const value = draft ?? normalize(profile.data, brandId);
  const canonicalCount = value.productionDefaults.sharedIdentity
    ? (effective.data?.referenceFileIds.length ?? 0)
    : value.referenceFileIds.length;
  const brandValue = brandDraft ?? {
    description: brand?.description ?? '',
    pillars: (brand?.contentPillars ?? []).join('\n'),
  };
  const update = (key: string, next: unknown) =>
    setDraft((previous) => ({ ...(previous ?? value), [key]: next }));
  const updateProduction = (
    next: ProductionDefaults | ((previous: ProductionDefaults) => ProductionDefaults),
  ) =>
    setDraft((prev) => {
      const current = prev ?? value;
      return {
        ...current,
        productionDefaults: typeof next === 'function' ? next(current.productionDefaults) : next,
      };
    });
  const move = (index: number, delta: number) => {
    const refs = [...value.referenceFileIds];
    const target = index + delta;
    if (target < 0 || target >= refs.length) return;
    [refs[index], refs[target]] = [refs[target]!, refs[index]!];
    update('referenceFileIds', refs);
  };
  const addReference = (id: string) => {
    setDraft((previous) => {
      const current = previous ?? value;
      const refs = current.referenceFileIds;
      if (replaceReference) {
        if (refs.includes(id) && id !== replaceReference) return current;
        return { ...current, referenceFileIds: refs.map((ref) => (ref === replaceReference ? id : ref)) };
      }
      return { ...current, referenceFileIds: [...new Set([...refs, id])].slice(0, 8) };
    });
    if (replaceReference) {
      setReplaceReference(null);
      setReferenceSource(null);
    }
  };
  async function save() {
    setBusy(true);
    onSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        ...(draft ?? { brandId }),
        ...(brand && brandDraft ? { brandDetails: brandDetailsFromText(brandDraft) } : {}),
      };
      const saved = await put<Record<string, unknown>>('/ai/profile', payload);
      await profile.mutate(saved, false);
      setDraft(null);
      setBrandDraft(null);
      onBrandSaved();
      void refresh('/ai/profile/effective', '/ai/profile/readiness', '/ai/profile/history').catch(() => {});
      if (brandId) void effective.mutate();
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
      <header className="sticky top-0 z-10 rounded-xl border border-border bg-panel p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-12 shrink-0">
            {value.productionDefaults.assets.find((a) => a.role === 'AVATAR')?.fileId ||
            effective.data?.referenceFileIds[0] ||
            value.referenceFileIds[0] ? (
              <CreatorThumb
                fileId={
                  value.productionDefaults.assets.find((a) => a.role === 'AVATAR')?.fileId ??
                  effective.data?.referenceFileIds[0] ??
                  value.referenceFileIds[0]!
                }
              />
            ) : (
              <div className="grid aspect-square place-items-center rounded-lg bg-panel2 text-xl font-semibold">
                {(brand?.name ?? 'Workspace').slice(0, 1)}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold">{brand?.name ?? 'Workspace default'}</h2>
            <p className="truncate text-xs text-muted">{String(value.niche || 'Creator configuration')}</p>
            <p className="mt-1 text-xs text-muted">
              {dirty ? 'Unsaved changes' : profile.data ? 'Saved configuration' : 'Not configured yet'}
            </p>
          </div>
          {owner && (
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={!dirty || busy}
                onClick={() => {
                  setDraft(null);
                  setBrandDraft(null);
                  setPreview(null);
                  setReplaceReference(null);
                  setReferenceSource(null);
                  setError('');
                  setMessage('');
                }}
              >
                Discard
              </Button>
              <Button
                size="sm"
                variant="primary"
                busy={busy}
                disabled={!dirty || busy}
                onClick={() => void save()}
              >
                Save changes
              </Button>
            </div>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            {
              label: 'Identity',
              detail: canonicalCount + ' canonical images',
              target: 'Visuals',
            },
            {
              label: 'Voice',
              detail: (
                value.productionDefaults.sharedIdentity?.shareVoice
                  ? effective.data?.productionDefaults.voiceStudio
                  : value.productionDefaults.voiceStudio
              )
                ? 'Configured'
                : 'Not configured',
              target: 'Audio',
            },
            {
              label: 'Assets',
              detail: value.productionDefaults.assets.length + ' attached',
              target: 'Visuals',
            },
            {
              label: 'Engine',
              detail:
                value.productionDefaults.preferredEngine === 'LTX_SHORT'
                  ? 'LTX'
                  : value.productionDefaults.preferredEngine === 'H3_SHORT'
                    ? 'MiniMax H3'
                    : 'Workflow decides',
              target: 'Advanced',
            },
          ].map((item) => (
            <button
              type="button"
              key={item.label}
              onClick={() => {
                if (item.target === 'Advanced') {
                  setAdvanced(true);
                  setAdvancedTab('Production');
                } else {
                  setAdvanced(false);
                  setTab(item.target);
                }
              }}
              className="min-w-0 rounded-lg border border-border p-2 text-left hover:bg-panel2"
            >
              <span className="block text-xs text-muted">{item.label}</span>
              <span className="block truncate text-sm font-medium">{item.detail}</span>
            </button>
          ))}
        </div>
      </header>
      {error && <Notice tone="bad">{error}</Notice>}
      {message && <Notice>{message}</Notice>}
      {brandId && owner && (
        <ProfileReadiness
          brandId={brandId}
          dirty={dirty}
          onNavigate={(target) => {
            setAdvanced(false);
            setTab(target);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-panel p-1.5">
        {['Profile', 'Visuals', 'Audio', 'Instructions'].map((t) => (
          <Button
            key={t}
            size="sm"
            variant={!advanced && tab === t ? 'primary' : undefined}
            onClick={() => {
              setAdvanced(false);
              setTab(t);
            }}
          >
            {t}
          </Button>
        ))}
        <Button
          className="ml-auto"
          size="sm"
          variant={advanced ? 'primary' : undefined}
          onClick={() => setAdvanced(!advanced)}
        >
          Advanced
        </Button>
      </div>
      {advanced && (
        <div className="flex flex-wrap gap-1">
          {['Production', 'Identity sharing', 'JSON', ...(owner ? ['History'] : [])].map((t) => (
            <Button
              key={t}
              size="sm"
              variant={advancedTab === t ? 'primary' : undefined}
              onClick={() => setAdvancedTab(t)}
            >
              {t}
            </Button>
          ))}
        </div>
      )}
      {brand && !advanced && tab === 'Profile' && (
        <Card>
          <CardTitle>Brand details</CardTitle>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Description">
              <p className="text-xs text-muted">What the creator makes, for whom, and why it matters.</p>
              <Textarea
                placeholder="A short introduction to the creator and their audience…"
                rows={3}
                maxLength={2000}
                disabled={!owner || busy}
                value={brandValue.description}
                onChange={(e) => setBrandDraft({ ...brandValue, description: e.target.value })}
              />
            </Field>
            <Field label="Content pillars (one per line)">
              <p className="text-xs text-muted">
                Recurring topics. Example: personal growth, relationships, meaningful living.
              </p>
              <Textarea
                placeholder={'Personal growth\nRelationships\nLife lessons'}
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
      {!advanced && tab === 'Instructions' && owner && (
        <Card>
          <CardTitle>Instruction templates</CardTitle>
          <p className="text-xs text-muted">
            Fill empty instruction fields only. Existing identity and voice rules are preserved.
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              {
                name: 'Music & performance',
                tone: 'Expressive, grounded, confident.',
                visualNotes: 'Natural motion, coherent lighting and intentional performance framing.',
              },
              {
                name: 'Spoken content',
                tone: 'Warm, conversational and candid.',
                visualNotes: 'Natural expressions, stable framing and believable delivery.',
              },
              {
                name: 'Animated series',
                tone: 'Consistent character personality and age-appropriate delivery.',
                visualNotes: 'Maintain established character proportions, continuity and readable staging.',
              },
            ].map((template) => (
              <Button
                key={template.name}
                size="sm"
                disabled={busy}
                onClick={() =>
                  setDraft((previous) => {
                    const current = previous ?? value;
                    return {
                      ...current,
                      tone: current.tone || template.tone,
                      visualNotes: current.visualNotes || template.visualNotes,
                    };
                  })
                }
              >
                {template.name}
              </Button>
            ))}
          </div>
        </Card>
      )}
      {sections
        .filter((section) =>
          !advanced && tab === 'Profile'
            ? section.title === 'Identity'
            : !advanced && tab === 'Instructions' && section.title !== 'Identity',
        )
        .map((section) => (
          <Card key={section.title}>
            <CardTitle>{section.title}</CardTitle>
            <div className="grid gap-3 md:grid-cols-2">
              {section.fields.map(([key, label, limit]) => (
                <Field key={key} label={label}>
                  <p className="text-xs text-muted">{fieldHelp[key]}</p>
                  {limit <= 200 ? (
                    <Input
                      maxLength={limit}
                      disabled={!owner || busy}
                      value={String(value[key] ?? '')}
                      onChange={(e) => update(key, e.target.value)}
                    />
                  ) : (
                    <Textarea
                      rows={3}
                      maxLength={limit}
                      disabled={!owner || busy}
                      value={String(value[key] ?? '')}
                      onChange={(e) => update(key, e.target.value)}
                    />
                  )}
                  <span className="text-xs text-muted">
                    {String(value[key] ?? '').length}/{limit}
                  </span>
                </Field>
              ))}
            </div>
          </Card>
        ))}
      {brandId && !advanced && tab === 'Profile' && (
        <Card>
          <CardTitle>Series cast (optional)</CardTitle>
          <p className="text-xs text-muted">
            For animated series, link separate character profiles. Each character retains independent
            canonical images, voice and instructions. This is a cast directory; existing render workflows
            still resolve one creator identity at a time.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-sm font-medium">
              {value.productionDefaults.castBrandIds?.length ?? 0} additional characters · Manage cast
            </summary>
            <div className="mt-2 space-y-2">
              {creators
                .filter((creator) => creator.id !== brandId && creator.active !== false)
                .map((creator) => {
                  const selected = value.productionDefaults.castBrandIds?.includes(creator.id) ?? false;
                  return (
                    <div key={creator.id} className="flex flex-wrap items-center gap-2">
                      <label className="flex flex-1 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={
                            !owner ||
                            busy ||
                            (!selected && (value.productionDefaults.castBrandIds?.length ?? 0) >= 16)
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            updateProduction((previous) => ({
                              ...previous,
                              castBrandIds: checked
                                ? [...new Set([...(previous.castBrandIds ?? []), creator.id])].slice(0, 16)
                                : (previous.castBrandIds ?? []).filter((id) => id !== creator.id),
                            }));
                          }}
                        />
                        {creator.name}
                      </label>
                      {selected && (
                        <a
                          className="text-xs underline"
                          href={'/creator-profiles?brandId=' + encodeURIComponent(creator.id)}
                        >
                          Manage character
                        </a>
                      )}
                    </div>
                  );
                })}
              {(value.productionDefaults.castBrandIds ?? [])
                .filter((id) => !creators.some((creator) => creator.id === id && creator.active !== false))
                .map((id) => (
                  <div key={id} className="flex items-center justify-between gap-2 text-xs">
                    Character no longer available
                    {owner && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          updateProduction((previous) => ({
                            ...previous,
                            castBrandIds: (previous.castBrandIds ?? []).filter((item) => item !== id),
                          }))
                        }
                      >
                        Remove link
                      </Button>
                    )}
                  </div>
                ))}
            </div>
          </details>
        </Card>
      )}
      {brandId && advanced && advancedTab === 'Identity sharing' && (
        <details open className="rounded-xl border border-border bg-panel p-3">
          <summary className="cursor-pointer text-sm font-medium">
            Shared identity and profile duplication
          </summary>
          <div className="mt-3 space-y-2">
            <IdentitySharing
              brandId={brandId}
              creators={creators}
              value={value.productionDefaults}
              effective={effective.data}
              disabled={!owner || busy}
              onChange={updateProduction}
            />
            {owner && (
              <DuplicateProfile
                brandId={brandId}
                creators={creators}
                disabled={busy}
                onCopy={(source, resolved, options) => {
                  const sourceDefaults = readDefaults(source.productionDefaults);
                  setDraft((prev) => {
                    const current = prev ?? value;
                    const next: Profile = {
                      ...current,
                      productionDefaults: { ...current.productionDefaults },
                    };
                    if (options.identity) {
                      next.referenceFileIds = [...resolved.referenceFileIds];
                      next.characterName = resolved.characterName;
                      next.characterNotes = resolved.characterNotes;
                      next.productionDefaults.sharedIdentity = null;
                    }
                    if (options.assets) {
                      next.productionDefaults.assets = [...sourceDefaults.assets];
                      next.productionDefaults.assetNames = sourceDefaults.assetNames
                        ? [...sourceDefaults.assetNames]
                        : undefined;
                    }
                    if (options.voice) {
                      next.productionDefaults.voiceStudio = resolved.productionDefaults.voiceStudio;
                      if (next.productionDefaults.sharedIdentity)
                        next.productionDefaults.sharedIdentity = {
                          ...next.productionDefaults.sharedIdentity,
                          shareVoice: false,
                        };
                    }
                    if (options.instructions) {
                      for (const key of ['languages', 'tone', 'voice', 'themes', 'visualNotes', 'avoid'])
                        next[key] = typeof source[key] === 'string' ? source[key] : '';
                      next.productionDefaults.preferredEngine = sourceDefaults.preferredEngine;
                      next.productionDefaults.assetMode = sourceDefaults.assetMode;
                    }
                    return next;
                  });
                }}
              />
            )}
          </div>
        </details>
      )}
      {brandId && !advanced && tab === 'Visuals' && value.productionDefaults.sharedIdentity && (
        <Card>
          <CardTitle>Inherited canonical references</CardTitle>
          {effective.error && <Notice tone="bad">{effective.error.message}</Notice>}
          <p className="text-xs text-muted">
            The saved identity source supplies these references. Local references below are retained but
            inactive while linked.
          </p>
          <div className="flex flex-wrap gap-2 py-2">
            {(effective.data?.sourceBrandId !== brandId ? (effective.data?.referenceFileIds ?? []) : []).map(
              (id) => (
                <div key={id} className="w-40 min-w-0">
                  <CreatorThumb fileId={id} label="Inherited identity" />
                  <ProfileFileLabel fileId={id} verify={owner} />
                </div>
              ),
            )}
          </div>
          <a
            className="text-xs underline"
            href={
              '/creator-profiles?brandId=' +
              encodeURIComponent(value.productionDefaults.sharedIdentity.sourceBrandId)
            }
          >
            Manage source identity
          </a>
        </Card>
      )}
      {!advanced && tab === 'Visuals' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Canonical identity ({value.referenceFileIds.length}/8)</CardTitle>
            {owner && (
              <div className="flex gap-1">
                <Button
                  size="sm"
                  disabled={busy || value.referenceFileIds.length >= 8}
                  onClick={() => {
                    setReplaceReference(null);
                    setReferenceSource(referenceSource === 'LIBRARY' ? null : 'LIBRARY');
                  }}
                >
                  + From Library
                </Button>
                {brandId && (
                  <Button
                    size="sm"
                    disabled={busy || value.referenceFileIds.length >= 8}
                    onClick={() => {
                      setReplaceReference(null);
                      setReferenceSource(referenceSource === 'UPLOAD' ? null : 'UPLOAD');
                    }}
                  >
                    Upload
                  </Button>
                )}
              </div>
            )}
          </div>
          <p className="mb-3 text-xs text-muted">
            Keep the primary identity image first. Cached previews may work when storage is offline; use
            Verify source to check the actual image supplied to the executor. Wardrobe, locations and props
            belong in creative assets.
          </p>
          {owner &&
            !value.productionDefaults.sharedIdentity &&
            value.productionDefaults.assets.some(
              (a) => a.role === 'AVATAR' && !value.referenceFileIds.includes(a.fileId),
            ) && (
              <Button
                size="sm"
                disabled={busy || value.referenceFileIds.length >= 8}
                onClick={() => {
                  const avatar = value.productionDefaults.assets.find((a) => a.role === 'AVATAR');
                  if (
                    !avatar ||
                    !window.confirm('Approve this profile picture as a canonical identity reference?')
                  )
                    return;
                  setDraft((previous) => {
                    const current = previous ?? value;
                    return {
                      ...current,
                      referenceFileIds: [...new Set([...current.referenceFileIds, avatar.fileId])].slice(
                        0,
                        8,
                      ),
                    };
                  });
                }}
              >
                Use profile picture as canonical identity
              </Button>
            )}
          {!value.referenceFileIds.length && (
            <div className="rounded-lg border border-dashed border-border p-5 text-center">
              <p className="text-sm font-medium">No canonical references selected</p>
              <p className="mt-1 text-xs text-muted">
                Choose clear images of the creator from Library or upload new files.
              </p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {value.referenceFileIds.map((id, index) => (
              <div key={id} className="min-w-0 rounded-lg border border-border p-2">
                <CreatorThumb fileId={id} label={'Identity reference ' + (index + 1)} />
                <p className="mt-2 truncate text-xs font-medium">
                  {index === 0 ? 'Primary identity' : 'Reference ' + (index + 1)}
                </p>
                <ProfileFileLabel fileId={id} verify={owner} />
                {owner && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {index > 0 && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          update('referenceFileIds', [
                            id,
                            ...value.referenceFileIds.filter((ref) => ref !== id),
                          ])
                        }
                      >
                        Make primary
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setReplaceReference(id);
                        setReferenceSource('LIBRARY');
                      }}
                    >
                      Replace
                    </Button>
                    <Button size="sm" disabled={busy || index === 0} onClick={() => move(index, -1)}>
                      ↑
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || index === value.referenceFileIds.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        update(
                          'referenceFileIds',
                          value.referenceFileIds.filter((ref) => ref !== id),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {owner && referenceSource && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-sm">
                  {replaceReference
                    ? 'Replace selected canonical image'
                    : referenceSource === 'LIBRARY'
                      ? 'Select canonical references'
                      : 'Upload canonical references'}
                </strong>
                <div className="flex gap-1">
                  {replaceReference && brandId && (
                    <Button
                      size="sm"
                      onClick={() => setReferenceSource(referenceSource === 'LIBRARY' ? 'UPLOAD' : 'LIBRARY')}
                    >
                      {referenceSource === 'LIBRARY' ? 'Upload instead' : 'From Library'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => {
                      setReplaceReference(null);
                      setReferenceSource(null);
                    }}
                  >
                    Close
                  </Button>
                </div>
              </div>
              {referenceSource === 'LIBRARY' ? (
                <ProfileLibraryPicker
                  kind="IMAGE"
                  selectedIds={value.referenceFileIds}
                  disabled={busy || (!replaceReference && value.referenceFileIds.length >= 8)}
                  onAdded={addReference}
                />
              ) : (
                brandId && (
                  <ProfileUpload
                    brandId={brandId}
                    kind="IMAGE"
                    maxFiles={replaceReference ? 1 : 8 - value.referenceFileIds.length}
                    disabled={busy || (!replaceReference && value.referenceFileIds.length >= 8)}
                    onAdded={addReference}
                  />
                )
              )}
            </div>
          )}
        </Card>
      )}
      {brandId && !advanced && tab === 'Visuals' && (
        <ProfileAssets
          brandId={brandId}
          kind="IMAGE"
          value={value.productionDefaults}
          disabled={!owner || busy}
          onChange={updateProduction}
        />
      )}
      {brandId && !advanced && tab === 'Audio' && (
        <>
          {value.productionDefaults.sharedIdentity?.shareVoice ? (
            <Card>
              <CardTitle>Inherited VoiceStudio voice</CardTitle>
              <p className="text-sm">
                {effective.data?.productionDefaults.voiceStudio?.profileId ?? 'No resolved voice'} ·{' '}
                {effective.data?.sourceName ?? 'Save changes to resolve source'}
              </p>
              <p className="text-xs text-muted">
                Turn off shared voice under Advanced → Identity sharing to configure an independent default.
              </p>
            </Card>
          ) : (
            <ProfileVoice
              value={value.productionDefaults}
              disabled={!owner || busy}
              onChange={updateProduction}
            />
          )}
          {owner && !dirty && (
            <ProfileVoiceTest
              brandId={brandId}
              voice={effective.data?.productionDefaults.voiceStudio ?? null}
            />
          )}
          {owner && dirty && <Notice>Save the profile before testing the resolved voice.</Notice>}
        </>
      )}
      {brandId && !advanced && tab === 'Audio' && (
        <ProfileAssets
          brandId={brandId}
          kind="AUDIO"
          value={value.productionDefaults}
          disabled={!owner || busy}
          onChange={updateProduction}
        />
      )}
      {advanced && advancedTab === 'Production' && (
        <ProfileProduction
          value={value.productionDefaults}
          disabled={!owner || busy}
          onChange={updateProduction}
        />
      )}
      {!brandId && !advanced && tab === 'Audio' && (
        <Notice>Select a specific creator to configure assets or voice.</Notice>
      )}
      {advanced && advancedTab === 'History' && owner && <CreatorProfileHistory brandId={brandId} />}
      {advanced && advancedTab === 'JSON' && (
        <Card>
          <CardTitle>Import / export creator profile</CardTitle>
          <p className="text-sm text-muted">
            Import a complete profile or just the fields you want to change. Missing fields keep the current
            draft, including approved images and VoiceStudio settings. Existing Library IDs are referenced;
            media bytes and credentials are not exported.
          </p>
          <div className="my-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                try {
                  const bundle = {
                    schemaVersion: 1,
                    ...value,
                    ...(brand ? { brandDetails: brandDetailsFromText(brandValue) } : {}),
                  };
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
                  );
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = 'creator-profile-' + (brandId ?? 'default') + '.json';
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Could not export profile.');
                }
              }}
            >
              Export full JSON
            </Button>
            {owner && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  const template = {
                    schemaVersion: 1,
                    ...(brand ? { brandDetails: { description: '', contentPillars: [] } } : {}),
                    ...Object.fromEntries(fields.map(([key]) => [key, ''])),
                    productionDefaults: { preferredEngine: null, assetMode: 'AUTO' },
                  };
                  setRaw(JSON.stringify(template, null, 2));
                  setPreview(null);
                  setMessage(
                    'Template loaded. Fill in desired fields and remove fields you do not want to change.',
                  );
                }}
              >
                Load editable template
              </Button>
            )}
          </div>
          {owner && (
            <>
              <Field label="Upload profile JSON">
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  className="block w-full text-sm"
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    try {
                      if (file.size > 262144) throw new Error('Profile JSON must be at most 256 KiB.');
                      setRaw(await file.text());
                      setPreview(null);
                      setError('');
                    } catch (error) {
                      setError(error instanceof Error ? error.message : 'Could not read file.');
                    }
                  }}
                />
              </Field>
              <Field label="Or paste JSON">
                <Textarea
                  rows={6}
                  placeholder="Paste the creator profile JSON here…"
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
                variant="primary"
                busy={busy}
                disabled={busy || !raw.trim()}
                onClick={async () => {
                  setBusy(true);
                  onSaving(true);
                  setError('');
                  setPreview(null);
                  try {
                    const merged = mergeCreatorProfileImport(
                      raw,
                      value,
                      brandId,
                      brand ? brandValue : undefined,
                    );
                    const validated = await post<ProfilePreview>('/ai/profile/preview', merged);
                    setPreviewBasis(JSON.stringify([value, brandValue]));
                    setPreview(validated);
                  } catch (error) {
                    setError(error instanceof Error ? error.message : 'Invalid JSON.');
                  } finally {
                    setBusy(false);
                    onSaving(false);
                  }
                }}
              >
                Validate and preview
              </Button>
              {preview && (
                <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
                  <p className="text-sm font-medium">
                    Validated draft for {brand?.name ?? 'workspace default'}
                  </p>
                  <p className="text-xs text-muted">
                    No profile has been saved. Imported file IDs and identity links were checked; changed
                    VoiceStudio settings are validated on Save.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {fields
                      .filter(([key]) => preview[key] !== value[key])
                      .map(([key, label]) => (
                        <div key={key} className="rounded-md bg-panel2 p-2">
                          <p className="text-xs font-medium">{label}</p>
                          <p className="whitespace-pre-wrap break-words text-sm">
                            {String(preview[key] ?? '') || 'Clear field'}
                          </p>
                        </div>
                      ))}
                    {preview.brandDetails && (
                      <div className="rounded-md bg-panel2 p-2">
                        <p className="text-xs font-medium">Brand details</p>
                        <p className="whitespace-pre-wrap text-sm">
                          {preview.brandDetails.description || 'No description'}
                        </p>
                        <p className="text-xs text-muted">
                          {preview.brandDetails.contentPillars.length} content pillars
                        </p>
                      </div>
                    )}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs font-medium">
                      Inspect complete validated JSON
                    </summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                      {JSON.stringify(preview, null, 2)}
                    </pre>
                  </details>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(
                            'Apply validated fields to the current creator draft? Review Visuals and Audio, then Save.',
                          )
                        )
                          return;
                        if (previewBasis !== JSON.stringify([value, brandValue])) {
                          setError('The profile changed after validation. Preview the import again.');
                          setPreview(null);
                          return;
                        }
                        setDraft(normalize(preview, brandId));
                        if (preview.brandDetails)
                          setBrandDraft({
                            description: preview.brandDetails.description ?? '',
                            pillars: preview.brandDetails.contentPillars.join('\n'),
                          });
                        setPreview(null);
                        setRaw('');
                        setMessage('Imported into draft. Review changes and save when ready.');
                        setAdvanced(false);
                        setTab('Profile');
                      }}
                    >
                      Apply to draft
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => setPreview(null)}>
                      Cancel preview
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      )}
    </div>
  );
}

function CreatorProfileHistory({ brandId }: { brandId: string | null }) {
  const history = useApi<{ id: string; at: string; before: unknown; after: unknown }[]>(
    '/ai/profile/history',
    {
      query: { brandId },
      keepPreviousData: false,
    },
  );
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Configuration history</CardTitle>
        <Button size="sm" disabled={history.isValidating} onClick={() => void history.mutate()}>
          Refresh
        </Button>
      </div>
      <p className="text-xs text-muted">
        Latest 50 saved revisions, including redacted before and after snapshots. History starts with the
        first save after this feature is deployed. It never modifies an existing workflow.
      </p>
      {history.error && <Notice tone="bad">{history.error.message}</Notice>}
      {!history.data && !history.error && <p className="text-xs text-muted">Loading history…</p>}
      {history.data?.length === 0 && <p className="text-sm text-muted">No saved revisions yet.</p>}
      {history.data?.map((entry) => (
        <details key={entry.id} className="mt-2 rounded-md border border-border p-2">
          <summary className="cursor-pointer text-sm font-medium">
            {new Date(entry.at).toLocaleString()}
          </summary>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {(
              [
                ['Before', entry.before],
                ['After', entry.after],
              ] as const
            ).map(([label, snapshot]) => (
              <div key={label} className="min-w-0">
                <p className="text-xs font-medium">{label}</p>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">
                  {JSON.stringify(snapshot, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ))}
    </Card>
  );
}
