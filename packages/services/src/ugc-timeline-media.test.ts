import { describe, expect, it } from 'vitest';
import { creativeMediaNames } from './ugc-creative-core';
import { newCreativeComposition } from '@creatoros/domain/ugc-creative';
describe('timeline media staging', () => {
  it('uses unique staged source slots after photo slots for each audio clip', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const c = newCreativeComposition(id, 90);
    c.audioTracks = [
      { id: 'a', fileId: id, startFrame: 0, endFrame: 30, trimBefore: 0, volume: 0.25 },
      { id: 'b', fileId: id, startFrame: 30, endFrame: 60, trimBefore: 15, volume: 0.5 },
    ];
    expect(creativeMediaNames({ composition: c, photos: [{ assetId: 'photo', fileId: id }] })).toEqual([
      'source-0',
      'source-1',
      'source-2',
      'source-3',
    ]);
  });
});
