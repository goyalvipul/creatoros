/** The source controls framing; a model's generation size is a separate concern. */
export type Canvas = { width: number; height: number; aspect: '9:16' | '16:9' | '1:1' };

export function resolveVideoCanvas(
  source: { width: number; height: number } | null,
  fallback: Canvas['aspect'],
): Canvas {
  if (source) {
    const { width, height } = source;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
      throw new Error('Invalid reference video dimensions.');
    const ratio = width / height;
    const supported = [
      { aspect: '9:16', ratio: 9 / 16 },
      { aspect: '16:9', ratio: 16 / 9 },
      { aspect: '1:1', ratio: 1 },
    ] as const;
    const nearest = supported.reduce((best, candidate) =>
      Math.abs(candidate.ratio - ratio) < Math.abs(best.ratio - ratio) ? candidate : best,
    );
    if (Math.abs(nearest.ratio - ratio) / ratio > 0.1)
      throw new Error('Reference video aspect ratio is unsupported by this video workflow.');
    // Source pixels are evidence, not a valid output size for every model.
    // In particular a phone video can be 464x848 while H3 needs a 9:16 canvas.
    fallback = nearest.aspect;
  }
  const [width, height] = ({ '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080] } as const)[
    fallback
  ];
  return { width, height, aspect: fallback };
}

export function canvasDirection(canvas: Canvas): string {
  return `Target delivery canvas: ${canvas.width} x ${canvas.height} pixels (${canvas.aspect}). Generate the scene in this orientation and framing from the first request. If the image model cannot output these exact pixels, use its compatible ${canvas.aspect} size. Preserve the full subject and scene without stretching. Do not request a separate AI crop or recreate the image solely to change dimensions.`;
}
