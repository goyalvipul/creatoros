import { describe, expect, it, vi } from 'vitest';
import { effectiveCreatorProduction, validateIdentityLink, validateIdentitySource } from './creator-identity';
import { creatorProductionDefaultsSchema } from './creator-production-defaults';
import type { Ctx } from './types';

const source = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
const child = 'a17b22af-4153-4a42-abf6-f8a5934cf933';
const file = 'b17b22af-4153-4a42-abf6-f8a5934cf933';
const voice = {
  provider: 'VOICESTUDIO' as const,
  workerId: source,
  workerMode: 'AUTO' as const,
  profileId: 'approved-voice',
  profileRevision: 'a'.repeat(64),
  speed: 0.8,
  rightsConfirmed: true as const,
};
const row = (name: string, refs: string[], defaults: unknown) => ({
  brandName: name,
  referenceFileIds: refs,
  characterName: name,
  characterNotes: name + ' canonical identity',
  productionDefaults: defaults,
  profileConfigured: true,
});
function fixture(...records: unknown[]): Ctx {
  const execute = vi.fn();
  for (const record of records) execute.mockResolvedValueOnce({ rows: record ? [record] : [] });
  return { orgId: source, db: { execute } } as unknown as Ctx;
}
describe('Shared creator identity', () => {
  it('inherits the source identity and explicitly shared voice, not source style assets', async () => {
    const targetAssets = [{ fileId: file, role: 'PROP', instructions: 'Local props' }];
    const resolved = await effectiveCreatorProduction(
      fixture(
        row('Hard Truths', [], {
          sharedIdentity: { sourceBrandId: source, shareVoice: true },
          assets: targetAssets,
        }),
        row('Workout', [file], { voiceStudio: voice, assets: [{ fileId: file, role: 'WARDROBE' }] }),
      ),
      child,
    );
    expect(resolved.sourceBrandId).toBe(source);
    expect(resolved.referenceFileIds).toEqual([file]);
    expect(resolved.characterName).toBe('Workout');
    expect(resolved.productionDefaults.voiceStudio).toEqual(voice);
    expect(resolved.productionDefaults.assets).toEqual(targetAssets);
  });

  it('retains local voice unless the owner explicitly shares it', async () => {
    const resolved = await effectiveCreatorProduction(
      fixture(
        row('Child', [], { sharedIdentity: { sourceBrandId: source, shareVoice: false } }),
        row('Source', [file], { voiceStudio: voice }),
      ),
      child,
    );
    expect(resolved.referenceFileIds).toEqual([file]);
    expect(resolved.productionDefaults.voiceStudio).toBeNull();
  });

  it('rejects self links, linked sources, missing canonical images and removed sources', async () => {
    const empty = creatorProductionDefaultsSchema.parse({});
    expect(() => validateIdentitySource(child, child, empty, [file])).toThrow();
    expect(() =>
      validateIdentitySource(
        child,
        source,
        creatorProductionDefaultsSchema.parse({
          sharedIdentity: { sourceBrandId: child, shareVoice: false },
        }),
        [file],
      ),
    ).toThrow();
    expect(() => validateIdentitySource(child, source, empty, [])).toThrow();
    await expect(
      effectiveCreatorProduction(
        fixture(row('Child', [file], { sharedIdentity: { sourceBrandId: source } }), null),
        child,
      ),
    ).rejects.toThrow();
  });

  it('validates cast links without merging them into the primary identity', async () => {
    const defaults = creatorProductionDefaultsSchema.parse({ castBrandIds: [source] });
    await expect(
      validateIdentityLink(fixture(row('Cast member', [file], {})), child, defaults),
    ).resolves.toBeUndefined();
    await expect(validateIdentityLink(fixture(null), child, defaults)).rejects.toThrow();
    await expect(
      validateIdentityLink(
        fixture(),
        child,
        creatorProductionDefaultsSchema.parse({ castBrandIds: [child] }),
      ),
    ).rejects.toThrow();
    const resolved = await effectiveCreatorProduction(fixture(row('Series', [file], defaults)), child);
    expect(resolved.referenceFileIds).toEqual([file]);
    expect(resolved.productionDefaults.castBrandIds).toEqual([source]);
  });

  it('preserves independent legacy profiles without new link metadata', async () => {
    const resolved = await effectiveCreatorProduction(fixture(row('Independent', [file], {})), child);
    expect(resolved.sourceBrandId).toBe(child);
    expect(resolved.referenceFileIds).toEqual([file]);
  });
});
