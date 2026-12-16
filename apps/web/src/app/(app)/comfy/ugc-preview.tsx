'use client';
import { useEffect, useRef, useState, type RefObject } from 'react';
import dynamic from 'next/dynamic';
import type { PlayerRef } from '@remotion/player';
import type { CreativeComposition } from '@creatoros/domain/ugc-creative';
import { post } from '@/lib/api';

const LivePreview = dynamic(() => import('./ugc-preview-player').then((m) => m.LivePreview), {
  ssr: false,
  loading: () => (
    <div role="status" className="flex h-full items-center justify-center p-4 text-xs text-white">
      Loading video player…
    </div>
  ),
});
export const SamplePreview = dynamic(() => import('./ugc-preview-player').then((m) => m.SamplePreview), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-xs text-white">Loading animation…</div>
  ),
});
const emptyPhotos: Record<string, string> = {};
export function useUgcPreviewPolicy() {
  const [policy, setPolicy] = useState({ ready: false, light: true, visible: true });
  useEffect(() => {
    const touch = window.matchMedia('(pointer: coarse)'),
      small = window.matchMedia('(max-width: 768px)'),
      installed = window.matchMedia('(display-mode: standalone)'),
      reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () =>
      setPolicy({
        ready: true,
        light:
          touch.matches ||
          small.matches ||
          installed.matches ||
          reduced.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true,
        visible: !document.hidden,
      });
    update();
    for (const q of [touch, small, installed, reduced]) q.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      for (const q of [touch, small, installed, reduced]) q.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return policy;
}
export function DeferredUgcPreview({
  spec,
  photos = emptyPhotos,
  guides,
  controls = true,
  playerRef,
  seek,
  forceOriginal = false,
  muted = false,
  matteSrc,
  maskOnly,
}: {
  spec: CreativeComposition;
  photos?: Record<string, string>;
  guides: boolean;
  controls?: boolean;
  playerRef: RefObject<PlayerRef | null>;
  seek?: { frame: number; serial: number };
  forceOriginal?: boolean;
  muted?: boolean;
  matteSrc?: string;
  maskOnly?: boolean;
}) {
  const policy = useUgcPreviewPolicy();
  const [suspended, setSuspended] = useState(false);
  const [requested, setRequested] = useState(false),
    [explicitQuality, setQuality] = useState<'light' | 'original' | null>(null);
  const [readyId, setReadyId] = useState(''),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  const target = useRef<HTMLDivElement>(null);
  const quality = forceOriginal ? 'original' : (explicitQuality ?? (policy.light ? 'light' : 'original'));
  const id = spec.sourceExportId;
  // Desktop initializes only when the preview enters view; PWA/mobile requires explicit play/seek.
  useEffect(() => {
    if (!policy.ready || policy.light || requested || suspended || !target.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRequested(true);
          observer.disconnect();
        }
      },
      { rootMargin: '0px' },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [policy.ready, policy.light, requested, suspended]);
  useEffect(() => {
    if (seek) {
      setSuspended(false);
      setRequested(true);
    }
  }, [seek]);
  useEffect(() => {
    if (!requested || quality !== 'light' || !policy.visible || readyId === id) return;
    let dead = false;
    setError('');
    void post<{ ready: boolean }>('/comfy/ugc/exports/' + encodeURIComponent(id) + '/prepare-preview', {})
      .then((r) => {
        if (!r.ready) throw Error('Preview unavailable');
        if (!dead) setReadyId(id);
      })
      .catch((e) => {
        if (!dead) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      dead = true;
    };
  }, [requested, quality, id, retry, policy.visible, readyId]);
  const canPlay = requested && (quality === 'original' || readyId === id);
  const src =
    '/api/v1/comfy/ugc/exports/' + encodeURIComponent(id) + (quality === 'light' ? '?preview=1' : '');
  return (
    <div ref={target} className="relative w-full">
      <div data-preview-frame className="relative aspect-[9/16] overflow-hidden bg-black">
        {canPlay ? (
          <LivePreview
            key={id + ':' + quality}
            spec={spec}
            src={src}
            photos={photos}
            guides={guides}
            controls={controls}
            playerRef={playerRef}
            seek={seek}
            muted={muted}
            matteSrc={matteSrc}
            maskOnly={maskOnly}
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-white">
            {!requested ? (
              <>
                <b className="text-sm">Video preview</b>
                <span className="text-xs text-white/70">
                  {policy.light ? 'Lightweight mode · loads only when requested' : 'Load the live preview'}
                </span>
                <button
                  type="button"
                  className="rounded-lg bg-white px-3 py-2 text-sm font-semibold text-black"
                  onClick={() => {
                    setSuspended(false);
                    setRequested(true);
                  }}
                >
                  Load preview
                </button>
              </>
            ) : error ? (
              <>
                <span role="alert" className="text-xs">
                  {error}
                </span>
                <button
                  type="button"
                  className="rounded border border-white px-3 py-2 text-xs"
                  onClick={() => setRetry((n) => n + 1)}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="rounded border border-white px-3 py-2 text-xs"
                  onClick={() => setQuality('original')}
                >
                  Use original quality
                </button>
              </>
            ) : (
              <span role="status" className="text-xs">
                Preparing 360p playback preview…
              </span>
            )}
          </div>
        )}
      </div>
      {!forceOriginal && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-panel p-1 text-xs text-muted">
          <label>
            Preview quality{' '}
            <select
              aria-label="Preview quality"
              className="rounded border border-border bg-panel2 p-1"
              value={quality}
              onChange={(e) => {
                playerRef.current?.pause();
                setQuality(e.target.value as 'light' | 'original');
                setError('');
              }}
            >
              <option value="light">360p lightweight</option>
              <option value="original">Original</option>
            </select>
          </label>
          {requested && (
            <button
              type="button"
              className="underline"
              onClick={() => {
                playerRef.current?.pause();
                setRequested(false);
                setSuspended(true);
              }}
            >
              Unload
            </button>
          )}
        </div>
      )}
    </div>
  );
}
