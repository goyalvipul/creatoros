import React, { useEffect, useMemo, useState } from 'react';
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  cancelRender,
  getRemotionEnvironment,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  captionFont,
  captionPhrases,
  emphasized,
  type CaptionDesign,
  type CaptionWord,
  type CaptionTranslation,
} from '@creatoros/domain/ugc-captions';
import { CaptionIcon } from './CaptionIcon';
import { loadBundledFont } from './font-loader';

const single = new Set(['Anton', 'Bebas Neue', 'Archivo Black']);
const noBlack = new Set([
  'Oswald',
  'Cormorant Garamond',
  'Caveat',
  'Noto Sans Devanagari',
  'Noto Sans Gurmukhi',
  'Roboto Mono',
]);
const weightFor = (f: string, w: string) =>
  single.has(f) ? '400' : noBlack.has(f) && w === '900' ? '700' : w;
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
const units = (s: string) =>
  Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (v) => v.segment);
const capital = (s: string, c: CaptionDesign['capitalization']) =>
  c === 'uppercase' ? s.toLocaleUpperCase() : c === 'lowercase' ? s.toLocaleLowerCase() : s;
function uploadedFamily(data: string | undefined) {
  if (!data) return '';
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data.charCodeAt(i), 16777619);
  return 'KemokemCustom' + (h >>> 0).toString(16);
}
type LayoutWord = {
  word: CaptionWord;
  text: string;
  font: string;
  weight: string;
  italic: boolean;
  strong: boolean;
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
};
function layoutGroup(
  group: CaptionWord[],
  d: CaptionDesign,
  available: number,
  maxHeight: number,
  scale: number,
) {
  const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  const gap = 12 * scale,
    pill = d.preset === 'moving-pill' ? 22 * scale : 0;
  const input = group.map((word) => {
    const strong = emphasized(word, group, d.autoEmphasis),
      preferred = strong ? d.accentFont : d.font;
    const useUpload =
      d.customFont && (d.customFont.use === 'both' || d.customFont.use === (strong ? 'accent' : 'main'));
    const base = captionFont(word.text, preferred);
    const font = useUpload && base === preferred ? uploadedFamily(d.customFont?.data) : base,
      weight = useUpload && font !== base ? '400' : weightFor(font, strong ? d.accentWeight : d.weight);
    return {
      word,
      strong,
      font,
      weight,
      text: capital(word.text, d.capitalization),
      italic:
        strong &&
        ['luxury-editorial', 'mixed-type', 'cinematic-title'].includes(d.preset) &&
        ['Playfair Display', 'Cormorant Garamond'].includes(font),
    };
  });
  let size = d.size * scale;
  let placed: LayoutWord[] = [],
    height = 0;
  // Reserve room for animated scale, stroke and shadow; measured wrapping is shared by Player and renderer.
  const lineMax = Math.max(
    1,
    available / (1 + Math.min(0.4, d.intensity * 0.18)) - 2 * (d.strokeWidth + d.padding) * scale,
  );
  for (let attempt = 0; attempt < 45; attempt++) {
    placed = [];
    height = 0;
    const rows: LayoutWord[][] = [];
    let row: LayoutWord[] = [],
      used = 0;
    for (const item of input) {
      const sz =
        size *
        (item.strong &&
        ['luxury-editorial', 'mixed-type', 'handwritten', 'kinetic-stack', 'bold-impact'].includes(d.preset)
          ? 1.28
          : 1);
      if (ctx) {
        ctx.font = (item.italic ? 'italic ' : '') + item.weight + ' ' + sz + 'px "' + item.font + '"';
      }
      const w = Math.max(
        1,
        (ctx?.measureText(item.text).width ?? units(item.text).length * sz * 0.68) +
          units(item.text).length * d.letterSpacing * scale +
          pill +
          (item.word.icon ? sz * 1.05 : 0),
      );
      const h = sz * Math.max(1.15, d.lineHeight);
      if (row.length && (used + gap + w > lineMax || d.preset === 'kinetic-stack')) {
        rows.push(row);
        row = [];
        used = 0;
      }
      row.push({ ...item, size: sz, x: 0, y: 0, w, h });
      used += (row.length > 1 ? gap : 0) + w;
    }
    if (row.length) rows.push(row);
    let fits = true;
    for (const line of rows) {
      const total = line.reduce((n, v) => n + v.w, 0) + gap * (line.length - 1);
      if (total > lineMax + 1) fits = false;
      const h = Math.max(...line.map((v) => v.h));
      let x =
        d.align === 'left'
          ? (available - lineMax) / 2
          : d.align === 'right'
            ? available - (available - lineMax) / 2 - total
            : (available - total) / 2;
      for (const v of line) {
        placed.push({ ...v, x, y: height + (h - v.h) / 2 });
        x += v.w + gap;
      }
      height += h + 4 * scale;
    }
    if ((fits && height <= maxHeight && rows.length <= 4) || size <= 1 * scale) break;
    size *= 0.88;
  }
  return { words: placed, height };
}
type CaptionLayerProps = {
  words: CaptionWord[];
  design: CaptionDesign;
  translation?: CaptionTranslation;
};

/** Sample only the caption layer, never the source video or soundtrack. */
export function CaptionLayer(props: CaptionLayerProps) {
  const strength = props.design.motionBlur ?? 0;
  if (props.design.motionBlurMode !== 'temporal' || strength === 0 || props.design.intensity === 0)
    return <CaptionLayerSample {...props} />;
  return (
    <AbsoluteFill style={{ isolation: 'isolate', pointerEvents: 'none' }}>
      {[-0.4, -0.2, 0, 0.2, 0.4].map((offset) => (
        <AbsoluteFill key={offset} style={{ opacity: 0.2, mixBlendMode: 'plus-lighter' }}>
          <CaptionLayerSample {...props} frameOffset={offset * strength} />
        </AbsoluteFill>
      ))}
    </AbsoluteFill>
  );
}

function CaptionLayerSample({
  words,
  design: d,
  translation,
  frameOffset = 0,
}: CaptionLayerProps & { frameOffset?: number }) {
  const currentFrame = useCurrentFrame(),
    frame = Math.max(0, currentFrame + frameOffset),
    { fps, width, height } = useVideoConfig();
  const [loaded, setLoaded] = useState(false);
  const fontData = d.customFont?.data;
  const family = useMemo(() => uploadedFamily(fontData), [fontData]);
  const sourceText = useMemo(
    () =>
      words
        .filter((w) => !w.hidden)
        .map((w) => w.text)
        .join(' '),
    [words],
  );
  const translationText = useMemo(
    () => (translation && translation.mode !== 'off' ? translation.cues.map((c) => c.text).join(' ') : ''),
    [translation],
  );
  const group = useMemo(() => captionPhrases(words, d.maxWords), [words, d.maxWords]);
  const current = group.find(
    (g) => frame >= g[0]!.startFrame && frame < Math.max(...g.map((w) => w.endFrame)),
  );
  useEffect(() => {
    let dead = false;
    const handle = getRemotionEnvironment().isRendering ? delayRender('Loading bundled caption fonts') : null;
    let uploaded: FontFace | undefined;
    setLoaded(false);
    const requests = new Map<string, { family: string; weight: string; italic: boolean; text: string }>();
    function add(family: string, weight: string, italic: boolean, text: string) {
      const key = family + ':' + weight + ':' + italic;
      const previous = requests.get(key);
      requests.set(key, { family, weight, italic, text: (previous?.text ?? '') + text });
    }
    // Load the normal and accent faces; only request Indic fonts for scripts present.
    for (const f of [d.font, d.accentFont]) {
      for (const w of [d.weight, d.accentWeight]) add(f, weightFor(f, w), false, sourceText || 'Caption');
      if (['Playfair Display', 'Cormorant Garamond'].includes(f))
        add(f, '400', true, sourceText || 'Caption');
    }
    for (const f of ['Noto Sans Devanagari', 'Noto Sans Gurmukhi'] as const) {
      const text = (sourceText + ' ' + translationText)
        .split(/\s+/u)
        .filter((t) => captionFont(t, 'Inter') === f)
        .join(' ');
      if (text) for (const w of [d.weight, d.accentWeight, '400']) add(f, weightFor(f, w), false, text);
    }
    if (translationText) add('Inter', '400', false, translationText);
    const custom = d.customFont;
    const loadCustom = async () => {
      if (!custom) return;
      const bytes = Uint8Array.from(atob(custom.data), (v) => v.charCodeAt(0));
      uploaded = new FontFace(family, bytes.buffer, { weight: '400', style: 'normal' });
      await uploaded.load();
      if (!dead) document.fonts.add(uploaded);
    };
    Promise.all([
      ...Array.from(requests.values(), (r) => loadBundledFont(r.family, r.weight, r.italic, r.text)),
      loadCustom(),
    ])
      .then(() => {
        if (!dead) setLoaded(true);
        if (handle !== null) continueRender(handle);
      })
      .catch((e) => {
        if (handle !== null) cancelRender(e);
        else if (!dead) setLoaded(true);
      });
    return () => {
      dead = true;
      if (uploaded) document.fonts.delete(uploaded);
    };
  }, [d.font, d.accentFont, d.weight, d.accentWeight, d.customFont, family, sourceText, translationText]);
  const scale = width / 1080;
  const maxWidth = (Math.min(d.width, 2 * Math.min(d.x, 100 - d.x) - 3) * width) / 100;
  const boxWidth = Math.max(width * 0.12, maxWidth);
  const bilingual = translation?.mode === 'bilingual';
  const maxHeight = Math.max(
    height * 0.12,
    Math.min(height * (bilingual ? 0.24 : 0.46), (2 * Math.min(d.y, 100 - d.y) * height) / 100 - 30 * scale),
  );
  const layout = useMemo(
    () => (current && loaded ? layoutGroup(current, d, boxWidth, maxHeight, scale) : null),
    [current, loaded, d, boxWidth, maxHeight, scale],
  );
  const translated =
    translation?.mode !== 'off'
      ? translation?.cues.find((c) => frame >= c.startFrame && frame < c.endFrame)
      : undefined;
  const translationDesign = useMemo<CaptionDesign>(
    () => ({
      ...d,
      preset: 'minimal-premium',
      font: 'Inter',
      accentFont: 'Inter',
      customFont: undefined,
      capitalization: 'original',
      size: Math.max(24, Math.round(d.size * (bilingual ? 0.58 : 0.85))),
      autoEmphasis: false,
      strokeWidth: 0,
      letterSpacing: 0,
      intensity: 0,
      backgroundOpacity: 0.72,
      align: 'center',
      weight: '400',
      accentWeight: '400',
    }),
    [d, bilingual],
  );
  const tl = useMemo(
    () =>
      translated && loaded
        ? layoutGroup(
            translated.text
              .split(/\s+/u)
              .map((text) => ({ text, startFrame: translated.startFrame, endFrame: translated.endFrame })),
            translationDesign,
            boxWidth,
            height * 0.16,
            scale,
          )
        : null,
    [translated, loaded, boxWidth, height, scale, translationDesign],
  );
  const mainHeight = layout?.height ?? 0,
    translatedHeight = tl?.height ?? 0;
  const mainCenter = bilingual
    ? Math.max(
        mainHeight / 2 + 12 * scale,
        Math.min(
          height - translatedHeight - mainHeight / 2 - 40 * scale,
          (d.y * height) / 100 - mainHeight * 0.15,
        ),
      )
    : (d.y * height) / 100;
  const translationCenter = bilingual
    ? Math.min(
        height - translatedHeight / 2 - 12 * scale,
        mainCenter + mainHeight / 2 + translatedHeight / 2 + 24 * scale,
      )
    : (d.y * height) / 100;
  const secondary =
    tl && translated ? (
      <div
        data-caption-drag-region
        style={{
          position: 'absolute',
          left: d.x + '%',
          top: translationCenter,
          width: boxWidth,
          height: tl.height,
          transform: 'translate(-50%,-50%)',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: -8 * scale,
            background: '#101010b8',
            borderRadius: 12 * scale,
          }}
        />
        {tl.words.map((w, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: w.x,
              top: w.y,
              width: w.w,
              height: w.h,
              fontFamily: '"' + w.font + '"',
              fontSize: w.size,
              fontWeight: 400,
              color: d.color,
              textAlign: 'center',
              whiteSpace: 'nowrap',
              lineHeight: 1.15,
            }}
          >
            {w.text}
          </div>
        ))}
      </div>
    ) : null;
  if (translation?.mode === 'translated' || !current || !layout) return secondary;
  const active = layout.words.findIndex((w) => frame >= w.word.startFrame && frame < w.word.endFrame);
  const local = frame - current[0]!.startFrame,
    remaining = Math.max(...current.map((w) => w.endFrame)) - frame;
  const animFrames = Math.max(2, Math.round(7 / d.speed)),
    enter = clamp(local / animFrames, 0, 1),
    exit = clamp(remaining / animFrames, 0, 1);
  const intro = d.preset === 'cinematic-title' || d.preset === 'luxury-editorial' ? 12 : 5;
  const groupOpacity = d.intensity === 0 ? 1 : Math.min(1, 0.45 + 0.55 * Math.min(enter, exit));
  const pill = active >= 0 ? layout.words[active] : undefined;
  const prior = active > 0 ? layout.words[active - 1] : pill;
  const progress = pill ? clamp((frame - pill.word.startFrame) / Math.max(1, 4 / d.speed), 0, 1) : 1;
  const pillT = 1 - Math.pow(1 - progress, 3);
  const pillX = pill && prior ? interpolate(pillT, [0, 1], [prior.x, pill.x]) : 0;
  const pillY = pill && prior ? interpolate(pillT, [0, 1], [prior.y, pill.y]) : 0;
  const pillW = pill && prior ? interpolate(pillT, [0, 1], [prior.w, pill.w]) : 0;
  const pillH = pill && prior ? interpolate(pillT, [0, 1], [prior.h, pill.h]) : 0;
  const isMinimal = d.preset === 'minimal-premium' || d.preset === 'typewriter';
  return (
    <>
      <div
        data-caption-drag-region
        style={{
          position: 'absolute',
          left: d.x + '%',
          top: mainCenter,
          width: boxWidth,
          height: layout.height,
          transform: 'translate(-50%,-50%) translateY(' + (1 - enter) * intro * d.intensity * scale + 'px)',
          opacity: groupOpacity,
          pointerEvents: 'none',
        }}
      >
        {d.backgroundOpacity > 0 && (
          <div
            style={{
              position: 'absolute',
              inset: -d.padding * scale,
              borderRadius: d.radius * scale,
              background: d.background,
              opacity: d.backgroundOpacity,
            }}
          />
        )}
        {d.preset === 'moving-pill' && pill && (
          <div
            style={{
              position: 'absolute',
              left: pillX,
              top: pillY,
              width: pillW,
              height: pillH,
              background: d.highlight,
              borderRadius: d.radius * scale,
              boxShadow: '0 2px 10px #0003',
            }}
          />
        )}
        {layout.words.map((v, i) => {
          const w = v.word,
            isActive = i === active,
            spoken = frame >= w.startFrame,
            elapsed = Math.max(0, frame - w.startFrame);
          const t = clamp(elapsed / (animFrames || 1), 0, 1);
          const bounce = spring({
            frame: d.motionBlurMode === 'temporal' ? elapsed * d.speed : Math.round(elapsed * d.speed),
            fps,
            config: { damping: 12, stiffness: 200, mass: 0.55 },
            durationInFrames: 14,
          });
          let transform = 'none',
            opacity = 1;
          let color = w.color ?? ((isActive || v.strong) && !isMinimal ? d.highlight : d.color);
          if (d.preset === 'moving-pill') color = w.color ?? (isActive ? d.background : d.color);
          if (d.preset === 'viral-pop' || d.preset === 'gradient-pop')
            transform = isActive
              ? 'scale(' +
                (1 + (Math.max(0, 1 - t) * 0.22 + Math.max(0, bounce - 1) * 0.3) * d.intensity) +
                ')'
              : 'none';
          if (d.preset === 'bold-impact')
            transform = isActive ? 'scale(' + (1 + (1 - t) * 0.2 * d.intensity) + ')' : 'none';
          if (d.preset === 'bold-outline')
            transform = isActive
              ? 'translateY(' +
                -5 * Math.sin(t * Math.PI) * scale * d.intensity +
                'px) scale(' +
                (1 + 0.08 * Math.sin(t * Math.PI) * d.intensity) +
                ')'
              : 'none';
          if (d.preset === 'kinetic-stack') {
            transform =
              'translateX(' +
              (!spoken ? 0 : (1 - t) * (i % 2 === 0 ? -42 : 42) * d.intensity * scale) +
              'px) rotate(' +
              (isActive ? (1 - t) * (i % 2 === 0 ? -5 : 5) : 0) * d.intensity +
              'deg)';
            opacity = spoken ? 1 : 0;
          }
          if (d.preset === 'progressive') {
            opacity = spoken ? 1 : 0;
            transform = 'translateY(' + (1 - t) * 14 * d.intensity * scale + 'px)';
          }
          if (d.preset === 'luxury-editorial') {
            opacity = spoken ? clamp(0.25 + t, 0, 1) : 0.25;
            transform = 'translateY(' + (spoken ? (1 - t) * 14 : 0) * d.intensity * scale + 'px)';
          }
          if (d.preset === 'mixed-type') {
            opacity = spoken ? 1 : 0.35;
            transform =
              v.strong && isActive
                ? 'rotate(' +
                  -4 * (1 - t) * d.intensity +
                  'deg) scale(' +
                  (1 + 0.13 * Math.sin(t * Math.PI) * d.intensity) +
                  ')'
                : 'none';
          }
          if (d.preset === 'cinematic-title') {
            opacity = spoken ? clamp(0.25 + t, 0, 1) : 0.2;
            transform = 'scaleX(' + (1 + (spoken ? (1 - t) * 0.11 : 0) * d.intensity) + ')';
          }
          if (d.preset === 'neon-glow')
            transform = isActive ? 'scale(' + (1 + 0.09 * Math.sin(t * Math.PI) * d.intensity) + ')' : 'none';
          if (d.preset === 'word-spotlight') opacity = isActive ? 1 : 0.28;
          if (d.preset === 'minimal-premium') opacity = isActive ? 1 : spoken ? 0.94 : 0.72;
          if (d.preset === 'typewriter') opacity = spoken ? 1 : 0;
          if (d.preset === 'handwritten')
            transform = isActive ? 'rotate(' + -3 * (1 - t) * d.intensity + 'deg)' : 'none';
          if (d.preset === 'glitch-impact' && isActive && elapsed < 5)
            transform = 'translateX(' + Math.sin(elapsed * 5) * 6 * d.intensity * scale + 'px)';
          if (w.animation && w.animation !== 'inherit') {
            transform = 'none';
            opacity = spoken ? 1 : 0;
            if (w.animation === 'pop' && isActive)
              transform = 'scale(' + (1 + 0.22 * (1 - t) * d.intensity) + ')';
            if (w.animation === 'slide' && isActive)
              transform = 'translateX(' + -30 * (1 - t) * scale * d.intensity + 'px)';
            if (w.animation === 'bounce' && isActive)
              transform = 'translateY(' + -16 * Math.sin(t * Math.PI) * scale * d.intensity + 'px)';
            if (w.animation === 'shake' && isActive)
              transform = 'translateX(' + Math.sin(elapsed * 2.4) * 8 * (1 - t) * scale * d.intensity + 'px)';
            if (w.animation === 'spin' && isActive)
              transform = 'rotate(' + -22 * (1 - t) * d.intensity + 'deg)';
            if (w.animation === 'fade' && isActive) opacity = t;
          }
          // A short exposure blur only during moving frames, not the entire caption.
          const blur =
            (d.motionBlurMode === 'temporal' ? 0 : (d.motionBlur ?? 0)) *
            scale *
            d.intensity *
            (transform === 'none' || !isActive ? 0 : Math.max(0, 1 - t) * 7);
          const glyphs = units(v.text),
            text =
              d.preset === 'typewriter' && isActive && (!w.animation || w.animation === 'inherit')
                ? glyphs
                    .slice(
                      0,
                      Math.max(
                        1,
                        Math.ceil(
                          glyphs.length * clamp((elapsed + 1) / Math.max(1, w.endFrame - w.startFrame), 0, 1),
                        ),
                      ),
                    )
                    .join('')
                : v.text;
          const glitch =
            d.preset === 'glitch-impact' &&
            isActive &&
            elapsed < 5 &&
            (!w.animation || w.animation === 'inherit')
              ? '3px 0 #ff397a,-3px 0 #4ef5ff,'
              : '';
          const glow =
            d.glow * scale * (d.preset === 'neon-glow' && isActive ? 0.6 + 0.4 * Math.sin(t * Math.PI) : 1);
          const shadows =
            glitch +
            '0 ' +
            2 * scale +
            'px ' +
            d.shadowBlur * scale +
            'px ' +
            d.shadow +
            (glow > 0 && isActive ? ',0 0 ' + glow + 'px ' + d.highlight : '');
          const gradient = d.gradient && (isActive || v.strong);
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: v.x,
                top: v.y,
                width: v.w,
                height: v.h,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                transform,
                filter: blur > 0.05 ? 'blur(' + blur + 'px)' : undefined,
                gap: v.word.icon ? 4 * scale : 0,
                opacity,
                fontFamily: '"' + v.font + '"',
                fontWeight: v.weight,
                fontStyle: v.italic ? 'italic' : 'normal',
                fontSize: v.size,
                lineHeight: d.lineHeight,
                letterSpacing: d.letterSpacing * scale,
                whiteSpace: 'nowrap',
                color,
                WebkitTextStroke: d.strokeWidth * scale + 'px ' + d.stroke,
                paintOrder: 'stroke fill',
                textShadow: shadows,
                transformOrigin: 'center',
                ...(gradient
                  ? {
                      backgroundImage: 'linear-gradient(100deg,' + d.highlight + ',' + d.gradientEnd + ')',
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      WebkitTextStroke: '0',
                      textShadow: 'none',
                    }
                  : {}),
              }}
            >
              {text}
              {w.icon && (
                <CaptionIcon icon={w.icon} size={v.size * 0.85} progress={spoken ? Math.min(1, bounce) : 0} />
              )}
              {d.preset === 'typewriter' &&
              isActive &&
              (!w.animation || w.animation === 'inherit') &&
              Math.floor(elapsed / 3) % 2 === 0 ? (
                <span style={{ color: d.highlight, position: 'absolute', right: -4 }}>▏</span>
              ) : null}
              {(d.preset === 'animated-underline' ||
                d.preset === 'handwritten' ||
                d.preset === 'luxury-editorial') &&
                (isActive || v.strong) && (
                  <div
                    style={{
                      position: 'absolute',
                      height: Math.max(2, 4 * scale),
                      background: d.highlight,
                      left: '4%',
                      bottom: 0,
                      width: 92 * (spoken ? Math.min(1, t * 1.6) : 0) + '%',
                      borderRadius: 10,
                    }}
                  />
                )}
            </div>
          );
        })}
      </div>
      {secondary}
    </>
  );
}
const sampleWords = [
  { text: 'Find', startFrame: 0, endFrame: 15 },
  { text: 'your', startFrame: 15, endFrame: 30 },
  { text: 'signature', startFrame: 30, endFrame: 53, emphasis: true },
  { text: 'style.', startFrame: 53, endFrame: 75 },
];
export function CaptionSample({ design }: { design: CaptionDesign }) {
  return (
    <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 35% 15%, #6f5b52, #20242c 65%)' }}>
      <CaptionLayer words={sampleWords} design={design} />
    </AbsoluteFill>
  );
}
