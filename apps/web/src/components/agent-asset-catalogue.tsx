'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { ImageThumb } from '@/components/video-thumb';
import { AgentAudioPicker } from '@/components/agent-audio-picker';
import { post, useApi } from '@/lib/api';

const base = '/integrations/ai-gateway/agent-studio/assets/';
const field = 'block w-full rounded border border-border bg-transparent p-2 text-sm';
const categories = [
  ['UNCATEGORIZED', 'Uncategorized'],
  ['SCENE', 'Scene references'],
  ['WARDROBE', 'Wardrobe'],
  ['LOCATION', 'Locations'],
  ['EQUIPMENT', 'Equipment'],
  ['CHARACTER', 'Character references'],
] as const;
type Category = (typeof categories)[number][0];
type Catalogue = {
  approved: { fileId: string; description: string }[];
  library: { fileId: string; fileName: string; size: number }[];
  categories: { fileId: string; category: Category }[];
};
export function AgentAssetCatalogue({
  brands,
}: {
  brands: { id: string; name: string; referenceFileIds?: string[] }[];
}) {
  const [brand, setBrand] = useState('');
  const [approvedOnly, setApprovedOnly] = useState(false);
  const [category, setCategory] = useState<Category>('UNCATEGORIZED');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [mediaType, setMediaType] = useState<'images' | 'audio'>('images');
  const [audioId, setAudioId] = useState('');
  const [search, setSearch] = useState('');
  const [fileId, setFileId] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const { data, mutate, error } = useApi<Catalogue>(brand ? base + brand : null, {
    query: { search },
    keepPreviousData: false,
  });
  async function save(id: string, desc: string, approved: boolean) {
    setBusy(true);
    setFailure('');
    try {
      await post(base + brand, {
        fileId: id,
        description: desc,
        approved,
        ...(approved ? { category } : {}),
      });
      await mutate();
      if (approved) {
        setFileId('');
        setDescription('');
      }
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Asset approval failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border border-border bg-panel p-4 sm:p-5 text-sm space-y-3">
      <h2 className="text-lg font-semibold">Reference asset library</h2>
      <p className="my-2 text-xs text-muted">
        Search images already linked to a creator. Approve reusable wardrobe, equipment, locations or scene
        references with an exact description. Agents can reuse only approved current versions and must review
        each chosen image again.
      </p>
      <label>
        Creator
        <select
          className={field}
          value={brand}
          onChange={(e) => {
            setBrand(e.target.value);
            setFileId('');
            setDescription('');
            setSearch('');
            setCategoryFilter('ALL');
            setAudioId('');
            setCategory('UNCATEGORIZED');
          }}
        >
          <option value="">Select creator</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {brand && (
        <div className="flex gap-2">
          <Button
            variant={mediaType === 'images' ? 'primary' : 'secondary'}
            onClick={() => setMediaType('images')}
          >
            Images
          </Button>
          <Button
            variant={mediaType === 'audio' ? 'primary' : 'secondary'}
            onClick={() => setMediaType('audio')}
          >
            Audio
          </Button>
        </div>
      )}
      {brand && mediaType === 'audio' && (
        <AgentAudioPicker brandId={brand} value={audioId} onChange={setAudioId} />
      )}
      {brand && mediaType === 'images' && (
        <>
          {(brands.find((b) => b.id === brand)?.referenceFileIds ?? []).length > 0 && (
            <div className="rounded-lg border border-border p-3">
              <h3 className="font-medium">Canonical character references</h3>
              <p className="text-xs text-muted">
                Read-only, in the saved identity order. Manage these in the creator profile.
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {brands
                  .find((b) => b.id === brand)
                  ?.referenceFileIds?.map((id, i) => (
                    <div key={id} className="overflow-hidden rounded-lg bg-panel2">
                      <ImageThumb fileId={id} />
                      <p className="p-1 text-xs">Reference {i + 1}</p>
                    </div>
                  ))}
              </div>
            </div>
          )}
          <label className="mt-2 block">
            Search library
            <input
              className={field}
              value={search}
              maxLength={200}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="block">
            Category
            <select
              className={field}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All categories</option>
              {categories.map(([v, name]) => (
                <option key={v} value={v}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={!approvedOnly ? 'primary' : 'secondary'}
              onClick={() => setApprovedOnly(false)}
            >
              All images
            </Button>
            <Button
              size="sm"
              variant={approvedOnly ? 'primary' : 'secondary'}
              onClick={() => setApprovedOnly(true)}
            >
              Approved only
            </Button>
          </div>
          {!data && !error && (
            <p role="status" className="text-muted">
              Loading images…
            </p>
          )}
          {data && data.library.length === 0 && (
            <p className="text-muted">No matching creator images. Check library sync and creator links.</p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {(data?.library ?? [])
              .filter(
                (f) =>
                  (!approvedOnly || data?.approved.some((a) => a.fileId === f.fileId)) &&
                  (categoryFilter === 'ALL' ||
                    (data?.categories.find((c) => c.fileId === f.fileId)?.category ?? 'UNCATEGORIZED') ===
                      categoryFilter),
              )
              .map((f) => {
                const approval = data?.approved.find((a) => a.fileId === f.fileId);
                return (
                  <button
                    key={f.fileId}
                    type="button"
                    aria-pressed={fileId === f.fileId}
                    onClick={() => {
                      setFileId(f.fileId);
                      setDescription(approval?.description ?? '');
                      setCategory(
                        data?.categories.find((c) => c.fileId === f.fileId)?.category ?? 'UNCATEGORIZED',
                      );
                    }}
                    className={
                      'min-w-0 overflow-hidden rounded-xl border text-left ' +
                      (fileId === f.fileId ? 'border-accent ring-1 ring-accent' : 'border-border')
                    }
                  >
                    <div className="aspect-square overflow-hidden bg-panel2">
                      <ImageThumb key={f.fileId} fileId={f.fileId} className="h-full object-cover" />
                    </div>
                    <div className="p-2">
                      <p className="truncate font-medium" title={f.fileName}>
                        {f.fileName}
                      </p>
                      <p className="text-xs text-muted">
                        {approval
                          ? 'Approved · ' +
                            (categories.find(
                              ([v]) => v === data?.categories.find((c) => c.fileId === f.fileId)?.category,
                            )?.[1] ?? 'Uncategorized')
                          : 'Not approved'}
                      </p>
                    </div>
                  </button>
                );
              })}
          </div>
          {fileId && (
            <p className="font-medium">
              Selected: {data?.library.find((f) => f.fileId === fileId)?.fileName ?? 'Image'}
            </p>
          )}
          {fileId && (
            <label className="block">
              Approval category
              <select
                className={field}
                value={category}
                onChange={(e) => setCategory(e.target.value as Category)}
              >
                {categories.map(([v, name]) => (
                  <option key={v} value={v}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="mt-2 block">
            Approved description
            <textarea
              className={field}
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe exact clothes, setting, equipment and identity; include when the image may be reused."
            />
          </label>
          <Button
            disabled={busy || !fileId || !description.trim()}
            onClick={() => void save(fileId, description.trim(), true)}
          >
            Approve selected image
          </Button>
          <h4 className="mt-3 font-medium">Current approved references</h4>
          {(data?.approved ?? []).map((a) => (
            <div key={a.fileId} className="my-2 rounded border border-border p-2">
              <p>{a.description}</p>
              <div className="my-2 w-24 overflow-hidden rounded-lg">
                <ImageThumb fileId={a.fileId} />
              </div>
              <Button
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Revoke reuse approval for this image?'))
                    void save(a.fileId, a.description, false);
                }}
              >
                Revoke approval
              </Button>
            </div>
          ))}
        </>
      )}
      {(failure || error) && (
        <p role="alert" className="text-bad">
          {failure || error?.message}
        </p>
      )}
    </section>
  );
}
