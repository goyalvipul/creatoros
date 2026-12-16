import React, { useEffect, useRef, useState, type RefObject } from 'react';
import { AbsoluteFill, Html5Video, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionDepth } from '@creatoros/domain/ugc-captions';

const width = 360;
const height = 640;

export function matteAlpha(confidence: number, threshold: number, feather: number) {
  return Math.round(255 * Math.max(0, Math.min(1, (confidence / 255 - threshold + feather / 2) / feather)));
}

export function LiveDepthMatte({
  source,
  matteSrc,
  depth,
  maskOnly,
}: {
  source: RefObject<HTMLDivElement | null>;
  matteSrc: string;
  depth: CaptionDepth;
  maskOnly?: boolean;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const matte = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const out = canvas.current;
    const ctx = out?.getContext('2d', { willReadFrequently: true });
    if (!out || !ctx) return;
    let request = 0;
    let cancelled = false;
    if (!scratch.current) {
      scratch.current = document.createElement('canvas');
      scratch.current.width = width;
      scratch.current.height = height;
    }
    const buffer = scratch.current;
    const mask = buffer.getContext('2d', { willReadFrequently: true });
    if (!mask) return;
    const draw = () => {
      if (cancelled) return;
      const original = source.current?.querySelector('video');
      const confidence = matte.current?.querySelector('video');
      const time = frame / fps;
      if (confidence?.error || original?.error) {
        ctx.clearRect(0, 0, width, height);
        setFailed(true);
        return;
      }
      if (
        !original ||
        !confidence ||
        original.readyState < 2 ||
        confidence.readyState < 2 ||
        original.seeking ||
        confidence.seeking ||
        Math.abs(original.currentTime - confidence.currentTime) > 1.5 / fps ||
        Math.abs(confidence.currentTime - time) > 2 / fps
      ) {
        ctx.clearRect(0, 0, width, height);
        request = requestAnimationFrame(draw);
        return;
      }
      try {
        mask.drawImage(confidence, 0, 0, width, height);
        const pixels = mask.getImageData(0, 0, width, height).data;
        const scale = Math.min(width / original.videoWidth, height / original.videoHeight);
        const w = original.videoWidth * scale;
        const h = original.videoHeight * scale;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(original, (width - w) / 2, (height - h) / 2, w, h);
        const image = ctx.getImageData(0, 0, width, height);
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = matteAlpha(pixels[i]!, depth.threshold, depth.feather);
          if (maskOnly) {
            image.data[i] = alpha;
            image.data[i + 1] = alpha;
            image.data[i + 2] = alpha;
            image.data[i + 3] = 255;
          } else {
            image.data[i + 3] = Math.round((image.data[i + 3]! * alpha) / 255);
          }
        }
        ctx.putImageData(image, 0, 0);
        setFailed(false);
      } catch {
        ctx.clearRect(0, 0, width, height);
        setFailed(true);
      }
    };
    request = requestAnimationFrame(draw);
    return () => {
      cancelled = true;
      cancelAnimationFrame(request);
    };
  }, [source, matteSrc, frame, fps, depth.threshold, depth.feather, maskOnly]);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div ref={matte} style={{ position: 'absolute', inset: 0, opacity: 0 }}>
        <Html5Video key={matteSrc} src={matteSrc} muted pauseWhenBuffering />
      </div>
      <canvas
        ref={canvas}
        data-depth-matte
        width={width}
        height={height}
        style={{ width: '100%', height: '100%' }}
      />
      {failed && (
        <div style={{ position: 'absolute', bottom: '5%', color: 'white', background: '#933', fontSize: 28 }}>
          Depth preview unavailable. Check the cached matte and reload preview.
        </div>
      )}
    </AbsoluteFill>
  );
}
