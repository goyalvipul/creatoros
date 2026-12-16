import React, { useEffect, useState } from 'react';
import { loadBundledFont } from './font-loader';
import {
  AbsoluteFill,
  Audio,
  Img,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  spring,
  getRemotionEnvironment,
  delayRender,
  continueRender,
  cancelRender,
} from 'remotion';
import { type AnimationConfig, type AnimationLayer } from '@creatoros/domain/animation';

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const media = (src: string) => (src.startsWith('asset:') ? staticFile(src.slice(6)) : src);
function pose(l: AnimationLayer, local: number) {
  const base = { frame: 0, x: l.x, y: l.y, scale: l.scale, rotation: l.rotation, opacity: l.opacity };
  const frames = [base, ...l.keyframes];
  const a = frames.findLast((k) => k.frame <= local) ?? base;
  const b = frames.find((k) => k.frame > local);
  if (!b) return a;
  const t = clamp((local - a.frame) / (b.frame - a.frame));
  const ease = t * t * (3 - 2 * t);
  const lerp = (x: number, y: number) => x + (y - x) * ease;
  return {
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    scale: lerp(a.scale, b.scale),
    rotation: lerp(a.rotation, b.rotation),
    opacity: lerp(a.opacity, b.opacity),
  };
}
function Layer({
  l,
  frame,
  src,
  width,
  height,
}: {
  l: AnimationLayer;
  frame: number;
  src?: string;
  width: number;
  height: number;
}) {
  const local = frame - l.startFrame,
    remaining = l.endFrame - frame;
  if (local < 0 || remaining <= 0) return null;
  const p = pose(l, local),
    enter = clamp((local * l.speed) / 15),
    out = clamp((remaining * l.speed) / 12);
  const power = l.intensity / 100;
  let dx = 0,
    dy = 0,
    scale = p.scale,
    rotation = p.rotation,
    opacity = p.opacity;
  if (l.motion === 'fade') opacity *= enter;
  if (l.motion === 'slide') {
    dx = (1 - enter) * -width * 0.35 * power;
    opacity *= enter;
  }
  if (l.motion === 'zoom') scale *= 1 + power * 0.35 * clamp(local / (l.endFrame - l.startFrame));
  if (l.motion === 'spring') {
    scale *=
      0.65 + 0.35 * spring({ frame: local * l.speed, fps: 30, config: { damping: 14, stiffness: 110 } });
    opacity *= enter;
  }
  if (l.motion === 'float') dy = Math.sin((local * l.speed) / 18) * height * 0.035 * power;
  if (l.motion === 'rotate') rotation += local * l.speed * 0.8 * power;
  if (l.motion === 'pulse') scale *= 1 + Math.sin((local * l.speed) / 9) * 0.08 * power;
  if (l.motion === 'sweep') dx = (local / (l.endFrame - l.startFrame) - 0.5) * width * 1.5;
  if (l.exit === 'fade') opacity *= out;
  if (l.exit === 'slide') dx += (1 - out) * width * 0.4;
  if (l.exit === 'zoom') scale *= 0.5 + 0.5 * out;
  const style: React.CSSProperties = {
    position: 'absolute',
    left: p.x + '%',
    top: p.y + '%',
    width: l.width + '%',
    height: l.height + '%',
    opacity,
    transform:
      'translate(-50%, -50%) translate(' +
      dx +
      'px,' +
      dy +
      'px) rotate(' +
      rotation +
      'deg) scale(' +
      scale +
      ')',
    borderRadius: l.radius + '%',
    color: l.color,
    display: 'flex',
    alignItems: 'center',
    justifyContent: l.align === 'left' ? 'flex-start' : l.align === 'right' ? 'flex-end' : 'center',
    textAlign: l.align,
    boxSizing: 'border-box',
  };
  if (l.kind === 'image')
    return (
      <div style={style}>
        {src ? (
          <Img
            src={media(src)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              borderRadius: l.radius + '%',
              filter: 'drop-shadow(0 ' + l.shadow / 2 + 'px ' + l.shadow + 'px #0008)',
            }}
          />
        ) : (
          <div
            style={{
              width: '70%',
              height: '75%',
              border: '3px solid #ffffff99',
              borderRadius: 24,
              background: 'linear-gradient(135deg,#ffffff44,#11111133)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'sans-serif',
              fontSize: 40,
              color: '#fff',
              textAlign: 'center',
            }}
          >
            Image {l.slot + 1}
            <br />
            Preview placeholder
          </div>
        )}
      </div>
    );
  if (l.kind === 'text')
    return (
      <div
        style={{
          ...style,
          fontFamily: l.font,
          fontSize: (l.fontSize * width) / 1080,
          fontWeight: l.font === 'Anton' ? 400 : 700,
          lineHeight: 1.12,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          textShadow: l.shadow ? '0 2px ' + l.shadow / 2 + 'px #0008' : undefined,
        }}
      >
        {l.text}
      </div>
    );
  if (l.kind === 'light')
    return (
      <div
        style={{
          ...style,
          background: 'radial-gradient(ellipse,' + l.color + ' 0%,transparent 70%)',
          mixBlendMode: 'screen',
          pointerEvents: 'none',
        }}
      />
    );
  if (l.kind === 'particles')
    return (
      <div style={style}>
        {Array.from({ length: Math.max(1, Math.round(l.intensity / 2)) }, (_, i) => {
          const x = (i * 37.37 + local * l.speed * 0.25) % 100,
            y = (i * 61.13 - ((local * l.speed * 0.55) % 100) + 100) % 100;
          return (
            <span
              key={i}
              style={{
                position: 'absolute',
                left: x + '%',
                top: y + '%',
                width: 6 + (i % 5) * 3,
                height: 6 + (i % 5) * 3,
                borderRadius: '50%',
                background: l.color,
                opacity: 0.25 + 0.6 * (0.5 + 0.5 * Math.sin(i + local / 14)),
              }}
            />
          );
        })}
      </div>
    );
  return (
    <div
      style={{
        ...style,
        background: l.color,
        boxShadow: l.shadow ? '0 ' + l.shadow / 3 + 'px ' + l.shadow + 'px #0006' : undefined,
      }}
    />
  );
}
export function AnimationScene({
  config,
  images,
  frame,
  clipFrames,
  forceOpaque = false,
}: {
  config: AnimationConfig;
  images: Record<string, string>;
  frame: number;
  clipFrames: number;
  forceOpaque?: boolean;
}) {
  const { width, height } = useVideoConfig();
  const fontKey = JSON.stringify(
    [...new Set(config.layers.filter((l) => l.kind === 'text').map((l) => l.font))].sort(),
  );
  const [loadedFonts, setLoadedFonts] = useState('');
  useEffect(() => {
    let dead = false;
    const fonts = JSON.parse(fontKey) as string[];
    const handle = getRemotionEnvironment().isRendering
      ? delayRender('Loading shared animation fonts')
      : null;
    Promise.all(fonts.map((font) => loadBundledFont(font, font === 'Anton' ? '400' : '700')))
      .then(() => {
        if (!dead) setLoadedFonts(fontKey);
        if (handle !== null) continueRender(handle);
      })
      .catch((e) => {
        if (handle !== null) cancelRender(e);
        else if (!dead) setLoadedFonts(fontKey);
      });
    return () => {
      dead = true;
    };
  }, [fontKey]);

  const f = Math.min(
    config.durationFrames - 1,
    Math.max(0, (frame * (config.durationFrames - 1)) / Math.max(1, clipFrames - 1)),
  );
  const t = clamp(f / Math.max(1, config.durationFrames - 1));
  const bg = config.background;
  const background =
    bg.kind === 'gradient'
      ? 'linear-gradient(' + bg.angle + 'deg,' + bg.color + ',' + bg.secondary + ')'
      : bg.kind === 'solid' || forceOpaque
        ? bg.color
        : 'transparent';
  return (
    <AbsoluteFill style={{ background, overflow: 'hidden', pointerEvents: 'none' }}>
      {bg.kind === 'image' && images[String(bg.slot)] && (
        <Img
          src={media(images[String(bg.slot)]!)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute' }}
        />
      )}
      <AbsoluteFill
        style={{
          transform:
            'translate(' +
            config.camera.panX * t +
            '%, ' +
            config.camera.panY * t +
            '%) scale(' +
            (1 + (config.camera.zoom * t) / 100) +
            ')',
        }}
      >
        {config.layers
          .filter((l) => l.kind !== 'text' || loadedFonts === fontKey)
          .map((l) => (
            <Layer key={l.id} l={l} frame={f} src={images[String(l.slot)]} width={width} height={height} />
          ))}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
export function AnimationPlayerScene({
  config,
  images,
  soundtrack,
}: {
  config: AnimationConfig;
  images: Record<string, string>;
  soundtrack?: { src: string; volume: number };
}) {
  const frame = useCurrentFrame();
  return (
    <>
      <AnimationScene config={config} images={images} frame={frame} clipFrames={config.durationFrames} />
      {soundtrack && <Audio src={media(soundtrack.src)} volume={soundtrack.volume} />}
    </>
  );
}
