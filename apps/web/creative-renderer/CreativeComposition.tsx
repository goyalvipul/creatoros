import React, { useMemo, useRef } from 'react';
import {
  AbsoluteFill,
  Html5Video,
  Audio,
  Sequence,
  OffthreadVideo,
  Img,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
  getRemotionEnvironment,
  staticFile,
} from 'remotion';
import {
  captionGroups,
  sourceVideoSegments,
  type CreativeComposition as Spec,
  type CreativeOverlay,
  type VideoLayer,
  videoPoseAt,
} from '@creatoros/domain/ugc-creative';
import { AnimationScene } from './AnimationScene';
import { CaptionLayer } from './CaptionLayer';
import { LiveDepthMatte } from './LiveDepthMatte';
import { captionSpeakerTracks, speakerCaptionDesign } from '@creatoros/domain/ugc-captions';
import { useCreativeBaseFont } from './font-loader';

const media = (src: string) => (src.startsWith('asset:') ? staticFile(src.slice(6)) : src);
export type CreativeProps = {
  spec: Spec;
  src: string;
  photos: Record<string, string>;
  audioSources?: Record<string, string>;
  videoSources?: Record<string, string>;
  guides?: boolean;
  muted?: boolean;
  matteSrc?: string;
  maskOnly?: boolean;
  outputAspect?: '9:16' | '16:9' | '1:1';
};
function SpeakerCaptions({ spec }: { spec: Spec }) {
  const base = spec.style.captionDesign!;
  const tracks = useMemo(() => captionSpeakerTracks(spec.words), [spec.words]);
  const translation = spec.captionTranslation;
  const bilingual = translation?.mode === 'bilingual';
  const translatedOnly = translation?.mode === 'translated';
  return (
    <>
      {!translatedOnly &&
        tracks.map((t) => {
          const profile = spec.captionSpeakerStyles?.find((s) => s.speaker === t.speaker);
          const design = speakerCaptionDesign(base, profile);
          return (
            <CaptionLayer
              key={t.speaker ?? 'unknown'}
              words={t.words}
              design={bilingual ? { ...design, y: Math.min(73, design.y) } : design}
            />
          );
        })}
      {translation && translation.mode !== 'off' && (
        <CaptionLayer
          words={[]}
          design={{
            ...base,
            y: bilingual ? Math.min(90, base.y + 12) : base.y,
            size: bilingual ? Math.max(24, Math.round(base.size * 0.72)) : base.size,
          }}
          translation={{ ...translation, mode: 'translated' }}
        />
      )}
    </>
  );
}
function Track({
  track: t,
  spec,
  photos,
}: {
  track: CreativeOverlay;
  spec: Spec;
  photos: Record<string, string>;
}) {
  const frame = useCurrentFrame(),
    local = frame - t.startFrame,
    remaining = t.endFrame - frame;
  if (local < 0 || remaining <= 0) return null;
  const style = spec.style;
  const enter = interpolate(local, [0, 10], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const exit = Math.min(1, remaining / 6);
  const lastBeat = spec.beats.findLast((b) => b <= frame);
  const pulse =
    t.animation === 'beat' && lastBeat !== undefined ? Math.max(0, 1 - (frame - lastBeat) / 8) * 0.09 : 0;
  const scale = t.animation === 'zoom' ? 1 + 0.06 * enter : t.animation === 'beat' ? 1 + pulse : 1;
  const base: React.CSSProperties = {
    position: 'absolute',
    left: t.x + '%',
    top: t.y + '%',
    width: t.width + '%',
    transform:
      'translate(-50%, -50%) translateY(' +
      (t.animation === 'slide' ? (1 - enter) * 70 : 0) +
      'px) scale(' +
      scale +
      ')',
    opacity: t.animation === 'none' ? 1 : Math.min(enter, exit),
    fontFamily: style.font,
    fontWeight: 700,
    color: style.text,
    textAlign: 'center',
    overflowWrap: 'anywhere',
  };
  if (t.kind === 'endcard')
    return (
      <AbsoluteFill
        style={{
          background: style.primary,
          opacity: base.opacity,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 90,
          color: style.text,
          fontFamily: style.font,
          fontWeight: 700,
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 70, marginBottom: 40 }}>{t.subtitle}</div>
        <div
          style={{
            fontSize: 55,
            background: style.accent,
            color: style.primary,
            padding: 28,
            borderRadius: 20,
          }}
        >
          {t.text}
        </div>
      </AbsoluteFill>
    );
  if (t.kind === 'photo')
    return (
      <div style={base}>
        <Img
          src={media(photos[t.assetId] ?? '')}
          style={{ width: '100%', maxHeight: 850, objectFit: 'contain', borderRadius: 22 }}
        />
      </div>
    );
  if (t.kind === 'chart') {
    const max = Math.max(1, ...t.bars.map((b) => b.value));
    return (
      <div style={{ ...base, background: style.primary, padding: 30, borderRadius: 30 }}>
        <div style={{ fontSize: 42, marginBottom: 20 }}>{t.text}</div>
        {t.bars.map((b, i) => (
          <div key={i} style={{ marginBottom: 16, textAlign: 'left', fontSize: 29 }}>
            <div>
              {b.label} · {b.value}
            </div>
            <div
              style={{
                height: 28,
                width: ((100 * b.value) / max) * enter + '%',
                background: style.accent,
                borderRadius: 12,
              }}
            />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      style={{
        ...base,
        fontSize: t.kind === 'cta' ? 54 : 48,
        background: t.kind === 'cta' ? style.accent : style.primary,
        color: t.kind === 'cta' ? style.primary : style.text,
        borderRadius: 22,
        padding: 24,
        boxSizing: 'border-box',
      }}
    >
      {t.text}
    </div>
  );
}
function VideoTrack({ clip, src, muted }: { clip: VideoLayer; src: string; muted: boolean }) {
  const frame = useCurrentFrame(),
    { width, height } = useVideoConfig();
  const duration = clip.endFrame - clip.startFrame,
    n = Math.max(1, Math.min(clip.transitionFrames, Math.floor(duration / 2)));
  const enter = Math.min(1, frame / n),
    exit = Math.min(1, (duration - 1 - frame) / n);
  const pose = videoPoseAt(clip, frame);
  let opacity = pose.opacity,
    dx = 0,
    scale = 1,
    mask = 'none';
  for (const [effect, progress, direction] of [
    [clip.enter, enter, -1],
    [clip.exit, exit, 1],
  ] as const) {
    if (effect === 'fade') opacity *= progress;
    if (effect === 'slide-left') dx += direction * (1 - progress) * width;
    if (effect === 'slide-right') dx -= direction * (1 - progress) * width;
    if (effect === 'zoom') scale *= 0.7 + 0.3 * progress;
    if (effect === 'wipe') mask = 'inset(0 ' + (1 - progress) * 100 + '% 0 0)';
  }
  const style: React.CSSProperties = { width: '100%', height: '100%', objectFit: clip.fit };
  return (
    <div
      style={{
        position: 'absolute',
        left: pose.x + '%',
        top: pose.y + '%',
        width: (pose.width * width) / 100,
        height: (pose.height * height) / 100,
        transform:
          'translate(-50%,-50%) translateX(' +
          dx +
          'px) rotate(' +
          pose.rotation +
          'deg) scale(' +
          scale +
          ')',
        opacity,
        clipPath: mask,
        overflow: 'hidden',
      }}
    >
      {getRemotionEnvironment().isRendering ? (
        <OffthreadVideo
          src={media(src)}
          trimBefore={clip.trimBefore}
          volume={clip.volume}
          muted={muted || clip.volume === 0}
          style={style}
        />
      ) : (
        <Html5Video
          src={media(src)}
          trimBefore={clip.trimBefore}
          volume={clip.volume}
          muted={muted || clip.volume === 0}
          pauseWhenBuffering
          style={style}
        />
      )}
    </div>
  );
}
export function CreativeComposition({
  spec,
  src,
  photos,
  audioSources = {},
  videoSources = {},
  guides = false,
  muted = false,
  matteSrc,
  maskOnly,
}: CreativeProps) {
  const source = useRef<HTMLDivElement>(null);
  const captions = useRef<HTMLDivElement>(null);
  const liveDepth = !getRemotionEnvironment().isRendering && !!spec.captionDepth?.enabled && !!matteSrc;
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const style = spec.style;
  const fontReady = useCreativeBaseFont(
    style.font,
    spec.tracks.length > 0 ||
      !!spec.textOverlays?.length ||
      (!style.captionDesign && style.captions !== 'none'),
  );
  const group = captionGroups(spec.words).find(
    (g) => frame >= g[0]!.startFrame && frame < g.at(-1)!.endFrame,
  );
  const videoStyle: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'contain' };
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {spec.videoLayers ? (
        spec.videoLayers.map(
          (v) =>
            videoSources[v.assetId] && (
              <Sequence
                key={v.id}
                from={v.startFrame}
                durationInFrames={v.endFrame - v.startFrame}
                layout="none"
              >
                <VideoTrack clip={v} src={videoSources[v.assetId]!} muted={muted} />
              </Sequence>
            ),
        )
      ) : spec.sourceGaps?.length ? (
        sourceVideoSegments(spec).map((segment) => (
          <Sequence
            key={segment.from}
            from={segment.from}
            durationInFrames={segment.durationInFrames}
            layout="none"
          >
            {getRemotionEnvironment().isRendering ? (
              <OffthreadVideo
                src={media(src)}
                trimBefore={segment.trimBefore}
                muted={muted}
                style={videoStyle}
              />
            ) : (
              <Html5Video
                src={media(src)}
                trimBefore={segment.trimBefore}
                muted={muted}
                pauseWhenBuffering
                style={videoStyle}
              />
            )}
          </Sequence>
        ))
      ) : getRemotionEnvironment().isRendering ? (
        <OffthreadVideo src={media(src)} muted={muted} style={videoStyle} />
      ) : (
        <div ref={source} style={{ position: 'absolute', inset: 0 }}>
          <Html5Video src={media(src)} muted={muted} pauseWhenBuffering style={videoStyle} />
        </div>
      )}
      {(spec.audioTracks ?? []).map(
        (t) =>
          audioSources[t.id] && (
            <Sequence
              key={t.id}
              from={t.startFrame}
              durationInFrames={t.endFrame - t.startFrame}
              layout="none"
            >
              <Audio
                src={media(audioSources[t.id]!)}
                trimBefore={t.trimBefore}
                volume={t.volume}
                muted={muted}
                pauseWhenBuffering
              />
            </Sequence>
          ),
      )}
      {(spec.animations ?? []).map(
        (a) =>
          frame >= a.startFrame &&
          frame < a.endFrame && (
            <AnimationScene
              key={a.id}
              config={a.config}
              images={Object.fromEntries(a.assets.map((id, i) => [String(i), photos[id] ?? '']))}
              frame={frame - a.startFrame}
              clipFrames={a.endFrame - a.startFrame}
              forceOpaque={a.mode === 'replace'}
            />
          ),
      )}
      {fontReady && spec.tracks.map((t) => <Track key={t.id} track={t} spec={spec} photos={photos} />)}
      <div
        ref={captions}
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          visibility: liveDepth ? 'hidden' : 'visible',
        }}
      >
        {fontReady &&
          (spec.textOverlays ?? [])
            .filter((t) => frame >= t.startFrame && frame < t.endFrame)
            .map((t) => (
              <div
                key={t.id}
                data-timed-text-id={t.id}
                style={{
                  position: 'absolute',
                  left: t.x + '%',
                  top: t.y + '%',
                  width: t.width + '%',
                  transform: 'translate(-50%, -50%)',
                  textAlign: 'center',
                  overflowWrap: 'anywhere',
                  whiteSpace: 'pre-wrap',
                  fontFamily: style.font,
                  fontWeight: 700,
                  fontSize: t.size,
                  color: t.color,
                  textShadow: '0 2px 5px #000',
                  padding: 12,
                  borderRadius: 12,
                  background:
                    t.background +
                    Math.round(t.backgroundOpacity * 255)
                      .toString(16)
                      .padStart(2, '0'),
                }}
              >
                {t.text}
              </div>
            ))}
        {style.captionDesign &&
          style.captions !== 'none' &&
          (spec.words.some((w) => w.speaker !== undefined) && spec.captionSpeakerStyles?.length ? (
            <SpeakerCaptions spec={spec} />
          ) : (
            <CaptionLayer
              words={spec.words}
              design={style.captionDesign}
              translation={spec.captionTranslation}
            />
          ))}
        {fontReady && !style.captionDesign && style.captions !== 'none' && group && (
          <div
            style={{
              position: 'absolute',
              left: '9%',
              width: '82%',
              top: style.captionY + '%',
              transform: 'translateY(-50%)',
              fontFamily: style.font,
              fontWeight: 700,
              fontSize: style.captionSize,
              textAlign: 'center',
              lineHeight: 1.15,
              color: style.text,
              textShadow: style.captions === 'minimal' ? '0 2px 8px #000' : '0 2px 4px #000',
              background: style.captions === 'classic' ? style.primary + 'E6' : 'transparent',
              padding: 12,
              borderRadius: 16,
            }}
          >
            {group.map((w, i) => (
              <span
                key={i}
                style={{
                  display: 'inline',
                  color:
                    style.captions === 'karaoke' && frame >= w.startFrame && frame < w.endFrame
                      ? style.accent
                      : style.text,
                  textTransform: style.captions === 'bold' ? 'uppercase' : 'none',
                  background: style.captions === 'bold' ? style.primary + 'EE' : 'transparent',
                }}
              >
                {w.text}{' '}
              </span>
            ))}
          </div>
        )}
      </div>
      {liveDepth && spec.captionDepth && matteSrc && (
        <LiveDepthMatte
          source={source}
          captions={captions}
          matteSrc={media(matteSrc)}
          depth={spec.captionDepth}
          maskOnly={maskOnly}
        />
      )}
      {guides && (
        <>
          <div
            style={{
              position: 'absolute',
              top: height * 0.12,
              bottom: height * 0.22,
              left: width * 0.08,
              right: width * 0.18,
              border: '3px dashed #F4C95D',
              pointerEvents: 'none',
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: height * 0.12,
              left: width * 0.08,
              color: '#F4C95D',
              fontSize: 24,
              background: '#000',
            }}
          >
            Safe zone guide (preview only)
          </div>
        </>
      )}
    </AbsoluteFill>
  );
}
