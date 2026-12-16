'use client';
import { useState } from 'react';
import { AnimationEditor } from './animation-studio';
import {
  animationClipSchema,
  animationConfigSchema,
  animationPresets,
  requiredAnimationSlots,
  type AnimationClip,
} from '@creatoros/domain/animation';
import {
  animationAssetKinds,
  isAnimationAsset,
  campaignAssetUsage,
  type AnimationAssetKind,
  type Campaign,
  type Shot,
} from '@creatoros/domain/ugc-model';
import { builtinCreativeTemplates, type CreativeTemplate } from '@creatoros/domain/ugc-creative';
import { put, useApi } from '@/lib/api';
import { Button } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import { ProfileLibraryPicker, ProfileUpload } from '../settings/creator-production-assets';

type Saved = { saved: { id: string; template: CreativeTemplate }[] };
export function SceneAnimationEditor({
  campaign,
  shot,
  brandId,
  disabled,
  onSave,
  onSaveAndRender,
  canRegenerate = false,
  onBusyChange,
  onAddAsset,
  onApproveAsset,
}: {
  campaign: Campaign;
  shot: Shot;
  brandId: string;
  disabled: boolean;
  onSave: (a: AnimationClip) => void;
  onSaveAndRender?: (a: AnimationClip) => void;
  canRegenerate?: boolean;
  onBusyChange: (busy: boolean) => void;
  onAddAsset: (fileId: string, name: string, kind: AnimationAssetKind) => string;
  onApproveAsset: (id: string) => void;
}) {
  const [draft, setDraft] = useState(() => structuredClone(shot.animation!));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState(false);
  const [kind, setKind] = useState<AnimationAssetKind>('animation_background');
  const [uploading, setUploading] = useState(false);
  const [savingCopy, setSavingCopy] = useState(false);
  const path = '/comfy/ugc/templates/' + brandId;
  const saved = useApi<Saved>(open ? path : null);
  const photos = campaign.assets
    .filter((a) => a.approved && a.fileId)
    .map((a) => ({
      id: a.id,
      name: a.path,
      url:
        '/api/v1/comfy/ugc/workspaces/' +
        encodeURIComponent(brandId) +
        '/creative-photo/' +
        encodeURIComponent(campaign.id) +
        '/' +
        encodeURIComponent(a.id),
    }));
  const locked = campaignAssetUsage(campaign).locked;
  const slots = requiredAnimationSlots(draft.config);
  const pending = slots.filter((i) => !photos.some((p) => p.id === draft.assets[i]));
  const blocked = disabled || uploading || savingCopy;
  function bind(i: number, id: string) {
    setDraft((a) => {
      const assets = Array.from({ length: Math.max(a.assets.length, i + 1) }, (_, j) => a.assets[j] ?? '');
      assets[i] = id;
      return { ...a, assets };
    });
  }
  function add(fileId: string, name: string) {
    try {
      onAddAsset(fileId, name, kind);
      setMessage('Image added to campaign. Review and approve it below, then bind it to a slot.');
      setError('');
    } catch (e) {
      setError(String(e));
    }
  }
  async function duplicate() {
    setSavingCopy(true);
    setError('');
    try {
      const config = animationConfigSchema.parse({
        ...structuredClone(draft.config),
        name: draft.config.name.slice(0, 40) + ' copy ' + crypto.randomUUID().slice(0, 8),
      });
      const result = await put<Saved>(path, {
        name: 'Animation · ' + config.name,
        style: { ...builtinCreativeTemplates[0]!.style, captions: 'none' },
        tracks: [],
        animationConfig: config,
      });
      await saved.mutate(result, false);
      setMessage('Independent configuration saved. Current scene and its rendered take are unchanged.');
    } catch (e) {
      setError(String(e));
    } finally {
      setSavingCopy(false);
    }
  }
  function commit(regenerate = false) {
    try {
      const a = animationClipSchema.parse({
        ...draft,
        startFrame: Math.round(shot.startSec * 30),
        endFrame: Math.round(shot.endSec * 30),
        mode: 'replace',
      });
      if (requiredAnimationSlots(a.config).some((i) => !photos.some((p) => p.id === a.assets[i])))
        throw Error('Assign all required approved photos.');
      if (regenerate && onSaveAndRender) onSaveAndRender(a);
      else onSave(a);
      setError('');
      setOpen(false);
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section
      data-testid="ugc-scene-animation"
      className="w-full min-w-0 max-w-full rounded-xl border border-border p-3 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">Remotion scene · {shot.id}</h3>
          <p className="text-xs text-muted">{shot.durationSec}s · existing narration preserved</p>
        </div>
        <Button
          size="sm"
          disabled={uploading || savingCopy}
          onClick={() => {
            if (!open) {
              setDraft(structuredClone(shot.animation!));
              setError('');
              setMessage('');
            } else if (
              JSON.stringify(draft) !== JSON.stringify(shot.animation) &&
              !window.confirm('Discard unsaved animation changes? Added campaign assets will remain.')
            )
              return;
            setOpen(!open);
          }}
        >
          {open ? 'Close scene editor' : 'Preview / edit animation'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-xs text-muted">
            Edit the full-width preview and image bindings. Save the scene before regenerating its visual
            take. Original H3 and VoiceStudio jobs remain unchanged.
          </p>
          <details open className="min-w-0 rounded border border-border p-3 space-y-2">
            <summary className="font-semibold text-sm">
              Animation assets · upload or select additional images
            </summary>
            <label className="block text-xs text-muted">
              New image role
              <select
                className="w-full min-w-0 rounded border border-border bg-panel2 p-2 text-sm"
                aria-label="New image role"
                value={kind}
                disabled={blocked}
                onChange={(e) => setKind(e.target.value as AnimationAssetKind)}
              >
                {animationAssetKinds.map((k) => (
                  <option key={k} value={k}>
                    {k.replace('animation_', '').replace(/^./, (s) => s.toUpperCase())}
                  </option>
                ))}
              </select>
            </label>
            <ProfileUpload
              brandId={brandId}
              kind="IMAGE"
              disabled={blocked || campaign.assets.length >= 200}
              maxFiles={Math.max(1, Math.min(12, 200 - campaign.assets.length))}
              onAdded={() => {}}
              onUploaded={add}
              onBusyChange={(v) => {
                setUploading(v);
                onBusyChange(v);
              }}
              attachmentHint="Images are registered here for approval; no original H3 references are replaced."
            />
            <Button
              size="sm"
              disabled={blocked || campaign.assets.length >= 200}
              onClick={() => setPicker(!picker)}
            >
              {picker ? 'Close Library' : 'Select additional images from Library'}
            </Button>
            {picker && (
              <ProfileLibraryPicker
                kind="IMAGE"
                selectedIds={campaign.assets
                  .filter((a) => a.kind === kind)
                  .flatMap((a) => (a.fileId ? [a.fileId] : []))}
                disabled={blocked || campaign.assets.length >= 200}
                onAdded={add}
              />
            )}
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-2">
              {campaign.assets
                .filter((a) => isAnimationAsset(a) && a.fileId)
                .map((a) => (
                  <div key={a.id} className="min-w-0 rounded border border-border p-2 space-y-2">
                    <LibraryImage fileId={a.fileId!} className="h-24 w-full rounded" contain />
                    <p className="break-all text-xs font-medium">{a.path}</p>
                    <p className="text-xs text-muted">
                      {a.kind.replace('animation_', '')} · {a.approved ? 'Approved' : 'Review required'}
                    </p>
                    {!a.approved && (
                      <Button
                        size="sm"
                        disabled={blocked || locked.has(a.id)}
                        onClick={() => {
                          try {
                            onApproveAsset(a.id);
                            setError('');
                          } catch (e) {
                            setError(String(e));
                          }
                        }}
                      >
                        Approve image
                      </Button>
                    )}
                    {a.approved && slots.length > 0 && (
                      <select
                        aria-label={'Assign ' + a.path + ' to image slot'}
                        className="w-full min-w-0 rounded border border-border bg-panel2 p-2 text-xs"
                        value=""
                        disabled={blocked}
                        onChange={(e) => {
                          if (e.target.value !== '') bind(Number(e.target.value), a.id);
                        }}
                      >
                        <option value="">Assign / replace slot…</option>
                        {slots.map((i) => (
                          <option key={i} value={i}>
                            Slot {i + 1}
                            {draft.config.background.kind === 'image' && draft.config.background.slot === i
                              ? ' · Background'
                              : ''}
                            {draft.config.layers
                              .filter((l) => l.kind === 'image' && l.slot === i)
                              .map((l) => ' · ' + l.id)
                              .join('')}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
            </div>
            <p className="text-xs text-muted">
              For a separate background, set Background to image and select a different image slot than the
              product. Add an image layer for foreground details. Unused extra images do not block production.
            </p>
          </details>
          <label className="block min-w-0 text-xs">
            Choose another configuration
            <select
              className="w-full min-w-0 rounded border border-border bg-panel2 p-2"
              value=""
              disabled={blocked}
              onChange={(e) => {
                const key = e.target.value;
                const config =
                  animationPresets.find((p) => p.id === key)?.config ??
                  saved.data?.saved.find((p) => 'saved:' + p.id === key)?.template.animationConfig;
                if (config)
                  setDraft((a) => ({
                    ...a,
                    config: { ...structuredClone(config), aspect: '9:16', originPresetId: key },
                  }));
              }}
            >
              <option value="">Keep current configuration</option>
              {animationPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.config.name}
                </option>
              ))}
              {saved.data?.saved
                .filter((p) => p.template.animationConfig)
                .map((p) => (
                  <option key={p.id} value={'saved:' + p.id}>
                    {p.template.name}
                  </option>
                ))}
            </select>
          </label>
          {pending.length > 0 && (
            <p role="status" className="text-xs text-warn">
              Assign approved images to required slots: {pending.map((i) => i + 1).join(', ')}.
            </p>
          )}
          <AnimationEditor
            config={draft.config}
            change={(config) => setDraft((a) => ({ ...a, config }))}
            assets={photos}
            bindings={draft.assets}
            setBinding={bind}
            fixedAspect="9:16"
            disabled={blocked}
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={blocked || pending.length > 0} onClick={() => commit()}>
              Save scene animation
            </Button>
            {onSaveAndRender && (
              <Button
                variant="primary"
                disabled={blocked || pending.length > 0 || !canRegenerate}
                onClick={() => commit(true)}
              >
                Save &amp; regenerate animation
              </Button>
            )}
            <Button size="sm" disabled={blocked} onClick={() => void duplicate()}>
              {savingCopy ? 'Saving copy…' : 'Duplicate as reusable configuration'}
            </Button>
          </div>
          {message && (
            <p role="status" className="text-xs text-muted">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
