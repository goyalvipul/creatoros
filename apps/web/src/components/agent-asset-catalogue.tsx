'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { post, useApi } from '@/lib/api';

const base = '/integrations/ai-gateway/agent-studio/assets/';
const field = 'block w-full rounded border border-border bg-transparent p-2 text-sm';
type Catalogue = {
  approved: { fileId: string; description: string }[];
  library: { fileId: string; fileName: string; size: number }[];
};
export function AgentAssetCatalogue({ brands }: { brands: { id: string; name: string }[] }) {
  const [brand, setBrand] = useState('');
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
      await post(base + brand, { fileId: id, description: desc, approved });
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
    <details className="rounded border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Approved reference asset library</summary>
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
        <>
          <label className="mt-2 block">
            Search library
            <input
              className={field}
              value={search}
              maxLength={200}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="mt-2 block">
            Image
            <select className={field} value={fileId} onChange={(e) => setFileId(e.target.value)}>
              <option value="">Choose an available image</option>
              {(data?.library ?? []).map((f) => (
                <option key={f.fileId} value={f.fileId}>
                  {f.fileName} · {f.fileId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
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
              <p className="break-all text-xs text-muted">{a.fileId}</p>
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
    </details>
  );
}
