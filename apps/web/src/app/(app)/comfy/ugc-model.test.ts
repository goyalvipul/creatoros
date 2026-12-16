import { describe, expect, it } from 'vitest';
import { importUgc, mergeUgc, speechFits } from './ugc-model';

function manifest(durationSec = 9) {
  return {
    campaigns: [
      {
        id: '01_ysl_libre',
        brand: 'YSL',
        product: 'Libre',
        reference_images: [{ slot: 'P3', path: 'images/product_references/ysl_front.jpg' }],
        segments: [
          {
            durationSec,
            continuity: 'context',
            audio_mode: 'dialogue',
            audio_script: 'Meet Libre.',
            h3_prompt: 'Portrait.',
          },
          {
            durationSec: 9,
            continuity: 'context',
            audio_mode: 'vo',
            audio_script: 'Product details.',
            h3_prompt: 'Macro.',
          },
          { durationSec: 9, continuity: 'context', audio_mode: 'nat', h3_prompt: 'Apply perfume.' },
          {
            durationSec: 9,
            continuity: 'context',
            audio_mode: 'dialogue',
            audio_script: 'Discover Libre.',
            h3_prompt: 'Portrait.',
          },
        ],
      },
    ],
  };
}
describe('UGC manifest', () => {
  it('imports the dialogue-revised manifest and retains segment context and product references', () => {
    const [campaign] = importUgc(manifest());
    expect(campaign!.segments.map((s) => s.continuity)).toEqual(['shot', 'context', 'context', 'context']);
    expect(campaign!.segments.reduce((n, s) => n + s.durationSec, 0)).toBe(36);
    expect(campaign!.segments.map((s) => s.mode)).toEqual(['dialogue', 'vo', 'nat', 'dialogue']);
    expect(campaign!.referenceNames[1]).toBe('ysl_front.jpg');
    expect(campaign!.segments[2]!.script).toBe('');
  });
  it('rejects overlong segments and duplicate IDs', () => {
    expect(() => importUgc(manifest(11))).toThrow();
    const c = manifest().campaigns[0]!;
    expect(() => importUgc({ campaigns: [c, c] })).toThrow();
  });
  it('never overwrites an existing campaign during reimport', () => {
    const campaigns = importUgc(manifest());
    expect(mergeUgc(campaigns, importUgc(manifest()))).toEqual(campaigns);
  });
  it('rejects unmeasured and overlong speech but permits natural-sound segments', () => {
    const [c] = importUgc(manifest());
    expect(speechFits(c!.segments[0]!, undefined)).toBe(false);
    expect(speechFits(c!.segments[0]!, 9001)).toBe(false);
    expect(speechFits(c!.segments[0]!, 8900)).toBe(true);
    expect(speechFits(c!.segments[2]!, undefined)).toBe(true);
  });
});
