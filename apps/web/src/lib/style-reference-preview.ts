'use client';

import { useEffect, useState } from 'react';

type EncodedImage = { mime: string; base64: string };
type PreviewInput = File | EncodedImage;
const limit = 2 * 1024 * 1024;

function rasterMime(mime: string) {
  switch (mime) {
    case 'image/png':
      return 'image/png';
    case 'image/jpeg':
      return 'image/jpeg';
    case 'image/webp':
      return 'image/webp';
    default:
      throw new Error('Unsupported reference image type.');
  }
}

/** Decode media as bytes, not as a URL or document. Only fixed raster MIME types are permitted. */
export async function rasterPreviewBlob(input: PreviewInput): Promise<Blob> {
  const local = input instanceof Blob;
  const mime = rasterMime(local ? input.type : input.mime);
  let bytes: Uint8Array<ArrayBuffer>;
  if (local) {
    if (!input.size || input.size > limit) throw new Error('Invalid reference image size.');
    bytes = new Uint8Array(await input.arrayBuffer());
  } else {
    if (!input.base64 || input.base64.length > Math.ceil(limit / 3) * 4)
      throw new Error('Invalid reference image size.');
    const decoded = atob(input.base64);
    if (!decoded.length || decoded.length > limit) throw new Error('Invalid reference image size.');
    bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  }
  const signature =
    mime === 'image/png'
      ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
      : mime === 'image/jpeg'
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : [82, 73, 70, 70].every((byte, index) => bytes[index] === byte) &&
          [87, 69, 66, 80].every((byte, index) => bytes[index + 8] === byte);
  if (!signature) throw new Error('Invalid reference image signature.');
  return new Blob([bytes], { type: mime });
}

/** Browser-created object URLs are scoped to the validated raster Blob and revoked on cleanup. */
export function useStyleReferencePreview(input: PreviewInput | null | undefined) {
  const [preview, setPreview] = useState<{ input: PreviewInput; url: string; error: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!input) return;
    let cancelled = false;
    let url: string | undefined;
    void rasterPreviewBlob(input)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ input, url, error: false });
      })
      .catch(() => {
        if (!cancelled) setPreview({ input, url: '', error: true });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [input]);
  return preview && preview.input === input
    ? { url: preview.url, error: preview.error }
    : { url: '', error: false };
}
