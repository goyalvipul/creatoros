import { describe, expect, it } from 'vitest';
import {
  creatorAssetKind,
  creatorProductionDefaultsSchema,
  creatorVoiceSchema,
} from './creator-production-defaults';

const id = 'c17b22af-4153-4a42-abf6-f8a5934cf933';

describe('Creator production defaults', () => {
  it('preserves backward compatibility and permits dynamic generation', () => {
    expect(creatorProductionDefaultsSchema.parse({})).toEqual({
      assets: [],
      voiceStudio: null,
      preferredEngine: null,
      assetMode: 'AUTO',
    });
  });

  it('requires indexed UUIDs and separates sound from visual reference roles', () => {
    expect(creatorAssetKind('VOICE_REFERENCE')).toBe('AUDIO');
    expect(creatorAssetKind('WARDROBE')).toBe('IMAGE');
    expect(
      creatorProductionDefaultsSchema.safeParse({ assets: [{ fileId: 'C:/test.png', role: 'AVATAR' }] })
        .success,
    ).toBe(false);
    const asset = { fileId: id, role: 'WARDROBE', instructions: 'Clothing only' };
    expect(creatorProductionDefaultsSchema.parse({ assets: [asset] }).assets).toEqual([asset]);
    expect(creatorProductionDefaultsSchema.safeParse({ assets: [asset, asset] }).success).toBe(false);
  });

  it('keeps cast metadata and display names separate from generation assets', () => {
    const asset = { fileId: id, role: 'WARDROBE', instructions: 'Clothing only' };
    const name = { fileId: id, role: 'WARDROBE', name: 'Studio jacket' };
    const parsed = creatorProductionDefaultsSchema.parse({
      assets: [asset],
      castBrandIds: [id],
      assetNames: [name],
    });
    expect(parsed.assets).toEqual([asset]);
    expect(parsed.castBrandIds).toEqual([id]);
    expect(parsed.assetNames).toEqual([name]);
    expect(creatorProductionDefaultsSchema.safeParse({ castBrandIds: [id, id] }).success).toBe(false);
    expect(creatorProductionDefaultsSchema.safeParse({ assetNames: [name, name] }).success).toBe(false);
    expect(creatorProductionDefaultsSchema.safeParse({ castBrandIds: ['not-a-uuid'] }).success).toBe(false);
  });

  it('requires exact VoiceStudio revision, permitted speed and explicit rights', () => {
    const voice = {
      provider: 'VOICESTUDIO',
      workerId: id,
      workerMode: 'AUTO',
      profileId: '4fc8fb88',
      profileRevision: 'a'.repeat(64),
      speed: 0.8,
      rightsConfirmed: true,
    };
    expect(creatorVoiceSchema.safeParse(voice).success).toBe(true);
    expect(creatorVoiceSchema.safeParse({ ...voice, provider: 'QWEN' }).success).toBe(false);
    expect(creatorVoiceSchema.safeParse({ ...voice, rightsConfirmed: false }).success).toBe(false);
    expect(creatorVoiceSchema.safeParse({ ...voice, profileRevision: '' }).success).toBe(false);
  });
});
