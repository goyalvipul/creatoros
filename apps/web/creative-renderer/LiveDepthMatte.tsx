import React, { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import type { CaptionDepth } from '@creatoros/domain/ugc-captions';

const width = 360;
const height = 640;

export function matteAlpha(confidence: number, threshold: number, feather: number) {
  return Math.round(255 * Math.max(0, Math.min(1, (confidence / 255 - threshold + feather / 2) / feather)));
}

// The source video owns the clock. Use a small drift allowance for native decoding,
// and seek only for larger drift; repeated seeks can starve a playing decoder.
export function matteClock(sourceTime: number, matteTime: number, playing: boolean, fps: number) {
  const drift = sourceTime - matteTime;
  return {
    aligned: Math.abs(drift) <= (playing ? 2 : 0.55) / fps,
    seek: Math.abs(drift) > (playing ? 4 : 0.55) / fps,
    rate: Math.max(0.85, Math.min(1.15, 1 + drift * 2)),
  };
}

export function LiveDepthMatte({
  source,
  captions,
  matteSrc,
  depth,
  maskOnly,
}: {
  source: RefObject<HTMLDivElement | null>;
  captions: RefObject<HTMLDivElement | null>;
  matteSrc: string;
  depth: CaptionDepth;
  maskOnly?: boolean;
}) {
  const { fps } = useVideoConfig();
  const matte = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const settings = useRef({ threshold: depth.threshold, feather: depth.feather, maskOnly });
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  useLayoutEffect(() => {
    settings.current = { threshold: depth.threshold, feather: depth.feather, maskOnly };
  }, [depth.threshold, depth.feather, maskOnly]);

  useLayoutEffect(() => {
    const out = canvas.current;
    const confidence = matte.current;
    const plane = captions.current;
    const ctx = out?.getContext('2d', { willReadFrequently: true });
    if (!out || !confidence || !plane || !ctx) return;
    const buffer = document.createElement('canvas');
    buffer.width = width;
    buffer.height = height;
    const mask = buffer.getContext('2d', { willReadFrequently: true });
    if (!mask) return;
    let request = 0;
    let cancelled = false;
    let starting = false;
    let previous = '';
    let state: 'loading' | 'ready' | 'failed' = 'loading';
    let waitingSince = performance.now();
    let seekAt = -Infinity;
    const lut = new Uint8ClampedArray(256);
    let lastThreshold = -1;
    let lastFeather = -1;

    // Do not present an unmasked caption, even during a seek or buffering.
    const hide = (next: 'loading' | 'failed') => {
      plane.style.visibility = 'hidden';
      out.style.visibility = 'hidden';
      out.dataset.depthState = next;
      previous = '';
      if (state !== next) {
        state = next;
        waitingSince = performance.now();
      }
      if (next === 'failed' || performance.now() - waitingSince > 250) setStatus(next);
    };
    hide('loading');

    const draw = () => {
      if (cancelled) return;
      const original = source.current?.querySelector('video');
      if (confidence.error || original?.error) {
        hide('failed');
        return;
      }
      request = requestAnimationFrame(draw);
      if (!original || original.readyState < 2 || confidence.readyState < 1) {
        hide('loading');
        return;
      }
      const playing = !original.paused && !original.ended && !original.seeking;
      const clock = matteClock(original.currentTime, confidence.currentTime, playing, fps);
      if (!playing && !confidence.paused) confidence.pause();
      if (clock.seek && !confidence.seeking && performance.now() - seekAt >= 150) {
        seekAt = performance.now();
        confidence.currentTime = original.currentTime;
        hide('loading');
        return;
      }
      if (playing && confidence.paused && !confidence.seeking && !starting) {
        starting = true;
        void confidence
          .play()
          .catch(() => {
            if (!cancelled) hide('failed');
          })
          .finally(() => {
            starting = false;
          });
      }
      if (playing) confidence.playbackRate = original.playbackRate * clock.rate;
      if (original.seeking || confidence.seeking || confidence.readyState < 2 || !clock.aligned) {
        hide('loading');
        return;
      }
      const { threshold, feather, maskOnly } = settings.current;
      const key = [
        Math.round(original.currentTime * fps),
        Math.round(confidence.currentTime * fps),
        threshold,
        feather,
        maskOnly,
      ].join(':');
      if (key === previous && state === 'ready') return;
      try {
        if (threshold !== lastThreshold || feather !== lastFeather) {
          for (let i = 0; i < lut.length; i++) lut[i] = matteAlpha(i, threshold, feather);
          lastThreshold = threshold;
          lastFeather = feather;
        }
        mask.drawImage(confidence, 0, 0, width, height);
        const pixels = mask.getImageData(0, 0, width, height).data;
        const scale = Math.min(width / original.videoWidth, height / original.videoHeight);
        const w = original.videoWidth * scale;
        const h = original.videoHeight * scale;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(original, (width - w) / 2, (height - h) / 2, w, h);
        const image = ctx.getImageData(0, 0, width, height);
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = lut[pixels[i]!]!;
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
        // Reveal both layers together only after a valid foreground frame exists.
        out.style.visibility = 'visible';
        plane.style.visibility = maskOnly ? 'hidden' : 'visible';
        out.dataset.depthState = 'ready';
        previous = key;
        if (state !== 'ready') {
          state = 'ready';
          setStatus('ready');
        }
      } catch {
        hide('failed');
      }
    };
    request = requestAnimationFrame(draw);
    return () => {
      cancelled = true;
      cancelAnimationFrame(request);
      confidence.pause();
      plane.style.visibility = 'visible';
      out.style.visibility = 'hidden';
    };
  }, [source, captions, matteSrc, fps]);

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <video
        ref={matte}
        key={matteSrc}
        src={matteSrc}
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0 }}
      />
      <canvas
        ref={canvas}
        data-depth-matte
        width={width}
        height={height}
        style={{ width: '100%', height: '100%', visibility: 'hidden' }}
      />
      {status !== 'ready' && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: '5%',
            color: 'white',
            background: status === 'failed' ? '#933' : '#333',
            fontSize: 28,
          }}
        >
          {status === 'failed'
            ? 'Depth preview unavailable. Reload preview.'
            : 'Synchronizing depth preview…'}
        </div>
      )}
    </AbsoluteFill>
  );
}
