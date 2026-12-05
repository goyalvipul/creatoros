/** Strings the installed MiniMax node accepts on resolution.aspect_ratio. */
export const H3_ASPECTS = [
  '1:1 (Square)',
  '2:3 (Portrait Photo)',
  '3:2 (Photo)',
  '3:4 (Portrait Standard)',
  '4:3 (Standard)',
  '9:16 (Portrait Widescreen)',
  '16:9 (Widescreen)',
  '21:9 (Ultrawide)',
] as const;

const H3_ASPECT_ALIASES: Record<string, (typeof H3_ASPECTS)[number]> = {
  '16:9 (Landscape Widescreen)': '16:9 (Widescreen)',
  '3:4 (Portrait)': '3:4 (Portrait Standard)',
  '4:3 (Landscape)': '4:3 (Standard)',
  '2:3 (Portrait)': '2:3 (Portrait Photo)',
  '3:2 (Landscape)': '3:2 (Photo)',
};

/** The name ComfyUI will accept, or null when the value is not a known frame. */
export function h3AspectRatio(value: string): (typeof H3_ASPECTS)[number] | null {
  if ((H3_ASPECTS as readonly string[]).includes(value)) return value as (typeof H3_ASPECTS)[number];
  const alias = H3_ASPECT_ALIASES[value];
  if (alias) return alias;
  if (value === '9:16' || value.startsWith('9:16')) return '9:16 (Portrait Widescreen)';
  if (value === '16:9' || value.includes('16:9')) return '16:9 (Widescreen)';
  return null;
}

/** Project-level H3 controls. Presets are a curated local-GPU menu, not worker overrides. */
export const H3_MEGAPIXEL_MODE = 'width x height (megapixels)';
export const H3_SAMPLING_MODES = ['single', 'dual', 'selflift', 'passthrough'] as const;
export type H3SamplingMode = (typeof H3_SAMPLING_MODES)[number];
export const LONG_VIDEO_H3_DEFAULTS = {
  aspect: '16:9 (Widescreen)',
  resolution: H3_MEGAPIXEL_MODE,
  megapixels: 1.5,
  upscaleBy: 1.5,
  samplingMode: 'selflift',
  transitionRatio: 0.5,
  lowresScale: 0.65,
  highresTiling: false,
  tileCount: 2,
} as const;
export const LONG_VIDEO_H3_ASPECTS = ['16:9 (Widescreen)', '9:16 (Portrait Widescreen)'] as const;
export const LONG_VIDEO_H3_MEGAPIXELS = [0.5, 0.8, 1, 1.2, 1.5] as const;
export const LONG_VIDEO_H3_PRESETS = [
  '960 x 544 (16:9)',
  '1344 x 768 (16:9)',
  '1536 x 864 (16:9)',
  '544 x 960 (9:16)',
  '768 x 1344 (9:16)',
  '864 x 1536 (9:16)',
] as const;
export function longVideoH3Resolutions(aspect: string): readonly string[] {
  const ratio = h3AspectRatio(aspect)?.split(' ')[0];
  return [H3_MEGAPIXEL_MODE, ...LONG_VIDEO_H3_PRESETS.filter((preset) => preset.endsWith(`(${ratio})`))];
}
export function validLongVideoMegapixels(value: number) {
  return Number.isFinite(value) && value >= 0.5 && value <= 1.5;
}
export function validLongVideoUpscale(value: number) {
  return Number.isFinite(value) && value >= 1 && value <= 2;
}
export function h3Canvas(aspect: string, megapixels: number, resolution: string = H3_MEGAPIXEL_MODE) {
  const preset = /^(\d+) x (\d+) \((?:16:9|9:16)\)$/.exec(resolution);
  if (preset) return { width: Number(preset[1]), height: Number(preset[2]) };
  const [w = 16, h = 9] = (h3AspectRatio(aspect) ?? aspect).split(' ')[0]!.split(':').map(Number);
  const ratio = Number.isFinite(w / h) && w / h > 0 ? w / h : 16 / 9;
  const area = megapixels * 1024 * 1024;
  const snap = (value: number) => Math.max(32, Math.round(value / 32) * 32);
  return { width: snap(Math.sqrt(area * ratio)), height: snap(Math.sqrt(area / ratio)) };
}
/** Python round uses ties-to-even, as the Easy-Media H3 latent upscaler does. */
export function h3ScaledCanvas(canvas: { width: number; height: number }, factor: number) {
  const snap = (value: number) => {
    const units = (value * factor) / 32;
    const floor = Math.floor(units);
    return Math.max(32, (units - floor === 0.5 ? floor + (floor % 2) : Math.round(units)) * 32);
  };
  return { width: snap(canvas.width), height: snap(canvas.height) };
}
export function longVideoH3Settings(input: {
  aspect?: string;
  resolution?: string;
  megapixels?: number;
  upscaleBy?: number;
  samplingMode?: string;
  transitionRatio?: number;
  lowresScale?: number;
  highresTiling?: boolean;
  tileCount?: number;
}) {
  const aspect = h3AspectRatio(input.aspect ?? LONG_VIDEO_H3_DEFAULTS.aspect);
  if (!aspect) throw new Error('Choose a supported H3 aspect ratio.');
  const resolution =
    input.resolution === '1' || input.resolution == null
      ? LONG_VIDEO_H3_DEFAULTS.resolution
      : input.resolution;
  if (!longVideoH3Resolutions(aspect).includes(resolution))
    throw new Error('Choose a resolution matching the aspect ratio.');
  const megapixels = input.megapixels ?? LONG_VIDEO_H3_DEFAULTS.megapixels;
  if (!validLongVideoMegapixels(megapixels)) throw new Error('Choose megapixels between 0.5 and 1.5.');
  const upscaleBy = input.upscaleBy ?? LONG_VIDEO_H3_DEFAULTS.upscaleBy;
  if (!validLongVideoUpscale(upscaleBy)) throw new Error('Choose an upscale factor between 1 and 2.');
  const mode = input.samplingMode ?? LONG_VIDEO_H3_DEFAULTS.samplingMode;
  if (!(H3_SAMPLING_MODES as readonly string[]).includes(mode))
    throw new Error('Choose a supported H3 sampling mode.');
  const samplingMode = mode as H3SamplingMode;
  const transitionRatio = input.transitionRatio ?? LONG_VIDEO_H3_DEFAULTS.transitionRatio;
  if (!Number.isFinite(transitionRatio) || transitionRatio < 0.05 || transitionRatio > 0.95)
    throw new Error('Choose a transition ratio between 0.05 and 0.95.');
  const lowresScale = input.lowresScale ?? LONG_VIDEO_H3_DEFAULTS.lowresScale;
  if (!Number.isFinite(lowresScale) || lowresScale < 0.25 || lowresScale > 1)
    throw new Error('Choose a low-resolution scale between 0.25 and 1.');
  const highresTiling = input.highresTiling ?? LONG_VIDEO_H3_DEFAULTS.highresTiling;
  const tileCount = input.tileCount ?? LONG_VIDEO_H3_DEFAULTS.tileCount;
  if (!Number.isInteger(tileCount) || tileCount < 2 || tileCount > 8)
    throw new Error('Choose a tile count between 2 and 8.');
  return {
    aspect,
    resolution,
    megapixels,
    upscaleBy,
    samplingMode,
    transitionRatio,
    lowresScale,
    highresTiling,
    tileCount,
  };
}
