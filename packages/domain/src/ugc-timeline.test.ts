import { describe, expect, it } from 'vitest';
import {
  creativeCompositionSchema,
  creativeRecipeSchema,
  newCreativeComposition,
  captionDraftsSchema,
} from './ugc-creative';
import { defaultCaptionDesign } from './ugc-captions';

const source = '11111111-1111-4111-8111-111111111111';
const fileId = '22222222-2222-4222-8222-222222222222';
const make = () => ({
  ...newCreativeComposition(source, 120),
  style: { ...newCreativeComposition(source, 120).style, captionDesign: defaultCaptionDesign },
  captionDepth: { enabled: true, threshold: 0.5, feather: 0.2 },
  textOverlays: [
    {
      id: 'text1',
      text: 'Try it',
      startFrame: 30,
      endFrame: 60,
      x: 50,
      y: 40,
      width: 80,
      size: 64,
      color: '#FFFFFF',
      background: '#000000',
      backgroundOpacity: 0,
    },
  ],
  audioTracks: [{ id: 'audio1', fileId, startFrame: 60, endFrame: 90, trimBefore: 30, volume: 0.25 }],
});
describe('caption timeline', () => {
  it('persists independent timed text and audio with depth enabled', () => {
    const spec = make();
    expect(captionDraftsSchema.parse({ [source]: spec })[source]).toEqual(spec);
    expect(creativeRecipeSchema.safeParse({ composition: spec, photos: [] }).success).toBe(true);
  });
  it('rejects negative duration, out-of-range clips and duplicate IDs', () => {
    const spec = make();
    expect(
      creativeCompositionSchema.safeParse({
        ...spec,
        textOverlays: [{ ...spec.textOverlays[0], endFrame: 30 }],
      }).success,
    ).toBe(false);
    expect(
      creativeCompositionSchema.safeParse({
        ...spec,
        audioTracks: [{ ...spec.audioTracks[0], endFrame: 121 }],
      }).success,
    ).toBe(false);
    expect(
      creativeCompositionSchema.safeParse({ ...spec, audioTracks: [{ ...spec.audioTracks[0], id: 'text1' }] })
        .success,
    ).toBe(false);
    expect(
      creativeCompositionSchema.safeParse({ ...spec, audioTracks: [{ ...spec.audioTracks[0], volume: 2 }] })
        .success,
    ).toBe(false);
  });
  it('does not admit additional media in matte-only or transcription jobs', () => {
    const spec = make();
    expect(
      creativeRecipeSchema.safeParse({ composition: spec, photos: [], depthPreviewOnly: true }).success,
    ).toBe(false);
    expect(
      creativeRecipeSchema.safeParse({
        composition: { ...spec, autoTranscribe: true },
        photos: [],
        transcriptOnly: true,
      }).success,
    ).toBe(false);
    expect(
      creativeRecipeSchema.safeParse({
        composition: { ...spec, textOverlays: undefined, audioTracks: undefined },
        photos: [],
        depthPreviewOnly: true,
      }).success,
    ).toBe(true);
  });
});
