'use client';
import { useEffect, useMemo } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import type { RefObject } from 'react';
import { CreativeComposition } from '../../../../creative-renderer/CreativeComposition';
import { CaptionSample } from '../../../../creative-renderer/CaptionLayer';
import type { CreativeComposition as Spec } from '@creatoros/domain/ugc-creative';
import type { CaptionDesign } from '@creatoros/domain/ugc-captions';

export function LivePreview({
  spec,
  src,
  photos,
  guides,
  controls,
  playerRef,
  seek,
  muted = false,
  matteSrc,
  maskOnly,
}: {
  spec: Spec;
  src: string;
  photos: Record<string, string>;
  guides: boolean;
  controls: boolean;
  playerRef: RefObject<PlayerRef | null>;
  seek?: { frame: number; serial: number };
  muted?: boolean;
  matteSrc?: string;
  maskOnly?: boolean;
}) {
  const inputProps = useMemo(
    () => ({
      spec,
      src: new URL(src, window.location.origin).href,
      photos: Object.fromEntries(
        Object.entries(photos).map(([k, v]) => [k, new URL(v, window.location.origin).href]),
      ),
      audioSources: Object.fromEntries(
        (spec.audioTracks ?? []).map((t) => [
          t.id,
          new URL('/api/v1/files/' + encodeURIComponent(t.fileId) + '/stream', window.location.origin).href,
        ]),
      ),
      guides,
      muted,
      matteSrc: matteSrc ? new URL(matteSrc, window.location.origin).href : undefined,
      maskOnly,
    }),
    [spec, src, photos, guides, muted, matteSrc, maskOnly],
  );
  useEffect(() => {
    const pause = () => {
      if (document.hidden) playerRef.current?.pause();
    };
    document.addEventListener('visibilitychange', pause);
    pause();
    return () => document.removeEventListener('visibilitychange', pause);
  }, [playerRef]);
  useEffect(() => {
    if (seek) {
      playerRef.current?.pause();
      playerRef.current?.seekTo(Math.max(0, Math.min(spec.durationFrames - 1, seek.frame)));
    }
  }, [seek, playerRef, spec.durationFrames, src]);
  return (
    <Player
      ref={playerRef}
      component={CreativeComposition}
      inputProps={inputProps}
      fps={30}
      durationInFrames={spec.durationFrames}
      compositionWidth={1080}
      compositionHeight={1920}
      controls={controls}
      initialFrame={Math.max(0, Math.min(spec.durationFrames - 1, seek?.frame ?? 0))}
      style={{ width: '100%', height: '100%' }}
    />
  );
}
export function SamplePreview({ design }: { design: CaptionDesign }) {
  return (
    <Player
      component={CaptionSample}
      inputProps={{ design: { ...design, y: 50 } }}
      compositionWidth={1080}
      compositionHeight={810}
      durationInFrames={75}
      fps={30}
      autoPlay
      loop
      controls={false}
      initialFrame={35}
      style={{ width: '100%', height: '100%' }}
    />
  );
}
