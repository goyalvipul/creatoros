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

import { animationPresets } from './animation';
import {
  insertAnimationSegment,
  removeAnimationSegment,
  sourceDurationFrames,
  sourceVideoSegments,
} from './ugc-creative';
describe('duration increasing animation inserts', () => {
  const a = {
    id: 'new-animation',
    startFrame: 30,
    endFrame: 180,
    mode: 'replace' as const,
    config: animationPresets[0]!.config,
    assets: ['product'],
  };
  it('maps immutable source frames, shifts downstream audio/captions and reverses cleanly', () => {
    const c = newCreativeComposition(source, 300);
    c.words = [
      { text: 'first', startFrame: 0, endFrame: 20 },
      { text: 'next', startFrame: 30, endFrame: 45 },
    ];
    c.audioTracks = [
      { id: 'music', fileId: source, startFrame: 30, endFrame: 300, trimBefore: 20, volume: 0.5 },
    ];
    c.beats = [10, 30, 200];
    const r = insertAnimationSegment(c, a, 30);
    expect(r.durationFrames).toBe(450);
    expect(sourceDurationFrames(r)).toBe(300);
    expect(sourceVideoSegments(r)).toEqual([
      { from: 0, durationInFrames: 30, trimBefore: 0 },
      { from: 180, durationInFrames: 270, trimBefore: 30 },
    ]);
    expect(r.words[1]?.startFrame).toBe(180);
    expect(r.audioTracks?.[0]?.trimBefore).toBe(20);
    expect(r.beats).toEqual([10, 180, 350]);
    const back = removeAnimationSegment(r, a.id);
    expect(back.words).toEqual(c.words);
    expect(back.audioTracks).toEqual(c.audioTracks);
    expect(back.durationFrames).toBe(300);
    expect(back.sourceGaps).toEqual([]);
  });
  it('rejects cuts through existing clips, incompatible analysis and orphaned gaps', () => {
    const c = newCreativeComposition(source, 300);
    c.words = [{ text: 'midword', startFrame: 20, endFrame: 40 }];
    expect(() => insertAnimationSegment(c, a, 30)).toThrow('Choose a cut');
    const r = insertAnimationSegment({ ...c, words: [] }, a, 30);
    expect(creativeCompositionSchema.safeParse({ ...r, animations: [] }).success).toBe(false);
    expect(creativeCompositionSchema.safeParse({ ...r, autoBeats: true }).success).toBe(false);
  });
});

import { newVideoLayer, videoLayerSchema, videoPoseAt, splitStudioVideo } from './ugc-creative';
describe('studio video layers', () => {
  it('splits a source with frame-accurate trim and preserves animated position', () => {
    const v = {
      ...newVideoLayer(source, 'v1', 0, 90),
      trimBefore: 15,
      keyframes: [{ frame: 60, x: 80, y: 50, width: 100, height: 100, rotation: 0, opacity: 1 }],
    };
    expect(videoPoseAt(v, 30).x).toBe(65);
    const [a, b] = splitStudioVideo(v, 30, 'v2');
    expect(a.endFrame).toBe(30);
    expect(b.startFrame).toBe(30);
    expect(b.trimBefore).toBe(45);
    expect(b.x).toBe(65);
    expect(b.keyframes?.[0]?.frame).toBe(30);
    expect(videoLayerSchema.safeParse({ ...v, keyframes: [{ ...v.keyframes[0], frame: 90 }] }).success).toBe(
      false,
    );
  });
  it('validates full video composition and inserts between source clips', () => {
    const s = newCreativeComposition(source, 90);
    s.videoLayers = [newVideoLayer(source, 'v1', 0, 30), newVideoLayer(source, 'v2', 30, 90)];
    const a = {
      id: 'animation',
      startFrame: 30,
      endFrame: 180,
      mode: 'replace' as const,
      config: animationPresets[0]!.config,
      assets: ['product'],
    };
    const out = insertAnimationSegment(s, a, 30);
    expect(out.durationFrames).toBe(240);
    expect(out.videoLayers?.[1]?.startFrame).toBe(180);
    expect(out.sourceGaps).toBeUndefined();
    expect(
      creativeCompositionSchema.safeParse({ ...out, videoLayers: [...out.videoLayers!, out.videoLayers![0]] })
        .success,
    ).toBe(false);
  });
});
