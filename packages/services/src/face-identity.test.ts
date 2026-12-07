import { describe, expect, it, vi } from 'vitest';
import { faceIdentityProfile, selectFaceIdentity, type FaceIdentityReference } from './face-identity';
import type { Ctx } from './types';

vi.mock('./creator-identity', () => ({
  effectiveCreatorProduction: async () => ({
    sourceBrandId: 'original-creator',
    sourceName: 'Original creator',
    referenceFileIds: ['primary', 'alternate', 'missing'],
  }),
}));

const references: FaceIdentityReference[] = [
  { fileId: 'primary', fileName: 'primary.png', available: true },
  { fileId: 'alternate', fileName: 'alternate.png', available: true },
  { fileId: 'missing', fileName: null, available: false },
];

describe('Face Refinement creator identity', () => {
  it('loads shared canonical images in approved order, including unavailable images', async () => {
    const ctx = {
      orgId: 'org',
      db: {
        execute: vi.fn().mockResolvedValue({
          rows: [
            { id: 'alternate', fileName: 'alternate.png', available: true },
            { id: 'primary', fileName: 'primary.png', available: true },
          ],
        }),
      },
    } as unknown as Ctx;
    expect(await faceIdentityProfile(ctx, 'linked-creator')).toEqual({
      creatorId: 'linked-creator',
      sourceBrandId: 'original-creator',
      sourceName: 'Original creator',
      references,
    });
  });
  it('uses the primary for older callers and honors another approved image', () => {
    expect(selectFaceIdentity(references)).toBe('primary');
    expect(selectFaceIdentity(references, 'alternate')).toBe('alternate');
  });
  it('rejects unrelated, revoked and unavailable references without silently changing identity', () => {
    expect(() => selectFaceIdentity(references, 'different-creator')).toThrow(/no longer approved/);
    expect(() => selectFaceIdentity(references, 'missing')).toThrow(/unavailable/);
    expect(() => selectFaceIdentity([])).toThrow(/no canonical/);
    expect(() => selectFaceIdentity([{ ...references[0]!, available: false }, references[1]!])).toThrow(
      /unavailable/,
    );
  });
});
