import { expect, it } from 'vitest';
import {
  assignCorrectionCandidate,
  correctionDirection,
  correctionPredecessor,
  correctionReferences,
} from './scene-image-correction';

it('assigns the prior scene still once with canonical references', () => {
  expect(correctionReferences(['portrait', 'street'], 'scene')).toEqual(['portrait', 'street', 'scene']);
  expect(correctionReferences(['portrait', 'scene'], 'scene')).toEqual(['portrait', 'scene']);
  expect(() =>
    correctionReferences(
      Array.from({ length: 8 }, (_, i) => String(i)),
      'scene',
    ),
  ).toThrow();
});

it('recovers the candidate for a chained legacy retry', () => {
  expect(correctionPredecessor('SCENE_IMAGE:1:1:retry:old:retry:new')).toBe('SCENE_IMAGE:1:0');
  expect(correctionPredecessor('video:2:SCENE_IMAGE:3:2:retry:old')).toBe('SCENE_IMAGE:3:1');
  expect(correctionPredecessor('SCENE_IMAGE:1:0')).toBeNull();
});

it('upgrades a legacy correction input without changing the scene request twice', () => {
  const original = { referenceFileIds: ['portrait', 'street'], instructions: 'Center-crop to 927 × 1648.' };
  const upgraded = assignCorrectionCandidate(original, 'scene-still');
  expect(upgraded.referenceFileIds).toEqual(['portrait', 'street', 'scene-still']);
  expect(upgraded.instructions).toContain(correctionDirection);
  expect(assignCorrectionCandidate(upgraded, 'scene-still')).toEqual(upgraded);
  expect(original.referenceFileIds).toEqual(['portrait', 'street']);
});
