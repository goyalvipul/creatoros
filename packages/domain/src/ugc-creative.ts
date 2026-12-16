import { z } from 'zod';
import { animationClipSchema, animationConfigSchema, requiredAnimationSlots } from './animation';
import {
  captionDesignSchema,
  captionWordFields,
  captionTranslationSchema,
  captionSpeakerStylesSchema,
  captionDepthSchema,
} from './ugc-captions';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const frame = z.number().int().min(0).max(3600);
const id = z
  .string()
  .min(1)
  .max(120)
  .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v));
export const wordSchema = z
  .object({ text: z.string().min(1).max(100), startFrame: frame, endFrame: frame, ...captionWordFields })
  .strict()
  .refine((w) => w.endFrame > w.startFrame);
const trackBase = z.object({
  id,
  startFrame: frame,
  endFrame: frame,
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  width: z.number().min(10).max(100),
  animation: z.enum(['none', 'fade', 'slide', 'zoom', 'beat']),
});
const overlayUnion = z.discriminatedUnion('kind', [
  trackBase.extend({ kind: z.literal('text'), text: z.string().min(1).max(300) }).strict(),
  trackBase.extend({ kind: z.literal('cta'), text: z.string().min(1).max(200) }).strict(),
  trackBase
    .extend({ kind: z.literal('endcard'), text: z.string().min(1).max(200), subtitle: z.string().max(200) })
    .strict(),
  trackBase.extend({ kind: z.literal('photo'), assetId: id }).strict(),
  trackBase
    .extend({
      kind: z.literal('chart'),
      text: z.string().min(1).max(100),
      bars: z
        .array(z.object({ label: z.string().min(1).max(30), value: z.number().min(0).max(1e9) }).strict())
        .min(1)
        .max(8),
    })
    .strict(),
]);
export const creativeOverlaySchema = overlayUnion.refine(
  (t) => t.endFrame > t.startFrame,
  'Overlay must have positive duration',
);
export const creativeStyleSchema = z
  .object({
    primary: color,
    accent: color,
    text: color,
    font: z.enum(['Inter', 'Montserrat']),
    captions: z.enum(['none', 'classic', 'karaoke', 'bold', 'minimal']),
    captionY: z.number().min(20).max(90),
    captionSize: z.number().int().min(28).max(88),
    captionDesign: captionDesignSchema.optional(),
  })
  .strict();
export const creativeTemplateSchema = z
  .object({
    name: z.string().min(1).max(80),
    style: creativeStyleSchema,
    durationFrames: z.number().int().min(1).max(3600).optional(),
    tracks: z.array(creativeOverlaySchema).max(24),
    animationConfig: animationConfigSchema.optional(),
  })
  .strict();
export const timedTextSchema = z
  .object({
    id,
    text: z.string().min(1).max(300),
    startFrame: frame,
    endFrame: frame,
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
    width: z.number().min(10).max(100),
    size: z.number().int().min(24).max(160),
    color,
    background: color,
    backgroundOpacity: z.number().min(0).max(1),
  })
  .strict()
  .refine((t) => t.endFrame > t.startFrame, 'Text must have positive duration');
export const timedAudioSchema = z
  .object({
    id,
    fileId: z.uuid(),
    startFrame: frame,
    endFrame: frame,
    trimBefore: frame,
    volume: z.number().min(0).max(1),
  })
  .strict()
  .refine((t) => t.endFrame > t.startFrame, 'Audio must have positive duration');
export type TimedText = z.infer<typeof timedTextSchema>;
export type TimedAudio = z.infer<typeof timedAudioSchema>;
export const creativeCompositionSchema = z
  .object({
    version: z.literal(1),
    sourceExportId: z.uuid(),
    durationFrames: z.number().int().min(1).max(3600),
    style: creativeStyleSchema,
    tracks: z.array(creativeOverlaySchema).max(24),
    words: z.array(wordSchema).max(2000),
    textOverlays: z.array(timedTextSchema).max(16).optional(),
    audioTracks: z.array(timedAudioSchema).max(6).optional(),
    animations: z.array(animationClipSchema).max(12).optional(),
    captionTranslation: captionTranslationSchema.optional(),
    captionSpeakerStyles: captionSpeakerStylesSchema.optional(),
    captionDepth: captionDepthSchema.optional(),
    captionAnalyzeSpeakers: z.boolean().optional(),
    captionExpectedSpeakers: z.number().int().min(0).max(8).optional(),
    beats: z.array(frame).max(1200),
    autoTranscribe: z.boolean(),
    autoBeats: z.boolean(),
  })
  .strict()
  .superRefine((v, c) => {
    if (
      v.captionDepth?.enabled &&
      (!v.style.captionDesign || v.tracks.length || v.animations?.length || v.style.captions === 'none')
    )
      c.addIssue({ code: 'custom', message: 'Depth Layer requires a caption-only composition.' });
    if (v.captionAnalyzeSpeakers && (!v.style.captionDesign || !v.words.length || v.autoTranscribe))
      c.addIssue({ code: 'custom', message: 'Speaker analysis requires an existing transcript.' });
    const timed = [...(v.textOverlays ?? []), ...(v.audioTracks ?? []), ...(v.animations ?? [])];
    if (
      new Set(timed.map((t) => t.id)).size !== timed.length ||
      timed.some((t) => t.endFrame > v.durationFrames)
    )
      c.addIssue({ code: 'custom', message: 'Duplicate timeline clip or clip exceeds source duration' });
    if (new Set(v.tracks.map((t) => t.id)).size !== v.tracks.length)
      c.addIssue({ code: 'custom', message: 'Duplicate overlay ID' });
    if (
      v.tracks.some((t) => t.endFrame > v.durationFrames) ||
      v.words.some((w) => w.endFrame > v.durationFrames) ||
      v.beats.some((b) => b >= v.durationFrames)
    )
      c.addIssue({ code: 'custom', message: 'Track, word or beat exceeds source duration' });
    if (v.beats.some((b, i) => i > 0 && b <= v.beats[i - 1]!))
      c.addIssue({ code: 'custom', message: 'Beat frames must be strictly increasing' });
    if (
      v.captionTranslation?.cues.some(
        (cue, i) =>
          cue.endFrame > v.durationFrames ||
          (i > 0 && cue.startFrame < v.captionTranslation!.cues[i - 1]!.endFrame),
      )
    )
      c.addIssue({ code: 'custom', message: 'Translation cues overlap or exceed source duration' });
    if (v.words.some((w, i) => i > 0 && w.startFrame < v.words[i - 1]!.startFrame))
      c.addIssue({ code: 'custom', message: 'Words must be ordered by time' });
  });
export type CreativeComposition = z.infer<typeof creativeCompositionSchema>;
export type CreativeOverlay = z.infer<typeof creativeOverlaySchema>;
export type CreativeTemplate = z.infer<typeof creativeTemplateSchema>;
export type CreativeWord = z.infer<typeof wordSchema>;
export const creativeRecipeSchema = z
  .object({
    composition: creativeCompositionSchema,
    standaloneAspect: z.enum(['9:16', '16:9', '1:1']).optional(),
    transcriptOnly: z.boolean().optional(),
    depthPreviewOnly: z.boolean().optional(),
    photos: z.array(z.object({ assetId: id, fileId: z.uuid() }).strict()).max(12),
  })
  .strict()
  .superRefine((v, c) => {
    if (!v.standaloneAspect && v.composition.animations?.some((a) => a.config.aspect !== '9:16'))
      c.addIssue({ code: 'custom', message: 'Campaign animations must use 9:16' });
    if (v.standaloneAspect) {
      const a = v.composition.animations?.[0];
      if (
        v.transcriptOnly ||
        v.depthPreviewOnly ||
        v.composition.captionDepth?.enabled ||
        v.composition.autoTranscribe ||
        v.composition.autoBeats ||
        v.composition.captionAnalyzeSpeakers ||
        v.composition.words.length ||
        v.composition.tracks.length ||
        v.composition.animations?.length !== 1 ||
        !a ||
        a.startFrame !== 0 ||
        a.endFrame !== v.composition.durationFrames ||
        a.config.aspect !== v.standaloneAspect ||
        a.mode !== 'replace' ||
        v.composition.style.captions !== 'none'
      )
        c.addIssue({ code: 'custom', message: 'Invalid standalone animation recipe' });
    }
    if (
      v.transcriptOnly &&
      ((!v.composition.autoTranscribe && !v.composition.captionAnalyzeSpeakers) ||
        v.photos.length ||
        v.composition.tracks.length ||
        v.composition.textOverlays?.length ||
        v.composition.audioTracks?.length ||
        v.composition.animations?.length ||
        v.composition.autoBeats)
    )
      c.addIssue({
        code: 'custom',
        message: 'Transcript job must contain only source media and transcription',
      });
    if (
      v.depthPreviewOnly &&
      (v.transcriptOnly ||
        !v.composition.captionDepth?.enabled ||
        v.composition.autoTranscribe ||
        v.composition.autoBeats ||
        v.composition.captionAnalyzeSpeakers ||
        v.photos.length ||
        v.composition.tracks.length ||
        v.composition.textOverlays?.length ||
        v.composition.audioTracks?.length ||
        v.composition.animations?.length)
    )
      c.addIssue({ code: 'custom', message: 'Depth preview requires an enabled caption-only composition.' });
    if (v.composition.captionAnalyzeSpeakers && !v.transcriptOnly)
      c.addIssue({ code: 'custom', message: 'Speaker analysis must be a transcript-only job.' });
    if (
      new Set(v.photos.map((p) => p.assetId)).size !== v.photos.length ||
      v.composition.tracks.some(
        (t) => t.kind === 'photo' && !v.photos.some((p) => p.assetId === t.assetId),
      ) ||
      (v.composition.animations ?? []).some((a) =>
        requiredAnimationSlots(a.config).some((i) => !v.photos.some((p) => p.assetId === a.assets[i])),
      )
    )
      c.addIssue({ code: 'custom', message: 'Missing or duplicate approved photo' });
  });
export type CreativeRecipe = z.infer<typeof creativeRecipeSchema>;
const templateTrack = { startFrame: 0, endFrame: 75, x: 45, y: 32, width: 74, animation: 'fade' as const };
const hook = (text: string) => ({ ...templateTrack, id: 'hook', kind: 'text' as const, text });
const cta = (text: string) => ({
  ...templateTrack,
  id: 'cta',
  kind: 'cta' as const,
  text,
  startFrame: 360,
  endFrame: 450,
  y: 62,
});
export const builtinCreativeTemplates: CreativeTemplate[] = [
  {
    name: 'Clean UGC',
    style: {
      primary: '#111111',
      accent: '#F4C95D',
      text: '#FFFFFF',
      font: 'Inter',
      captions: 'classic',
      captionY: 76,
      captionSize: 52,
    },
    durationFrames: 450,
    tracks: [hook('First impressions'), cta('Learn more')],
  },
  {
    name: 'Luxury product',
    style: {
      primary: '#211B19',
      accent: '#D9B781',
      text: '#FFFFFF',
      font: 'Montserrat',
      captions: 'minimal',
      captionY: 75,
      captionSize: 44,
    },
    durationFrames: 450,
    tracks: [hook('A closer look'), cta('Discover more')],
  },
  {
    name: 'High energy hook',
    style: {
      primary: '#15151F',
      accent: '#A7F55F',
      text: '#FFFFFF',
      font: 'Inter',
      captions: 'karaoke',
      captionY: 72,
      captionSize: 64,
    },
    durationFrames: 450,
    tracks: [hook('Watch this'), cta('See the details')],
  },
  {
    name: 'Bold direct response',
    style: {
      primary: '#141414',
      accent: '#FFDB37',
      text: '#FFFFFF',
      font: 'Inter',
      captions: 'bold',
      captionY: 75,
      captionSize: 62,
    },
    durationFrames: 450,
    tracks: [hook('Here is what stood out'), cta('Find out more')],
  },
];
export function newCreativeComposition(sourceExportId: string, durationFrames: number): CreativeComposition {
  return {
    version: 1,
    sourceExportId,
    durationFrames,
    style: { ...builtinCreativeTemplates[0]!.style },
    tracks: [],
    words: [],
    beats: [],
    autoTranscribe: false,
    autoBeats: false,
  };
}
export function applyCreativeTemplate(c: CreativeComposition, t: CreativeTemplate): CreativeComposition {
  const ratio = t.durationFrames ? c.durationFrames / t.durationFrames : 1;
  const tracks = t.tracks
    .map((x) => ({
      ...x,
      startFrame: Math.round(x.startFrame * ratio),
      endFrame: Math.min(c.durationFrames, Math.round(x.endFrame * ratio)),
    }))
    .filter((x) => x.startFrame < c.durationFrames && x.endFrame > x.startFrame);
  return { ...c, style: { ...t.style }, tracks };
}
export function captionGroups(words: CreativeWord[]): CreativeWord[][] {
  const groups: CreativeWord[][] = [];
  for (const w of words) {
    const last = groups.at(-1);
    if (
      !last ||
      last.length >= 5 ||
      w.startFrame - last.at(-1)!.endFrame > 12 ||
      w.endFrame - last[0]!.startFrame > 90
    )
      groups.push([w]);
    else last.push(w);
  }
  return groups;
}

export const captionDraftsSchema = z
  .record(z.uuid(), creativeCompositionSchema)
  .refine(
    (v) =>
      Object.keys(v).length <= 30 &&
      Object.entries(v).every(
        ([id, c]) =>
          id === c.sourceExportId &&
          !!c.style.captionDesign &&
          c.tracks.length === 0 &&
          !c.animations?.length &&
          !c.autoBeats,
      ),
    'Invalid source-specific caption drafts',
  );
