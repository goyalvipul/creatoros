import { describe, it, expect } from 'vitest';
import {
  newCreativeComposition,
  applyCreativeTemplate,
  builtinCreativeTemplates,
  creativeCompositionSchema,
  creativeRecipeSchema,
  captionGroups,
} from './ugc-creative';
const source = '11111111-1111-4111-8111-111111111111';
describe('creative timeline', () => {
  it('scales built-in overlay tracks to the chosen source duration', () => {
    const c = applyCreativeTemplate(newCreativeComposition(source, 300), builtinCreativeTemplates[0]!);
    expect(c.tracks).toHaveLength(2);
    expect(c.tracks.at(-1)?.endFrame).toBe(300);
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
  });
  it('rejects out-of-range overlays and unsorted timestamps', () => {
    const c = newCreativeComposition(source, 300);
    expect(creativeCompositionSchema.safeParse({ ...c, beats: [30, 10] }).success).toBe(false);
    expect(
      creativeCompositionSchema.safeParse({ ...c, words: [{ text: 'a', startFrame: 290, endFrame: 310 }] })
        .success,
    ).toBe(false);
  });
  it('requires approved mapped photo IDs in the render recipe', () => {
    const c = newCreativeComposition(source, 300);
    c.tracks = [
      {
        id: 'photo',
        kind: 'photo',
        assetId: 'product',
        startFrame: 0,
        endFrame: 30,
        x: 40,
        y: 40,
        width: 50,
        animation: 'zoom',
      },
    ];
    expect(creativeRecipeSchema.safeParse({ composition: c, photos: [] }).success).toBe(false);
    expect(
      creativeRecipeSchema.safeParse({ composition: c, photos: [{ assetId: 'product', fileId: source }] })
        .success,
    ).toBe(true);
  });
  it('groups captions with bounded word count and timing', () => {
    const words = Array.from({ length: 8 }, (_, i) => ({
      text: 'w' + i,
      startFrame: i * 5,
      endFrame: i * 5 + 5,
    }));
    expect(captionGroups(words).map((x) => x.length)).toEqual([5, 3]);
  });
  it('allows user-controlled end-card timing without an opening disclosure constraint', () => {
    const c = newCreativeComposition(source, 300);
    c.tracks = [
      {
        id: 'end',
        kind: 'endcard',
        text: 'Learn more',
        subtitle: 'Product',
        startFrame: 20,
        endFrame: 300,
        x: 50,
        y: 50,
        width: 100,
        animation: 'fade',
      },
    ];
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
    c.tracks[0]!.startFrame = 210;
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
  });
});
