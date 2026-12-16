import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const frame = z.number().int().min(0).max(3600);
const layerId = z
  .string()
  .min(1)
  .max(80)
  .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v));
export const animationMotions = [
  'none',
  'fade',
  'slide',
  'zoom',
  'spring',
  'float',
  'rotate',
  'pulse',
  'sweep',
] as const;
export const animationLayerSchema = z
  .object({
    id: layerId,
    kind: z.enum(['image', 'text', 'shape', 'particles', 'light', 'line', 'box3d']),
    cutout: z
      .object({
        color: hex.optional(),
        tolerance: z.number().int().min(1).max(120),
        feather: z.number().int().min(0).max(60),
      })
      .strict()
      .optional(),
    box3d: z
      .object({
        faces: z.tuple([
          z.number().int().min(0).max(5),
          z.number().int().min(0).max(5),
          z.number().int().min(0).max(5),
          z.number().int().min(0).max(5),
          z.number().int().min(0).max(5),
          z.number().int().min(0).max(5),
        ]),
        depth: z.number().min(5).max(100),
        yaw: z.number().min(-360).max(360),
        pitch: z.number().min(-80).max(80),
        turns: z.number().min(-2).max(2),
      })
      .strict()
      .optional(),
    text: z.string().max(300),
    slot: z.number().int().min(0).max(5),
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
    width: z.number().min(1).max(200),
    height: z.number().min(1).max(200),
    scale: z.number().min(0.1).max(4),
    rotation: z.number().min(-360).max(360),
    opacity: z.number().min(0).max(1),
    color: hex,
    fontSize: z.number().min(12).max(200),
    font: z.enum(['Inter', 'Playfair Display', 'Montserrat', 'Anton']),
    align: z.enum(['left', 'center', 'right']),
    radius: z.number().min(0).max(100),
    shadow: z.number().min(0).max(100),
    motion: z.enum(animationMotions),
    exit: z.enum(['none', 'fade', 'slide', 'zoom']),
    intensity: z.number().min(0).max(100),
    speed: z.number().min(0.1).max(5),
    startFrame: frame,
    endFrame: frame,
    keyframes: z
      .array(
        z
          .object({
            frame,
            x: z.number().min(0).max(100),
            y: z.number().min(0).max(100),
            scale: z.number().min(0.1).max(4),
            rotation: z.number().min(-360).max(360),
            opacity: z.number().min(0).max(1),
          })
          .strict(),
      )
      .max(30),
  })
  .strict()
  .superRefine((l, c) => {
    if ((l.kind === 'box3d') !== !!l.box3d || (l.cutout && l.kind !== 'image'))
      c.addIssue({ code: 'custom', message: '3D requires six explicit face slots; cutout is image-only' });
    if (
      l.endFrame <= l.startFrame ||
      l.keyframes.some(
        (k, i) => k.frame >= l.endFrame - l.startFrame || (i > 0 && k.frame <= l.keyframes[i - 1]!.frame),
      )
    )
      c.addIssue({ code: 'custom', message: 'Invalid layer timing or keyframes' });
  });
export const animationProfileSchema = z
  .object({
    intent: z.string().min(1).max(80),
    category: z.string().min(1).max(80),
    visualTags: z.array(z.string().min(1).max(40)).max(12),
  })
  .strict();
export const animationConfigSchema = z
  .object({
    version: z.literal(1),
    name: z.string().min(1).max(100),
    profile: animationProfileSchema.optional(),
    originPresetId: z
      .string()
      .regex(/^(?:saved:[a-fA-F0-9-]{36}|[a-z0-9-]{1,80})$/)
      .optional(),
    durationFrames: z.number().int().min(15).max(1800),
    aspect: z.enum(['9:16', '16:9', '1:1']),
    background: z
      .object({
        kind: z.enum(['transparent', 'solid', 'gradient', 'image']),
        color: hex,
        secondary: hex,
        angle: z.number().min(0).max(360),
        slot: z.number().int().min(0).max(5),
      })
      .strict(),
    camera: z
      .object({
        zoom: z.number().min(0).max(100),
        panX: z.number().min(-50).max(50),
        panY: z.number().min(-50).max(50),
      })
      .strict(),
    layers: z.array(animationLayerSchema).min(1).max(24),
  })
  .strict()
  .superRefine((a, c) => {
    if (
      new Set(a.layers.map((l) => l.id)).size !== a.layers.length ||
      a.layers.some((l) => l.endFrame > a.durationFrames)
    )
      c.addIssue({ code: 'custom', message: 'Duplicate layer or layer exceeds animation' });
  });
export type AnimationLayer = z.infer<typeof animationLayerSchema>;
export type AnimationConfig = z.infer<typeof animationConfigSchema>;
export const animationClipSchema = z
  .object({
    id: layerId,
    startFrame: frame,
    endFrame: frame,
    mode: z.enum(['overlay', 'replace']),
    config: animationConfigSchema,
    assets: z
      .array(
        z
          .string()
          .max(120)
          .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v)),
      )
      .max(6),
  })
  .strict()
  .superRefine((a, c) => {
    if (a.endFrame <= a.startFrame || requiredAnimationSlots(a.config).some((i) => !a.assets[i]))
      c.addIssue({
        code: 'custom',
        message: 'Animation requires positive duration and assigned image slots',
      });
  });
export type AnimationClip = z.infer<typeof animationClipSchema>;
export function requiredAnimationSlots(a: AnimationConfig) {
  return [
    ...new Set([
      ...a.layers.filter((l) => l.kind === 'image').map((l) => l.slot),
      ...a.layers.flatMap((l) => l.box3d?.faces ?? []),
      ...(a.background.kind === 'image' ? [a.background.slot] : []),
    ]),
  ].sort((x, y) => x - y);
}
export function animationDimensions(a: AnimationConfig) {
  return a.aspect === '16:9'
    ? ([1920, 1080] as const)
    : a.aspect === '1:1'
      ? ([1080, 1080] as const)
      : ([1080, 1920] as const);
}
export function makeAnimationLayer(
  id: string,
  kind: AnimationLayer['kind'],
  patch: Partial<AnimationLayer> = {},
): AnimationLayer {
  return {
    id,
    kind,
    ...(kind === 'box3d'
      ? {
          box3d: {
            faces: [0, 1, 2, 3, 4, 5] as [number, number, number, number, number, number],
            depth: 35,
            yaw: 20,
            pitch: -8,
            turns: 1,
          },
        }
      : {}),
    text: '',
    slot: 0,
    x: 50,
    y: 50,
    width: 70,
    height: 45,
    scale: 1,
    rotation: 0,
    opacity: 1,
    color: '#FFFFFF',
    fontSize: 62,
    font: 'Inter',
    align: 'center',
    radius: 0,
    shadow: 25,
    motion: 'fade',
    exit: 'none',
    intensity: 35,
    speed: 1,
    startFrame: 0,
    endFrame: 150,
    keyframes: [],
    ...patch,
  };
}
type Preset = { id: string; category: string; intent: string; description: string; config: AnimationConfig };
const img = (id: string, patch: Partial<AnimationLayer> = {}) => makeAnimationLayer(id, 'image', patch);
const txt = (id: string, text: string, patch: Partial<AnimationLayer> = {}) =>
  makeAnimationLayer(id, 'text', { text, height: 16, shadow: 0, ...patch });
const shape = (id: string, patch: Partial<AnimationLayer> = {}) => makeAnimationLayer(id, 'shape', patch);
const fx = (id: string, kind: 'light' | 'particles' | 'line', patch: Partial<AnimationLayer> = {}) =>
  makeAnimationLayer(id, kind, patch);
function preset(
  id: string,
  name: string,
  category: string,
  intent: string,
  description: string,
  colors: [string, string],
  layers: AnimationLayer[],
  camera: AnimationConfig['camera'] = { zoom: 0, panX: 0, panY: 0 },
): Preset {
  return {
    id,
    category,
    intent,
    description,
    config: animationConfigSchema.parse({
      version: 1,
      name,
      durationFrames: 150,
      aspect: '9:16',
      background: { kind: 'gradient', color: colors[0], secondary: colors[1], angle: 145, slot: 0 },
      camera,
      layers,
    }),
  };
}
export const animationPresets: Preset[] = [
  preset(
    'hero',
    'Cinematic Hero',
    'Showcase',
    'introduce',
    'Slow hero reveal and light sweep.',
    ['#131319', '#64513A'],
    [
      fx('glow', 'light', { color: '#F6D79A', width: 100, height: 85, opacity: 0.6, motion: 'sweep' }),
      img('product', { y: 51, motion: 'spring', width: 68 }),
      txt('title', 'Product name', { y: 18, font: 'Playfair Display', fontSize: 78, startFrame: 12 }),
      txt('sub', 'Discover the details', { y: 84, fontSize: 44, startFrame: 30 }),
    ],
    { zoom: 9, panX: 0, panY: 0 },
  ),
  preset(
    'float',
    'Floating Product',
    'Showcase',
    'introduce',
    'Soft floating motion with layered shadows.',
    ['#C4E7E7', '#4A818A'],
    [
      shape('disc', { y: 77, width: 65, height: 6, radius: 100, color: '#305C65', opacity: 0.4 }),
      img('product', { motion: 'float', y: 48, rotation: -6 }),
      txt('title', 'Product name', { y: 16, color: '#17383C', motion: 'slide' }),
    ],
  ),
  preset(
    'macro',
    'Macro Detail',
    'Showcase',
    'detail',
    'Close-up using the supplied product image.',
    ['#101018', '#353343'],
    [
      img('detail', { width: 145, height: 80, y: 46, motion: 'zoom', intensity: 70 }),
      txt('label', 'Detail label', { y: 84, fontSize: 50, motion: 'slide' }),
    ],
    { zoom: 12, panX: 6, panY: -2 },
  ),
  preset(
    'minimal',
    'Minimal Showcase',
    'Showcase',
    'introduce',
    'Neutral, uncluttered product presentation.',
    ['#F4F2ED', '#D6D6D2'],
    [
      img('product', { y: 48, motion: 'fade', width: 65 }),
      txt('name', 'Product name', { y: 79, color: '#292929', fontSize: 68 }),
    ],
  ),
  preset(
    'kinetic',
    'Kinetic Reveal',
    'Showcase',
    'hook',
    'Bold diagonal geometry and quick entrance.',
    ['#1257CA', '#EA561B'],
    [
      shape('stripe', { width: 150, height: 25, rotation: -28, color: '#F5DA32', motion: 'slide' }),
      img('product', { rotation: -12, motion: 'spring', speed: 2, intensity: 80 }),
      txt('headline', 'Your hook', { y: 18, font: 'Anton', fontSize: 100, motion: 'slide', speed: 2 }),
    ],
  ),
  preset(
    'lineup',
    'Product Lineup',
    'Showcase',
    'variants',
    'Three independently staged product variants.',
    ['#372D59', '#886E9C'],
    [
      img('a', { slot: 0, x: 24, width: 40, y: 52 }),
      img('b', { slot: 1, x: 50, width: 46, y: 45, startFrame: 12, motion: 'spring' }),
      img('c', { slot: 2, x: 76, width: 40, y: 52, startFrame: 24 }),
      txt('title', 'Explore the range', { y: 19, fontSize: 65 }),
    ],
  ),
  preset(
    'features',
    'Feature Callouts',
    'Education',
    'benefits',
    'Product with editable feature annotations.',
    ['#14282F', '#285F63'],
    [
      img('product', { x: 38, width: 60, y: 52 }),
      fx('line', 'line', { x: 67, y: 42, width: 24, height: 1, motion: 'slide' }),
      txt('feature1', 'Feature one', { x: 76, y: 35, width: 42, fontSize: 42, startFrame: 15 }),
      txt('feature2', 'Feature two', { x: 76, y: 70, width: 42, fontSize: 42, startFrame: 35 }),
    ],
  ),
  preset(
    'ingredients',
    'Ingredient Spotlight',
    'Education',
    'ingredients',
    'Product and two supplied ingredient images.',
    ['#E9E8D9', '#86A27F'],
    [
      img('product', { y: 54, width: 58 }),
      img('ingredient1', { slot: 1, x: 20, y: 30, width: 28, height: 22, motion: 'float' }),
      img('ingredient2', { slot: 2, x: 80, y: 72, width: 28, height: 22, motion: 'float' }),
      txt('title', 'Ingredient spotlight', { y: 13, color: '#233E30', fontSize: 60 }),
    ],
  ),
  preset(
    'steps',
    'How to Use',
    'Education',
    'instructions',
    'Three timed instructional cards with product.',
    ['#172E4E', '#326F91'],
    [
      img('product', { y: 31, height: 36 }),
      ...['Step one', 'Step two', 'Step three'].map((t, i) =>
        txt('step' + i, t, {
          y: 72,
          startFrame: i * 50,
          endFrame: (i + 1) * 50,
          motion: 'slide',
          fontSize: 68,
        }),
      ),
    ],
  ),
  preset(
    'breakdown',
    'Product Breakdown',
    'Education',
    'specifications',
    'Supplied component images and labels, not invented parts.',
    ['#151D2B', '#34435B'],
    [
      img('main', { y: 34, width: 55 }),
      img('part1', { slot: 1, x: 28, y: 68, width: 38, height: 25, startFrame: 15 }),
      img('part2', { slot: 2, x: 72, y: 68, width: 38, height: 25, startFrame: 30 }),
      txt('label', 'Component details', { y: 90, fontSize: 46 }),
    ],
  ),
  preset(
    'box',
    'What’s in the Box',
    'Education',
    'unboxing',
    'Show actual packaging and included items.',
    ['#F4D9BF', '#D18F78'],
    [
      img('box', { x: 32, y: 47, width: 50 }),
      img('contents', { slot: 1, x: 72, y: 53, width: 52, motion: 'slide', startFrame: 20 }),
      txt('title', 'What’s included', { y: 16, color: '#502E27' }),
    ],
  ),
  preset(
    'angles',
    'Multi-Angle Showcase',
    'Education',
    'detail',
    'Sequential display of real supplied product views.',
    ['#20212C', '#55566A'],
    [
      ...Array.from({ length: 3 }, (_, i) =>
        img('view' + i, {
          slot: i,
          startFrame: i * 50,
          endFrame: (i + 1) * 50,
          motion: 'zoom',
          width: 86,
          height: 62,
        }),
      ),
      txt('title', 'A closer look', { y: 14 }),
    ],
  ),
  preset(
    'problem',
    'Problem → Solution',
    'Persuasion',
    'problem-solution',
    'Two-phase factual problem and solution.',
    ['#302D49', '#816C7C'],
    [
      img('problem', { slot: 0, startFrame: 0, endFrame: 75 }),
      img('solution', { slot: 1, startFrame: 75, endFrame: 150, motion: 'spring' }),
      txt('problemText', 'Describe the problem', { y: 17, endFrame: 75 }),
      txt('solutionText', 'Show the solution', { y: 17, startFrame: 75 }),
    ],
  ),
  preset(
    'compare',
    'Product Comparison',
    'Persuasion',
    'comparison',
    'Two equal product columns; supply verified differences.',
    ['#F1F5FA', '#A9BDD2'],
    [
      img('left', { x: 25, width: 46 }),
      img('right', { slot: 1, x: 75, width: 46 }),
      fx('divider', 'line', { rotation: 90, width: 76, height: 1, color: '#64748B' }),
      txt('leftLabel', 'Option A', { x: 25, y: 77, width: 45, color: '#172B49', fontSize: 45 }),
      txt('rightLabel', 'Option B', { x: 75, y: 77, width: 45, color: '#172B49', fontSize: 45 }),
    ],
  ),
  preset(
    'before-after',
    'Before & After',
    'Persuasion',
    'proof',
    'Use genuine results, not simulated claims.',
    ['#1E3431', '#567B70'],
    [
      img('before', { x: 50, y: 29, width: 90, height: 35 }),
      img('after', { slot: 1, x: 50, y: 72, width: 90, height: 35, startFrame: 25 }),
      txt('beforeLabel', 'Before', { y: 9, fontSize: 42 }),
      txt('afterLabel', 'After', { y: 51, fontSize: 42, startFrame: 25 }),
    ],
  ),
  preset(
    'review',
    'Customer Review',
    'Persuasion',
    'social-proof',
    'Editable verified quote and attribution.',
    ['#D9C6B0', '#F6E8D8'],
    [
      img('product', { y: 32, width: 50, height: 32 }),
      shape('card', { y: 68, width: 88, height: 30, color: '#FFFFFF', radius: 8, opacity: 0.92 }),
      txt('quote', 'Insert authentic review', { y: 64, width: 78, color: '#3C2D26', fontSize: 54 }),
      txt('author', 'Verified attribution', { y: 78, color: '#624D42', fontSize: 36, startFrame: 30 }),
    ],
  ),
  preset(
    'evidence',
    'Numbers & Evidence',
    'Persuasion',
    'proof',
    'Large editable verified metric and explanation.',
    ['#10213F', '#305998'],
    [
      img('product', { x: 70, y: 64, width: 50, height: 38 }),
      txt('metric', 'Verified metric', { x: 50, y: 28, font: 'Anton', fontSize: 108, motion: 'spring' }),
      txt('description', 'Add supporting source', { y: 44, fontSize: 40 }),
    ],
  ),
  preset(
    'comment',
    'Comment Response',
    'Persuasion',
    'question',
    'Authentic question and answer with product.',
    ['#212533', '#514E74'],
    [
      shape('bubble', { y: 17, width: 90, height: 17, color: '#FFFFFF', radius: 12 }),
      txt('question', 'Insert genuine question', { y: 17, width: 80, color: '#202020', fontSize: 48 }),
      img('product', { y: 53, height: 38, motion: 'spring' }),
      txt('answer', 'Answer the question', { y: 85, startFrame: 25, fontSize: 48 }),
    ],
  ),
  preset(
    'light',
    'Light & Reflection',
    'Effects',
    'detail',
    'Graphic reflection and animated light; not physical relighting.',
    ['#090D18', '#363648'],
    [
      img('reflection', { y: 83, height: 25, width: 60, rotation: 180, opacity: 0.22, motion: 'none' }),
      img('product', { y: 49, width: 65 }),
      fx('sweep', 'light', { color: '#DDEBFF', width: 110, height: 90, motion: 'sweep', opacity: 0.5 }),
    ],
  ),
  preset(
    'environment',
    'Environmental Effects',
    'Effects',
    'hook',
    'Deterministic particles and supplied environmental image.',
    ['#05365A', '#16A8AD'],
    [
      img('environment', { slot: 1, width: 110, height: 100, opacity: 0.6 }),
      fx('particles', 'particles', {
        color: '#FFFFFF',
        width: 100,
        height: 100,
        intensity: 75,
        motion: 'float',
      }),
      img('product', { motion: 'spring', rotation: -8 }),
      txt('title', 'Your headline', { y: 15, font: 'Anton', fontSize: 80 }),
    ],
  ),
  preset(
    'parallax',
    'Editorial Parallax',
    'Effects',
    'story',
    'Layered supplied photography and opposing motion.',
    ['#744B63', '#C09A9F'],
    [
      img('background', { slot: 1, width: 120, height: 100, opacity: 0.45, motion: 'zoom' }),
      shape('accent', { x: 75, y: 55, width: 50, height: 90, rotation: 18, color: '#EED2B5', opacity: 0.75 }),
      img('product', { x: 52, y: 50, motion: 'float', rotation: -5 }),
      txt('headline', 'Your story', { y: 16, font: 'Playfair Display' }),
    ],
    { zoom: 7, panX: 4, panY: 0 },
  ),
  preset(
    'montage',
    'Lifestyle Montage',
    'Effects',
    'story',
    'Three authentic lifestyle images with timed cuts.',
    ['#272820', '#686B51'],
    [
      ...Array.from({ length: 3 }, (_, i) =>
        img('scene' + i, {
          slot: i,
          startFrame: i * 50,
          endFrame: (i + 1) * 50,
          width: 100,
          height: 85,
          motion: 'zoom',
        }),
      ),
      txt('title', 'Made for your day', { y: 90, fontSize: 48 }),
    ],
  ),
  preset(
    'offer',
    'Price & Offer Reveal',
    'Conversion',
    'offer',
    'Editable current price and valid offer.',
    ['#E7B83B', '#DD612A'],
    [
      img('product', { y: 40, width: 65 }),
      shape('priceCard', { y: 80, width: 90, height: 24, color: '#171923', radius: 8, motion: 'spring' }),
      txt('price', 'Insert current price', { y: 76, font: 'Anton', fontSize: 75, startFrame: 15 }),
      txt('terms', 'Valid offer terms', { y: 88, fontSize: 36, startFrame: 25 }),
    ],
  ),
  preset(
    'bundle',
    'Bundle Showcase',
    'Conversion',
    'offer',
    'Two products with an editable bundle message.',
    ['#373D64', '#847AA5'],
    [
      img('one', { x: 32, width: 54, rotation: -8, motion: 'spring' }),
      img('two', { slot: 1, x: 68, width: 54, rotation: 8, motion: 'spring', startFrame: 12 }),
      txt('title', 'Bundle name', { y: 17 }),
      txt('offer', 'Add verified offer', { y: 83, fontSize: 52, startFrame: 25 }),
    ],
  ),
  preset(
    'cta',
    'Conversion End Card',
    'Conversion',
    'action',
    'Product, brand and clear call to action.',
    ['#161D2D', '#34455A'],
    [
      txt('brand', 'Brand name', { y: 15, fontSize: 58 }),
      img('product', { y: 46, width: 65, height: 45 }),
      shape('button', {
        y: 83,
        width: 70,
        height: 10,
        radius: 25,
        color: '#FFFFFF',
        motion: 'spring',
        startFrame: 20,
      }),
      txt('cta', 'Shop now', { y: 83, color: '#172133', fontSize: 55, startFrame: 20 }),
    ],
  ),
];
export const animationResearchBriefSchema = z
  .object({
    intent: z.string().min(1).max(80),
    category: z.string().min(1).max(80).optional(),
    availableSlots: z.number().int().min(0).max(6),
    requiredEffects: z.array(z.enum(animationMotions)).max(9).optional(),
    visualTags: z.array(z.string().min(1).max(40)).max(12).optional(),
    palette: z.array(hex).max(6).optional(),
    durationFrames: z.number().int().min(15).max(1800).optional(),
    aspect: z.enum(['9:16', '16:9', '1:1']).optional(),
    researchSummary: z.string().max(16000).optional(),
    creativeDirection: z.string().max(4000).optional(),
    approvedText: z.array(z.string().min(1).max(300)).max(24).optional(),
    sources: z.array(z.string().url().max(1500)).max(20).optional(),
  })
  .strict();
export type AnimationResearchBrief = z.infer<typeof animationResearchBriefSchema>;
export type AnimationCandidate = {
  id: string;
  name: string;
  category: string;
  intent: string;
  description: string;
  config: AnimationConfig;
  source: 'builtin' | 'saved';
  visualTags: string[];
};
const tags: Record<string, string[]> = {
  hero: ['luxury', 'cinematic', 'slow', 'warm'],
  float: ['playful', 'soft', 'floating'],
  macro: ['detail', 'cinematic', 'close-up'],
  minimal: ['minimal', 'clean', 'neutral'],
  kinetic: ['energetic', 'bold', 'fast'],
  lineup: ['colorful', 'collection'],
  features: ['technical', 'clean', 'educational'],
  ingredients: ['natural', 'soft', 'botanical'],
  steps: ['educational', 'practical'],
  breakdown: ['technical', 'educational'],
  box: ['warm', 'unboxing'],
  angles: ['technical', 'detail'],
  problem: ['practical', 'story'],
  compare: ['clean', 'technical'],
  'before-after': ['proof', 'clean'],
  review: ['warm', 'social-proof'],
  evidence: ['bold', 'technical'],
  comment: ['social-proof', 'casual'],
  light: ['luxury', 'cinematic', 'dark'],
  environment: ['energetic', 'bold'],
  parallax: ['editorial', 'cinematic'],
  montage: ['lifestyle', 'story'],
  offer: ['bold', 'fast'],
  bundle: ['playful', 'offer'],
  cta: ['clean', 'conversion'],
};
export function animationCatalog(
  saved: { id: string; config: AnimationConfig }[] = [],
): AnimationCandidate[] {
  return [
    ...animationPresets.map((p) => ({
      ...p,
      config: { ...p.config, originPresetId: p.id },
      name: p.config.name,
      source: 'builtin' as const,
      visualTags: tags[p.id] ?? [],
    })),
    ...saved.map((p) => ({
      id: 'saved:' + p.id,
      name: p.config.name,
      category: p.config.profile?.category ?? 'Saved',
      intent: p.config.profile?.intent ?? '',
      description: 'Creator-saved configuration',
      config: { ...p.config, originPresetId: 'saved:' + p.id },
      source: 'saved' as const,
      visualTags: p.config.profile?.visualTags ?? [],
    })),
  ];
}
const norm = (s: string) => s.trim().toLowerCase();
const overlap = (wanted: string[], available: string[]) =>
  wanted.length ? wanted.filter((t) => available.map(norm).includes(norm(t))).length / wanted.length : 1;
function colorSimilarity(a: string, b: string) {
  const aa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)),
    bb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return 1 - Math.sqrt(aa.reduce((sum, n, i) => sum + (n - bb[i]!) ** 2, 0)) / (Math.sqrt(3) * 255);
}
export function rankAnimations(input: AnimationResearchBrief, candidates = animationCatalog()) {
  const brief = animationResearchBriefSchema.parse(input);
  return candidates
    .flatMap((p) => {
      const slots = requiredAnimationSlots(p.config);
      const effects = p.config.layers.map((l) => l.motion);
      // Eligibility is not a score. Missing slots/effects or a conflicting intent cannot be compensated by styling.
      if (
        (p.intent && norm(p.intent) !== norm(brief.intent)) ||
        slots.some((i) => i >= brief.availableSlots) ||
        (brief.aspect && p.config.aspect !== brief.aspect) ||
        brief.requiredEffects?.some((m) => !effects.includes(m))
      )
        return [];
      const criteria: { name: string; weight: number; fit: number }[] = [
        { name: 'Creative intent', weight: 30, fit: p.intent ? 1 : 0 },
        { name: 'Asset and effect feasibility', weight: 20, fit: 1 },
      ];
      if (brief.visualTags?.length || brief.category)
        criteria.push({
          name: 'Visual direction',
          weight: 25,
          fit: brief.visualTags?.length
            ? overlap(brief.visualTags, p.visualTags)
            : Number(norm(p.category) === norm(brief.category!)),
        });
      if (brief.palette?.length) {
        const colors = [
          p.config.background.color,
          p.config.background.secondary,
          ...p.config.layers.filter((l) => l.kind !== 'image').map((l) => l.color),
        ];
        criteria.push({
          name: 'Brand palette',
          weight: 15,
          fit:
            brief.palette.reduce((n, c) => n + Math.max(...colors.map((v) => colorSimilarity(c, v))), 0) /
            brief.palette.length,
        });
      }
      if (brief.durationFrames)
        criteria.push({
          name: 'Duration',
          weight: 10,
          fit:
            Math.min(brief.durationFrames, p.config.durationFrames) /
            Math.max(brief.durationFrames, p.config.durationFrames),
        });
      const score = Math.round(
        (100 * criteria.reduce((n, c) => n + c.fit * c.weight, 0)) /
          criteria.reduce((n, c) => n + c.weight, 0),
      );
      const decision = score >= 85 && p.intent ? 'reuse' : score >= 60 ? 'adapt' : 'create';
      return [{ candidate: p, score, decision, criteria, requiredSlots: slots }];
    })
    .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));
}
export function recommendAnimations(brief: AnimationResearchBrief) {
  return rankAnimations(brief)
    .filter((r) => r.decision !== 'create')
    .map((r) => r.candidate);
}
export function validateGeneratedAnimation(raw: unknown, brief: AnimationResearchBrief) {
  const config = animationConfigSchema.parse(raw);
  if (brief.aspect && config.aspect !== brief.aspect) throw Error('Aspect does not match research brief');
  if (brief.durationFrames && config.durationFrames !== brief.durationFrames)
    throw Error('Duration does not match research brief');
  if (requiredAnimationSlots(config).some((i) => i >= brief.availableSlots))
    throw Error('Image slot unavailable');
  if (brief.requiredEffects?.some((m) => !config.layers.some((l) => l.motion === m)))
    throw Error('Required motion missing');
  const approved = new Set((brief.approvedText ?? []).map((s) => s.trim()));
  if (config.layers.some((l) => l.kind === 'text' && l.text.trim() && !approved.has(l.text.trim())))
    throw Error('On-screen text must exactly match approved research copy');
  return animationConfigSchema.parse({
    ...config,
    profile: {
      intent: brief.intent,
      category: brief.category ?? 'Custom',
      visualTags: brief.visualTags ?? [],
    },
  });
}
/** Optional independently researched plan attached to the original V2 campaign timing. */
export const animationPlanSchema = z
  .array(animationClipSchema)
  .max(12)
  .superRefine((clips, c) => {
    if (new Set(clips.map((a) => a.id)).size !== clips.length)
      c.addIssue({ code: 'custom', message: 'Duplicate animation clip ID' });
    if (clips.some((a) => a.config.aspect !== '9:16'))
      c.addIssue({ code: 'custom', message: 'UGC animation clips must be 9:16' });
  });
