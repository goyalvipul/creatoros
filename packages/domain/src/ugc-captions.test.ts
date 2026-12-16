import { describe, it, expect } from 'vitest';
import {
  captionPresets,
  captionFonts,
  captionDesignSchema,
  captionPhrases,
  emphasized,
  captionFont,
  importCaptionSrt,
  exportCaptionSrt,
  defaultCaptionDesign,
} from './ugc-captions';
import { creativeRecipeSchema, captionDraftsSchema, newCreativeComposition } from './ugc-creative';
const source = '11111111-1111-4111-8111-111111111111';
describe('professional caption engine', () => {
  it('has seventeen distinct validated presets and fifteen bundled font families', () => {
    expect(captionPresets).toHaveLength(17);
    expect(new Set(captionPresets.map((p) => p.id)).size).toBe(17);
    expect(captionFonts).toHaveLength(15);
    for (const p of captionPresets) expect(captionDesignSchema.safeParse(p.design).success).toBe(true);
  });
  it('respects punctuation, forced split/join, silence and word count', () => {
    const w = [
      { text: 'Hello.', startFrame: 0, endFrame: 10 },
      { text: 'World', startFrame: 10, endFrame: 20, joinPrevious: true },
      { text: 'Again', startFrame: 20, endFrame: 30, breakBefore: true },
      { text: 'Later', startFrame: 50, endFrame: 60 },
    ];
    expect(captionPhrases(w, 2).map((g) => g.map((x) => x.text))).toEqual([
      ['Hello.', 'World'],
      ['Again'],
      ['Later'],
    ]);
  });
  it('preserves manual emphasis and chooses Indic fonts', () => {
    const w = [
      { text: 'my', startFrame: 0, endFrame: 5 },
      { text: 'signature', startFrame: 5, endFrame: 20 },
    ];
    expect(emphasized(w[1]!, w, true)).toBe(true);
    expect(emphasized({ ...w[1]!, emphasis: false }, w, true)).toBe(false);
    expect(captionFont('नमस्ते', 'Anton')).toBe('Noto Sans Devanagari');
    expect(captionFont('ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ', 'Anton')).toBe('Noto Sans Gurmukhi');
  });
  it('imports and exports SRT at the source frame boundaries with estimated word times', () => {
    const s =
      '1\n00:00:00,000 --> 00:00:01,000\nHello world\n\n2\n00:00:02,000 --> 00:00:03,000\nਸਤਿ ਸ੍ਰੀ ਅਕਾਲ\n';
    const words = importCaptionSrt(s, 120);
    expect(words.length).toBe(5);
    expect(words[1]?.endFrame).toBe(30);
    expect(words[2]?.startFrame).toBe(60);
    expect(exportCaptionSrt(words)).toContain('00:00:02,000 --> 00:00:03,000');
    expect(() => importCaptionSrt(s, 60)).toThrow();
    expect(() => importCaptionSrt('', 100)).toThrow();
  });
  it('validates a transcript-only recipe and prevents cross-source drafts', () => {
    const c = newCreativeComposition(source, 300);
    c.style.captionDesign = defaultCaptionDesign;
    c.autoTranscribe = true;
    expect(creativeRecipeSchema.safeParse({ composition: c, photos: [], transcriptOnly: true }).success).toBe(
      true,
    );
    expect(
      creativeRecipeSchema.safeParse({
        composition: { ...c, autoTranscribe: false },
        photos: [],
        transcriptOnly: true,
      }).success,
    ).toBe(false);
    expect(captionDraftsSchema.safeParse({ [source]: c }).success).toBe(true);
    expect(captionDraftsSchema.safeParse({ '22222222-2222-4222-8222-222222222222': c }).success).toBe(false);
  });
});
