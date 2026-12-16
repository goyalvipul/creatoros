'use client';
import { useState, useRef, useEffect } from 'react';
import type { PlayerRef } from '@remotion/player';
import { UgcAnimationTrack } from './ugc-animation-track';
import { requiredAnimationSlots } from '@creatoros/domain/animation';
import { DeferredUgcPreview } from './ugc-preview';
import { Button, Card, CardTitle, Notice } from '@/components/ui';
import { useApi, put, del } from '@/lib/api';
import {
  applyCreativeTemplate,
  builtinCreativeTemplates,
  creativeCompositionSchema,
  creativeTemplateSchema,
  newCreativeComposition,
  type CreativeComposition,
  type CreativeOverlay,
  type CreativeTemplate,
  type CreativeWord,
} from '@creatoros/domain/ugc-creative';
import { remapAnimationPlan, type Campaign } from './ugc-v2-model';
import type { SmartExport } from './ugc-smart-editor';
type Templates = { builtin: CreativeTemplate[]; saved: { id: string; template: CreativeTemplate }[] };
const source = (id: string) => '/api/v1/comfy/ugc/exports/' + encodeURIComponent(id);
const control = 'w-full rounded border border-border bg-panel2 p-2 text-xs';
const time = (n: number) => (n / 30).toFixed(2) + 's';
const label = (value: string) => value[0]?.toUpperCase() + value.slice(1);
export function CreativeEditor({
  campaign: c,
  brandId,
  exports,
  disabled,
  onSave,
  onRender,
}: {
  campaign: Campaign;
  brandId: string;
  exports: SmartExport[];
  disabled: boolean;
  onSave: (spec: CreativeComposition) => void;
  onRender: (spec: CreativeComposition) => void;
}) {
  const [draft, setDraft] = useState<CreativeComposition | null>(null);
  const [guides, setGuides] = useState(true);
  const [error, setError] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [wordPage, setWordPage] = useState(0);
  const [templateJson, setTemplateJson] = useState('');
  const [compareId, setCompareId] = useState('');
  const mainPreview = useRef<PlayerRef>(null);
  const path = '/comfy/ugc/templates/' + brandId;
  const library = useApi<Templates>(path);
  const ready = exports.filter(
    (e) => e.campaignId === c.id && e.editKind !== 'creative' && e.report?.durationSec,
  );
  const finished = exports.filter((e) => e.campaignId === c.id && e.editKind === 'creative');
  const initial = ready[0];
  const spec =
    draft ??
    c.creative ??
    (initial ? newCreativeComposition(initial.id, Math.round(initial.report!.durationSec * 30)) : null);
  const photos = c.assets.filter((a) => a.approved && a.fileId);
  const photoUrls = Object.fromEntries(
    photos.map((a) => [
      a.id,
      '/api/v1/comfy/ugc/workspaces/' +
        encodeURIComponent(brandId) +
        '/creative-photo/' +
        encodeURIComponent(c.id) +
        '/' +
        encodeURIComponent(a.id),
    ]),
  );
  function set(p: Partial<CreativeComposition>) {
    if (spec) setDraft({ ...spec, ...p });
  }
  function track(id: string, patch: Partial<CreativeOverlay>) {
    if (spec)
      set({ tracks: spec.tracks.map((t) => (t.id === id ? ({ ...t, ...patch } as CreativeOverlay) : t)) });
  }
  function word(i: number, p: Partial<CreativeWord>) {
    if (spec) set({ words: spec.words.map((w, j) => (j === i ? { ...w, ...p } : w)) });
  }
  function add(kind: CreativeOverlay['kind']) {
    if (!spec || spec.tracks.length >= 24) return;
    const end = kind === 'cta' || kind === 'endcard';
    const base = {
      id: crypto.randomUUID(),
      startFrame: end ? Math.max(0, spec.durationFrames - 90) : 0,
      endFrame: end ? spec.durationFrames : Math.min(90, spec.durationFrames),
      x: 45,
      y: kind === 'cta' ? 63 : 42,
      width: 74,
      animation: 'fade' as const,
    };
    let t: CreativeOverlay;
    if (kind === 'photo') {
      if (!photos.length) {
        setError('Approve a product photo in Assets first.');
        return;
      }
      t = { ...base, kind, assetId: photos[0]!.id, animation: 'zoom' };
    } else if (kind === 'endcard') t = { ...base, kind, text: 'Discover more', subtitle: c.product };
    else if (kind === 'chart')
      t = {
        ...base,
        kind,
        text: 'Product statistics',
        bars: [
          { label: 'Metric A', value: 0 },
          { label: 'Metric B', value: 0 },
        ],
      };
    else t = { ...base, kind, text: kind === 'cta' ? 'Discover ' + c.product : 'Your message' };
    set({ tracks: [...spec.tracks, t] });
  }
  function moveTrack(id: string, delta: number) {
    if (!spec) return;
    const next = [...spec.tracks],
      i = next.findIndex((t) => t.id === id),
      j = i + delta;
    if (i < 0 || j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    set({ tracks: next });
  }
  function importTemplate() {
    if (!spec) return;
    try {
      if (templateJson.length > 100000) throw Error('Template JSON exceeds size limit.');
      const t = creativeTemplateSchema.parse(JSON.parse(templateJson));
      if (t.animationConfig) throw Error('Import animation configurations in Animation Studio.');
      if (t.tracks.some((t) => t.kind === 'photo'))
        throw Error('Add campaign photos after importing a reusable template.');
      const next = creativeCompositionSchema.parse(applyCreativeTemplate(spec, t));
      setDraft(next);
      setTemplateName(t.name);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid template');
    }
  }
  function exportTemplate() {
    if (!spec) return;
    setTemplateJson(
      JSON.stringify(
        {
          name: templateName.trim() || 'Custom template',
          style: spec.style,
          durationFrames: spec.durationFrames,
          tracks: spec.tracks.filter((t) => t.kind !== 'photo'),
        },
        null,
        2,
      ),
    );
  }
  function selectSource(id: string) {
    const e = ready.find((e) => e.id === id);
    if (e?.report)
      setDraft(
        c.creative?.sourceExportId === id
          ? structuredClone(c.creative)
          : c.creativeDrafts?.[id]
            ? structuredClone(c.creativeDrafts[id]!)
            : newCreativeComposition(id, Math.round(e.report.durationSec * 30)),
      );
    setWordPage(0);
  }
  function submit(render: boolean, transcribe = false, beats = false) {
    if (!spec) return;
    const parsed = creativeCompositionSchema.safeParse({
      ...spec,
      autoTranscribe: transcribe,
      autoBeats: beats,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid composition');
      return;
    }
    if (!ready.some((e) => e.id === parsed.data.sourceExportId)) {
      setError('Choose a current source export.');
      return;
    }
    if (
      parsed.data.tracks.some((t) => t.kind === 'photo' && !photoUrls[t.assetId]) ||
      (parsed.data.animations ?? []).some((a) =>
        requiredAnimationSlots(a.config).some((i) => !photoUrls[a.assets[i] ?? '']),
      )
    ) {
      setError('A product photo is missing or not approved.');
      return;
    }
    setError('');
    setDraft(null);
    if (render) onRender(parsed.data);
    else onSave(parsed.data);
  }
  async function saveTemplate() {
    if (!spec) return;
    const name = templateName.trim();
    if (!name) {
      setError('Enter a template name.');
      return;
    }
    try {
      const result = await put<Templates>(path, {
        name,
        style: spec.style,
        durationFrames: spec.durationFrames,
        tracks: spec.tracks.filter((t) => t.kind !== 'photo'),
      });
      await library.mutate(result, false);
      setTemplateName('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function applyTemplateSelection(value: string) {
    setTemplateId(value);
    if (!spec) return;
    const t = value.startsWith('builtin:')
      ? builtinCreativeTemplates[Number(value.slice(8))]
      : library.data?.saved.find((t) => t.id === value)?.template;
    if (t && !t.animationConfig) setDraft(applyCreativeTemplate(spec, t));
  }
  async function removeTemplate() {
    if (!templateId || templateId.startsWith('builtin:')) return;
    try {
      await library.mutate(await del<Templates>(path + '/' + templateId), false);
      setTemplateId('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Card className="space-y-3">
      <CardTitle>Creative post-production · Remotion</CardTitle>
      <p className="text-xs text-muted">
        Build a separate creative export from a completed base MP4. Rendering never reruns H3. Word timestamps
        and overlays are tied to this source, not the pre-cut timeline. Selecting another source starts a new
        composition.
      </p>
      {!spec ? (
        <Notice tone="info">Analyze or apply Smart Edit to create a source MP4 first.</Notice>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="space-y-2">
              <label className="block text-xs">
                Source export
                <select
                  className={control}
                  value={spec.sourceExportId}
                  onChange={(e) => selectSource(e.target.value)}
                >
                  <option value="">Choose source</option>
                  {ready.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.editKind === 'optimized' ? 'Smart optimized' : 'Original'} ·{' '}
                      {new Date(e.createdAt).toLocaleString()} · {e.report?.durationSec.toFixed(2)}s
                    </option>
                  ))}
                </select>
              </label>
              <div className="mx-auto max-w-[280px] overflow-hidden rounded-lg bg-black">
                {ready.some((e) => e.id === spec.sourceExportId) && (
                  <DeferredUgcPreview
                    key={spec.sourceExportId}
                    spec={spec}
                    photos={photoUrls}
                    guides={guides}
                    playerRef={mainPreview}
                  />
                )}
              </div>
              <label className="flex gap-2 text-xs">
                <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} />{' '}
                Social safe-zone guides (preview only)
              </label>
              <p className="text-xs text-muted">
                Same composition, frame coordinates and bundled fonts as final render. Safe zones are guides,
                not burned into exports.
              </p>
            </div>
            <fieldset disabled={disabled} className="min-w-0 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs">
                  Template
                  <select
                    className={control}
                    value={templateId}
                    onChange={(e) => applyTemplateSelection(e.target.value)}
                  >
                    <option value="">Choose template</option>
                    {builtinCreativeTemplates.map((t, i) => (
                      <option key={i} value={'builtin:' + i}>
                        {t.name}
                      </option>
                    ))}
                    {library.data?.saved
                      .filter((t) => !t.template.animationConfig && !t.template.name.startsWith('Caption · '))
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.template.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="text-xs">
                  Brand font
                  <select
                    className={control}
                    value={spec.style.font}
                    onChange={(e) =>
                      set({
                        style: {
                          ...spec.style,
                          font: e.target.value as CreativeComposition['style']['font'],
                        },
                      })
                    }
                  >
                    <option>Inter</option>
                    <option>Montserrat</option>
                  </select>
                </label>
                {(['primary', 'accent', 'text'] as const).map((k) => (
                  <label key={k} className="text-xs">
                    {label(k)} color
                    <input
                      className={control}
                      type="color"
                      value={spec.style[k]}
                      onChange={(e) => set({ style: { ...spec.style, [k]: e.target.value } })}
                    />
                  </label>
                ))}
                <label className="text-xs">
                  Caption style
                  <select
                    className={control}
                    value={spec.style.captions}
                    onChange={(e) =>
                      set({
                        style: {
                          ...spec.style,
                          captions: e.target.value as CreativeComposition['style']['captions'],
                        },
                      })
                    }
                  >
                    {['none', 'classic', 'karaoke', 'bold', 'minimal'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  Caption vertical position (%)
                  <input
                    className={control}
                    type="number"
                    min={20}
                    max={90}
                    value={spec.style.captionY}
                    onChange={(e) => set({ style: { ...spec.style, captionY: Number(e.target.value) } })}
                  />
                </label>
                <label className="text-xs">
                  Caption size (px)
                  <input
                    className={control}
                    type="number"
                    min={28}
                    max={88}
                    value={spec.style.captionSize}
                    onChange={(e) => set({ style: { ...spec.style, captionSize: Number(e.target.value) } })}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  aria-label="Template name"
                  className={control + ' max-w-[240px]'}
                  value={templateName}
                  maxLength={80}
                  placeholder="New reusable template"
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <Button size="sm" onClick={() => void saveTemplate()}>
                  Save template
                </Button>
                <Button
                  size="sm"
                  disabled={!templateId || templateId.startsWith('builtin:')}
                  onClick={() => void removeTemplate()}
                >
                  Delete saved template
                </Button>
              </div>
              <details className="rounded border border-border p-2">
                <summary className="cursor-pointer text-sm">Portable custom template JSON</summary>
                <textarea
                  aria-label="Template JSON"
                  className={control + ' mt-2 font-mono'}
                  rows={7}
                  maxLength={100000}
                  value={templateJson}
                  onChange={(e) => setTemplateJson(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button size="sm" onClick={exportTemplate}>
                    Export current template
                  </Button>
                  <Button size="sm" onClick={importTemplate}>
                    Validate and import
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Only validated data is accepted; no executable JavaScript or remote URLs.
                </p>
              </details>
              <p className="text-xs text-muted">
                Templates save colors, fonts, captions and reusable tracks per creator. Campaign-specific
                photo IDs are intentionally excluded.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => add('text')}>
                  + Text
                </Button>
                <Button size="sm" onClick={() => add('photo')}>
                  + Product photo
                </Button>
                <Button size="sm" onClick={() => add('cta')}>
                  + CTA
                </Button>
                <Button size="sm" onClick={() => add('endcard')}>
                  + Auto end card
                </Button>
                <Button size="sm" onClick={() => add('chart')}>
                  + Animated chart
                </Button>
              </div>
              {!!c.animationPlan?.length && (
                <div className="rounded border border-border p-3 space-y-2">
                  <b className="text-xs">Campaign research animation plan · {c.animationPlan.length} clips</b>
                  <p className="text-xs text-muted">
                    Apply to the original or its Smart Edit export using the recorded cut map. Verify all
                    assigned assets and claims before rendering.
                  </p>
                  <Button
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      const source = ready.find((e) => e.id === spec.sourceExportId);
                      if (
                        spec.sourceGaps?.length ||
                        !source?.report ||
                        (source.editKind === 'optimized' && !source.report.cuts)
                      ) {
                        setError('Choose a matching original or Smart Edit export with a cut receipt.');
                        return;
                      }
                      let plan;
                      try {
                        plan = remapAnimationPlan(
                          c,
                          source.editKind === 'optimized' ? source.report.cuts : undefined,
                        );
                        const expected =
                          source.editKind === 'optimized'
                            ? source.report.cuts!.reduce((n, x) => n + x.endFrame - x.startFrame, 0)
                            : Math.round(c.duration * 30);
                        if (spec.durationFrames !== expected || plan.some((a) => a.endFrame > expected))
                          throw Error('Source timing differs from the campaign.');
                      } catch (e) {
                        setError(String(e));
                        return;
                      }
                      if (
                        plan.some((a) =>
                          requiredAnimationSlots(a.config).some((i) => !photoUrls[a.assets[i] ?? '']),
                        )
                      ) {
                        setError('Approve the planned product assets first.');
                        return;
                      }
                      if (
                        spec.animations?.length &&
                        !window.confirm('Replace existing animation clips with this research plan?')
                      )
                        return;
                      set({ animations: structuredClone(plan) });
                      setError('');
                    }}
                  >
                    Apply researched animation plan
                  </Button>
                </div>
              )}
              <UgcAnimationTrack
                spec={spec}
                assets={photos.map((a) => ({ id: a.id, name: a.path, url: photoUrls[a.id]! }))}
                saved={(library.data?.saved ?? []).map((t) => t.template)}
                disabled={disabled}
                seek={(n) => {
                  mainPreview.current?.pause();
                  mainPreview.current?.seekTo(n);
                }}
                frame={() => mainPreview.current?.getCurrentFrame() ?? 0}
                change={set}
              />
              <div className="space-y-2" aria-label="Visual overlay tracks">
                {spec.tracks.map((t) => (
                  <div key={t.id} className="space-y-2 rounded border border-border p-2">
                    <div className="flex items-center justify-between">
                      <b className="text-xs">
                        {label(t.kind)} · {time(t.startFrame)}–{time(t.endFrame)}
                      </b>
                      <Button
                        size="sm"
                        onClick={() => moveTrack(t.id, -1)}
                        disabled={spec.tracks[0]?.id === t.id}
                      >
                        Layer down
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => moveTrack(t.id, 1)}
                        disabled={spec.tracks.at(-1)?.id === t.id}
                      >
                        Layer up
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => set({ tracks: spec.tracks.filter((x) => x.id !== t.id) })}
                      >
                        Remove
                      </Button>
                    </div>
                    <div className="relative h-3 overflow-hidden rounded bg-panel2">
                      <div
                        className="absolute h-full rounded bg-accent"
                        style={{
                          left: (100 * t.startFrame) / spec.durationFrames + '%',
                          width: (100 * (t.endFrame - t.startFrame)) / spec.durationFrames + '%',
                        }}
                      />
                    </div>
                    {t.kind === 'photo' ? (
                      <select
                        aria-label="Product photo"
                        className={control}
                        value={t.assetId}
                        onChange={(e) => track(t.id, { assetId: e.target.value })}
                      >
                        {photos.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.path}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={control}
                        aria-label="Overlay text"
                        value={t.text}
                        onChange={(e) => track(t.id, { text: e.target.value })}
                      />
                    )}
                    {t.kind === 'endcard' && (
                      <input
                        aria-label="End card product or brand"
                        className={control}
                        value={t.subtitle}
                        onChange={(e) => track(t.id, { subtitle: e.target.value })}
                      />
                    )}
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {(['startFrame', 'endFrame', 'x', 'y', 'width'] as const).map((k) => (
                        <label key={k} className="text-xs">
                          {k}
                          <input
                            className={control}
                            type="number"
                            min={0}
                            max={k.endsWith('Frame') ? spec.durationFrames : 100}
                            value={t[k]}
                            onChange={(e) => track(t.id, { [k]: Number(e.target.value) })}
                          />
                        </label>
                      ))}
                      <label className="text-xs">
                        Animation
                        <select
                          className={control}
                          value={t.animation}
                          onChange={(e) =>
                            track(t.id, { animation: e.target.value as CreativeOverlay['animation'] })
                          }
                        >
                          {['none', 'fade', 'slide', 'zoom', 'beat'].map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {t.kind === 'chart' && (
                      <div className="space-y-1">
                        {t.bars.map((b, i) => (
                          <div key={i} className="flex gap-2">
                            <input
                              aria-label="Chart label"
                              className={control}
                              value={b.label}
                              onChange={(e) =>
                                track(t.id, {
                                  bars: t.bars.map((v, j) => (j === i ? { ...v, label: e.target.value } : v)),
                                })
                              }
                            />
                            <input
                              aria-label="Chart value"
                              type="number"
                              min={0}
                              className={control}
                              value={b.value}
                              onChange={(e) =>
                                track(t.id, {
                                  bars: t.bars.map((v, j) =>
                                    j === i ? { ...v, value: Number(e.target.value) } : v,
                                  ),
                                })
                              }
                            />
                            <Button
                              size="sm"
                              disabled={t.bars.length <= 1}
                              onClick={() => track(t.id, { bars: t.bars.filter((_, j) => j !== i) })}
                            >
                              −
                            </Button>
                          </div>
                        ))}
                        <Button
                          size="sm"
                          disabled={t.bars.length >= 8}
                          onClick={() => track(t.id, { bars: [...t.bars, { label: 'Metric', value: 0 }] })}
                        >
                          + Bar
                        </Button>
                        <p className="text-xs text-muted">
                          Enter verified figures. No statistics are generated automatically.
                        </p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <details className="rounded border border-border p-2">
                <summary className="cursor-pointer text-sm">
                  Word-level captions ({spec.words.length})
                </summary>
                <div className="space-y-1 pt-2">
                  {spec.words.slice(wordPage * 30, wordPage * 30 + 30).map((w, i) => {
                    const j = wordPage * 30 + i;
                    return (
                      <div key={j} className="grid grid-cols-[2fr_1fr_1fr_auto] gap-1">
                        <input
                          className={control}
                          aria-label="Word"
                          value={w.text}
                          onChange={(e) => word(j, { text: e.target.value })}
                        />
                        <input
                          className={control}
                          aria-label="Start frame"
                          type="number"
                          value={w.startFrame}
                          onChange={(e) => word(j, { startFrame: Number(e.target.value) })}
                        />
                        <input
                          className={control}
                          aria-label="End frame"
                          type="number"
                          value={w.endFrame}
                          onChange={(e) => word(j, { endFrame: Number(e.target.value) })}
                        />
                        <Button
                          size="sm"
                          onClick={() => set({ words: spec.words.filter((_, k) => k !== j) })}
                        >
                          −
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" disabled={wordPage === 0} onClick={() => setWordPage((p) => p - 1)}>
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    disabled={(wordPage + 1) * 30 >= spec.words.length}
                    onClick={() => setWordPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                  <Button
                    size="sm"
                    disabled={
                      spec.words.length >= 2000 || (spec.words.at(-1)?.endFrame ?? 0) >= spec.durationFrames
                    }
                    onClick={() => {
                      const at = spec.words.at(-1)?.endFrame ?? 0;
                      set({
                        words: [
                          ...spec.words,
                          { text: 'Word', startFrame: at, endFrame: Math.min(at + 15, spec.durationFrames) },
                        ],
                      });
                      setWordPage(Math.floor(spec.words.length / 30));
                    }}
                  >
                    + Word
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Times are 30 fps frame indices. Whisper generates words from actual source audio; review
                  spelling and timing before publishing.
                </p>
              </details>
              <details className="rounded border border-border p-2">
                <summary className="cursor-pointer text-sm">Beat markers ({spec.beats.length})</summary>
                <p className="text-xs text-muted">
                  Track tempo and beat phase from the finished soundtrack, then refine the frame markers. Beat
                  animation pulses on those markers.
                </p>
                <input
                  aria-label="Beat frames"
                  className={control}
                  value={spec.beats.join(',')}
                  onChange={(e) =>
                    set({
                      beats: e.target.value
                        .split(',')
                        .filter((x) => x.trim())
                        .map(Number),
                    })
                  }
                />
              </details>
              {error && <Notice tone="warn">{error}</Notice>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => submit(false)}>Save composition</Button>
                <Button onClick={() => submit(true, true, false)}>Transcribe &amp; render</Button>
                <Button onClick={() => submit(true, false, true)}>Detect beats &amp; render</Button>
                <Button variant="primary" onClick={() => submit(true)}>
                  Render composition
                </Button>
              </div>
              <p className="text-xs text-muted">
                Automatic transcription requires a local Whisper model on the selected worker. The selected
                worker encoder applies to both assembly and creative rendering.
              </p>
            </fieldset>
          </div>
          {finished.some(
            (e) => e.composition && ready.some((r) => r.id === e.composition?.sourceExportId),
          ) && (
            <div className="space-y-2 rounded border border-border p-3">
              <b className="text-sm">Preview / final frame comparison</b>
              <select
                aria-label="Compare creative export"
                className={control}
                value={compareId}
                onChange={(e) => setCompareId(e.target.value)}
              >
                <option value="">Select completed creative export</option>
                {finished
                  .filter((e) => e.composition && ready.some((r) => r.id === e.composition?.sourceExportId))
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {new Date(e.createdAt).toLocaleString()}
                    </option>
                  ))}
              </select>
              {finished.find((e) => e.id === compareId)?.composition && (
                <FrameCompare
                  key={compareId}
                  item={finished.find((e) => e.id === compareId)!}
                  photos={photoUrls}
                />
              )}
            </div>
          )}
          {finished.length > 0 && (
            <div className="space-y-2">
              <b className="text-sm">Creative exports</b>
              {finished.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <span>
                    {new Date(e.createdAt).toLocaleString()} · {(e.byteSize / 1048576).toFixed(1)} MB
                  </span>
                  <a className="text-accent" href={source(e.id)} target="_blank" rel="noreferrer">
                    Play
                  </a>
                  <a className="text-accent" href={source(e.id)} download>
                    Download MP4
                  </a>
                  {e.composition && (
                    <Button size="sm" disabled={disabled} onClick={() => setDraft(e.composition!)}>
                      Restore composition
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function FrameCompare({ item, photos }: { item: SmartExport; photos: Record<string, string> }) {
  const spec = item.composition!;
  const preview = useRef<PlayerRef>(null),
    video = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState(0),
    [ready, setReady] = useState(false);
  useEffect(() => {
    preview.current?.pause();
    preview.current?.seekTo(frame);
    const v = video.current;
    if (v && v.readyState >= 1) {
      v.pause();
      v.currentTime = frame / 30;
    }
  }, [frame, ready]);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <p className="text-xs text-muted">Saved composition preview</p>
          <DeferredUgcPreview
            spec={spec}
            photos={photos}
            guides={false}
            controls={false}
            playerRef={preview}
            seek={{ frame, serial: frame }}
            forceOriginal
            muted
          />
        </div>
        <div>
          <p className="text-xs text-muted">Encoded MP4</p>
          <video
            ref={video}
            src={source(item.id)}
            muted
            playsInline
            preload="metadata"
            onLoadedMetadata={() => setReady(true)}
            className="w-full aspect-[9/16] object-contain bg-black"
          />
        </div>
      </div>
      <label className="block text-xs">
        Frame {frame} · {time(frame)}
        <input
          aria-label="Comparison frame"
          type="range"
          min={0}
          max={spec.durationFrames - 1}
          value={frame}
          className="w-full"
          onChange={(e) => setFrame(Number(e.target.value))}
        />
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={frame === 0} onClick={() => setFrame((f) => Math.max(0, f - 1))}>
          Previous frame
        </Button>
        <Button
          size="sm"
          disabled={frame >= spec.durationFrames - 1}
          onClick={() => setFrame((f) => Math.min(spec.durationFrames - 1, f + 1))}
        >
          Next frame
        </Button>
      </div>
      <p className="text-xs text-muted">
        Inspect the same frame in both versions. Browser video seeking and compression may introduce small
        differences. This is a review tool, not an automatic parity certification.
      </p>
    </div>
  );
}
