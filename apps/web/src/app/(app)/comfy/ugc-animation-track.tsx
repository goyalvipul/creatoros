'use client';
import { useState } from 'react';
import {
  animationPresets,
  animationClipSchema,
  requiredAnimationSlots,
  type AnimationClip,
  type AnimationConfig,
} from '@creatoros/domain/animation';
import {
  insertAnimationSegment,
  removeAnimationSegment,
  type CreativeComposition,
  type CreativeTemplate,
} from '@creatoros/domain/ugc-creative';
import { Button } from '@/components/ui';
import { AnimationEditor } from './animation-studio';
import { TimelineClip } from './ugc-timeline-clip';

type Asset = { id: string; name: string; url: string };
export function UgcAnimationTrack({
  spec,
  assets,
  saved,
  disabled,
  seek,
  frame,
  change,
  aspect = '9:16',
  initialPreset,
}: {
  spec: CreativeComposition;
  assets: Asset[];
  saved: CreativeTemplate[];
  disabled: boolean;
  seek: (n: number) => void;
  frame: () => number;
  change: (spec: Partial<CreativeComposition>) => void;
  aspect?: AnimationConfig['aspect'];
  initialPreset?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<AnimationClip | null>(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState(initialPreset ?? 'hero');
  const [insert, setInsert] = useState(false);
  const list = spec.animations ?? [];
  const start = () => {
    if (list.length >= 12) return;
    const config =
      animationPresets.find((p) => p.id === choice)?.config ??
      saved.find((t) => t.name === choice)?.animationConfig;
    if (!config) return;
    const startFrame = Math.max(0, Math.min(spec.durationFrames - 1, frame()));
    const c = {
      ...structuredClone(config),
      aspect,
      ...(animationPresets.some((p) => p.id === choice) ? { originPresetId: choice } : {}),
    };
    setDraft({
      id: crypto.randomUUID(),
      startFrame,
      endFrame: Math.min(spec.durationFrames, startFrame + c.durationFrames),
      mode: 'replace',
      config: c,
      assets: [],
    });
    setSelected('');
    setInsert(false);
    setAdding(true);
    setError('');
  };
  const edit = (c: AnimationClip) => {
    setDraft(structuredClone(c));
    setInsert(false);
    setAdding(true);
    setSelected(c.id);
    setError('');
  };
  const save = () => {
    if (!draft) return;
    try {
      const v = animationClipSchema.parse(
        insert ? { ...draft, endFrame: draft.startFrame + draft.config.durationFrames } : draft,
      );
      if (requiredAnimationSlots(v.config).some((i) => !assets.some((a) => a.id === v.assets[i])))
        throw Error('Choose approved campaign images for each required slot.');
      if (!insert && v.endFrame > spec.durationFrames) throw Error('Animation exceeds source duration.');
      if (insert && !selected) {
        const next = insertAnimationSegment(spec, v, v.startFrame);
        if (
          !window.confirm(
            'Insert ' +
              (v.config.durationFrames / 30).toFixed(2) +
              ' seconds and shift all later clips? Original audio pauses during the inserted segment.',
          )
        )
          return;
        change(next);
      } else change({ animations: selected ? list.map((a) => (a.id === selected ? v : a)) : [...list, v] });
      setAdding(false);
      setDraft(null);
      setError('');
      seek(v.startFrame);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="space-y-3 rounded-xl border border-border p-3">
      <h3 className="text-sm font-semibold">Animation timeline · {list.length}/12</h3>
      <p className="text-xs text-muted">
        Editable visual clips. Replace covers the existing video without changing its audio or duration;
        overlay can use a transparent background. Insert adds runtime at a cut and shifts later clips.
        Inserted UGC segments lock their interval; in Video Editor, inserted segments are ordinary editable
        clips.
      </p>
      <div className="flex flex-wrap gap-2">
        <select
          className="min-w-0 flex-1 rounded border border-border bg-panel2 p-2 text-sm"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          aria-label="Animation configuration"
        >
          <optgroup label="25 predefined configurations">
            {animationPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.config.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="My saved configurations">
            {saved
              .filter((t) => t.animationConfig)
              .map((t) => (
                <option key={t.name} value={t.name}>
                  {t.animationConfig!.name}
                </option>
              ))}
          </optgroup>
        </select>
        <Button size="sm" disabled={disabled || adding || list.length >= 12} onClick={start}>
          + Add Animation
        </Button>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[420px] space-y-3 px-4">
          {list.map((a) => (
            <div key={a.id} className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="flex-1 text-xs">
                  {a.config.name} ·{' '}
                  {spec.sourceGaps?.some((g) => g.id === a.id) ? 'inserted segment' : a.mode}
                </span>
                <Button size="sm" disabled={disabled || adding} onClick={() => edit(a)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  disabled={disabled || adding}
                  onClick={() => {
                    try {
                      change(removeAnimationSegment(spec, a.id));
                      setError('');
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Remove
                </Button>
              </div>
              <TimelineClip
                item={a}
                name={a.config.name}
                color="bg-violet-700 text-white"
                duration={spec.durationFrames}
                disabled={disabled || adding || !!spec.sourceGaps?.some((g) => g.id === a.id)}
                seek={seek}
                change={(r) => change({ animations: list.map((x) => (x.id === a.id ? { ...x, ...r } : x)) })}
              />
            </div>
          ))}
        </div>
      </div>
      {error && !adding && (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      )}
      {adding && draft && (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="flex-1 text-sm">{selected ? 'Edit animation' : 'Add animation'}</strong>
            <Button
              size="sm"
              onClick={() => {
                setAdding(false);
                setDraft(null);
                setError('');
              }}
            >
              Cancel
            </Button>
            <Button size="sm" disabled={disabled} onClick={save}>
              {selected ? 'Apply changes' : 'Insert into timeline'}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          )}
          <label className="block text-xs text-muted">
            Insertion mode
            <select
              className="ml-2 rounded border border-border bg-panel2 p-2"
              disabled={!!spec.sourceGaps?.some((g) => g.id === draft.id)}
              value={insert ? 'insert' : draft.mode}
              onChange={(e) => {
                setInsert(e.target.value === 'insert');
                setDraft({
                  ...draft,
                  mode: e.target.value === 'overlay' ? 'overlay' : 'replace',
                  ...(e.target.value === 'overlay'
                    ? {
                        config: {
                          ...draft.config,
                          background: { ...draft.config.background, kind: 'transparent' },
                        },
                      }
                    : {}),
                });
              }}
            >
              <option value="replace">Replace visual footage</option>
              <option value="overlay">Overlay</option>
              {!selected && <option value="insert">Insert new segment (shift timeline)</option>}
            </select>
          </label>
          {insert && (
            <label className="block text-xs">
              Insert at (seconds)
              <input
                type="number"
                min={0}
                max={spec.durationFrames / 30}
                step={1 / 30}
                value={draft.startFrame / 30}
                onChange={(e) => {
                  const at = Math.round(Number(e.target.value) * 30);
                  if (Number.isFinite(at))
                    setDraft({
                      ...draft,
                      startFrame: Math.max(0, Math.min(spec.durationFrames, at)),
                      endFrame: Math.max(0, Math.min(spec.durationFrames, at)) + draft.config.durationFrames,
                    });
                }}
              />
            </label>
          )}
          <AnimationEditor
            config={draft.config}
            change={(config: AnimationConfig) => setDraft((d) => (d ? { ...d, config } : d))}
            assets={assets}
            bindings={draft.assets}
            setBinding={(i, id) =>
              setDraft((d) => {
                if (!d) return d;
                const a = Array.from(
                  { length: Math.max(d.assets.length, i + 1) },
                  (_, j) => d.assets[j] ?? '',
                );
                a[i] = id;
                return { ...d, assets: a };
              })
            }
            disabled={disabled}
            fixedAspect={aspect}
          />
        </div>
      )}
    </section>
  );
}
