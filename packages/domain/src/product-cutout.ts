/** Conservative, deterministic edge-connected color removal for flat studio backgrounds.
 * Does not reconstruct an object or remove disconnected interior pixels.
 * Input/output alpha preserves the original subject RGB. */
export function cutoutBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: { color?: string; tolerance: number; feather: number },
) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 4_194_304 ||
    pixels.length !== width * height * 4
  )
    throw Error('Invalid cutout image');
  const out = new Uint8ClampedArray(pixels),
    size = width * height;
  const corners = [0, width - 1, (height - 1) * width, size - 1].map((i) => [
    pixels[4 * i]!,
    pixels[4 * i + 1]!,
    pixels[4 * i + 2]!,
  ]);
  const median = (a: number[]) => a.sort((a, b) => a - b)[Math.floor(a.length / 2)]!;
  const color = options.color
    ? [1, 3, 5].map((i) => parseInt(options.color!.slice(i, i + 2), 16))
    : [0, 1, 2].map((i) => median(corners.map((c) => c[i]!)));
  const distance = (i: number) =>
    Math.sqrt([0, 1, 2].reduce((n, k) => n + (pixels[4 * i + k]! - color[k]!) ** 2, 0) / 3);
  const visited = new Uint8Array(size),
    queue = new Uint32Array(size);
  let head = 0,
    tail = 0;
  const push = (i: number) => {
    if (visited[i]) return;
    visited[i] = 1;
    if (distance(i) <= options.tolerance + options.feather || pixels[4 * i + 3] === 0) queue[tail++] = i;
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (head < tail) {
    const i = queue[head++]!,
      x = i % width,
      y = Math.floor(i / width),
      d = distance(i);
    const alpha = options.feather ? Math.max(0, Math.min(1, (d - options.tolerance) / options.feather)) : 0;
    out[i * 4 + 3] = Math.round(pixels[i * 4 + 3]! * alpha);
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (y > 0) push(i - width);
    if (y < height - 1) push(i + width);
  }
  return out;
}
