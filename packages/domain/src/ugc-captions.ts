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
  })
  .strict();
export type CaptionDesign = z.infer<typeof captionDesignSchema>;
export type CaptionPresetId = (typeof captionPresetIds)[number];
export const captionWordFields = {
  emphasis: z.boolean().optional(),
  color: color.optional(),
  breakBefore: z.boolean().optional(),
  joinPrevious: z.boolean().optional(),
};
export type CaptionWord = {
  text: string;
  startFrame: number;
  endFrame: number;
  emphasis?: boolean;
  color?: string;
  breakBefore?: boolean;
  joinPrevious?: boolean;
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
    const last = groups.at(-1),
      prev = last?.at(-1);
    const pause = prev ? w.startFrame - prev.endFrame : 0;
    // Explicit join overrides automatic grouping, but never bridges a large silent interval.
    if (
      !last ||
      !prev ||
      w.breakBefore ||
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
