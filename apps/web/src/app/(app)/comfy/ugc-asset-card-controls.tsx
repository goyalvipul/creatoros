'use client';
import { useState } from 'react';
import { Button, Textarea, Dialog } from '@/components/ui';
import { CheckCircle2, ImageIcon, Upload, WandSparkles } from 'lucide-react';
import { type StoryboardStatus } from './ugc-storyboard-ui';
import styles from './ugc-assets.module.css';
import { LibraryImage } from '@/components/library-image';
import {
  type Asset,
  type Campaign,
  type ImagePlan,
  ugcImagePlanSchema,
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
export function assetStatus(fileId: string | undefined, jobs: AssetJob[]): StoryboardStatus {
  const active = jobs.find(activeAssetJob),
    last = jobs[0];
  if (active)
    return {
      label:
        active.state === 'WAITING'
          ? 'Waiting'
          : active.state === 'REVIEWING'
            ? 'Checking quality'
            : 'Generating',
      tone: active.state === 'WAITING' ? 'warning' : 'active',
    };
  if (last?.state === 'REJECTED' || last?.state === 'STALE') return { label: 'Needs retry', tone: 'warning' };
  if (last?.state === 'FAILED') return { label: 'Failed', tone: 'error' };
  if (last?.state === 'CANCELLED' && !fileId) return { label: 'Cancelled', tone: 'neutral' };
  return fileId ? { label: 'Ready', tone: 'success' } : { label: 'Missing', tone: 'warning' };
}
export function AssetSelectionHistory({
  asset,
  fileId,
  disabled,
  onRestore,
  onPreview,
  onHistory,
}: {
  asset: Asset;
  fileId?: string;
  disabled: boolean;
  onRestore: (id: string) => void;
  onPreview: (id: string) => void;
  onHistory?: () => void;
}) {
  const versions = [...new Set([...(fileId ? [fileId] : []), ...(asset.versions ?? []).slice().reverse()])];
  if (!versions.length) return null;
  // The main card already shows the selected image. Avoid repeating it when there is no alternate.
  if (versions.length === 1 && versions[0] === fileId) {
    return onHistory ? (
      <button type="button" className="text-xs text-accent underline" onClick={onHistory}>
        All versions
      </button>
    ) : null;
  }
  return (
    <div className="space-y-1.5 rounded-lg border p-2" data-ugc-surface="subtle">
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
        <span className="font-medium text-muted">Selection history ({versions.length})</span>
        {onHistory && (
          <button type="button" className="text-accent underline" onClick={onHistory}>
            All versions
          </button>
        )}
      </div>
      <div className={styles.history}>
        {versions.slice(0, 3).map((id, i) => (
          <button
            key={id}
            type="button"
            className={styles.take}
            aria-pressed={id === fileId}
            aria-label={id === fileId ? 'View current image' : 'Restore previous image ' + i}
            disabled={id !== fileId && disabled}
            onClick={() => (id === fileId ? onPreview(id) : onRestore(id))}
          >
            <LibraryImage fileId={id} className="h-14 w-full rounded" contain compact />
            <span className="block truncate px-1 py-1 text-center text-[11px]">
              {id === fileId ? 'Current' : 'Restore'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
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
  onLibrary,
  displayedFileId,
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
  onLibrary: () => void;
  displayedFileId?: string;
}) {
  const plan = asset.imagePlan;
  const selectedFile = displayedFileId ?? asset.fileId;
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ImagePlan | undefined>(plan);
  const [correction, setCorrection] = useState('');
  const [upload, setUpload] = useState(false);
  const [history, setHistory] = useState(false);
  const locked = campaignAssetUsage(campaign).locked.has(asset.id);
  const relevant = jobs.filter((j) => j.assetId === asset.id && j.campaignId === campaign.id);
  const active = relevant.find(activeAssetJob);
  const latest = relevant[0];
  const rejected = !active && latest?.state === 'REJECTED';
  const failed = !active && latest?.state === 'FAILED';
  const stale = !active && latest?.state === 'STALE';
  const disabledEdit = disabled || locked || !!active;
  const original = asset.kind === 'original_product_photo' || plan?.action === 'original';
  const creator = asset.kind === 'creator_reference' || plan?.action === 'reuse';
  const canGenerate =
    !!plan &&
    !creator &&
    (original
      ? !asset.fileId && plan.action === 'original' && plan.sources.length > 0
      : ['generate', 'cutout', 'composite'].includes(plan.action));
  const dependencies = imageDependencies(campaign, asset);
  const missing = dependencies.filter((a) => !a.fileId);
  function update(p: Partial<Asset>) {
    try {
      onPatch(p);
      setError('');
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section className="min-w-0 space-y-3" data-testid={'asset-actions-' + asset.id}>
      <AssetSelectionHistory
        asset={asset}
        fileId={selectedFile}
        disabled={disabledEdit}
        onRestore={onReplace}
        onPreview={onPreview}
        onHistory={relevant.length || asset.versions?.length ? () => setHistory(true) : undefined}
      />
      {plan && (
        <div className={styles.prompt + ' space-y-2'} data-ugc-surface="controls">
          <p className="text-xs font-semibold">
            {original
              ? 'Original product / SKU prompt'
              : creator
                ? 'Creator identity prompt'
                : plan.action === 'composite'
                  ? 'Original-photo composite'
                  : plan.action === 'cutout'
                    ? 'Product cutout prompt'
                    : 'Image prompt'}
          </p>
          {original && (
            <>
              <p className="text-xs text-muted">Use the genuine product photo, not generated packaging.</p>
              {plan.sources.map((s) => (
                <a
                  className="block break-all text-xs underline"
                  key={s}
                  href={s}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Product photos · {new URL(s).hostname}
                </a>
              ))}
            </>
          )}
          {plan.prompt ? (
            <>
              <p className={styles.promptText + ' whitespace-pre-wrap text-xs leading-relaxed'}>
                {plan.prompt}
              </p>
              <details>
                <summary className="cursor-pointer text-xs font-medium text-accent">Full prompt</summary>
                <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {plan.prompt}
                </p>
              </details>
            </>
          ) : (
            <p className="text-xs text-muted">
              {original
                ? 'No SKU notes saved.'
                : creator
                  ? 'Use the canonical creator image.'
                  : 'No image prompt saved.'}
            </p>
          )}
          {dependencies.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs">
                Reference images ({dependencies.length - missing.length}/{dependencies.length} ready)
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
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
            </details>
          )}
          {!creator && (
            <Button
              size="sm"
              disabled={disabledEdit}
              onClick={() => {
                setError('');
                setDraft(structuredClone(plan));
                setEditing(!editing);
              }}
            >
              {editing ? 'Close prompt editor' : 'Edit prompt / references'}
            </Button>
          )}
          {editing && draft && (
            <Dialog open={editing} onClose={() => setEditing(false)} title={'Edit prompt · ' + asset.id} wide>
              <div className="min-w-0 space-y-3">
                <Textarea
                  aria-label="Image prompt"
                  rows={7}
                  value={draft.prompt}
                  onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                  disabled={disabledEdit}
                />
                {original && (
                  <label className="block text-xs">
                    Direct HTTPS product image URLs (one per line)
                    <Textarea
                      rows={3}
                      value={draft.sources.join('\n')}
                      onChange={(e) => setDraft({ ...draft, sources: e.target.value.split('\n') })}
                      disabled={disabledEdit}
                    />
                  </label>
                )}
                {!original && (
                  <>
                    <label className="block text-xs">
                      Aspect
                      <select
                        className="w-full min-w-0 rounded border border-border bg-panel2 p-2"
                        value={draft.aspect}
                        onChange={(e) =>
                          setDraft({ ...draft, aspect: e.target.value as ImagePlan['aspect'] })
                        }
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
                      onPatch({
                        imagePlan: ugcImagePlanSchema.parse({
                          ...draft,
                          sources: draft.sources.map((s) => s.trim()).filter(Boolean),
                        }),
                      });
                      setEditing(false);
                      setError('');
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Save prompt
                </Button>
                {error && (
                  <p role="alert" className="break-words text-xs text-bad">
                    {error}
                  </p>
                )}
              </div>
            </Dialog>
          )}
          {canGenerate && (
            <>
              {missing.length > 0 && (
                <p className="text-xs text-muted">
                  Missing reference images: {missing.map((a) => a.id).join(', ')}
                </p>
              )}
              {(asset.fileId || relevant.length > 0) && (
                <details>
                  <summary className="cursor-pointer text-xs">Add correction (optional)</summary>
                  <Textarea
                    rows={2}
                    disabled={disabledEdit}
                    value={correction}
                    onChange={(e) => setCorrection(e.target.value)}
                    placeholder="Keep product label exact; fix grip or camera angle…"
                  />
                </details>
              )}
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
        <div
          role="status"
          className={styles.status + ' space-y-2 text-xs'}
          data-tone={active.state === 'WAITING' ? 'warning' : 'active'}
        >
          <b>
            {active.state === 'WAITING'
              ? original
                ? 'Original image acquisition queued'
                : 'Waiting for images'
              : active.state === 'REVIEWING'
                ? 'Checking image quality'
                : 'Generating image…'}
          </b>
          <p className="break-words">
            {active.state === 'WAITING' ? active.detail : active.progress || active.detail}
          </p>
          {selectedFile && (
            <p className="text-muted">Current image remains selected until replacement is ready.</p>
          )}
          <Button size="sm" disabled={disabled} onClick={() => onControl(active.id, 'cancel')}>
            Cancel request
          </Button>
        </div>
      )}
      {!active && latest?.state === 'CANCELLED' && (
        <div role="status" className={styles.status + ' text-xs text-muted'}>
          <b>Request cancelled</b>
          <p>{latest.detail}</p>
          {selectedFile && <p>Current image remains selected.</p>}
        </div>
      )}
      {!active && latest?.state === 'READY' && latest.fileId === asset.fileId && (
        <p role="status" className="flex items-center gap-1 text-xs text-ok">
          <CheckCircle2 size={14} aria-hidden="true" /> Image ready · automatically selected
        </p>
      )}
      {(rejected || failed || stale) && latest && (
        <div
          role="alert"
          className={styles.status + ' space-y-2 text-xs'}
          data-tone={failed || rejected ? 'error' : 'warning'}
        >
          <b>
            {rejected
              ? 'Image needs another attempt'
              : stale
                ? 'References changed'
                : original
                  ? 'Original image acquisition failed'
                  : 'Generation failed'}
          </b>
          {latest.fileId && (
            <button
              type="button"
              className="w-full"
              onClick={() => onPreview(latest.fileId!)}
              aria-label="View unsuccessful image"
            >
              <LibraryImage fileId={latest.fileId} className="h-28 w-full rounded" contain />
            </button>
          )}
          <p className="whitespace-pre-wrap break-words">{latest.detail}</p>
          {asset.fileId && <p className="text-muted">Your previous image is still selected.</p>}
          {canGenerate && (
            <Button
              disabled={disabledEdit || editing || (!plan.prompt.trim() && plan.action === 'generate')}
              onClick={() => onGenerate(correction)}
            >
              {rejected ? 'Regenerate image' : 'Try again'}
            </Button>
          )}
          {rejected && latest.review?.correction && (
            <p className="text-muted">
              The correction will be included automatically. No prompt editing needed.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {canGenerate && !active && !rejected && !failed && !stale && (
          <Button
            size="sm"
            variant="primary"
            disabled={disabledEdit || editing || (!plan.prompt.trim() && plan.action === 'generate')}
            onClick={() => onGenerate(correction)}
          >
            <WandSparkles size={14} aria-hidden="true" />{' '}
            {original
              ? 'Fetch original product image'
              : plan.action === 'composite'
                ? 'Create original-photo composite'
                : plan.action === 'cutout'
                  ? 'Remove background'
                  : asset.fileId
                    ? 'Regenerate with ChatGPT'
                    : 'Generate with ChatGPT'}
          </Button>
        )}

        <Button size="sm" disabled={disabledEdit} onClick={() => setUpload(!upload)}>
          <Upload size={14} aria-hidden="true" />
          {upload
            ? 'Close upload'
            : selectedFile
              ? 'Replace image'
              : original
                ? 'Upload original'
                : 'Upload image'}
        </Button>
        <Button size="sm" disabled={disabledEdit} onClick={onLibrary}>
          <ImageIcon size={14} aria-hidden="true" /> Library
        </Button>
        {!selectedFile && (relevant.length > 0 || !!asset.versions?.length) && (
          <Button size="sm" onClick={() => setHistory(!history)}>
            {history ? 'Hide versions' : 'Image history'}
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
        <Dialog open={history} onClose={() => setHistory(false)} title={'Image history · ' + asset.id} wide>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
            {relevant.map((j) => (
              <div key={j.id} className="rounded border border-border p-2 text-xs space-y-1">
                {j.fileId && (
                  <button
                    type="button"
                    className="w-full"
                    onClick={() => {
                      setHistory(false);
                      onPreview(j.fileId!);
                    }}
                  >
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
                {j.fileId &&
                  j.fileId !== asset.fileId &&
                  ['READY', 'REJECTED', 'STALE'].includes(j.state) && (
                    <Button
                      size="sm"
                      disabled={disabledEdit}
                      onClick={() => {
                        if (
                          j.state === 'READY' ||
                          window.confirm(
                            'Candidate did not pass current review. Select for manual inspection?',
                          )
                        ) {
                          onControl(j.id, 'select');
                          setHistory(false);
                        }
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
                  <button
                    type="button"
                    className="w-full"
                    onClick={() => {
                      setHistory(false);
                      onPreview(id);
                    }}
                  >
                    <LibraryImage fileId={id} className="h-28 w-full" contain />
                  </button>
                  <Button
                    size="sm"
                    disabled={disabledEdit}
                    onClick={() => {
                      onReplace(id);
                      setHistory(false);
                    }}
                  >
                    Restore previous image
                  </Button>
                </div>
              ))}
          </div>
        </Dialog>
      )}
      {error && !editing && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
