/** Single HTTP byte range for browser media playback, including Safari's bytes=0-1 probe. */
export function videoByteRange(header: string | undefined, size: number) {
  if (header === undefined) return { status: 200 as const, start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return { status: 416 as const };
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last)))
    return { status: 416 as const };
  if (first === null) {
    if (!last) return { status: 416 as const };
    return { status: 206 as const, start: Math.max(0, size - last), end: size - 1 };
  }
  const end = Math.min(last ?? size - 1, size - 1);
  if (first >= size || end < first) return { status: 416 as const };
  return { status: 206 as const, start: first, end };
}
