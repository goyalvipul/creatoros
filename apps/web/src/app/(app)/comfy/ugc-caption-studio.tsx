'use client';
import { useRef, useState, useEffect, type PointerEvent } from 'react';
import type { PlayerRef } from '@remotion/player';
import { DeferredUgcPreview, SamplePreview, useUgcPreviewPolicy } from './ugc-preview';
import { CaptionTimeline } from './ugc-caption-timeline';
import { Button, Card, Notice } from '@/components/ui';
import { StatusPill } from './ugc-storyboard-ui';
import styles from './ugc-post.module.css';
import { Captions, Film, FileText, Download } from 'lucide-react';
import { post, put, useApi } from '@/lib/api';
import {
  captionFonts,
  defaultCaptionDepth,
  type CaptionSpeakerStyle,
  type CaptionDepth,
  type CaptionDepthMode,
  captionPresets,
  captionPhrases,
  defaultCaptionDesign,
  importCaptionSrt,
  exportCaptionSrt,
  type CaptionDesign,
  type CaptionTranslation,
  captionFontUploadSchema,
  wordAnimations,
  captionIcons,
  isCaptionFiller,
  applyCaptionVocabulary,
  captionTranslationCues,
  importTranslationSrt,
  exportTranslationSrt,
} from '@creatoros/domain/ugc-captions';
import {
  newCreativeComposition,
  creativeCompositionSchema,
  type CreativeComposition,
  type CreativeTemplate,
  type CreativeWord,
} from '@creatoros/domain/ugc-creative';
import type { Campaign } from './ugc-v2-model';
import type { SmartExport } from './ugc-smart-editor';

type Templates = { builtin: CreativeTemplate[]; saved: { id: string; template: CreativeTemplate }[] };
const url = (id: string) => '/api/v1/comfy/ugc/exports/' + encodeURIComponent(id);
const field = 'w-full min-w-0 rounded-md border border-border bg-panel2 px-2 py-1.5 text-sm';
const label = 'block space-y-1 text-xs text-muted';
const defaultName = 'Caption · Creator default';
const stamp = (f: number) => (f / 30).toFixed(2) + 's';
const hasEdits = (s?: CreativeComposition | null) =>
  !!(s?.words.some((w) => !w.hidden) || s?.textOverlays?.length || s?.audioTracks?.length);
const captioned = (e: SmartExport) =>
  !!e.composition &&
  ((e.composition.words.length > 0 && e.composition.style.captions !== 'none') ||
    !!e.composition.textOverlays?.length ||
    !!e.composition.audioTracks?.length);
const withDesign = (s: CreativeComposition, d: CaptionDesign): CreativeComposition => ({
  ...s,
  style: { ...s.style, captions: 'karaoke', captionDesign: d },
  tracks: [],
  autoTranscribe: false,
  autoBeats: false,
});
function makeDraft(e: SmartExport, d: CaptionDesign) {
  return withDesign(newCreativeComposition(e.id, Math.round(e.report!.durationSec * 30)), d);
}
function Range({
  name,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className={label}>
      <span className="flex justify-between gap-1">
        <span>{name}</span>
        <b className="text-fg tabular-nums">{value}</b>
      </span>
      <input
        className="w-full accent-accent"
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function Color({ name, value, onChange }: { name: string; value: string; onChange: (s: string) => void }) {
  return (
    <label className={label}>
      {name}
      <div className="flex items-center gap-1 rounded-md border border-border p-1">
        <input
          aria-label={name}
          type="color"
          className="h-8 w-10 cursor-pointer border-0 bg-transparent"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="font-mono text-xs">{value}</span>
      </div>
    </label>
  );
}
export function CaptionStudio({
  campaign: c,
  brandId,
  exports,
  disabled,
  onSave,
  onRun,
  onStop,
  running,
  progress,
  onOpenFinalEdit,
  processingStatus,
}: {
  campaign: Campaign;
  brandId: string;
  exports: SmartExport[];
  disabled: boolean;
  onSave: (spec: CreativeComposition) => void;
  onRun: (
    spec: CreativeComposition,
    mode: 'caption-transcribe' | 'caption-render' | 'caption-depth-preview',
    download?: boolean,
  ) => void;
  onStop: () => void;
  running: boolean;
  progress?: string;
  onOpenFinalEdit: () => void;
  processingStatus?: string;
}) {
  const [selected, setSelected] = useState(c.captionSourceId ?? '');
  const [draft, setDraft] = useState<CreativeComposition | null>(null);
  const [tab, setTab] = useState<'styles' | 'type' | 'words' | 'language' | 'advanced' | 'timeline'>(
    'styles',
  );
  const [sample, setSample] = useState('');
  const policy = useUgcPreviewPolicy();
  const [pinned, setPinned] = useState(true);

  const [seek, setSeek] = useState<{ frame: number; serial: number }>();
  useEffect(() => {
    if (!policy.visible || tab !== 'styles') setSample('');
  }, [policy.visible, tab]);
  const [guides, setGuides] = useState(true);
  const dragState = useRef<{
    pointer: number;
    id?: string;
    clientX: number;
    clientY: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [wordPage, setWordPage] = useState(0);
  const [language, setLanguage] = useState<CaptionTranslation['language']>('en');
  const [heard, setHeard] = useState('');
  const [preferred, setPreferred] = useState('');
  const [translating, setTranslating] = useState(false);
  const [fontLoading, setFontLoading] = useState(false);
  const translationFile = useRef<HTMLInputElement>(null);
  const fontFile = useRef<HTMLInputElement>(null);
  const player = useRef<PlayerRef>(null),
    stage = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null);
  const path = '/comfy/ugc/templates/' + brandId;
  const library = useApi<Templates>(path);
  const saved =
    library.data?.saved.filter(
      (t) => t.template.style.captionDesign && t.template.name.startsWith('Caption · '),
    ) ?? [];
  const creatorDefault =
    saved.find((t) => t.template.name === defaultName)?.template.style.captionDesign ?? defaultCaptionDesign;
  const available = exports.filter((e) => e.campaignId === c.id && e.report?.durationSec && !captioned(e));
  const results = exports.filter(
    (e) => e.campaignId === c.id && e.composition?.style.captionDesign && captioned(e),
  );
  const source =
    available.find((e) => e.id === selected) ??
    available.find((e) => e.id === c.captionSourceId) ??
    available.find(
      (e) =>
        e.editKind === 'creative' &&
        e.composition?.sourceExportId === c.creative?.sourceExportId &&
        e.composition?.animations?.length,
    ) ??
    available.find((e) => e.editKind === 'optimized') ??
    available[0];
  const spec = source
    ? draft?.sourceExportId === source.id
      ? draft
      : (c.captionDrafts?.[source.id] ?? makeDraft(source, creatorDefault))
    : null;
  const design = spec?.style.captionDesign ?? creatorDefault;
  const groups = spec ? captionPhrases(spec.words, design.maxWords) : [];
  const depth = spec?.captionDepth ?? defaultCaptionDepth;
  const depthMode = depth.mode ?? 'person';
  const [maskOnly, setMaskOnly] = useState(false);
  const mattePath =
    spec && depth.enabled ? '/comfy/ugc/exports/' + spec.sourceExportId + '/depth/' + depthMode : null;
  const matte = useApi<{ ready: boolean; revision?: string }>(mattePath ? mattePath + '/status' : null, {
    refreshInterval: running ? 3000 : 0,
    keepPreviousData: false,
  });
  const matteSrc =
    mattePath && matte.data?.ready
      ? '/api/v1' + mattePath + '?v=' + encodeURIComponent(matte.data.revision ?? '')
      : undefined;
  useEffect(() => {
    if (!running && mattePath) void matte.mutate();
  }, [running, mattePath, matte.mutate]);
  const speakerIds = [
    ...new Set([
      ...(spec?.words.flatMap((w) => (w.speaker === undefined ? [] : [w.speaker])) ?? []),
      ...(spec?.captionSpeakerStyles?.map((p) => p.speaker) ?? []),
    ]),
  ].sort((a, b) => a - b);
  const unknownWords = spec?.words.filter((w) => !w.hidden && w.speaker === undefined).length ?? 0;
  const fillerCount = spec?.words.filter((w) => isCaptionFiller(w.text) && !w.hidden).length ?? 0;
  const activeTranslation = spec?.captionTranslation;
  const blocked = disabled || translating || fontLoading;
  function previewCaption(frame?: number, explicit = false) {
    const instance = player.current;
    if (!spec || (!instance && !explicit)) return;
    const first = spec.words.find((w) => !w.hidden);
    if (!first && frame === undefined) return;
    if (!explicit && instance?.isPlaying()) return;
    const current = instance?.getCurrentFrame() ?? -1;
    const active = spec.words.some((w) => !w.hidden && current >= w.startFrame && current < w.endFrame);
    if (frame === undefined && active && !explicit) return;
    const next = Math.max(
      0,
      Math.min(
        spec.durationFrames - 1,
        frame ??
          (active
            ? current
            : first
              ? first.startFrame + Math.min(2, Math.max(0, first.endFrame - first.startFrame - 1))
              : 0),
      ),
    );
    instance?.pause();
    setSeek((old) => ({ frame: next, serial: (old?.serial ?? 0) + 1 }));
  }
  function update(p: Partial<CreativeComposition>) {
    if (disabled) return;
    if (spec) {
      const changed =
        p.words &&
        JSON.stringify(p.words.map((w) => [w.text, w.startFrame, w.endFrame, !!w.hidden])) !==
          JSON.stringify(spec.words.map((w) => [w.text, w.startFrame, w.endFrame, !!w.hidden]));
      setDraft({ ...spec, ...p, ...(changed ? { captionTranslation: undefined } : {}) });
      setMessage('Unsaved changes');
    }
  }
  function style(p: Partial<CaptionDesign>, seekCaption = true) {
    if (disabled) return;
    if (spec) {
      setDraft(withDesign(spec, { ...design, ...p }));
      if (seekCaption) previewCaption();
      setMessage('Unsaved changes');
    }
  }
  function setPreset(d: CaptionDesign) {
    if (disabled) return;
    if (spec) {
      setDraft(
        withDesign(spec, { ...d, language: design.language, vocabulary: d.vocabulary ?? design.vocabulary }),
      );
      previewCaption();
      setMessage('Unsaved changes');
    }
  }
  function validated() {
    if (!spec) return null;
    const parsed = creativeCompositionSchema.safeParse(withDesign(spec, design));
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid caption draft.');
      return null;
    }
    setError('');
    return parsed.data;
  }
  function save() {
    const s = validated();
    if (s) {
      onSave(s);
      setDraft(null);
      setMessage('Draft submitted for saving');
    }
  }
  function selectSource(id: string) {
    if (draft) {
      const s = validated();
      if (!s) return;
      onSave(s);
    }
    setSelected(id);
    setSeek(undefined);
    setDraft(null);
    setWordPage(0);
    setMessage('');
    setError('');
  }
  function run(mode: 'caption-transcribe' | 'caption-render' | 'caption-depth-preview', download = false) {
    const checked = validated();
    if (!checked) return;
    const s = { ...checked, captionAnalyzeSpeakers: false };
    if (mode === 'caption-render' && !hasEdits(s)) {
      setError('Add captions, text or audio first.');
      return;
    }
    if (
      mode === 'caption-transcribe' &&
      s.words.length &&
      !window.confirm('Replace the saved word timings with a new transcription?')
    )
      return;
    setDraft(null);
    setMessage('');
    onRun(s, mode, download);
  }
  function detectSpeakers() {
    const s = validated();
    if (!s?.words.length) return;
    if (
      !window.confirm(
        'Analyze the existing soundtrack locally and replace speaker labels only? Your transcript, word timings, translations and audio remain unchanged. Requires the optional local diarization runtime.',
      )
    )
      return;
    setDraft(null);
    setMessage('');
    onRun({ ...s, captionAnalyzeSpeakers: true, autoTranscribe: false }, 'caption-transcribe');
  }
  function speakerStyle(speaker: number, patch: Partial<CaptionSpeakerStyle>) {
    if (!spec) return;
    const old = spec.captionSpeakerStyles?.find((p) => p.speaker === speaker);
    const profile = { speaker, name: 'Speaker ' + (speaker + 1), ...old, ...patch };
    update({
      captionSpeakerStyles: [
        ...(spec.captionSpeakerStyles ?? []).filter((p) => p.speaker !== speaker),
        profile,
      ].sort((a, b) => a.speaker - b.speaker),
    });
  }
  function changeDepth(p: Partial<CaptionDepth>) {
    update({ captionDepth: { ...depth, ...p } });
  }
  function word(i: number, p: Partial<CreativeWord>) {
    if (spec) update({ words: spec.words.map((w, j) => (j === i ? { ...w, ...p } : w)) });
  }
  function beginDrag(e: PointerEvent<HTMLDivElement>) {
    if (blocked || !spec || e.button !== 0 || !stage.current) return;
    if (
      e.target instanceof Element &&
      e.target.closest('button,input,select,a,[role="slider"],[role="button"]')
    )
      return;
    const frame = stage.current.querySelector('[data-preview-frame]');
    if (!frame) return;
    const hit = Array.from(
      frame.querySelectorAll<HTMLElement>('[data-caption-drag-region],[data-timed-text-id]'),
    )
      .reverse()
      .find((el) => {
        const r = el.getBoundingClientRect();
        return (
          getComputedStyle(el).visibility !== 'hidden' &&
          r.width > 0 &&
          r.height > 0 &&
          e.clientX >= r.left &&
          e.clientX <= r.right &&
          e.clientY >= r.top &&
          e.clientY <= r.bottom
        );
      });
    if (!hit) return;
    const id = hit.dataset.timedTextId;
    const target = id ? spec.textOverlays?.find((t) => t.id === id) : design;
    const bounds = frame.getBoundingClientRect();
    if (!target || !bounds.width || !bounds.height) return;
    e.preventDefault();
    e.stopPropagation();
    player.current?.pause();
    dragState.current = {
      pointer: e.pointerId,
      id,
      clientX: e.clientX,
      clientY: e.clientY,
      x: target.x,
      y: target.y,
      width: bounds.width,
      height: bounds.height,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.cursor = 'grabbing';
  }
  function moveDrag(e: PointerEvent<HTMLDivElement>) {
    const d = dragState.current;
    if (!d || d.pointer !== e.pointerId || !spec) return;
    e.preventDefault();
    const clamp = (v: number) => Math.round(Math.max(10, Math.min(90, v)));
    const x = clamp(d.x + ((e.clientX - d.clientX) * 100) / d.width);
    const y = clamp(d.y + ((e.clientY - d.clientY) * 100) / d.height);
    if (d.id)
      update({ textOverlays: (spec.textOverlays ?? []).map((t) => (t.id === d.id ? { ...t, x, y } : t)) });
    else style({ x, y }, false);
  }
  function endDrag(e: PointerEvent<HTMLDivElement>) {
    if (dragState.current?.pointer !== e.pointerId) return;
    dragState.current = null;
    e.currentTarget.style.cursor = '';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  async function savePreset(asDefault: boolean) {
    if (!spec) return;
    const s = validated();
    if (!s) return;
    const title = asDefault ? defaultName : 'Caption · ' + name.trim();
    if (!asDefault && !name.trim()) {
      setError('Enter a preset name.');
      return;
    }
    if (!asDefault && title === defaultName) {
      setError('Use the creator-default button instead.');
      return;
    }
    try {
      const data = await put<Templates>(path, { name: title, style: s.style, tracks: [] });
      await library.mutate(data, false);
      setName('');
      setMessage(asDefault ? 'Creator default saved.' : 'Caption preset saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function importSrt(f: File | undefined) {
    if (!spec || !f) return;
    try {
      if (f.size > 500000) throw Error('SRT exceeds size limit.');
      const words = importCaptionSrt(await f.text(), spec.durationFrames);
      if (spec.words.length && !window.confirm('Replace current captions with imported SRT cues?')) return;
      update({ words });
      setWordPage(0);
      setError('');
      setMessage('Imported SRT; word timings within each cue are estimated. Save your draft.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (file.current) file.current.value = '';
    }
  }
  function downloadSrt() {
    const s = validated();
    if (!s || !s.words.length) return;
    const blob = new Blob([exportCaptionSrt(s.words, design.maxWords)], {
      type: 'application/x-subrip;charset=utf-8',
    });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'captions-' + s.sourceExportId.slice(0, 8) + '.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  function addVocabulary() {
    if (!heard.trim() || !preferred.trim()) return;
    const v = (design.vocabulary ?? []).filter(
      (x) => x.heard.toLocaleLowerCase() !== heard.trim().toLocaleLowerCase(),
    );
    if (v.length >= 60) {
      setError('Vocabulary limit is 60 entries.');
      return;
    }
    style({ vocabulary: [...v, { heard: heard.trim(), preferred: preferred.trim() }] });
    setHeard('');
    setPreferred('');
  }
  async function translate() {
    if (!spec || blocked) return;
    const cues = captionTranslationCues(spec.words, design.maxWords);
    if (!cues.length) {
      setError('Generate captions first.');
      return;
    }
    if (
      !window.confirm(
        'Send only the current caption text to your configured Gemini provider? This can incur API charges and counts toward your AI metadata allowance. No video or audio is sent.',
      )
    )
      return;
    setTranslating(true);
    setError('');
    try {
      const data = await post<{ texts: string[] }>('/comfy/ugc/captions/translate', {
        language,
        phrases: cues.map((c) => c.text),
        acceptBillable: true,
      });
      if (data.texts.length !== cues.length) throw Error('Translation count mismatch.');
      update({
        captionTranslation: {
          language,
          mode: 'bilingual',
          cues: cues.map((c, i) => ({ ...c, text: data.texts[i]! })),
        },
      });
      setMessage('Translation ready. Review each cue and save your draft.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTranslating(false);
    }
  }
  async function importTranslation(f: File | undefined) {
    if (!f || !spec || blocked) return;
    try {
      if (f.size > 500000) throw Error('SRT exceeds size limit.');
      const cues = importTranslationSrt(await f.text(), spec.durationFrames);
      update({ captionTranslation: { language, mode: 'bilingual', cues } });
      setMessage('Translation imported. Review timing and save.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (translationFile.current) translationFile.current.value = '';
    }
  }
  function downloadTranslation() {
    if (!activeTranslation?.cues.length) return;
    const href = URL.createObjectURL(
      new Blob([exportTranslationSrt(activeTranslation.cues)], {
        type: 'application/x-subrip;charset=utf-8',
      }),
    );
    const a = document.createElement('a');
    a.href = href;
    a.download = 'captions-' + activeTranslation.language + '.srt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  async function uploadFont(f: File | undefined) {
    if (!f || !spec || blocked) return;
    setFontLoading(true);
    setError('');
    try {
      if (f.size > 262144) throw Error('Choose a licensed font up to 256 KiB. WOFF2 is recommended.');
      if (
        !window.confirm(
          'Confirm you have the rights to embed this font in exported commercial videos and save it in your private workspace.',
        )
      )
        return;
      const format = f.name.split('.').at(-1)?.toLowerCase();
      const bytes = new Uint8Array(await f.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const font = captionFontUploadSchema.parse({
        name: f.name.slice(0, 80),
        format,
        data: btoa(binary),
        use: 'both',
      });
      await new FontFace('KemokemUploadValidation', bytes.buffer).load();
      style({ customFont: font });
      setMessage('Licensed font loaded; save draft or preset to reuse.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFontLoading(false);
      if (fontFile.current) fontFile.current.value = '';
    }
  }
  const gallery = (
    <div
      role="group"
      aria-label="Caption template gallery"
      data-ugc-surface="paper"
      className="min-w-0 space-y-3 rounded-xl border border-border p-3"
    >
      <div className="flex justify-between items-center">
        <div>
          <h3 className="font-semibold">Animated caption styles</h3>
          <p className="text-xs text-muted">Select to apply instantly. Play a sample only when needed.</p>
        </div>
        <span className="text-xs text-muted">{captionPresets.length} presets</span>
      </div>
      <div className={styles.gallery}>
        {captionPresets.map((p) => {
          const play = policy.visible && sample === p.id;
          return (
            <div
              key={p.id}
              className={
                'min-w-0 rounded-xl overflow-hidden border ' +
                (design.preset === p.id ? 'border-accent ring-1 ring-accent' : 'border-border')
              }
            >
              <button
                type="button"
                className="block w-full text-left"
                aria-pressed={design.preset === p.id}
                onClick={() => setPreset(p.design)}
              >
                <div className="pointer-events-none aspect-video overflow-hidden bg-[#25232b]">
                  {play ? (
                    <SamplePreview design={p.design} />
                  ) : (
                    <img
                      src={'/caption-previews/' + p.id + '.webp'}
                      alt={p.name + ' caption example'}
                      width={360}
                      height={270}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
                <div className="p-2">
                  <b className="block text-xs">{p.name}</b>
                  <span className="block text-[10px] leading-tight text-muted">{p.description}</span>
                </div>
              </button>
              <button
                type="button"
                aria-label={(play ? 'Stop ' : 'Animate ') + p.name}
                className="w-full border-t border-border py-1.5 text-xs text-muted hover:text-fg"
                onClick={() => {
                  player.current?.pause();
                  setSample(play ? '' : p.id);
                }}
              >
                {play ? 'Stop sample' : 'Play sample'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <Card
      className={styles.shell + ' min-w-0 space-y-4'}
      data-testid="ugc-captions"
      data-ugc-surface="subtle"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h2 className="mt-1 text-xl font-bold">Caption Studio</h2>
          <p className="mt-1 text-sm text-muted">
            Transcribe once. Style, preview and export without regenerating footage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {running ? <Button onClick={onStop}>Stop processing</Button> : null}
          <Button disabled={blocked || !spec} onClick={save}>
            Save draft
          </Button>
          <Button
            variant="primary"
            disabled={blocked || !hasEdits(spec)}
            onClick={() => run('caption-render')}
          >
            Render captioned video
          </Button>
          <Button disabled={blocked || !hasEdits(spec)} onClick={() => run('caption-render', true)}>
            <Download size={14} aria-hidden="true" /> Render &amp; Download
          </Button>
        </div>
      </div>
      {running && <Notice tone="info">{progress || 'Caption processing in progress…'}</Notice>}
      {!running && processingStatus === 'FAILED' && (
        <Notice tone="bad">
          Caption processing failed. {progress} Your existing footage and saved draft remain available. Retry
          the failed operation.
        </Notice>
      )}
      {!running && processingStatus === 'STOPPED' && (
        <Notice tone="warn">
          Caption processing stopped. You can resume by requesting the operation again.
        </Notice>
      )}
      {!spec || !source ? (
        <div
          className="rounded-xl border border-border bg-panel2 p-6 space-y-3"
          aria-label="Caption source missing"
        >
          <Film size={26} className="text-muted" aria-hidden="true" />
          <h3 className="font-semibold">Create a source video first</h3>
          <p className="text-sm text-muted">
            Assemble an original or Smart Edit export in Final Edit. Captions are applied to an uncaptioned
            source, without regenerating footage.
          </p>
          <Button variant="primary" onClick={onOpenFinalEdit}>
            Open Final Edit
          </Button>
        </div>
      ) : (
        <>
          <div className={styles.metrics} aria-label="Caption workflow status">
            <div>
              <p className="text-xs text-muted">Source video</p>
              <StatusPill status={{ label: 'Selected', tone: 'success' }} />
              <p className="mt-1 font-mono text-xs">{stamp(spec.durationFrames)} · 30 fps</p>
            </div>
            <div>
              <p className="text-xs text-muted">Transcript</p>
              <StatusPill
                status={{
                  label: spec.words.length ? spec.words.length + ' timed words' : 'Not transcribed',
                  tone: spec.words.length ? 'success' : 'warning',
                }}
              />
              <p className="mt-1 text-xs text-muted">{groups.length} phrases</p>
            </div>
            <div>
              <p className="text-xs text-muted">Caption exports</p>
              <b className="font-mono text-sm">{results.length}</b>
              <p className="mt-1 break-words text-xs text-muted">{message || 'Source-specific draft'}</p>
            </div>
          </div>
          {error && <Notice tone="warn">{error}</Notice>}
          <div className={styles.sourceBar + ' rounded-xl border p-3'} data-ugc-surface="rail">
            <label className={label + ' min-w-0'}>
              Source video
              <select
                className={field}
                disabled={blocked}
                value={source.id}
                onChange={(e) => selectSource(e.target.value)}
              >
                {available.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.editKind === 'optimized'
                      ? 'Smart optimized'
                      : e.editKind === 'creative'
                        ? 'Creative export'
                        : 'Original'}{' '}
                    · {new Date(e.createdAt).toLocaleString()} · {e.report?.durationSec.toFixed(2)}s
                  </option>
                ))}
              </select>
            </label>
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <label className={label}>
                Speech language
                <select
                  className={field}
                  disabled={blocked}
                  value={design.language}
                  onChange={(e) => style({ language: e.target.value as CaptionDesign['language'] })}
                >
                  <option value="auto">Auto detect</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                  <option value="pa">Punjabi</option>
                </select>
              </label>
              <Button variant="primary" disabled={blocked} onClick={() => run('caption-transcribe')}>
                {spec.words.length ? 'Regenerate captions' : 'Generate captions'}
              </Button>
            </div>
          </div>
          <div className={styles.captionGrid}>
            <section
              aria-label="Live preview"
              data-testid="caption-preview-panel"
              data-ugc-surface="paper"
              className={
                'min-w-0 space-y-3 rounded-xl border border-border bg-panel p-3 ' +
                (pinned ? 'xl:sticky xl:top-[5.5rem] xl:z-10' : '')
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Live preview</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={pinned}
                    className="hidden rounded-md border border-border px-2 py-1.5 text-xs xl:inline-flex"
                    onClick={() => setPinned((v) => !v)}
                  >
                    {pinned ? 'Unpin preview' : 'Pin preview'}
                  </button>
                  <Button
                    size="sm"
                    disabled={!spec.words.some((w) => !w.hidden)}
                    onClick={() => previewCaption(undefined, true)}
                  >
                    Preview captions
                  </Button>
                </div>
              </div>
              <div className={styles.stage}>
                <div
                  ref={stage}
                  onPointerDownCapture={beginDrag}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onLostPointerCapture={endDrag}
                  className="relative mx-auto w-full max-w-[min(340px,75vw)] xl:max-w-[clamp(120px,calc(56.25dvh_-_12rem),340px)]"
                >
                  <DeferredUgcPreview
                    key={source.id}
                    spec={spec}
                    guides={guides}
                    controls
                    playerRef={player}
                    seek={seek}
                    matteSrc={matteSrc}
                    maskOnly={maskOnly}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} />
                  Safe-zone guides
                </label>
                <span className="text-muted">Drag visible text directly · sliders for precision</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Range name="Horizontal" value={design.x} min={10} max={90} onChange={(x) => style({ x })} />
                <Range name="Vertical" value={design.y} min={10} max={90} onChange={(y) => style({ y })} />
              </div>
              <p className="text-xs text-muted">
                Preview and final use the same animation component and bundled fonts. The original soundtrack
                is retained.
                {depth.enabled && (
                  <span className="block mt-1 text-accent">
                    {matteSrc
                      ? 'Live depth preview uses the cached foreground matte.'
                      : 'Generate a depth preview in Advanced to see captions behind the subject.'}
                  </span>
                )}
              </p>
            </section>
            <div className="min-w-0 space-y-3">
              <fieldset
                disabled={blocked}
                aria-label="Caption editing controls"
                data-ugc-surface="rail"
                className="min-w-0 space-y-3 rounded-xl border border-border p-3"
              >
                <div className={styles.captionTabs}>
                  {(['styles', 'type', 'words', 'language', 'advanced', 'timeline'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={
                        'rounded-md px-2 py-2 text-xs font-medium ' +
                        (t === tab ? 'bg-accent text-white shadow-sm' : 'text-muted')
                      }
                      aria-pressed={t === tab}
                      onClick={() => setTab(t)}
                    >
                      {t === 'styles'
                        ? 'Templates'
                        : t === 'type'
                          ? 'Typography'
                          : t === 'language'
                            ? 'Language'
                            : t === 'advanced'
                              ? 'Advanced'
                              : t === 'timeline'
                                ? 'Timeline'
                                : 'Transcript'}
                    </button>
                  ))}
                </div>
                <div className="min-w-0 space-y-3">
                  {!spec.words.length && tab === 'styles' && (
                    <div className="rounded-lg border border-border bg-panel2 p-3 text-xs">
                      <div className="flex items-center gap-2">
                        <Captions size={16} aria-hidden="true" />
                        <b>Choose a style, then add speech timings</b>
                      </div>
                      <p className="mt-1 text-muted">
                        Generate captions from the existing soundtrack or import an SRT. Style changes never
                        regenerate the video.
                      </p>
                      <Button size="sm" className="mt-2" onClick={() => setTab('words')}>
                        <FileText size={14} aria-hidden="true" /> Open transcript
                      </Button>
                    </div>
                  )}
                  {tab === 'timeline' && (
                    <CaptionTimeline
                      spec={spec}
                      disabled={blocked}
                      currentFrame={() => player.current?.getCurrentFrame() ?? 0}
                      seek={(frame) => previewCaption(frame, true)}
                      onChange={update}
                    />
                  )}
                  {tab === 'styles' && (
                    <>
                      {gallery}
                      <div className={styles.gains}>
                        <Range
                          name="Animation speed"
                          value={design.speed}
                          min={0.5}
                          max={2}
                          step={0.1}
                          onChange={(speed) => style({ speed })}
                        />
                        <label className={label}>
                          Motion blur mode
                          <select
                            className={field}
                            value={design.motionBlurMode ?? 'soft'}
                            onChange={(e) =>
                              style({ motionBlurMode: e.target.value === 'temporal' ? 'temporal' : 'soft' })
                            }
                          >
                            <option value="soft">Soft blur</option>
                            <option value="temporal">Temporal (5 exposure samples)</option>
                          </select>
                        </label>
                        <Range
                          name="Motion blur"
                          value={design.motionBlur ?? 0}
                          min={0}
                          max={1}
                          step={0.1}
                          onChange={(motionBlur) => style({ motionBlur })}
                        />
                        <Range
                          name="Animation intensity"
                          value={design.intensity}
                          min={0}
                          max={2}
                          step={0.1}
                          onChange={(intensity) => style({ intensity })}
                        />
                        <Range
                          name="Words per phrase"
                          value={design.maxWords}
                          min={1}
                          max={10}
                          onChange={(maxWords) => style({ maxWords })}
                        />
                        <Range
                          name="Caption width"
                          value={design.width}
                          min={30}
                          max={94}
                          onChange={(width) => style({ width })}
                        />
                      </div>
                      <label className="flex gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={design.autoEmphasis}
                          onChange={(e) => style({ autoEmphasis: e.target.checked })}
                        />{' '}
                        Automatic keyword emphasis
                      </label>
                      <div className="space-y-2 rounded-lg border p-3" data-ugc-surface="controls">
                        <h3 className="text-sm font-semibold">Your creator presets</h3>
                        <select
                          aria-label="Saved caption preset"
                          className={field}
                          value=""
                          onChange={(e) => {
                            const t = saved.find((t) => t.id === e.target.value);
                            if (t?.template.style.captionDesign) setPreset(t.template.style.captionDesign);
                          }}
                        >
                          <option value="">Apply saved preset</option>
                          {saved.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.template.name.replace('Caption · ', '')}
                            </option>
                          ))}
                        </select>
                        <div className="flex flex-wrap gap-2">
                          <input
                            aria-label="Preset name"
                            value={name}
                            maxLength={65}
                            placeholder="Name your style"
                            className={field + ' flex-1'}
                            onChange={(e) => setName(e.target.value)}
                          />
                          <Button size="sm" onClick={() => void savePreset(false)}>
                            Save preset
                          </Button>
                          <Button size="sm" onClick={() => void savePreset(true)}>
                            Set creator default
                          </Button>
                        </div>
                      </div>
                    </>
                  )}
                  {tab === 'type' && (
                    <>
                      <h3 className="font-semibold">Typography & finish</h3>
                      <div className="space-y-2 rounded-lg border p-3" data-ugc-surface="paper">
                        <h4 className="font-semibold text-sm">Font &amp; layout</h4>
                        <div className={styles.gains}>
                          <div
                            className="col-span-full space-y-2 rounded-lg border p-3"
                            data-ugc-surface="subtle"
                          >
                            <h4 className="font-semibold text-sm">Licensed custom font</h4>
                            <p className="text-xs text-muted">
                              Upload one WOFF2, TTF or OTF (256 KiB max). The font is embedded in this draft
                              and saved presets. Bundled Indic fonts remain the fallback.
                            </p>
                            <input
                              hidden
                              type="file"
                              ref={fontFile}
                              accept=".woff2,.ttf,.otf"
                              onChange={(e) => void uploadFont(e.target.files?.[0])}
                            />
                            <div className="flex flex-wrap gap-2">
                              <Button size="sm" onClick={() => fontFile.current?.click()}>
                                {fontLoading ? 'Checking font…' : 'Upload licensed font'}
                              </Button>
                              {design.customFont && (
                                <Button size="sm" onClick={() => style({ customFont: undefined })}>
                                  Remove font
                                </Button>
                              )}
                            </div>
                            {design.customFont && (
                              <label className={label}>
                                {design.customFont.name}
                                <select
                                  className={field}
                                  value={design.customFont.use}
                                  onChange={(e) =>
                                    style({
                                      customFont: {
                                        ...design.customFont!,
                                        use: e.target.value as 'main' | 'accent' | 'both',
                                      },
                                    })
                                  }
                                >
                                  <option value="main">Main words</option>
                                  <option value="accent">Emphasis words</option>
                                  <option value="both">All words</option>
                                </select>
                              </label>
                            )}
                          </div>
                          {(['font', 'accentFont'] as const).map((k) => (
                            <label key={k} className={label}>
                              {k === 'font' ? 'Main font' : 'Emphasis font'}
                              <select
                                className={field}
                                value={design[k]}
                                onChange={(e) => style({ [k]: e.target.value })}
                              >
                                {captionFonts.map((f) => (
                                  <option key={f}>{f}</option>
                                ))}
                              </select>
                            </label>
                          ))}
                          {(['weight', 'accentWeight'] as const).map((k) => (
                            <label key={k} className={label}>
                              {k === 'weight' ? 'Font weight' : 'Emphasis weight'}
                              <select
                                className={field}
                                value={design[k]}
                                onChange={(e) => style({ [k]: e.target.value })}
                              >
                                <option value="400">Regular</option>
                                <option value="700">Bold</option>
                                <option value="900">Black (where available)</option>
                              </select>
                            </label>
                          ))}
                          <label className={label}>
                            Capitalization
                            <select
                              className={field}
                              value={design.capitalization}
                              onChange={(e) =>
                                style({ capitalization: e.target.value as CaptionDesign['capitalization'] })
                              }
                            >
                              <option value="original">As spoken</option>
                              <option value="uppercase">UPPERCASE</option>
                              <option value="lowercase">lowercase</option>
                            </select>
                          </label>
                          <label className={label}>
                            Alignment
                            <select
                              className={field}
                              value={design.align}
                              onChange={(e) => style({ align: e.target.value as CaptionDesign['align'] })}
                            >
                              <option>left</option>
                              <option>center</option>
                              <option>right</option>
                            </select>
                          </label>
                          <Range
                            name="Font size"
                            value={design.size}
                            min={24}
                            max={160}
                            onChange={(size) => style({ size })}
                          />
                          <Range
                            name="Letter spacing"
                            value={design.letterSpacing}
                            min={-3}
                            max={12}
                            step={0.5}
                            onChange={(letterSpacing) => style({ letterSpacing })}
                          />
                          <Range
                            name="Line height"
                            value={design.lineHeight}
                            min={0.9}
                            max={1.8}
                            step={0.05}
                            onChange={(lineHeight) => style({ lineHeight })}
                          />
                        </div>
                      </div>
                      <div className="space-y-2 rounded-lg border p-3" data-ugc-surface="paper">
                        <h4 className="font-semibold text-sm">Color &amp; effects</h4>
                        <div className={styles.gains}>
                          <Range
                            name="Outline thickness"
                            value={design.strokeWidth}
                            min={0}
                            max={12}
                            step={0.5}
                            onChange={(strokeWidth) => style({ strokeWidth })}
                          />
                          <Color name="Text" value={design.color} onChange={(color) => style({ color })} />
                          <Color
                            name="Highlight"
                            value={design.highlight}
                            onChange={(highlight) => style({ highlight })}
                          />
                          <Color
                            name="Outline"
                            value={design.stroke}
                            onChange={(stroke) => style({ stroke })}
                          />
                          <Color
                            name="Shadow"
                            value={design.shadow}
                            onChange={(shadow) => style({ shadow })}
                          />
                          <Range
                            name="Shadow blur"
                            value={design.shadowBlur}
                            min={0}
                            max={40}
                            onChange={(shadowBlur) => style({ shadowBlur })}
                          />
                          <Range
                            name="Glow"
                            value={design.glow}
                            min={0}
                            max={40}
                            onChange={(glow) => style({ glow })}
                          />
                        </div>
                      </div>
                      <div className="space-y-2 rounded-lg border p-3" data-ugc-surface="paper">
                        <h4 className="font-semibold text-sm">Background &amp; emphasis</h4>
                        <div className={styles.gains}>
                          <Color
                            name="Background"
                            value={design.background}
                            onChange={(background) => style({ background })}
                          />
                          <Range
                            name="Background opacity"
                            value={design.backgroundOpacity}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(backgroundOpacity) => style({ backgroundOpacity })}
                          />
                          <Range
                            name="Background padding"
                            value={design.padding}
                            min={0}
                            max={45}
                            onChange={(padding) => style({ padding })}
                          />
                          <Range
                            name="Corner radius"
                            value={design.radius}
                            min={0}
                            max={60}
                            onChange={(radius) => style({ radius })}
                          />
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={design.gradient}
                              onChange={(e) => style({ gradient: e.target.checked })}
                            />{' '}
                            Gradient emphasis
                          </label>
                          <Color
                            name="Gradient end"
                            value={design.gradientEnd}
                            onChange={(gradientEnd) => style({ gradientEnd })}
                          />
                        </div>
                      </div>
                      <p className="text-xs text-muted">
                        Text automatically fits the frame. Hindi and Punjabi words use the corresponding
                        bundled Noto font.
                      </p>
                    </>
                  )}
                  {tab === 'words' && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-semibold">Word timing & phrase editor</h3>
                          <p className="text-xs text-muted">
                            Click a phrase to seek. Edit spelling, timings, emphasis and boundaries.
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="file"
                            accept=".srt,application/x-subrip,text/plain"
                            ref={file}
                            hidden
                            onChange={(e) => void importSrt(e.target.files?.[0])}
                          />
                          <Button size="sm" onClick={() => file.current?.click()}>
                            Import SRT
                          </Button>
                          <Button size="sm" disabled={!spec.words.length} onClick={downloadSrt}>
                            Export SRT
                          </Button>
                        </div>
                      </div>
                      <div className="rounded-lg border p-3 space-y-2" data-ugc-surface="paper">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h4 className="font-semibold text-sm">Filler-word candidates</h4>
                            <p className="text-xs text-muted">
                              {fillerCount} visible candidates. Hide from captions only; audio is unchanged.
                            </p>
                          </div>
                          <Button
                            size="sm"
                            disabled={!fillerCount}
                            onClick={() => {
                              if (
                                window.confirm(
                                  'Hide detected filler-word candidates from captions? You can restore them individually. Translation will need review or regeneration.',
                                )
                              )
                                update({
                                  words: spec.words.map((w) =>
                                    isCaptionFiller(w.text) ? { ...w, hidden: true } : w,
                                  ),
                                });
                            }}
                          >
                            Hide candidates
                          </Button>
                        </div>
                        {spec.words.some((w) => w.hidden) && (
                          <Button
                            size="sm"
                            onClick={() =>
                              update({ words: spec.words.map((w) => ({ ...w, hidden: false })) })
                            }
                          >
                            Restore hidden words
                          </Button>
                        )}
                      </div>
                      {!spec.words.length ? (
                        <Notice tone="info">
                          Generate captions using Whisper, import an SRT, or add words manually.
                        </Notice>
                      ) : (
                        <div className="max-h-[220px] overflow-auto rounded-lg border border-border p-2 space-y-1">
                          {groups.map((g, i) => (
                            <button
                              type="button"
                              key={i}
                              className="flex w-full gap-2 rounded px-2 py-1 text-left text-xs hover:bg-panel2"
                              onClick={() => {
                                player.current?.pause();
                                setSeek((old) => ({
                                  frame: g[0]!.startFrame,
                                  serial: (old?.serial ?? 0) + 1,
                                }));
                                setWordPage(Math.floor(spec.words.indexOf(g[0]!) / 20));
                              }}
                            >
                              <span className="shrink-0 font-mono text-muted">{stamp(g[0]!.startFrame)}</span>
                              <b>{g.map((w) => w.text).join(' ')}</b>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="space-y-2">
                        {spec.words.slice(wordPage * 20, wordPage * 20 + 20).map((w, i) => {
                          const j = wordPage * 20 + i;
                          return (
                            <div key={j} className="rounded-lg border p-2 space-y-2" data-ugc-surface="paper">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  className="font-mono text-xs text-accent"
                                  onClick={() => {
                                    player.current?.pause();
                                    setSeek((old) => ({
                                      frame: w.startFrame,
                                      serial: (old?.serial ?? 0) + 1,
                                    }));
                                  }}
                                >
                                  {stamp(w.startFrame)}
                                </button>
                                <input
                                  aria-label={'Word ' + (j + 1)}
                                  maxLength={100}
                                  className={field}
                                  value={w.text}
                                  onChange={(e) => word(j, { text: e.target.value })}
                                />
                                <Button
                                  size="sm"
                                  onClick={() => update({ words: spec.words.filter((_, k) => j !== k) })}
                                >
                                  Remove
                                </Button>
                              </div>
                              <div className={styles.gains}>
                                <label className={label}>
                                  Start frame
                                  <input
                                    className={field}
                                    type="number"
                                    min={0}
                                    max={spec.durationFrames - 1}
                                    value={w.startFrame}
                                    onChange={(e) => word(j, { startFrame: Number(e.target.value) })}
                                  />
                                </label>
                                <label className={label}>
                                  End frame
                                  <input
                                    className={field}
                                    type="number"
                                    min={1}
                                    max={spec.durationFrames}
                                    value={w.endFrame}
                                    onChange={(e) => word(j, { endFrame: Number(e.target.value) })}
                                  />
                                </label>
                                <label className={label}>
                                  Emphasis
                                  <select
                                    className={field}
                                    value={w.emphasis === undefined ? 'auto' : String(w.emphasis)}
                                    onChange={(e) =>
                                      word(j, {
                                        emphasis:
                                          e.target.value === 'auto' ? undefined : e.target.value === 'true',
                                      })
                                    }
                                  >
                                    <option value="auto">Auto</option>
                                    <option value="true">Emphasize</option>
                                    <option value="false">Normal</option>
                                  </select>
                                </label>
                                <label className={label}>
                                  Phrase
                                  <select
                                    className={field}
                                    disabled={j === 0}
                                    value={w.breakBefore ? 'split' : w.joinPrevious ? 'join' : 'auto'}
                                    onChange={(e) =>
                                      word(j, {
                                        breakBefore: e.target.value === 'split',
                                        joinPrevious: e.target.value === 'join',
                                      })
                                    }
                                  >
                                    <option value="auto">Automatic</option>
                                    <option value="split">Split here</option>
                                    <option value="join">Join previous</option>
                                  </select>
                                </label>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <label className={label}>
                                  Speaker
                                  <select
                                    aria-label={'Speaker for word ' + (j + 1)}
                                    className={field}
                                    value={w.speaker ?? ''}
                                    onChange={(e) =>
                                      word(j, {
                                        speaker: e.target.value === '' ? undefined : Number(e.target.value),
                                      })
                                    }
                                  >
                                    <option value="">Unassigned</option>
                                    {Array.from({ length: 8 }, (_, n) => (
                                      <option key={n} value={n}>
                                        {spec.captionSpeakerStyles?.find((p) => p.speaker === n)?.name ??
                                          'Speaker ' + (n + 1)}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className={label}>
                                  Word animation
                                  <select
                                    className={field}
                                    value={w.animation ?? 'inherit'}
                                    onChange={(e) =>
                                      word(j, { animation: e.target.value as CreativeWord['animation'] })
                                    }
                                  >
                                    {wordAnimations.map((a) => (
                                      <option key={a} value={a}>
                                        {a}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className={label}>
                                  Animated icon / emoji
                                  <select
                                    className={field}
                                    value={w.icon ?? ''}
                                    onChange={(e) =>
                                      word(j, { icon: (e.target.value || undefined) as CreativeWord['icon'] })
                                    }
                                  >
                                    <option value="">None</option>
                                    {captionIcons.map((a) => (
                                      <option key={a} value={a}>
                                        {a.replace('emoji-', 'Emoji: ')}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="col-span-2 flex items-center gap-2 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={!!w.hidden}
                                    onChange={(e) => word(j, { hidden: e.target.checked })}
                                  />
                                  Hide from captions{isCaptionFiller(w.text) ? ' · possible filler' : ''}
                                </label>
                              </div>
                              <div className="flex gap-2 items-center text-xs">
                                <input
                                  aria-label="Word color"
                                  type="color"
                                  value={w.color ?? design.highlight}
                                  onChange={(e) => word(j, { color: e.target.value })}
                                />
                                <Button
                                  size="sm"
                                  disabled={!w.color}
                                  onClick={() => word(j, { color: undefined })}
                                >
                                  Reset word color
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <Button size="sm" disabled={wordPage === 0} onClick={() => setWordPage((p) => p - 1)}>
                          Previous
                        </Button>
                        <Button
                          size="sm"
                          disabled={(wordPage + 1) * 20 >= spec.words.length}
                          onClick={() => setWordPage((p) => p + 1)}
                        >
                          Next
                        </Button>
                        <Button
                          size="sm"
                          disabled={
                            spec.words.length >= 2000 ||
                            (spec.words.at(-1)?.endFrame ?? 0) >= spec.durationFrames
                          }
                          onClick={() => {
                            const at = spec.words.at(-1)?.endFrame ?? 0;
                            update({
                              words: [
                                ...spec.words,
                                {
                                  text: 'Word',
                                  startFrame: at,
                                  endFrame: Math.min(spec.durationFrames, at + 15),
                                },
                              ],
                            });
                            setWordPage(Math.floor(spec.words.length / 20));
                          }}
                        >
                          Add word
                        </Button>
                      </div>
                    </>
                  )}
                  {tab === 'advanced' && (
                    <>
                      <div className="rounded-xl border p-3 space-y-3" data-ugc-surface="paper">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="font-semibold">Depth Layer</h3>
                            <p className="text-xs text-muted">Place animated text behind a moving person.</p>
                          </div>
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={depth.enabled}
                              onChange={(e) => changeDepth({ enabled: e.target.checked })}
                            />
                            Enable
                          </label>
                        </div>
                        <div className="rounded-lg bg-panel2 p-3 text-xs text-muted">
                          Generate a confidence matte once for this source and mode. Edit position, text,
                          typography, threshold and feather live without regenerating the matte.
                        </div>
                        <label className={label}>
                          Depth quality
                          <select
                            className={field}
                            value={depthMode}
                            onChange={(e) => changeDepth({ mode: e.target.value as CaptionDepthMode })}
                          >
                            <option value="person">Person</option>
                            <option value="refined">Refined person / hair edges</option>
                            <option value="foreground">General foreground / products</option>
                          </select>
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            disabled={!depth.enabled || blocked || !!matteSrc}
                            onClick={() => run('caption-depth-preview')}
                          >
                            {matteSrc ? 'Cached depth preview ready' : 'Generate depth preview'}
                          </Button>
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              disabled={!matteSrc}
                              checked={maskOnly && !!matteSrc}
                              onChange={(e) => setMaskOnly(e.target.checked)}
                            />
                            Show mask
                          </label>
                        </div>
                        {matte.error && (
                          <p className="text-xs text-bad">Unable to check cached depth preview.</p>
                        )}
                        <Range
                          name="Subject confidence threshold"
                          value={depth.threshold}
                          min={0.15}
                          max={0.85}
                          step={0.05}
                          onChange={(threshold) => changeDepth({ threshold })}
                        />
                        <Range
                          name="Edge feather"
                          value={depth.feather}
                          min={0.02}
                          max={0.4}
                          step={0.02}
                          onChange={(feather) => changeDepth({ feather })}
                        />
                        <Button
                          size="sm"
                          onClick={() => update({ captionDepth: { ...defaultCaptionDepth, enabled: true } })}
                        >
                          Reset mask settings
                        </Button>
                        <p className="text-xs text-muted">
                          Person mode uses the existing local segmenter. Refined mode improves uncertain
                          edges. General foreground requires a compatible local ONNX model. Review the matte
                          on product shots before rendering.
                        </p>
                      </div>
                      <div className="rounded-xl border p-3 space-y-3" data-ugc-surface="paper">
                        <h3 className="font-semibold">Speaker detection &amp; styles</h3>
                        <label className={label}>
                          Expected speaker count
                          <select
                            className={field}
                            value={spec.captionExpectedSpeakers ?? 0}
                            onChange={(e) => update({ captionExpectedSpeakers: Number(e.target.value) })}
                          >
                            <option value={0}>Auto detect</option>
                            {Array.from({ length: 8 }, (_, i) => (
                              <option key={i} value={i + 1}>
                                {i + 1}
                              </option>
                            ))}
                          </select>
                        </label>
                        <p className="text-xs text-muted">
                          Set the actual number if known. Automatic clustering may split one voice into
                          several labels.
                        </p>
                        <p className="text-xs text-muted">
                          Automatically label the existing transcript without transcribing it again. Labels
                          are anonymous and editable. Up to eight speakers; uncertain words remain unassigned.
                          No voice identity recognition.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" disabled={!spec.words.length} onClick={detectSpeakers}>
                            Detect speakers
                          </Button>
                          <Button
                            size="sm"
                            disabled={!spec.words.length}
                            onClick={() => {
                              if (
                                window.confirm(
                                  'Remove all speaker labels? Transcript text and timings remain unchanged.',
                                )
                              )
                                update({
                                  words: spec.words.map((w) => ({ ...w, speaker: undefined })),
                                  captionSpeakerStyles: [],
                                });
                            }}
                          >
                            Clear labels &amp; styles
                          </Button>
                        </div>
                        <p className="text-xs text-muted">
                          {speakerIds.length} speaker profiles · {unknownWords} visible unassigned words.
                          Assign speakers manually in Transcript, or detect with the local model.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {speakerIds.length < 8 && (
                            <Button
                              size="sm"
                              onClick={() => {
                                const next = Array.from({ length: 8 }, (_, n) => n).find(
                                  (n) => !speakerIds.includes(n),
                                );
                                if (next !== undefined) speakerStyle(next, {});
                              }}
                            >
                              Add speaker style
                            </Button>
                          )}
                        </div>
                        {speakerIds.map((id) => {
                          const profile = spec.captionSpeakerStyles?.find((p) => p.speaker === id);
                          const count = spec.words.filter((w) => w.speaker === id && !w.hidden).length;
                          return (
                            <div className="space-y-2 rounded-lg border border-border p-3" key={id}>
                              <div className="flex items-center justify-between">
                                <b className="text-sm">{profile?.name ?? 'Speaker ' + (id + 1)}</b>
                                <span className="text-xs text-muted">{count} words</span>
                              </div>
                              <input
                                aria-label={'Name speaker ' + (id + 1)}
                                className={field}
                                value={profile?.name ?? 'Speaker ' + (id + 1)}
                                maxLength={40}
                                onChange={(e) => speakerStyle(id, { name: e.target.value })}
                              />
                              <label className={label}>
                                Template
                                <select
                                  className={field}
                                  value={profile?.preset ?? ''}
                                  onChange={(e) =>
                                    speakerStyle(id, {
                                      preset: (e.target.value || undefined) as CaptionSpeakerStyle['preset'],
                                    })
                                  }
                                >
                                  <option value="">Use main caption template</option>
                                  {captionPresets.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className={label}>
                                Font
                                <select
                                  className={field}
                                  value={profile?.font ?? ''}
                                  onChange={(e) =>
                                    speakerStyle(id, {
                                      font: (e.target.value || undefined) as CaptionSpeakerStyle['font'],
                                    })
                                  }
                                >
                                  <option value="">Inherit template font</option>
                                  {captionFonts.map((f) => (
                                    <option key={f}>{f}</option>
                                  ))}
                                </select>
                              </label>
                              <div className="grid grid-cols-2 gap-2">
                                <Color
                                  name="Text color"
                                  value={profile?.color ?? design.color}
                                  onChange={(color) => speakerStyle(id, { color })}
                                />
                                <Color
                                  name="Highlight"
                                  value={profile?.highlight ?? design.highlight}
                                  onChange={(highlight) => speakerStyle(id, { highlight })}
                                />
                              </div>
                              <Range
                                name="Vertical position"
                                value={profile?.y ?? design.y}
                                min={10}
                                max={90}
                                onChange={(y) => speakerStyle(id, { y })}
                              />
                              <div className="flex gap-2 flex-wrap">
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    update({
                                      captionSpeakerStyles:
                                        spec.captionSpeakerStyles?.filter((p) => p.speaker !== id) ?? [],
                                    })
                                  }
                                >
                                  Reset style
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={!count}
                                  onClick={() => {
                                    const first = spec.words.find((w) => w.speaker === id);
                                    if (first) {
                                      player.current?.pause();
                                      setSeek((old) => ({
                                        frame: first.startFrame,
                                        serial: (old?.serial ?? 0) + 1,
                                      }));
                                    }
                                  }}
                                >
                                  Preview speaker
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {tab === 'language' && (
                    <>
                      <div className="rounded-xl border p-3 space-y-3" data-ugc-surface="paper">
                        <h3 className="font-semibold">Vocabulary &amp; pronunciation hints</h3>
                        <p className="text-xs text-muted">
                          Preferred spelling is sent to local Whisper as a hint. Apply dictionary corrects
                          exact recognized tokens without changing their timing. Save a custom preset to reuse
                          your dictionary.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            aria-label="Recognized word"
                            className={field}
                            placeholder="Heard: Yessel"
                            value={heard}
                            maxLength={80}
                            onChange={(e) => setHeard(e.target.value)}
                          />
                          <input
                            aria-label="Preferred spelling"
                            className={field}
                            placeholder="Preferred: YSL"
                            value={preferred}
                            maxLength={80}
                            onChange={(e) => setPreferred(e.target.value)}
                          />
                        </div>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            disabled={!heard.trim() || !preferred.trim()}
                            onClick={addVocabulary}
                          >
                            Add entry
                          </Button>
                          <Button
                            size="sm"
                            disabled={!design.vocabulary?.length || !spec.words.length}
                            onClick={() => {
                              const words = applyCaptionVocabulary(spec.words, design.vocabulary);
                              const changed = words.find(
                                (w, i) => !w.hidden && w.text !== spec.words[i]?.text,
                              );
                              update({ words });
                              if (changed)
                                previewCaption(
                                  changed.startFrame +
                                    Math.min(2, Math.max(0, changed.endFrame - changed.startFrame - 1)),
                                  true,
                                );
                              setMessage(
                                changed
                                  ? 'Dictionary applied · review the corrected caption.'
                                  : 'No visible matching words changed.',
                              );
                            }}
                          >
                            Apply dictionary
                          </Button>
                        </div>
                        {(design.vocabulary ?? []).map((v, i) => (
                          <div className="flex items-center justify-between gap-2 text-sm" key={i}>
                            <span>
                              {v.heard} → <b>{v.preferred}</b>
                            </span>
                            <Button
                              size="sm"
                              onClick={() =>
                                style({ vocabulary: design.vocabulary?.filter((_, j) => i !== j) })
                              }
                            >
                              Remove
                            </Button>
                          </div>
                        ))}
                      </div>
                      <div className="rounded-xl border p-3 space-y-3" data-ugc-surface="paper">
                        <h3 className="font-semibold">Translation &amp; bilingual captions</h3>
                        <p className="text-xs text-muted">
                          Translated subtitles use phrase-level timing, not invented word timings. Editing
                          source words or hiding fillers clears the translation to prevent stale captions. No
                          speech or audio is changed.
                        </p>
                        <label className={label}>
                          Target language
                          <select
                            className={field}
                            value={language}
                            onChange={(e) => setLanguage(e.target.value as CaptionTranslation['language'])}
                          >
                            <option value="en">English</option>
                            <option value="hi">Hindi</option>
                            <option value="pa">Punjabi</option>
                            <option value="es">Spanish</option>
                            <option value="fr">French</option>
                            <option value="de">German</option>
                          </select>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            disabled={!groups.length || translating}
                            onClick={() => void translate()}
                          >
                            {translating ? 'Translating…' : 'Translate with Gemini'}
                          </Button>
                          <input
                            hidden
                            type="file"
                            accept=".srt,text/plain"
                            ref={translationFile}
                            onChange={(e) => void importTranslation(e.target.files?.[0])}
                          />
                          <Button size="sm" onClick={() => translationFile.current?.click()}>
                            Import translated SRT
                          </Button>
                          {activeTranslation && (
                            <Button size="sm" onClick={downloadTranslation}>
                              Export translated SRT
                            </Button>
                          )}
                        </div>
                        <p className="text-xs text-muted">
                          Gemini is optional and may be billable. Only text is sent after confirmation;
                          importing SRT is entirely local.
                        </p>
                        {activeTranslation && (
                          <>
                            <label className={label}>
                              Display mode · {activeTranslation.language.toUpperCase()}
                              <select
                                className={field}
                                value={activeTranslation.mode}
                                onChange={(e) =>
                                  update({
                                    captionTranslation: {
                                      ...activeTranslation,
                                      mode: e.target.value as CaptionTranslation['mode'],
                                    },
                                  })
                                }
                              >
                                <option value="off">Original only</option>
                                <option value="bilingual">Original + translation</option>
                                <option value="translated">Translation only</option>
                              </select>
                            </label>
                            <div className="max-h-[420px] overflow-auto space-y-2">
                              {activeTranslation.cues.map((cue, i) => (
                                <label className={label} key={i}>
                                  <button
                                    type="button"
                                    className="text-accent"
                                    onClick={() => {
                                      player.current?.pause();
                                      setSeek((old) => ({
                                        frame: cue.startFrame,
                                        serial: (old?.serial ?? 0) + 1,
                                      }));
                                    }}
                                  >
                                    {stamp(cue.startFrame)} – {stamp(cue.endFrame)}
                                  </button>
                                  <textarea
                                    className={field}
                                    maxLength={300}
                                    value={cue.text}
                                    onChange={(e) =>
                                      update({
                                        captionTranslation: {
                                          ...activeTranslation,
                                          cues: activeTranslation.cues.map((c, j) =>
                                            i === j ? { ...c, text: e.target.value } : c,
                                          ),
                                        },
                                      })
                                    }
                                  />
                                </label>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </fieldset>
              {results.length > 0 && (
                <div className="rounded-xl border p-3" data-ugc-surface="paper">
                  <h3 className="font-semibold">Captioned exports ({results.length})</h3>
                  {results.map((e) => (
                    <div
                      className="flex flex-wrap items-center gap-3 py-2 border-b border-border text-xs"
                      key={e.id}
                    >
                      <span>
                        {new Date(e.createdAt).toLocaleString()} ·{' '}
                        {e.composition?.style.captionDesign?.preset} · {(e.byteSize / 1048576).toFixed(1)} MB
                      </span>
                      <a className="text-accent" href={url(e.id)} target="_blank" rel="noreferrer">
                        Play
                      </a>
                      <a className="text-accent" href={url(e.id) + '?download=1'} download>
                        Download MP4
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
