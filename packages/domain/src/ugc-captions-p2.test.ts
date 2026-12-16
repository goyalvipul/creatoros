import { describe, it, expect } from 'vitest';
import {
  assignCaptionSpeakers,
  type CaptionWord,
  captionPhrases,
  captionSpeakerTracks,
  captionSpeakerStylesSchema,
  defaultCaptionDesign,
  defaultCaptionDepth,
  speakerCaptionDesign,
} from './ugc-captions';
import { creativeCompositionSchema, creativeRecipeSchema, newCreativeComposition } from './ugc-creative';
const id = '11111111-1111-4111-8111-111111111111';
const words: CaptionWord[] = [
  { text: 'Hello', startFrame: 0, endFrame: 10 },
  { text: 'world', startFrame: 10, endFrame: 20 },
  { text: 'again', startFrame: 20, endFrame: 30 },
  { text: 'unclear', startFrame: 30, endFrame: 40 },
  { text: 'silent', startFrame: 40, endFrame: 50 },
];
describe('P2 caption workflow', () => {
  it('assigns only sufficient unambiguous overlap and preserves text/timing', () => {
    const out = assignCaptionSpeakers(words, [
      { speaker: 0, startFrame: 0, endFrame: 10 },
      { speaker: 1, startFrame: 10, endFrame: 20 },
      { speaker: 0, startFrame: 20, endFrame: 40 },
      { speaker: 1, startFrame: 30, endFrame: 40 },
    ]);
    expect(out.map((w) => w.speaker)).toEqual([0, 1, 0, undefined, undefined]);
    expect(out.map(({ speaker, ...rest }) => rest)).toEqual(words);
  });
  it('breaks groups across speakers even when explicitly joined', () => {
    const tagged: CaptionWord[] = [
      { ...words[0]!, speaker: 0 },
      { ...words[1]!, speaker: 1, joinPrevious: true },
      { ...words[2]!, speaker: 0 },
    ];
    expect(captionPhrases(tagged).map((g) => g.length)).toEqual([1, 1, 1]);
    const tracks = captionSpeakerTracks(tagged);
    expect(tracks[0]?.words[1]?.breakBefore).toBe(true);
    expect(captionPhrases(tracks[0]!.words)).toHaveLength(2);
  });
  it('styles speakers separately without changing common layout', () => {
    const d = speakerCaptionDesign(
      { ...defaultCaptionDesign, x: 33, y: 60 },
      { speaker: 1, name: 'Guest', preset: 'luxury-editorial', color: '#FFAABB', y: 45 },
    );
    expect(d.preset).toBe('luxury-editorial');
    expect(d.x).toBe(33);
    expect(d.y).toBe(45);
    expect(d.color).toBe('#FFAABB');
    expect(
      captionSpeakerStylesSchema.safeParse([
        { speaker: 0, name: 'A' },
        { speaker: 0, name: 'B' },
      ]).success,
    ).toBe(false);
  });
  it('permits only transcript-only analysis with existing words and no retranscription', () => {
    const c = newCreativeComposition(id, 90);
    c.style.captionDesign = defaultCaptionDesign;
    c.words = words;
    c.captionAnalyzeSpeakers = true;
    expect(creativeRecipeSchema.safeParse({ composition: c, photos: [], transcriptOnly: true }).success).toBe(
      true,
    );
    expect(creativeRecipeSchema.safeParse({ composition: c, photos: [] }).success).toBe(false);
    expect(
      creativeRecipeSchema.safeParse({
        composition: { ...c, autoTranscribe: true },
        photos: [],
        transcriptOnly: true,
      }).success,
    ).toBe(false);
    expect(
      creativeRecipeSchema.safeParse({ composition: { ...c, words: [] }, photos: [], transcriptOnly: true })
        .success,
    ).toBe(false);
  });
  it('validates matte-only recipes independently of caption text and styling', () => {
    const c = newCreativeComposition(id, 90);
    c.style.captionDesign = { ...defaultCaptionDesign, motionBlur: 0.8, motionBlurMode: 'temporal' };
    for (const mode of ['person', 'refined', 'foreground'] as const) {
      c.captionDepth = { ...defaultCaptionDepth, enabled: true, mode };
      expect(
        creativeRecipeSchema.safeParse({ composition: c, photos: [], depthPreviewOnly: true }).success,
      ).toBe(true);
      expect(
        creativeRecipeSchema.safeParse({
          composition: { ...c, autoTranscribe: true },
          photos: [],
          depthPreviewOnly: true,
        }).success,
      ).toBe(false);
    }
    c.captionDepth = { ...defaultCaptionDepth, enabled: false };
    expect(
      creativeRecipeSchema.safeParse({ composition: c, photos: [], depthPreviewOnly: true }).success,
    ).toBe(false);
  });
  it('restricts depth to caption-only compositions and leaves old designs valid', () => {
    const c = newCreativeComposition(id, 90);
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
    c.captionDepth = { ...defaultCaptionDepth, enabled: true };
    expect(creativeCompositionSchema.safeParse(c).success).toBe(false);
    c.style.captionDesign = defaultCaptionDesign;
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
    c.captionDepth.threshold = 2;
    expect(creativeCompositionSchema.safeParse(c).success).toBe(false);
  });
});
