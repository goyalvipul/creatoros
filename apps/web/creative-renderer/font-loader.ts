import { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, getRemotionEnvironment } from 'remotion';

// Explicit imports let the browser fetch only the requested face, not the whole library.
const faces: Record<string, () => Promise<unknown>> = {
  'Inter:400': () => import('@fontsource/inter/400.css'),
  'Inter:700': () => import('@fontsource/inter/700.css'),
  'Inter:900': () => import('@fontsource/inter/900.css'),
  'Montserrat:400': () => import('@fontsource/montserrat/400.css'),
  'Montserrat:700': () => import('@fontsource/montserrat/700.css'),
  'Montserrat:900': () => import('@fontsource/montserrat/900.css'),
  'Anton:400': () => import('@fontsource/anton/400.css'),
  'Bebas Neue:400': () => import('@fontsource/bebas-neue/400.css'),
  'Poppins:400': () => import('@fontsource/poppins/400.css'),
  'Poppins:700': () => import('@fontsource/poppins/700.css'),
  'Poppins:900': () => import('@fontsource/poppins/900.css'),
  'Oswald:400': () => import('@fontsource/oswald/400.css'),
  'Oswald:700': () => import('@fontsource/oswald/700.css'),
  'Barlow Condensed:400': () => import('@fontsource/barlow-condensed/400.css'),
  'Barlow Condensed:700': () => import('@fontsource/barlow-condensed/700.css'),
  'Barlow Condensed:900': () => import('@fontsource/barlow-condensed/900.css'),
  'Playfair Display:400': () => import('@fontsource/playfair-display/400.css'),
  'Playfair Display:400-italic': () => import('@fontsource/playfair-display/400-italic.css'),
  'Playfair Display:700': () => import('@fontsource/playfair-display/700.css'),
  'Playfair Display:900': () => import('@fontsource/playfair-display/900.css'),
  'Cormorant Garamond:400': () => import('@fontsource/cormorant-garamond/400.css'),
  'Cormorant Garamond:400-italic': () => import('@fontsource/cormorant-garamond/400-italic.css'),
  'Cormorant Garamond:700': () => import('@fontsource/cormorant-garamond/700.css'),
  'Caveat:400': () => import('@fontsource/caveat/400.css'),
  'Caveat:700': () => import('@fontsource/caveat/700.css'),
  'Noto Sans Devanagari:400': () => import('@fontsource/noto-sans-devanagari/400.css'),
  'Noto Sans Devanagari:700': () => import('@fontsource/noto-sans-devanagari/700.css'),
  'Noto Sans Gurmukhi:400': () => import('@fontsource/noto-sans-gurmukhi/400.css'),
  'Noto Sans Gurmukhi:700': () => import('@fontsource/noto-sans-gurmukhi/700.css'),
  'Roboto Mono:400': () => import('@fontsource/roboto-mono/400.css'),
  'Roboto Mono:700': () => import('@fontsource/roboto-mono/700.css'),
  'DM Sans:400': () => import('@fontsource/dm-sans/400.css'),
  'DM Sans:700': () => import('@fontsource/dm-sans/700.css'),
  'DM Sans:900': () => import('@fontsource/dm-sans/900.css'),
  'Archivo Black:400': () => import('@fontsource/archivo-black/400.css'),
};

const pending = new Map<string, Promise<unknown>>();
export async function loadBundledFont(family: string, weight: string, italic = false, text = 'Caption') {
  const key = family + ':' + weight + (italic ? '-italic' : '');
  const loader = faces[key];
  if (!loader) throw Error('Unknown bundled font face: ' + key);
  let promise = pending.get(key);
  if (!promise) {
    promise = loader().catch((e) => {
      pending.delete(key);
      throw e;
    });
    pending.set(key, promise);
  }
  await promise;
  await document.fonts.load((italic ? 'italic ' : '') + weight + ' 60px "' + family + '"', text);
}
export function useCreativeBaseFont(family: string, needed: boolean) {
  const [ready, setReady] = useState(!needed);
  useEffect(() => {
    if (!needed) {
      setReady(true);
      return;
    }
    let dead = false;
    setReady(false);
    const handle = getRemotionEnvironment().isRendering ? delayRender('Loading creative overlay font') : null;
    loadBundledFont(family, '700')
      .then(() => {
        if (!dead) setReady(true);
        if (handle !== null) continueRender(handle);
      })
      .catch((e) => {
        if (handle !== null) cancelRender(e);
        else if (!dead) setReady(true);
      });
    return () => {
      dead = true;
    };
  }, [family, needed]);
  return ready;
}
