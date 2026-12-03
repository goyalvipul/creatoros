import { describe, expect, it } from 'vitest';
import { brandDetailsFromText, mergeCreatorProfileImport } from './creator-profile-import';

describe('creator profile import', () => {
  it('preserves canonical references and unmentioned production settings', () => {
    const current = {
      name: 'Ananya',
      referenceFileIds: ['image'],
      productionDefaults: { voiceStudio: { profileId: 'locked' }, assets: ['asset'] },
    };
    const result = mergeCreatorProfileImport(
      JSON.stringify({
        niche: 'Fitness',
        productionDefaults: { preferredEngine: 'LTX_SHORT' },
        brandDetails: { description: 'New' },
      }),
      current,
      'creator',
      { description: 'Old', pillars: 'Fitness\nWellness' },
    );
    expect(result).toMatchObject({
      name: 'Ananya',
      niche: 'Fitness',
      referenceFileIds: ['image'],
      productionDefaults: {
        voiceStudio: { profileId: 'locked' },
        assets: ['asset'],
        preferredEngine: 'LTX_SHORT',
      },
      brandDetails: { description: 'New', contentPillars: ['Fitness', 'Wellness'] },
    });
  });

  it('rejects accidental cross-creator import and malformed JSON', () => {
    expect(() => mergeCreatorProfileImport('{"brandId":"other"}', {}, 'creator')).toThrow(
      /different creator/,
    );
    expect(() => mergeCreatorProfileImport('[]', {}, 'creator')).toThrow();
    expect(() => mergeCreatorProfileImport('{', {}, 'creator')).toThrow();
  });

  it('trims pillar lines and rejects oversized values', () => {
    expect(brandDetailsFromText({ description: '', pillars: ' Fitness \n\n Wellness ' })).toEqual({
      description: null,
      contentPillars: ['Fitness', 'Wellness'],
    });
    expect(() => brandDetailsFromText({ description: 'x'.repeat(2001), pillars: '' })).toThrow();
  });
});
