import { z } from 'zod';

export const captionFonts = [
  'Inter',
  'Montserrat',
  'Anton',
  'Bebas Neue',
  'Poppins',
  'Oswald',
  'Barlow Condensed',
  'Playfair Display',
  'Cormorant Garamond',
  'Caveat',
  'Noto Sans Devanagari',
  'Noto Sans Gurmukhi',
  'Roboto Mono',
  'DM Sans',
  'Archivo Black',
] as const;
export const captionPresetIds = [
  'viral-pop',
  'moving-pill',
  'luxury-editorial',
  'bold-impact',
  'kinetic-stack',
  'mixed-type',
  'neon-glow',
  'minimal-premium',
  'handwritten',
  'progressive',
  'bold-outline',
  'typewriter',
  'gradient-pop',
  'word-spotlight',
  'cinematic-title',
  'glitch-impact',
  'animated-underline',
] as const;
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const wordAnimations = ['inherit', 'none', 'pop', 'slide', 'bounce', 'shake', 'spin', 'fade'] as const;
export const captionIcons = [
  'sparkles',
  'star',
  'heart',
  'fire',
  'bolt',
  'check',
  'arrow',
  'emoji-smile',
  'emoji-love',
  'emoji-fire',
  'emoji-clap',
  'emoji-wow',
] as const;
export const captionVocabularySchema = z
  .array(
    z
      .object({ heard: z.string().trim().min(1).max(80), preferred: z.string().trim().min(1).max(80) })
      .strict(),
  )
  .max(60);
export const captionFontUploadSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    format: z.enum(['woff2', 'ttf', 'otf']),
    data: z
      .string()
      .min(20)
      .max(349528)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .refine((v) => v.length % 4 === 0),
    use: z.enum(['main', 'accent', 'both']),
  })
  .strict()
  .superRefine((f, c) => {
    try {
      const b = atob(f.data),
        v = (i: number) => b.charCodeAt(i);
      const magic = b.slice(0, 4);
      const length = v(8) * 16777216 + v(9) * 65536 + v(10) * 256 + v(11);
      if (
        b.length > 262144 ||
        b.length < 48 ||
        (f.format === 'woff2'
          ? magic !== 'wOF2' || length !== b.length
          : f.format === 'otf'
            ? magic !== 'OTTO'
            : magic !== String.fromCharCode(0, 1, 0, 0))
      )
        c.addIssue({
          code: 'custom',
          message: 'Invalid or oversized font; use a licensed WOFF2, TTF or OTF up to 256 KiB.',
        });
    } catch {
      c.addIssue({ code: 'custom', message: 'Invalid font encoding.' });
    }
  });
export const translationCueSchema = z
  .object({
    startFrame: z.number().int().min(0).max(3600),
    endFrame: z.number().int().min(1).max(3600),
    text: z.string().trim().min(1).max(300),
  })
  .strict()
  .refine((c) => c.endFrame > c.startFrame);
export const captionTranslationSchema = z
  .object({
    language: z.enum(['en', 'hi', 'pa', 'es', 'fr', 'de']),
    mode: z.enum(['off', 'bilingual', 'translated']),
    cues: z.array(translationCueSchema).max(400),
  })
  .strict();
export type CaptionTranslation = z.infer<typeof captionTranslationSchema>;
export type CaptionFontUpload = z.infer<typeof captionFontUploadSchema>;
export type CaptionVocabulary = z.infer<typeof captionVocabularySchema>;

export const captionDesignSchema = z
  .object({
    preset: z.enum(captionPresetIds),
    font: z.enum(captionFonts),
    accentFont: z.enum(captionFonts),
    weight: z.enum(['400', '700', '900']),
    accentWeight: z.enum(['400', '700', '900']),
    size: z.number().int().min(24).max(160),
    x: z.number().min(10).max(90),
    y: z.number().min(10).max(90),
    width: z.number().min(30).max(94),
    color,
    highlight: color,
    background: color,
    backgroundOpacity: z.number().min(0).max(1),
    stroke: color,
    strokeWidth: z.number().min(0).max(12),
    shadow: color,
    shadowBlur: z.number().min(0).max(40),
    glow: z.number().min(0).max(40),
    gradientEnd: color,
    gradient: z.boolean(),
    padding: z.number().min(0).max(45),
    radius: z.number().min(0).max(60),
    letterSpacing: z.number().min(-3).max(12),
    lineHeight: z.number().min(0.9).max(1.8),
    align: z.enum(['left', 'center', 'right']),
    capitalization: z.enum(['original', 'uppercase', 'lowercase']),
    speed: z.number().min(0.5).max(2),
    intensity: z.number().min(0).max(2),
    maxWords: z.number().int().min(1).max(10),
    autoEmphasis: z.boolean(),
    language: z.enum(['auto', 'en', 'hi', 'pa']),
    motionBlur: z.number().min(0).max(1).optional(),
    motionBlurMode: z.enum(['soft', 'temporal']).optional(),
    vocabulary: captionVocabularySchema.optional(),
    customFont: captionFontUploadSchema.optional(),
  })
  .strict();
export type CaptionDesign = z.infer<typeof captionDesignSchema>;
export type CaptionPresetId = (typeof captionPresetIds)[number];
export const captionWordFields = {
  emphasis: z.boolean().optional(),
  color: color.optional(),
  breakBefore: z.boolean().optional(),
  joinPrevious: z.boolean().optional(),
  animation: z.enum(wordAnimations).optional(),
  icon: z.enum(captionIcons).optional(),
  hidden: z.boolean().optional(),
  speaker: z.number().int().min(0).max(7).optional(),
};
export type CaptionWord = {
  text: string;
  startFrame: number;
  endFrame: number;
  emphasis?: boolean;
  color?: string;
  breakBefore?: boolean;
  joinPrevious?: boolean;
  animation?: (typeof wordAnimations)[number];
  icon?: (typeof captionIcons)[number];
  hidden?: boolean;
  speaker?: number;
};
const defaults: CaptionDesign = {
  preset: 'viral-pop',
  font: 'Anton',
  accentFont: 'Anton',
  weight: '400',
  accentWeight: '400',
  size: 80,
  x: 50,
  y: 73,
  width: 82,
  color: '#FFFFFF',
  highlight: '#FDE047',
  background: '#101010',
  backgroundOpacity: 0,
  stroke: '#101010',
  strokeWidth: 4,
  shadow: '#000000',
  shadowBlur: 8,
  glow: 0,
  gradientEnd: '#FFB86B',
  gradient: false,
  padding: 12,
  radius: 18,
  letterSpacing: 0,
  lineHeight: 1.08,
  align: 'center',
  capitalization: 'uppercase',
  speed: 1,
  intensity: 1,
  maxWords: 4,
  autoEmphasis: true,
  language: 'auto',
};
const presetRows: [CaptionPresetId, string, string, Partial<CaptionDesign>][] = [
  ['viral-pop', 'Viral Pop', 'Punchy spring words', {}],
  [
    'moving-pill',
    'Moving Pill',
    'Sliding active-word highlight',
    {
      font: 'Poppins',
      accentFont: 'Poppins',
      weight: '700',
      accentWeight: '700',
      size: 61,
      highlight: '#D7FA70',
      strokeWidth: 0,
      capitalization: 'original',
      maxWords: 5,
    },
  ],
  [
    'luxury-editorial',
    'Luxury Editorial',
    'Elegant serif and gold accent',
    {
      font: 'DM Sans',
      accentFont: 'Playfair Display',
      weight: '400',
      accentWeight: '400',
      size: 64,
      highlight: '#E5C58E',
      strokeWidth: 0,
      letterSpacing: 1.2,
      capitalization: 'original',
      intensity: 0.65,
    },
  ],
  [
    'bold-impact',
    'Hormozi-style Impact',
    'Oversized contrast and emphasis',
    {
      font: 'Montserrat',
      accentFont: 'Montserrat',
      weight: '900',
      accentWeight: '900',
      size: 76,
      strokeWidth: 5,
      maxWords: 3,
    },
  ],
  [
    'kinetic-stack',
    'Kinetic Typography',
    'Stacked staggered motion',
    { font: 'Bebas Neue', accentFont: 'Bebas Neue', size: 92, maxWords: 3, align: 'left', x: 49 },
  ],
  [
    'mixed-type',
    'Mixed Typography',
    'Modern sans meets editorial serif',
    {
      font: 'Poppins',
      accentFont: 'Cormorant Garamond',
      weight: '700',
      accentWeight: '700',
      highlight: '#F5C3B0',
      size: 62,
      strokeWidth: 0,
      capitalization: 'original',
    },
  ],
  [
    'neon-glow',
    'Neon Glow',
    'Luminous animated accent',
    {
      font: 'Oswald',
      accentFont: 'Oswald',
      weight: '700',
      accentWeight: '700',
      highlight: '#59F9DC',
      glow: 24,
      strokeWidth: 1,
      size: 73,
    },
  ],
  [
    'minimal-premium',
    'Minimal Premium',
    'Clean readable subtitles',
    {
      font: 'Inter',
      accentFont: 'Inter',
      weight: '400',
      accentWeight: '700',
      size: 47,
      backgroundOpacity: 0.72,
      strokeWidth: 0,
      capitalization: 'original',
      maxWords: 7,
      autoEmphasis: false,
      intensity: 0.4,
    },
  ],
  [
    'handwritten',
    'Handwritten Accent',
    'Script accents with drawn underline',
    {
      font: 'Poppins',
      accentFont: 'Caveat',
      weight: '700',
      accentWeight: '700',
      size: 64,
      highlight: '#FFB8D5',
      strokeWidth: 0,
      capitalization: 'original',
    },
  ],
  [
    'progressive',
    'Progressive Reveal',
    'Words revealed as spoken',
    {
      font: 'DM Sans',
      accentFont: 'DM Sans',
      weight: '700',
      accentWeight: '700',
      size: 60,
      capitalization: 'original',
      strokeWidth: 1,
      maxWords: 6,
    },
  ],
  [
    'bold-outline',
    'Bold Outline',
    'High contrast outlined type',
    {
      font: 'Barlow Condensed',
      accentFont: 'Barlow Condensed',
      weight: '700',
      accentWeight: '700',
      size: 88,
      strokeWidth: 7,
      highlight: '#FF896F',
    },
  ],
  [
    'typewriter',
    'Typewriter',
    'Character reveal and cursor',
    {
      font: 'Roboto Mono',
      accentFont: 'Roboto Mono',
      weight: '400',
      accentWeight: '700',
      size: 46,
      strokeWidth: 0,
      backgroundOpacity: 0.7,
      capitalization: 'original',
      maxWords: 6,
    },
  ],
  [
    'gradient-pop',
    'Gradient Pop',
    'Warm gradient spring accent',
    {
      font: 'Archivo Black',
      accentFont: 'Archivo Black',
      size: 72,
      gradient: true,
      highlight: '#FF79BE',
      gradientEnd: '#FFD66D',
      strokeWidth: 0,
    },
  ],
  [
    'word-spotlight',
    'Word Spotlight',
    'Active word isolated visually',
    {
      font: 'Poppins',
      accentFont: 'Poppins',
      weight: '700',
      accentWeight: '700',
      size: 65,
      highlight: '#FFFFFF',
      strokeWidth: 1,
      capitalization: 'original',
    },
  ],
  [
    'cinematic-title',
    'Cinematic Title',
    'Wide tracking and elegant title motion',
    {
      font: 'Cormorant Garamond',
      accentFont: 'Playfair Display',
      weight: '400',
      accentWeight: '400',
      size: 76,
      highlight: '#E4CFAC',
      letterSpacing: 2,
      strokeWidth: 0,
      capitalization: 'original',
      intensity: 0.5,
    },
  ],
  [
    'glitch-impact',
    'Glitch Impact',
    'Quick RGB split and snap',
    { font: 'Archivo Black', accentFont: 'Archivo Black', size: 76, highlight: '#F8FFFF', strokeWidth: 2 },
  ],
  [
    'animated-underline',
    'Animated Underline',
    'Drawn emphasis under active words',
    {
      font: 'Poppins',
      accentFont: 'Poppins',
      weight: '700',
      accentWeight: '700',
      size: 61,
      strokeWidth: 0,
      highlight: '#F5CB6B',
      capitalization: 'original',
    },
  ],
];
export const captionPresets = presetRows.map(([id, name, description, patch]) => ({
  id,
  name,
  description,
  design: captionDesignSchema.parse({ ...defaults, ...patch, preset: id }),
}));
export const defaultCaptionDesign = captionPresets[0]!.design;
export function captionPhrases<T extends CaptionWord>(words: T[], maxWords = 5): T[][] {
  const groups: T[][] = [];
  for (const w of words) {
    if (w.hidden) continue;
    const last = groups.at(-1),
      prev = last?.at(-1);
    const pause = prev ? w.startFrame - prev.endFrame : 0;
    // Explicit join overrides automatic grouping, but never bridges a large silent interval.
    if (
      !last ||
      !prev ||
      w.breakBefore ||
      w.speaker !== prev.speaker ||
      pause > 12 ||
      last.length >= 10 ||
      (!w.joinPrevious &&
        (last.length >= maxWords || w.endFrame - last[0]!.startFrame > 90 || /[.!?।॥]$/u.test(prev.text)))
    )
      groups.push([w]);
    else last.push(w);
  }
  return groups;
}
const stopWords = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'to',
  'of',
  'in',
  'is',
  'it',
  'this',
  'that',
  'my',
  'your',
  'for',
  'with',
  'i',
  'you',
  'we',
  'are',
  'was',
  'be',
  'on',
  'at',
  'so',
  'but',
  'as',
  'he',
  'she',
  'they',
  'me',
]);
export function emphasized(w: CaptionWord, group: CaptionWord[], auto: boolean) {
  if (w.emphasis !== undefined) return w.emphasis;
  if (!auto) return false;
  const clean = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  if (/\d/u.test(w.text) || /!$/u.test(w.text)) return true;
  const candidates = group
    .filter((x) => !stopWords.has(clean(x.text)))
    .sort((a, b) => Array.from(clean(b.text)).length - Array.from(clean(a.text)).length);
  return candidates[0] === w && Array.from(clean(w.text)).length >= 3;
}
export function captionFont(text: string, preferred: (typeof captionFonts)[number]) {
  return /\p{Script=Devanagari}/u.test(text)
    ? 'Noto Sans Devanagari'
    : /\p{Script=Gurmukhi}/u.test(text)
      ? 'Noto Sans Gurmukhi'
      : preferred;
}
function parseTime(t: string) {
  const m = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(t.trim());
  if (!m || Number(m[2]) > 59 || Number(m[3]) > 59) throw Error('Invalid SRT timestamp');
  return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000) * 30);
}
function stamp(f: number) {
  const ms = Math.round((f / 30) * 1000);
  return (
    [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':') +
    ',' +
    String(ms % 1000).padStart(3, '0')
  );
}
export function importCaptionSrt(text: string, duration: number): CaptionWord[] {
  if (!text.trim()) throw Error('SRT contains no cues.');
  if (text.length > 500000) throw Error('SRT file is too large.');
  const words: CaptionWord[] = [];
  let previousEnd = 0;
  for (const block of text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/),
      idx = lines.findIndex((s) => s.includes('-->'));
    if (idx < 0) throw Error('Missing SRT timing line.');
    const [a, b] = lines[idx]!.split('-->');
    const start = parseTime(a ?? ''),
      end = parseTime(b ?? '');
    if (start < previousEnd || end <= start || end > duration)
      throw Error('SRT cues overlap or exceed the source duration.');
    const tokens = lines
      .slice(idx + 1)
      .join(' ')
      .trim()
      .replace(/<\/?(?:b|i|u)>/gi, '')
      .split(/\s+/u)
      .filter(Boolean);
    if (!tokens.length || tokens.some((t) => t.length > 100) || tokens.length > end - start)
      throw Error('SRT cue has no text or too many words for its duration.');
    tokens.forEach((text, i) =>
      words.push({
        text,
        startFrame: start + Math.floor(((end - start) * i) / tokens.length),
        endFrame: start + Math.floor(((end - start) * (i + 1)) / tokens.length),
        breakBefore: i === 0,
        joinPrevious: i > 0,
      }),
    );
    previousEnd = end;
    if (words.length > 2000) throw Error('SRT exceeds the 2,000 word limit.');
  }
  return words;
}
export function exportCaptionSrt(words: CaptionWord[], maxWords = 5) {
  return (
    captionPhrases(words, maxWords)
      .map(
        (g, i) =>
          String(i + 1) +
          '\n' +
          stamp(g[0]!.startFrame) +
          ' --> ' +
          stamp(Math.max(...g.map((w) => w.endFrame))) +
          '\n' +
          g.map((w) => w.text).join(' '),
      )
      .join('\n\n') + '\n'
  );
}

const fillerTokens = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'erm',
  'hmm',
  'ah',
  'अं',
  'उम्',
  'हम्म',
  'ਉਮ',
  'ਅੰ',
  'ਹੰਮ',
]);
export function isCaptionFiller(text: string) {
  return fillerTokens.has(
    text
      .normalize('NFKC')
      .toLocaleLowerCase()
      .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, ''),
  );
}
export function applyCaptionVocabulary<T extends CaptionWord>(
  words: T[],
  vocabulary: CaptionVocabulary = [],
): T[] {
  // Correct exact, whole token matches, not substrings. Whisper uses all preferred terms as hints.
  const key = (s: string) => s.normalize('NFKC').toLocaleLowerCase();
  const map = new Map(vocabulary.map((v) => [key(v.heard), v.preferred]));
  return words.map((w) => {
    const m = /^([\p{P}]*)(.*?)([\p{P}]*)$/u.exec(w.text);
    const preferred = m ? map.get(key(m[2]!)) : undefined;
    if (!preferred || !m || m[1]!.length + preferred.length + m[3]!.length > 100) return w;
    return { ...w, text: m[1] + preferred + m[3] };
  });
}
export function captionTranslationCues(words: CaptionWord[], maxWords: number) {
  const groups = captionPhrases(words, maxWords);
  // Translation cues may not overlap even when Whisper's individual words do.
  return groups
    .map((g, i) => ({
      startFrame: g[0]!.startFrame,
      endFrame: Math.min(Math.max(...g.map((w) => w.endFrame)), groups[i + 1]?.[0]?.startFrame ?? 3600),
      text: g.map((w) => w.text).join(' '),
    }))
    .filter((g) => g.endFrame > g.startFrame);
}
export function importTranslationSrt(text: string, duration: number) {
  if (!text.trim() || text.length > 500000) throw Error('SRT is empty or too large.');
  const cues: CaptionTranslation['cues'] = [];
  for (const block of text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/),
      idx = lines.findIndex((l) => l.includes('-->'));
    if (idx < 0) throw Error('Missing SRT timing line.');
    const [a, b] = lines[idx]!.split('-->'),
      startFrame = parseTime(a ?? ''),
      endFrame = parseTime(b ?? '');
    if (startFrame < (cues.at(-1)?.endFrame ?? 0) || endFrame <= startFrame || endFrame > duration)
      throw Error('SRT cues overlap or exceed the source duration.');
    cues.push(
      translationCueSchema.parse({
        startFrame,
        endFrame,
        text: lines
          .slice(idx + 1)
          .join(' ')
          .replace(/<\/?(?:b|i|u)>/gi, '')
          .trim(),
      }),
    );
    if (cues.length > 400) throw Error('SRT exceeds the 400 cue limit.');
  }
  return cues;
}
export function exportTranslationSrt(cues: CaptionTranslation['cues']) {
  return (
    cues
      .map((c, i) => String(i + 1) + '\n' + stamp(c.startFrame) + ' --> ' + stamp(c.endFrame) + '\n' + c.text)
      .join('\n\n') + '\n'
  );
}

export function captionDownloadDecision(
  intent: { runId: string; campaignId: string } | null,
  job:
    { id: string; campaignId: string; status: string; exportId?: string; mode?: string } | null | undefined,
  exports: { id: string; campaignId: string }[],
): { action: 'wait' } | { action: 'clear' } | { action: 'download'; id: string } {
  if (
    !intent ||
    !job ||
    job.id !== intent.runId ||
    job.campaignId !== intent.campaignId ||
    job.mode !== 'caption-render'
  )
    return { action: 'wait' };
  if (['FAILED', 'STOPPED', 'CANCELLED'].includes(job.status)) return { action: 'clear' };
  if (
    job.status !== 'SUCCEEDED' ||
    !job.exportId ||
    !exports.some((e) => e.id === job.exportId && e.campaignId === intent.campaignId)
  )
    return { action: 'wait' };
  return { action: 'download', id: job.exportId };
}

export const captionSpeakerStyleSchema = z
  .object({
    speaker: z.number().int().min(0).max(7),
    name: z.string().trim().min(1).max(40),
    preset: z.enum(captionPresetIds).optional(),
    font: z.enum(captionFonts).optional(),
    color: color.optional(),
    highlight: color.optional(),
    y: z.number().min(10).max(90).optional(),
  })
  .strict();
export const captionSpeakerStylesSchema = z
  .array(captionSpeakerStyleSchema)
  .max(8)
  .refine((v) => new Set(v.map((s) => s.speaker)).size === v.length, 'Duplicate speaker style');
export type CaptionSpeakerStyle = z.infer<typeof captionSpeakerStyleSchema>;
export const captionDepthModes = ['person', 'refined', 'foreground'] as const;
export const captionDepthModeSchema = z.enum(captionDepthModes);
export type CaptionDepthMode = z.infer<typeof captionDepthModeSchema>;
export const captionDepthSchema = z
  .object({
    enabled: z.boolean(),
    mode: captionDepthModeSchema.optional(),
    threshold: z.number().min(0.15).max(0.85),
    feather: z.number().min(0.02).max(0.4),
  })
  .strict();
export const defaultCaptionDepth: CaptionDepth = { enabled: false, threshold: 0.5, feather: 0.2 };
export type CaptionDepth = z.infer<typeof captionDepthSchema>;
export const captionSpeakerSegmentsSchema = z
  .array(
    z
      .object({
        speaker: z.number().int().min(0).max(7),
        startFrame: z.number().int().min(0).max(3599),
        endFrame: z.number().int().min(1).max(3600),
      })
      .strict()
      .refine((s) => s.endFrame > s.startFrame),
  )
  .max(1200);
export type CaptionSpeakerSegment = z.infer<typeof captionSpeakerSegmentsSchema>[number];
/** Do not invent a speaker when the best two overlaps are too close or speech was not detected. */
export function assignCaptionSpeakers<T extends CaptionWord>(
  words: T[],
  segments: CaptionSpeakerSegment[],
): T[] {
  return words.map((w) => {
    const durations = new Map<number, number>();
    for (const s of segments) {
      const n = Math.max(0, Math.min(w.endFrame, s.endFrame) - Math.max(w.startFrame, s.startFrame));
      if (n) durations.set(s.speaker, (durations.get(s.speaker) ?? 0) + n);
    }
    const scores = [...durations].sort((a, b) => b[1] - a[1]);
    const best = scores[0],
      second = scores[1];
    const speaker =
      best &&
      best[1] >= (w.endFrame - w.startFrame) * 0.45 &&
      (!second || best[1] - second[1] >= (w.endFrame - w.startFrame) * 0.2)
        ? best[0]
        : undefined;
    return { ...w, speaker };
  });
}
/** Split at every speaker boundary even if two speakers alternate rapidly. */
export function captionSpeakerTracks<T extends CaptionWord>(words: T[]) {
  const tracks = new Map<number | undefined, T[]>();
  let previous: number | undefined;
  for (const w of words) {
    if (w.hidden) continue;
    const list = tracks.get(w.speaker) ?? [];
    const changed = list.length > 0 && previous !== w.speaker;
    list.push(changed ? { ...w, breakBefore: true, joinPrevious: false } : w);
    tracks.set(w.speaker, list);
    previous = w.speaker;
  }
  return [...tracks].map(([speaker, words]) => ({ speaker, words }));
}
export function speakerCaptionDesign(base: CaptionDesign, profile?: CaptionSpeakerStyle): CaptionDesign {
  if (!profile) return base;
  const preset = captionPresets.find((p) => p.id === profile.preset)?.design;
  // Speaker presets change animation/font, while retaining the main layout, dictionary and language.
  return {
    ...base,
    ...(preset
      ? {
          ...preset,
          x: base.x,
          y: base.y,
          width: base.width,
          language: base.language,
          vocabulary: base.vocabulary,
        }
      : {}),
    ...(profile.font ? { font: profile.font, accentFont: profile.font } : {}),
    ...(profile.color ? { color: profile.color } : {}),
    ...(profile.highlight ? { highlight: profile.highlight } : {}),
    ...(profile.y !== undefined ? { y: profile.y } : {}),
  };
}
