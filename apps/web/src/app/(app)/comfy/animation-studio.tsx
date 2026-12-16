'use client';
import { useState, useRef, useMemo, useEffect, type PointerEvent } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { AnimationPlayerScene } from '../../../../creative-renderer/AnimationScene';
import {
  animationPresets,
  animationConfigSchema,
  animationDimensions,
  animationMotions,
  makeAnimationLayer,
  requiredAnimationSlots,
  animationResearchBriefSchema,
  animationCatalog,
  rankAnimations,
  type AnimationCandidate,
  type AnimationConfig,
  type AnimationLayer,
  type AnimationResearchBrief,
} from '@creatoros/domain/animation';
import { builtinCreativeTemplates, type CreativeTemplate } from '@creatoros/domain/ugc-creative';
import { Button } from '@/components/ui';
import { api, useApi, put, del, post } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace';
import { ProfileLibraryPicker } from '../settings/creator-production-assets';
import { TimelineClip } from './ugc-timeline-clip';
import dynamic from 'next/dynamic';
const SharedCampaignEditor = dynamic(() => import('./ugc-v2-studio').then((m) => m.UgcV2Studio), {
  ssr: false,
});
const VideoAnimationStudio = dynamic(
  () => import('./animation-video-studio').then((m) => m.AnimationVideoStudio),
  { ssr: false },
);

const input = 'w-full min-w-0 rounded border border-border bg-panel2 p-2 text-sm';
const field = 'block min-w-0 space-y-1 text-xs text-muted';
type Saved = { builtin: CreativeTemplate[]; saved: { id: string; template: CreativeTemplate }[] };
type Asset = { id: string; name: string; url: string };
const clone = (a: AnimationConfig) => structuredClone(a);
const demo = () => clone(animationPresets[0]!.config);
const seconds = (f: number) => (f / 30).toFixed(2);
function Num({
  name,
  value,
  min,
  max,
  step = 1,
  change,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  change: (v: number) => void;
}) {
  return (
    <label className={field}>
      {name}
      <div className="flex items-center gap-2">
        <input
          aria-label={name}
          className="w-0 min-w-0 flex-1"
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => change(Number(e.target.value))}
        />
        <span className="w-10 shrink-0 text-right tabular-nums">{Number(value.toFixed(2))}</span>
      </div>
    </label>
  );
}
function Choice({
  name,
  value,
  options,
  change,
}: {
  name: string;
  value: string;
  options: readonly string[];
  change: (s: string) => void;
}) {
  return (
    <label className={field}>
      {name}
      <select aria-label={name} className={input} value={value} onChange={(e) => change(e.target.value)}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}
export function AnimationEditor({
  config,
  change,
  assets,
  bindings,
  setBinding,
  disabled = false,
  lockedAspect = false,
  fixedAspect,
  soundtrack,
}: {
  config: AnimationConfig;
  change: (a: AnimationConfig) => void;
  assets: Asset[];
  bindings: string[];
  setBinding: (i: number, id: string) => void;
  disabled?: boolean;
  lockedAspect?: boolean;
  fixedAspect?: AnimationConfig['aspect'];
  soundtrack?: { src: string; volume: number };
}) {
  const [selected, setSelected] = useState(config.layers[0]?.id ?? '');
  const [seek, setSeek] = useState(0);

  const player = useRef<PlayerRef>(null),
    stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null);
  const l = config.layers.find((l) => l.id === selected) ?? config.layers[0]!;
  const [w, h] = animationDimensions(config);
  const images = useMemo(
    () =>
      Object.fromEntries(bindings.map((id, i) => [String(i), assets.find((a) => a.id === id)?.url ?? ''])),
    [bindings, assets],
  );
  const patch = (p: Partial<AnimationConfig>) => change({ ...config, ...p });
  const layer = (p: Partial<AnimationLayer>) =>
    patch({ layers: config.layers.map((a) => (a.id === l.id ? { ...a, ...p } : a)) });
  const seekTo = (n: number) => {
    const f = Math.max(0, Math.min(config.durationFrames - 1, n));
    player.current?.pause();
    player.current?.seekTo(f);
    setSeek(f);
  };
  function resize(n: number) {
    const frames = Math.max(15, Math.min(1800, Math.round(n)));
    const ratio = frames / config.durationFrames;
    patch({
      durationFrames: frames,
      layers: config.layers.map((a) => {
        const startFrame = Math.min(frames - 1, Math.round(a.startFrame * ratio));
        const endFrame = Math.max(startFrame + 1, Math.min(frames, Math.round(a.endFrame * ratio)));
        const keys = a.keyframes.map((k) => ({
          ...k,
          frame: Math.min(endFrame - startFrame - 1, Math.round(k.frame * ratio)),
        }));
        return {
          ...a,
          startFrame,
          endFrame,
          keyframes: keys.filter((k, i) => i === 0 || k.frame > keys[i - 1]!.frame),
        };
      }),
    });
    seekTo(0);
  }
  function moveLayer(delta: number) {
    const a = [...config.layers],
      i = a.findIndex((x) => x.id === l.id),
      j = i + delta;
    if (j >= 0 && j < a.length) {
      [a[i], a[j]] = [a[j]!, a[i]!];
      patch({ layers: a });
    }
  }
  function begin(e: PointerEvent<HTMLButtonElement>) {
    if (disabled || e.button !== 0) return;
    player.current?.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: l.x, top: l.y };
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current,
      r = stage.current?.getBoundingClientRect();
    if (!d || d.pointer !== e.pointerId || !r?.width || !r.height) return;
    layer({
      x: Math.max(0, Math.min(100, d.left + ((e.clientX - d.x) * 100) / r.width)),
      y: Math.max(0, Math.min(100, d.top + ((e.clientY - d.y) * 100) / r.height)),
    });
  }
  function end(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer === e.pointerId) {
      drag.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }
  return (
    <div
      data-testid="animation-editor"
      className="grid w-full min-w-0 max-w-full gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))]"
    >
      <div className="min-w-0 space-y-3">
        <div
          ref={stage}
          className="relative mx-auto max-w-[520px] overflow-hidden rounded-xl bg-black"
          style={{ aspectRatio: w + '/' + h, width: 'min(100%, 520px, calc(65dvh * ' + w / h + '))' }}
        >
          <Player
            ref={player}
            component={AnimationPlayerScene}
            inputProps={{ config, images, soundtrack }}
            durationInFrames={config.durationFrames}
            compositionWidth={w}
            compositionHeight={h}
            fps={30}
            controls
            style={{ width: '100%', height: '100%' }}
          />
          {!disabled && (
            <button
              type="button"
              aria-label="Drag selected layer position"
              title="Drag layer position"
              className="absolute z-10 h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none cursor-move rounded-full border-2 border-white bg-accent text-white"
              style={{ left: l.x + '%', top: l.y + '%' }}
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onLostPointerCapture={end}
            >
              ✥
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => seekTo(l.startFrame)}>
            Seek layer
          </Button>
          <span className="text-xs text-muted">
            Drag the selected layer marker directly · {seconds(seek)}s
          </span>
        </div>
        <div className="space-y-2 rounded-xl border border-border p-3">
          <h3 className="text-sm font-semibold">Layer timeline · {seconds(config.durationFrames)}s</h3>
          <p className="text-xs text-muted">
            Drag clips or either edge. Select a layer to edit its properties. Timing is frame-accurate.
          </p>
          <div className="min-w-0 max-w-full overflow-x-auto">
            <div className="min-w-0 space-y-2 px-3">
              {config.layers.map((a) => (
                <div key={a.id} className={'rounded p-1 ' + (a.id === l.id ? 'ring-1 ring-accent' : '')}>
                  <button
                    type="button"
                    className="max-w-full break-all text-left text-xs font-medium"
                    onClick={() => {
                      setSelected(a.id);
                      seekTo(a.startFrame);
                    }}
                  >
                    {a.id} · {a.kind}
                  </button>
                  <TimelineClip
                    item={a}
                    name={a.text || a.id}
                    color="bg-accent text-white"
                    duration={config.durationFrames}
                    disabled={disabled}
                    seek={seekTo}
                    change={(r) =>
                      patch({
                        layers: config.layers.map((x) =>
                          x.id === a.id
                            ? {
                                ...x,
                                ...r,
                                keyframes: x.keyframes.filter((k) => k.frame < r.endFrame - r.startFrame),
                              }
                            : x,
                        ),
                      })
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
        {requiredAnimationSlots(config).map((i) => (
          <label key={i} className={field}>
            Image slot {i + 1}
            {config.background.kind === 'image' && config.background.slot === i ? ' · Background' : ''}
            {config.layers
              .filter((l) => l.kind === 'image' && l.slot === i)
              .map((l) => ' · ' + l.id)
              .join('')}
            <select
              className={input}
              value={bindings[i] ?? ''}
              onChange={(e) => setBinding(i, e.target.value)}
            >
              <option value="">Choose actual image</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <fieldset disabled={disabled} className="w-full min-w-0 max-w-full space-y-4">
        <label className={field}>
          Configuration name
          <input
            className={input}
            maxLength={100}
            value={config.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-2">
          <Choice
            name="Aspect ratio"
            value={config.aspect}
            options={fixedAspect ? [fixedAspect] : lockedAspect ? ['9:16'] : ['9:16', '16:9', '1:1']}
            change={(v) => patch({ aspect: v as AnimationConfig['aspect'] })}
          />
          <Num
            name="Duration (seconds)"
            value={config.durationFrames / 30}
            min={0.5}
            max={60}
            step={0.5}
            change={(v) => resize(v * 30)}
          />
        </div>
        <details className="rounded border border-border p-3">
          <summary className="font-semibold text-sm">Reusable preset search profile</summary>
          <p className="text-xs text-muted">
            Tag this design by its purpose and visual style, not by a previous brand or campaign.
          </p>
          <label className={field}>
            Intent
            <input
              className={input}
              value={config.profile?.intent ?? ''}
              maxLength={80}
              placeholder="benefits, hook, action…"
              onChange={(e) =>
                patch({
                  profile: {
                    intent: e.target.value,
                    category: config.profile?.category || 'Custom',
                    visualTags: config.profile?.visualTags ?? [],
                  },
                })
              }
            />
          </label>
          <label className={field}>
            Category
            <input
              className={input}
              value={config.profile?.category ?? ''}
              maxLength={80}
              onChange={(e) =>
                patch({
                  profile: {
                    intent: config.profile?.intent || 'custom',
                    category: e.target.value,
                    visualTags: config.profile?.visualTags ?? [],
                  },
                })
              }
            />
          </label>
          <label className={field}>
            Visual tags (comma separated)
            <input
              className={input}
              defaultValue={config.profile?.visualTags.join(', ') ?? ''}
              key={config.name}
              onBlur={(e) =>
                patch({
                  profile: {
                    intent: config.profile?.intent || 'custom',
                    category: config.profile?.category || 'Custom',
                    visualTags: e.target.value
                      .split(',')
                      .map((s) => s.trim().slice(0, 40))
                      .filter(Boolean)
                      .slice(0, 12),
                  },
                })
              }
            />
          </label>
          <Button size="sm" onClick={() => patch({ profile: undefined })}>
            Clear profile
          </Button>
        </details>
        <details open className="rounded border border-border p-3">
          <summary className="font-semibold text-sm">Background & camera</summary>
          <div className="mt-3 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-3">
            <Choice
              name="Background"
              value={config.background.kind}
              options={['transparent', 'solid', 'gradient', 'image']}
              change={(v) =>
                patch({
                  background: { ...config.background, kind: v as AnimationConfig['background']['kind'] },
                })
              }
            />
            {(['color', 'secondary'] as const).map((k) => (
              <label key={k} className={field}>
                {k}
                <input
                  type="color"
                  className="block h-9 w-full"
                  value={config.background[k]}
                  onChange={(e) => patch({ background: { ...config.background, [k]: e.target.value } })}
                />
              </label>
            ))}
            <Num
              name="Gradient angle"
              value={config.background.angle}
              min={0}
              max={360}
              change={(v) => patch({ background: { ...config.background, angle: v } })}
            />
            {config.background.kind === 'image' && (
              <Num
                name="Background image slot"
                value={config.background.slot + 1}
                min={1}
                max={6}
                change={(v) => patch({ background: { ...config.background, slot: v - 1 } })}
              />
            )}
            {(['zoom', 'panX', 'panY'] as const).map((k) => (
              <Num
                key={k}
                name={'Camera ' + k}
                value={config.camera[k]}
                min={k === 'zoom' ? 0 : -50}
                max={k === 'zoom' ? 100 : 50}
                change={(v) => patch({ camera: { ...config.camera, [k]: v } })}
              />
            ))}
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          {(['image', 'text', 'shape', 'particles', 'light', 'line', 'box3d'] as const).map((k) => (
            <Button
              key={k}
              size="sm"
              disabled={config.layers.length >= 24}
              onClick={() => {
                const a = makeAnimationLayer(crypto.randomUUID(), k, {
                  endFrame: config.durationFrames,
                  text: k === 'text' ? 'Your text' : '',
                });
                patch({ layers: [...config.layers, a] });
                setSelected(a.id);
              }}
            >
              + {k}
            </Button>
          ))}
        </div>
        <div className="rounded border border-border p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm">Selected layer: {l.kind}</strong>
            <Button size="sm" onClick={() => moveLayer(-1)}>
              Layer down
            </Button>
            <Button size="sm" onClick={() => moveLayer(1)}>
              Layer up
            </Button>
            <Button
              size="sm"
              disabled={config.layers.length === 1}
              onClick={() => patch({ layers: config.layers.filter((a) => a.id !== l.id) })}
            >
              Remove
            </Button>
          </div>
          {l.kind === 'text' && (
            <label className={field}>
              Text
              <textarea
                className={input}
                maxLength={300}
                value={l.text}
                onChange={(e) => layer({ text: e.target.value })}
              />
            </label>
          )}
          {l.kind === 'image' && (
            <div className="space-y-2 rounded border border-border p-2">
              <label className="flex gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={!!l.cutout}
                  onChange={(e) =>
                    layer({ cutout: e.target.checked ? { tolerance: 22, feather: 12 } : undefined })
                  }
                />{' '}
                Remove uniform background automatically
              </label>
              {l.cutout && (
                <>
                  <p className="text-xs text-muted">
                    Flat studio backgrounds only. Review the product edges; complex scenes need an original
                    transparent cutout.
                  </p>
                  <label className="flex gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={!!l.cutout.color}
                      onChange={(e) =>
                        layer({ cutout: { ...l.cutout!, color: e.target.checked ? '#FFFFFF' : undefined } })
                      }
                    />{' '}
                    Choose background color instead of automatic corner sampling
                  </label>
                  {l.cutout.color && (
                    <input
                      aria-label="Background color"
                      type="color"
                      value={l.cutout.color}
                      onChange={(e) => layer({ cutout: { ...l.cutout!, color: e.target.value } })}
                    />
                  )}
                  <Num
                    name="Cutout tolerance"
                    value={l.cutout.tolerance}
                    min={1}
                    max={120}
                    change={(v) => layer({ cutout: { ...l.cutout!, tolerance: v } })}
                  />
                  <Num
                    name="Edge feather"
                    value={l.cutout.feather}
                    min={0}
                    max={60}
                    change={(v) => layer({ cutout: { ...l.cutout!, feather: v } })}
                  />
                </>
              )}
            </div>
          )}
          {l.kind === 'box3d' && l.box3d && (
            <div className="space-y-2 rounded border border-border p-2">
              <p className="text-xs text-muted">
                3D box packaging requires six real, straight-on face images cropped to the face. Not suitable
                for curved bottles or inferred unseen sides.
              </p>
              {['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom'].map((name, i) => (
                <Num
                  key={name}
                  name={name + ' image slot'}
                  value={l.box3d!.faces[i]! + 1}
                  min={1}
                  max={6}
                  change={(v) => {
                    const faces = [...l.box3d!.faces] as typeof l.box3d.faces;
                    faces[i] = v - 1;
                    layer({ box3d: { ...l.box3d!, faces } });
                  }}
                />
              ))}
              {(
                [
                  ['depth', 5, 100, 1],
                  ['yaw', -360, 360, 1],
                  ['pitch', -80, 80, 1],
                  ['turns', -2, 2, 0.1],
                ] as const
              ).map(([k, min, max, step]) => (
                <Num
                  key={k}
                  name={'3D ' + k}
                  min={min}
                  max={max}
                  step={step}
                  value={l.box3d![k]}
                  change={(v) => layer({ box3d: { ...l.box3d!, [k]: v } })}
                />
              ))}
            </div>
          )}
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-3">
            {l.kind === 'image' && (
              <Num
                name="Image slot"
                value={l.slot + 1}
                min={1}
                max={6}
                change={(v) => layer({ slot: v - 1 })}
              />
            )}
            {(
              [
                ['x', 0, 100, 1],
                ['y', 0, 100, 1],
                ['width', 1, 200, 1],
                ['height', 1, 200, 1],
                ['scale', 0.1, 4, 0.05],
                ['rotation', -360, 360, 1],
                ['opacity', 0, 1, 0.01],
                ['radius', 0, 100, 1],
                ['shadow', 0, 100, 1],
                ['intensity', 0, 100, 1],
                ['speed', 0.1, 5, 0.1],
                ['fontSize', 12, 200, 1],
              ] as const
            ).map(([k, min, max, step]) => (
              <Num
                key={k}
                name={k}
                value={l[k]}
                min={min}
                max={max}
                step={step}
                change={(v) => layer({ [k]: v })}
              />
            ))}
            <label className={field}>
              Color
              <input
                type="color"
                className="block h-9 w-full"
                value={l.color}
                onChange={(e) => layer({ color: e.target.value })}
              />
            </label>
            <Choice
              name="Motion"
              value={l.motion}
              options={animationMotions}
              change={(v) => layer({ motion: v as AnimationLayer['motion'] })}
            />
            <Choice
              name="Exit"
              value={l.exit}
              options={['none', 'fade', 'slide', 'zoom']}
              change={(v) => layer({ exit: v as AnimationLayer['exit'] })}
            />
            <Choice
              name="Font"
              value={l.font}
              options={['Inter', 'Playfair Display', 'Montserrat', 'Anton']}
              change={(v) => layer({ font: v as AnimationLayer['font'] })}
            />
            <Choice
              name="Alignment"
              value={l.align}
              options={['left', 'center', 'right']}
              change={(v) => layer({ align: v as AnimationLayer['align'] })}
            />
          </div>
          <div className="space-y-2">
            <b className="text-xs">Position / scale / rotation / opacity keyframes</b>
            <Num
              name="Keyframe time (seconds)"
              value={seek / 30}
              min={0}
              max={(config.durationFrames - 1) / 30}
              step={1 / 30}
              change={(v) => seekTo(Math.round(v * 30))}
            />
            <Button
              size="sm"
              disabled={seek < l.startFrame || seek >= l.endFrame || l.keyframes.length >= 30}
              onClick={() => {
                const f = seek - l.startFrame;
                layer({
                  keyframes: [
                    ...l.keyframes.filter((k) => k.frame !== f),
                    { frame: f, x: l.x, y: l.y, scale: l.scale, rotation: l.rotation, opacity: l.opacity },
                  ].sort((a, b) => a.frame - b.frame),
                });
              }}
            >
              Capture current properties at playhead
            </Button>
            {l.keyframes.map((k) => (
              <div key={k.frame} className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    seekTo(l.startFrame + k.frame);
                    layer({ x: k.x, y: k.y, scale: k.scale, rotation: k.rotation, opacity: k.opacity });
                  }}
                >
                  {seconds(k.frame + l.startFrame)}s · x {k.x.toFixed(0)} y {k.y.toFixed(0)}
                </button>
                <Button
                  size="sm"
                  onClick={() => layer({ keyframes: l.keyframes.filter((a) => a.frame !== k.frame) })}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </div>
      </fieldset>
    </div>
  );
}

export function AnimationStudio() {
  const workspace = useWorkspace();
  return workspace.id ? (
    <WorkspaceAnimationStudio
      key={workspace.id}
      brandId={workspace.id}
      brandName={workspace.brand?.name ?? 'Creator'}
    />
  ) : (
    <p className="p-4 text-sm text-muted">Select a creator workspace.</p>
  );
}
function WorkspaceAnimationStudio({ brandId, brandName }: { brandId: string; brandName: string }) {
  const [config, setConfig] = useState<AnimationConfig>(demo);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [bindings, setBindings] = useState<string[]>([]);
  const [tab, setTab] = useState('Video Editor');
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.split('?')[1] ?? '').has('campaign')) setTab('UGC Projects');
  }, []);
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [playing, setPlaying] = useState('');
  const [json, setJson] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [research, setResearch] = useState('');
  const [matchedBrief, setMatchedBrief] = useState<AnimationResearchBrief | null>(null);
  const [candidateId, setCandidateId] = useState('');
  const [acceptBillable, setAcceptBillable] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = '/comfy/ugc/templates/' + brandId;
  const library = useApi<Saved>(path);
  const jobsPath = '/comfy/animations/' + brandId + '/jobs';
  const [projectId, setProjectId] = useState('');
  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('project');
    if (p && /^[0-9a-f-]{36}$/i.test(p)) setProjectId(p);
  }, []);
  const target = useApi<{ id: string; title: string; brandId: string }>(
    projectId ? '/projects/' + projectId : null,
  );
  const usage = useApi<
    {
      id: string;
      name: string;
      completedClips: number;
      completedExports: number;
      failedRenders: number;
      renderedSeconds: number;
      lastUsed: string;
    }[]
  >(tab === 'Usage' ? '/comfy/animations/' + brandId + '/usage' : null);

  type RenderJob = {
    id: string;
    name: string;
    status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | 'STOPPED';
    detail: string;
    aspect: string;
    createdAt: string;
    byteSize?: number;
  };
  const jobs = useApi<RenderJob[]>(jobsPath, {
    refreshInterval: (data) =>
      data?.some((j: RenderJob) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 3000 : 0,
  });
  const [soundtrack, setSoundtrack] = useState('');
  const [volume, setVolume] = useState(0.75);
  const [rights, setRights] = useState(false);
  const [pickAudio, setPickAudio] = useState(false);
  async function render() {
    try {
      setBusy(true);
      setError('');
      const data = animationConfigSchema.parse(config);
      if (!rights) throw Error('Confirm that you have rights to all images, music and claims.');
      if (projectId && target.data?.brandId !== brandId)
        throw Error('Select the creator owning this production project or clear the project link.');
      if (requiredAnimationSlots(data).some((i) => !bindings[i]))
        throw Error('Assign every required original image slot.');
      await post(jobsPath, {
        config: data,
        ...(projectId ? { projectId } : {}),
        bindings: Array.from({ length: bindings.length }, (_, i) => bindings[i] || null),
        ...(soundtrack ? { soundtrack: { fileId: soundtrack, volume } } : {}),
        rightsConfirmed: true,
      });
      await jobs.mutate();
      setTab('Render History');
      setMessage('Animation render queued.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const saved = (library.data?.saved ?? []).filter((s) => s.template.animationConfig);
  const catalog = animationCatalog(saved.map((s) => ({ id: s.id, config: s.template.animationConfig! })));
  const ranked = matchedBrief ? rankAnimations(matchedBrief, catalog) : [];
  const animationPath = '/comfy/animations/' + brandId;
  function downloadJson(data: unknown, name: string) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportCatalog() {
    try {
      downloadJson(await api(animationPath + '/catalog'), 'kemokem_animation_catalog.json');
    } catch (e) {
      setError(String(e));
    }
  }
  function chooseCandidate(p: AnimationCandidate) {
    select({
      ...clone(p.config),
      ...(p.intent ? { profile: { intent: p.intent, category: p.category, visualTags: p.visualTags } } : {}),
    });
  }
  async function generateDraft() {
    try {
      const brief = animationResearchBriefSchema.parse(JSON.parse(research));
      if (!acceptBillable) throw Error('Confirm AI use first.');
      setBusy(true);
      setError('');
      const result = await post<{ config: AnimationConfig; attempts: number }>(animationPath + '/design', {
        brief,
        ...(candidateId ? { candidateId } : {}),
        acceptBillable: true,
      });
      select(animationConfigSchema.parse(result.config));
      setMessage(
        'Validated editable AI draft. Review product assets and copy before saving or rendering. Attempts: ' +
          result.attempts,
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const bind = (i: number, id: string) =>
    setBindings((old) => {
      const next = Array.from({ length: Math.max(old.length, i + 1) }, (_, j) => old[j] ?? '');
      next[i] = id;
      return next;
    });
  const select = (a: AnimationConfig) => {
    setConfig(clone(a));
    setTab('Editor');
    setError('');
  };
  async function save() {
    try {
      setBusy(true);
      const data = animationConfigSchema.parse(config);
      const name = 'Animation · ' + data.name;
      if (name.length > 80) throw Error('Use a configuration name of at most 68 characters.');
      const result = await put<Saved>(path, {
        name,
        style: { ...builtinCreativeTemplates[0]!.style, captions: 'none' },
        tracks: [],
        animationConfig: data,
      });
      await library.mutate(result, false);
      setMessage('Configuration saved in this creator workspace.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function download() {
    try {
      const data = animationConfigSchema.parse(config);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'animation-configuration.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(String(e));
    }
  }
  function match() {
    try {
      const b = animationResearchBriefSchema.parse(JSON.parse(research));
      setMatchedBrief(b);
      setCandidateId('');
      setError('');
      const results = rankAnimations(b, catalog);
      setMessage(
        results.length && results[0]!.decision !== 'create'
          ? 'Review ranked matches against the independent research. Scores are heuristic fit, not conversion predictions.'
          : 'No suitable match. Create a new draft or import one from your director kit.',
      );
    } catch (e) {
      setError(String(e));
    }
  }
  const choices = (
    matchedBrief ? ranked.filter((r) => r.decision !== 'create').map((r) => r.candidate) : catalog
  ).filter(
    (p) =>
      (category === 'All' || category === p.category) &&
      (p.name + ' ' + p.description).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="space-y-4 p-4">
      <div>
        <h2 className="text-xl font-semibold">Animation Studio</h2>
        <p className="text-sm text-muted">
          One shared engine · 25 editable configurations · Research first, preset selection second.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          'Video Editor',
          'UGC Projects',
          'Explore',
          'Editor',
          'My Configurations',
          'Render History',
          'Usage',
        ].map((t) => (
          <Button key={t} size="sm" onClick={() => setTab(t)} disabled={tab === t}>
            {t}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad whitespace-pre-wrap">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-muted">
          {message}
        </p>
      )}
      {projectId && (
        <div className="rounded border border-border p-3 text-sm">
          Production project: {target.data?.title ?? 'Loading project…'}{' '}
          {target.data && target.data.brandId !== brandId && (
            <span className="text-bad"> · Switch to the project’s creator before rendering.</span>
          )}{' '}
          <Button size="sm" onClick={() => setProjectId('')}>
            Clear link
          </Button>{' '}
          <a className="text-accent" href={'/production/' + projectId}>
            Back to project
          </a>
        </div>
      )}
      <div hidden={tab !== 'Video Editor'}>
        <VideoAnimationStudio
          brandId={brandId}
          projectId={projectId || undefined}
          active={tab === 'Video Editor'}
          saved={saved.map((s) => s.template)}
          onRender={() => {
            void jobs.mutate();
            setTab('Render History');
          }}
        />
      </div>
      {tab === 'UGC Projects' && (
        <SharedCampaignEditor brandId={brandId} brandName={brandName} animationView />
      )}
      {tab === 'Usage' && (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Verified completed exports and standalone failures. This is production usage, not CTR, ROAS or ad
            conversion performance.
          </p>
          {usage.error && <p className="text-bad">{usage.error.message}</p>}
          {!usage.data && <p>Loading usage…</p>}
          {usage.data?.length === 0 && <p>No rendered animations yet.</p>}
          {usage.data?.map((r) => (
            <div key={r.id} className="rounded border border-border p-3">
              <b>{r.name}</b>
              <p className="text-xs text-muted">
                {r.completedClips} completed clips · {r.completedExports} exports ·{' '}
                {r.renderedSeconds.toFixed(1)} rendered seconds · {r.failedRenders} failed standalone renders
              </p>
            </div>
          ))}
        </div>
      )}
      {tab === 'Explore' && (
        <>
          <details className="rounded-xl border border-border p-3">
            <summary>Independent campaign research matching</summary>
            <p className="text-xs text-muted mt-2">
              Supply the research brief from the OpenArt director after independent product research. Matching
              searches built-in and saved configurations. Supported built-in intents:{' '}
              {Array.from(new Set(animationPresets.map((p) => p.intent))).join(', ')}.
            </p>
            <textarea
              className={input + ' mt-2 font-mono'}
              rows={4}
              placeholder={JSON.stringify(
                {
                  intent: 'benefits',
                  availableSlots: 1,
                  category: 'Education',
                  visualTags: ['technical', 'clean'],
                  durationFrames: 150,
                  aspect: '9:16',
                  researchSummary: 'Independent product research',
                  creativeDirection: 'Explain verified features with calm movement',
                  approvedText: ['Verified feature'],
                  sources: [],
                },
                null,
                2,
              )}
              value={research}
              onChange={(e) => setResearch(e.target.value)}
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={match}>
                Find matching configurations
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setMatchedBrief(null);
                  setCandidateId('');
                  setMessage('');
                }}
              >
                Clear match
              </Button>
              <Button size="sm" onClick={() => void exportCatalog()}>
                Download current catalog JSON
              </Button>
            </div>
            {matchedBrief && (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-muted">
                  Ranking: 30% objective, 25% visual direction, 20% assets/effects, 15% palette, 10% timing
                  (only supplied criteria are scored). Missing assets/effects disqualify a candidate.
                </p>
                {ranked.slice(0, 8).map((r) => (
                  <div key={r.candidate.id} className="rounded border border-border p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <b>
                        {r.candidate.name} · {r.candidate.source}
                      </b>
                      <span>
                        {r.score}/100 · {r.decision}
                      </span>
                    </div>
                    <p className="text-muted">
                      {r.criteria.map((c) => c.name + ' ' + Math.round(c.fit * 100) + '%').join(' · ')}
                    </p>
                    <div className="flex gap-2 mt-1">
                      <Button size="sm" onClick={() => chooseCandidate(r.candidate)}>
                        Customize manually
                      </Button>
                      <Button size="sm" onClick={() => setCandidateId(r.candidate.id)}>
                        Use as AI starting point
                      </Button>
                    </div>
                  </div>
                ))}
                <label className={field}>
                  AI draft starting point
                  <select
                    className={input}
                    value={candidateId}
                    onChange={(e) => setCandidateId(e.target.value)}
                  >
                    <option value="">New configuration from scratch</option>
                    {ranked.map((r) => (
                      <option key={r.candidate.id} value={r.candidate.id}>
                        {r.candidate.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={acceptBillable}
                    onChange={(e) => setAcceptBillable(e.target.checked)}
                  />{' '}
                  Send this research brief and approved copy to the configured Gemini provider; up to two
                  billable attempts.
                </label>
                <Button size="sm" disabled={busy || !acceptBillable} onClick={() => void generateDraft()}>
                  {busy
                    ? 'Generating…'
                    : candidateId
                      ? 'Adapt selected configuration with AI'
                      : 'Generate new configuration with AI'}
                </Button>
                <p className="text-xs text-muted">
                  Gemini must be enabled in AI settings. No web research is performed by this button. Without
                  a provider, import your director-kit JSON instead.
                </p>
              </div>
            )}
          </details>
          <div className="flex gap-2">
            <input
              className={input}
              placeholder="Search animation configurations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className={input + ' max-w-44'}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {Array.from(new Set(['All', ...catalog.map((p) => p.category)])).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {choices.map((p) => (
              <article
                key={p.id}
                className="min-w-0 overflow-hidden rounded-xl border border-border p-3 space-y-2"
              >
                <div
                  className="relative overflow-hidden rounded-lg"
                  style={{
                    background:
                      'linear-gradient(145deg,' +
                      p.config.background.color +
                      ',' +
                      p.config.background.secondary +
                      ')',
                    aspectRatio: '9/12',
                  }}
                >
                  {playing === p.id ? (
                    <Player
                      component={AnimationPlayerScene}
                      inputProps={{
                        config: p.config,
                        images: Object.fromEntries(
                          bindings.map((id, i) => [String(i), assets.find((a) => a.id === id)?.url ?? '']),
                        ),
                      }}
                      compositionWidth={animationDimensions(p.config)[0]}
                      compositionHeight={animationDimensions(p.config)[1]}
                      fps={30}
                      durationInFrames={p.config.durationFrames}
                      controls
                      autoPlay
                      loop
                      style={{ width: '100%', height: '100%' }}
                    />
                  ) : (
                    <button
                      className="absolute inset-0 flex flex-col items-center justify-center text-white"
                      onClick={() => setPlaying(p.id)}
                    >
                      <span className="text-4xl">▶</span>
                      <span className="font-semibold">{p.config.name}</span>
                      <span className="text-xs">Play live preview</span>
                    </button>
                  )}
                </div>
                <h3 className="font-semibold">{p.config.name}</h3>
                <p className="text-xs text-muted">
                  {p.category} · {requiredAnimationSlots(p.config).length} image slots ·{' '}
                  {seconds(p.config.durationFrames)}s
                </p>
                <p className="text-xs">{p.description}</p>
                <Button size="sm" onClick={() => chooseCandidate(p)}>
                  Customize
                </Button>
              </article>
            ))}
          </div>
          {!choices.length && <p className="text-sm text-muted">No matching configurations.</p>}
        </>
      )}
      {tab === 'Editor' && (
        <>
          <div className="space-y-2 rounded-xl border border-border p-3">
            <h3 className="text-sm font-semibold">Standalone MP4 export</h3>
            <p className="text-xs text-muted">
              Render via the configured Kemokem video processing worker. Transparent backgrounds are exported
              over black in MP4. Audio is optional.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => setPickAudio(!pickAudio)}>
                {soundtrack ? 'Change soundtrack' : 'Choose soundtrack'}
              </Button>
              {soundtrack && (
                <>
                  <audio
                    controls
                    preload="none"
                    src={'/api/v1/files/' + encodeURIComponent(soundtrack) + '/stream'}
                  />
                  <Button size="sm" onClick={() => setSoundtrack('')}>
                    Remove audio
                  </Button>
                </>
              )}
            </div>
            {pickAudio && (
              <ProfileLibraryPicker
                kind="AUDIO"
                selectedIds={soundtrack ? [soundtrack] : []}
                disabled={busy}
                onAdded={(id) => {
                  setSoundtrack(id);
                  setPickAudio(false);
                }}
              />
            )}
            {soundtrack && (
              <Num name="Soundtrack volume" value={volume} min={0} max={1} step={0.05} change={setVolume} />
            )}
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I
              confirm usage rights and that all product statements are factual and verified.
            </label>
            <Button size="sm" disabled={busy || !rights} onClick={() => void render()}>
              Render MP4
            </Button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              Save configuration
            </Button>
            <Button
              size="sm"
              onClick={() => setConfig({ ...clone(config), name: config.name.slice(0, 90) + ' copy' })}
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              onClick={() =>
                setConfig({
                  ...demo(),
                  name: 'New animation',
                  layers: [makeAnimationLayer('image', 'image')],
                })
              }
            >
              New configuration
            </Button>
            <Button size="sm" onClick={download}>
              Export JSON
            </Button>
          </div>
          <details className="rounded-xl border border-border p-3">
            <summary>Import JSON</summary>
            <textarea
              className={input + ' mt-2 font-mono'}
              maxLength={200000}
              rows={6}
              value={json}
              onChange={(e) => setJson(e.target.value)}
            />
            <Button
              size="sm"
              onClick={() => {
                try {
                  select(animationConfigSchema.parse(JSON.parse(json)));
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              Validate and import
            </Button>
          </details>
          <details className="rounded-xl border border-border p-3">
            <summary>Choose original product photos from Library</summary>
            <ProfileLibraryPicker
              kind="IMAGE"
              disabled={assets.length >= 24}
              selectedIds={assets.map((a) => a.id)}
              onAdded={(id) => {
                setAssets((a) => [
                  ...a,
                  {
                    id,
                    name: 'Library image ' + (a.length + 1),
                    url: '/api/v1/files/' + encodeURIComponent(id) + '/stream',
                  },
                ]);
                setBindings((a) => (a.length < 6 ? [...a, id] : a));
              }}
            />
          </details>
          <AnimationEditor
            config={config}
            change={setConfig}
            assets={assets}
            bindings={bindings}
            setBinding={bind}
            soundtrack={
              soundtrack
                ? { src: '/api/v1/files/' + encodeURIComponent(soundtrack) + '/stream', volume }
                : undefined
            }
          />
          <p className="text-xs text-muted">
            To use this configuration in a campaign, save it here, then open the campaign Final edit → Add
            Animation. Bind approved campaign assets there. Image slots are not persisted in reusable presets.
          </p>
        </>
      )}
      {tab === 'Render History' && (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Standalone rendered animations are also indexed in the processing Library when the configured
            Windows worker finishes.
          </p>
          {jobs.error && (
            <p role="alert" className="text-sm text-bad">
              {jobs.error.message}
            </p>
          )}
          {!jobs.data && <p className="text-sm text-muted">Loading render jobs…</p>}
          {jobs.data?.length === 0 && <p className="text-sm text-muted">No renders yet.</p>}
          {jobs.data?.map((j) => (
            <article key={j.id} className="rounded-xl border border-border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <strong>{j.name}</strong>
                <span className="text-xs">{j.status}</span>
              </div>
              <p className="text-xs text-muted">
                {j.aspect} · {new Date(j.createdAt).toLocaleString()} · {j.detail}
              </p>
              {j.status === 'READY' && (
                <div className="flex flex-wrap gap-2">
                  <a
                    className="rounded border border-border p-2 text-xs"
                    href={'/api/v1/comfy/animations/exports/' + j.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Play MP4
                  </a>
                  <a
                    className="rounded border border-border p-2 text-xs"
                    href={'/api/v1/comfy/animations/exports/' + j.id + '?download=1'}
                  >
                    Download MP4
                  </a>
                </div>
              )}
              {(j.status === 'QUEUED' || j.status === 'RUNNING') && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      setBusy(true);
                      await post(jobsPath + '/' + j.id + '/stop', {});
                      await jobs.mutate();
                    } catch (e) {
                      setError(String(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Cancel
                </Button>
              )}
            </article>
          ))}
        </div>
      )}
      {tab === 'My Configurations' && (
        <div className="space-y-2">
          {saved.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 rounded border border-border p-3">
              <span className="flex-1 font-medium">{s.template.animationConfig!.name}</span>
              <Button size="sm" onClick={() => select(s.template.animationConfig!)}>
                Open
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  select({
                    ...clone(s.template.animationConfig!),
                    name: s.template.animationConfig!.name.slice(0, 90) + ' copy',
                  })
                }
              >
                Duplicate
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm('Delete this reusable configuration?')) return;
                  try {
                    setBusy(true);
                    await library.mutate(await del<Saved>(path + '/' + s.id), false);
                  } catch (e) {
                    setError(String(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Delete
              </Button>
            </div>
          ))}
          {!saved.length && <p className="text-sm text-muted">No saved configurations yet.</p>}
        </div>
      )}
    </section>
  );
}
