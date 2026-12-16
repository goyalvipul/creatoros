'use client';
import { useState } from 'react';
import { AnimationEditor } from './animation-studio';
import {
  animationClipSchema,
  animationPresets,
  requiredAnimationSlots,
  type AnimationClip,
} from '@creatoros/domain/animation';
import type { Campaign, Shot } from '@creatoros/domain/ugc-model';
import type { CreativeTemplate } from '@creatoros/domain/ugc-creative';
import { useApi } from '@/lib/api';
import { Button } from '@/components/ui';

export function SceneAnimationEditor({
  campaign,
  shot,
  brandId,
  disabled,
  onSave,
}: {
  campaign: Campaign;
  shot: Shot;
  brandId: string;
  disabled: boolean;
  onSave: (a: AnimationClip) => void;
}) {
  const [draft, setDraft] = useState(() => structuredClone(shot.animation!));
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const saved = useApi<{ saved: { id: string; template: CreativeTemplate }[] }>(
    open ? '/comfy/ugc/templates/' + brandId : null,
  );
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
  return (
    <div className="rounded border border-border p-3 space-y-2">
      <p className="text-sm font-medium">Remotion scene · {shot.durationSec}s · narration preserved</p>
      <p className="text-xs text-muted">
        Live preview uses approved campaign images. Save the scene design before generating or regenerating
        its visual take.
      </p>
      <Button
        size="sm"
        onClick={() => {
          if (!open) setDraft(structuredClone(shot.animation!));
          setOpen(!open);
        }}
      >
        {open ? 'Close scene editor' : 'Preview / edit animation'}
      </Button>
      {open && (
        <>
          <label className="block text-xs">
            Choose another configuration
            <select
              className="w-full rounded border border-border bg-panel2 p-2"
              value=""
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
          <AnimationEditor
            config={draft.config}
            change={(config) => setDraft((a) => ({ ...a, config }))}
            assets={photos}
            bindings={draft.assets}
            setBinding={(i, id) =>
              setDraft((a) => {
                const assets = Array.from(
                  { length: Math.max(a.assets.length, i + 1) },
                  (_, j) => a.assets[j] ?? '',
                );
                assets[i] = id;
                return { ...a, assets };
              })
            }
            fixedAspect="9:16"
            disabled={disabled}
          />
          <Button
            disabled={disabled}
            onClick={() => {
              try {
                const a = animationClipSchema.parse({
                  ...draft,
                  startFrame: Math.round(shot.startSec * 30),
                  endFrame: Math.round(shot.endSec * 30),
                  mode: 'replace',
                });
                if (requiredAnimationSlots(a.config).some((i) => !photos.some((p) => p.id === a.assets[i])))
                  throw Error('Assign all required approved photos.');
                onSave(a);
                setError('');
                setOpen(false);
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            Save scene animation
          </Button>
          {error && (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
