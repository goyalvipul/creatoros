'use client';
import { useState } from 'react';
import { Button, Input, Textarea } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import {
  type Asset,
  type Campaign,
  type ImagePlan,
  ugcImagePlanSchema,
  ugcImageProvenanceSchema,
  imageDependencies,
  campaignAssetUsage,
} from '@creatoros/domain/ugc-model';
import { ProfileUpload } from '../settings/creator-production-assets';
export type AssetJob = {
  id: string;
  campaignId: string;
  assetId: string;
  state: string;
  detail: string;
  taskState?: string;
  progress?: string;
  fileId?: string;
  review?: { correction?: string; checks?: { criterion: string; status: string; evidence: string }[] };
};
export const activeAssetJob = (j: AssetJob) => ['WAITING', 'GENERATING', 'REVIEWING'].includes(j.state);
export type AssetJobBoard = {
  jobs: AssetJob[];
  headroom: { tasks: number; images: number; renders: number; credits: number };
};
export function AssetCardControls({
  asset,
  campaign,
  brandId,
  jobs,
  disabled,
  onPatch,
  onReplace,
  onUploadBusy,
  onGenerate,
  onControl,
  onPreview,
}: {
  asset: Asset;
  campaign: Campaign;
  brandId: string;
  jobs: AssetJob[];
  disabled: boolean;
  onPatch: (p: Partial<Asset>) => void;
  onReplace: (id: string) => void;
  onUploadBusy: (v: boolean) => void;
  onGenerate: (correction: string) => void;
  onControl: (id: string, action: 'cancel' | 'select') => void;
  onPreview: (id: string) => void;
}) {
  const plan = asset.imagePlan;
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ImagePlan | undefined>(plan);
  const [correction, setCorrection] = useState('');
  const [upload, setUpload] = useState(false);
  const [url, setUrl] = useState(asset.provenance?.sourceUrl ?? plan?.sources[0] ?? '');
  const [note, setNote] = useState(asset.provenance?.note ?? '');
  const [history, setHistory] = useState(false);
  const locked = campaignAssetUsage(campaign).locked.has(asset.id);
  const relevant = jobs.filter((j) => j.assetId === asset.id && j.campaignId === campaign.id);
  const active = relevant.find(activeAssetJob);
  const disabledEdit = disabled || locked || !!active;
  const original = asset.kind === 'original_product_photo' || plan?.action === 'original';
  const creator = asset.kind === 'creator_reference' || plan?.action === 'reuse';
  const canGenerate = !!plan && ['generate', 'cutout', 'composite'].includes(plan.action);
  const dependencies = imageDependencies(campaign, asset);
  const missing = dependencies.filter(
    (a) => !a.fileId || !a.approved || (a.imagePlan?.action === 'original' && !a.provenance?.confirmed),
  );
  function update(p: Partial<Asset>) {
    try {
      onPatch(p);
      setError('');
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section className="min-w-0 space-y-2" data-testid={'asset-actions-' + asset.id}>
      {plan && (
        <div className="rounded border border-border p-2 space-y-2">
          <p className="text-xs font-semibold">
            {original
              ? 'Original product acquisition'
              : creator
                ? 'Reuse canonical creator'
                : plan.action === 'composite'
                  ? 'Original-photo composite'
                  : plan.action === 'cutout'
                    ? 'Original-product background removal'
                    : 'Image generation'}
          </p>
          {original && (
            <>
              <p className="text-xs text-muted">
                Use real product photography only. Open the source gallery, select the exact SKU/angle and
                upload the unchanged original. Do not generate packaging.
              </p>
              {plan.sources.map((s) => (
                <a
                  className="block break-all text-xs underline"
                  key={s}
                  href={s}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Open product source · {new URL(s).hostname}
                </a>
              ))}
              {asset.fileId && (
                <div className="space-y-1">
                  <label className="block text-xs">
                    Actual source URL (optional for own photo)
                    <Input
                      value={url}
                      disabled={disabled || !!active}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                  <label className="block text-xs">
                    Source / permission / SKU note
                    <Textarea
                      rows={2}
                      value={note}
                      disabled={disabled || !!active}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Own photograph or authorized gallery, exact variant and angle"
                    />
                  </label>
                  <Button
                    size="sm"
                    disabled={disabled || !!active || !note.trim()}
                    onClick={() => {
                      try {
                        update({
                          provenance: ugcImageProvenanceSchema.parse({
                            sourceUrl: url.trim() || undefined,
                            note: note.trim(),
                            confirmed: true,
                          }),
                        });
                      } catch (e) {
                        setError(String(e));
                      }
                    }}
                  >
                    Confirm genuine photo and usage rights
                  </Button>
                  <p className="text-xs text-muted">
                    {asset.provenance?.confirmed
                      ? 'Owner-confirmed provenance (not independently authenticated).'
                      : 'Confirm provenance before using as a generation reference.'}
                  </p>
                </div>
              )}
            </>
          )}
          {plan.prompt && (
            <details>
              <summary className="cursor-pointer text-xs">View saved prompt</summary>
              <p className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words text-xs">
                {plan.prompt}
              </p>
            </details>
          )}
          {dependencies.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {dependencies.map((a) => (
                <button
                  type="button"
                  disabled={!a.fileId}
                  key={a.id}
                  onClick={() => a.fileId && onPreview(a.fileId)}
                  className="flex items-center gap-1 rounded border border-border p-1 text-xs"
                >
                  {a.fileId && <LibraryImage fileId={a.fileId} className="size-8 rounded" contain />}
                  {a.id} · {missing.some((x) => x.id === a.id) ? 'Waiting' : 'Ready'}
                </button>
              ))}
            </div>
          )}
          {!creator && (
            <Button
              size="sm"
              disabled={disabledEdit}
              onClick={() => {
                setDraft(structuredClone(plan));
                setEditing(!editing);
              }}
            >
              {editing ? 'Close prompt editor' : 'Edit prompt / references'}
            </Button>
          )}
          {editing && draft && (
            <div className="space-y-2">
              <Textarea
                aria-label="Image prompt"
                rows={7}
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                disabled={disabledEdit}
              />
              {!original && (
                <>
                  <label className="block text-xs">
                    Aspect
                    <select
                      className="w-full min-w-0 rounded border border-border bg-panel2 p-2"
                      value={draft.aspect}
                      onChange={(e) => setDraft({ ...draft, aspect: e.target.value as ImagePlan['aspect'] })}
                    >
                      {['9:16', '1:1', '16:9', '4:5', '3:2', '2:3'].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs">
                    Review role
                    <select
                      className="w-full min-w-0 rounded border border-border bg-panel2 p-2"
                      value={draft.role}
                      onChange={(e) => setDraft({ ...draft, role: e.target.value as ImagePlan['role'] })}
                    >
                      {['scene', 'environment', 'product', 'detail'].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {campaign.assets
                      .filter((a) => a.id !== asset.id)
                      .map((a) => (
                        <label key={a.id} className="flex gap-1 text-xs">
                          <input
                            type="checkbox"
                            checked={draft.references.includes(a.id)}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                references: e.target.checked
                                  ? [...draft.references, a.id]
                                  : draft.references.filter((x) => x !== a.id),
                              })
                            }
                          />
                          {a.id}
                        </label>
                      ))}
                  </div>
                </>
              )}
              <Button
                size="sm"
                disabled={disabledEdit}
                onClick={() => {
                  try {
                    onPatch({ imagePlan: ugcImagePlanSchema.parse(draft) });
                    setEditing(false);
                    setError('');
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                Save prompt
              </Button>
            </div>
          )}
          {canGenerate && (
            <>
              {missing.length > 0 && (
                <p className="text-xs text-muted">
                  Waiting for approval: {missing.map((a) => a.id).join(', ')}
                </p>
              )}
              {(asset.fileId || relevant.length > 0) && (
                <label className="block text-xs">
                  Correction for new attempt
                  <Textarea
                    rows={2}
                    disabled={disabledEdit}
                    value={correction}
                    onChange={(e) => setCorrection(e.target.value)}
                    placeholder="Keep product label exact; fix grip or camera angle…"
                  />
                </label>
              )}
              <Button
                disabled={disabledEdit || editing || (!plan.prompt.trim() && plan.action === 'generate')}
                onClick={() => onGenerate(correction)}
              >
                {plan.action === 'composite'
                  ? 'Create original-photo composite'
                  : plan.action === 'cutout'
                    ? 'Remove background'
                    : asset.fileId
                      ? 'Regenerate with ChatGPT'
                      : 'Generate with ChatGPT'}
              </Button>
            </>
          )}
        </div>
      )}
      {!plan && !creator && (
        <Button
          size="sm"
          disabled={disabledEdit}
          onClick={() =>
            update({
              imagePlan: ugcImagePlanSchema.parse({
                action: original ? 'original' : 'generate',
                prompt: '',
                role: original ? 'product' : 'scene',
              }),
            })
          }
        >
          Add image prompt
        </Button>
      )}
      {active && (
        <div role="status" className="space-y-1 rounded border border-border p-2 text-xs">
          <b>
            {active.state} {active.taskState ?? ''}
          </b>
          <p>{active.progress || active.detail}</p>
          <Button size="sm" disabled={disabled} onClick={() => onControl(active.id, 'cancel')}>
            Cancel request
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        <Button size="sm" disabled={disabledEdit} onClick={() => setUpload(!upload)}>
          {upload ? 'Close upload' : asset.fileId ? 'Upload replacement' : 'Upload directly'}
        </Button>
        {(relevant.length > 0 || !!asset.versions?.length) && (
          <Button size="sm" onClick={() => setHistory(!history)}>
            {history ? 'Hide versions' : 'Compare candidates / history'}
          </Button>
        )}
      </div>
      {upload && (
        <ProfileUpload
          brandId={brandId}
          kind="IMAGE"
          maxFiles={1}
          disabled={disabledEdit}
          onBusyChange={onUploadBusy}
          onAdded={onReplace}
          attachmentHint="Image is assigned to this exact card regardless of filename."
        />
      )}
      {history && (
        <div className="space-y-2">
          {relevant.map((j) => (
            <div key={j.id} className="rounded border border-border p-2 text-xs space-y-1">
              {j.fileId && (
                <button className="w-full" onClick={() => onPreview(j.fileId!)}>
                  <LibraryImage fileId={j.fileId} className="h-32 w-full rounded" contain />
                </button>
              )}
              <b>{j.state}</b>
              <p>{j.detail}</p>
              {j.review?.checks && (
                <details>
                  <summary>Review evidence</summary>
                  {j.review.checks.map((k) => (
                    <p key={k.criterion}>
                      {k.criterion}: {k.status} — {k.evidence}
                    </p>
                  ))}
                </details>
              )}
              {j.review?.correction && (
                <Button size="sm" onClick={() => setCorrection(j.review!.correction!)}>
                  Use review correction
                </Button>
              )}
              {j.fileId && j.fileId !== asset.fileId && ['READY', 'REJECTED', 'STALE'].includes(j.state) && (
                <Button
                  size="sm"
                  disabled={disabledEdit}
                  onClick={() => {
                    if (
                      j.state === 'READY' ||
                      window.confirm('Candidate did not pass current review. Select for manual inspection?')
                    )
                      onControl(j.id, 'select');
                  }}
                >
                  Select candidate
                </Button>
              )}
            </div>
          ))}
          {asset.versions
            ?.filter((id) => id !== asset.fileId)
            .map((id) => (
              <div key={id} className="rounded border border-border p-2 space-y-1">
                <button className="w-full" onClick={() => onPreview(id)}>
                  <LibraryImage fileId={id} className="h-28 w-full" contain />
                </button>
                <Button size="sm" disabled={disabledEdit} onClick={() => onReplace(id)}>
                  Restore previous image
                </Button>
              </div>
            ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
