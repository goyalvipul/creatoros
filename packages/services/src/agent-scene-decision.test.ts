import { describe, expect, it } from 'vitest';
import {
  failedSceneCorrection,
  nextSceneDecision,
  sceneReviewBlockIndex,
  sceneReviewStagePattern,
} from './agent-scene-decision';

describe('scene owner decisions', () => {
  it('only recognizes explicit scene review blocks', () => {
    expect(sceneReviewBlockIndex('Scene asset 2 did not pass review. Owner review is required.')).toBe(1);
    expect(sceneReviewBlockIndex('Reviewed image changed. Do not render.')).toBeNull();
    expect(sceneReviewBlockIndex('Scene asset 0 did not pass review. Owner review is required.')).toBeNull();
  });
  it('accepts the exact review and clears acceptance when regenerating', () => {
    const accepted = nextSceneDecision({ revision: 2 }, 'accept', 'review-2');
    expect(accepted).toEqual({ revision: 2, acceptedReviewId: 'review-2', instructions: undefined });
    expect(nextSceneDecision(accepted, 'regenerate', 'review-2', '  Change framing  ')).toEqual({
      revision: 3,
      instructions: 'Change framing',
    });
  });
});

it('allows owner acceptance of a review behind a failed correction only', () => {
  expect(failedSceneCorrection('SCENE_IMAGE:1:1 · CAPABILITY_UNAVAILABLE')).toEqual({
    index: 1,
    attempt: 1,
  });
  expect(failedSceneCorrection('video:2:SCENE_IMAGE:1:2 · task_timeout')).toEqual({
    index: 1,
    attempt: 2,
  });
  expect(failedSceneCorrection('SCENE_IMAGE:1:0 · CAPABILITY_UNAVAILABLE')).toBeNull();
  expect(failedSceneCorrection('SCENE_IMAGE:1:1 · RUNNING')).toBeNull();
});

it('locates historical scene reviews without depending on workflow stage order', () => {
  const first = new RegExp(sceneReviewStagePattern(0));
  expect(first.test('SCENE_REVIEW:0:1')).toBe(true);
  expect(first.test('SCENE_REVIEW:0:1:revision:2:retry:abc')).toBe(true);
  expect(first.test('video:2:SCENE_REVIEW:0:1')).toBe(false);
  expect(new RegExp(sceneReviewStagePattern(3, 2)).test('video:2:SCENE_REVIEW:3:0')).toBe(true);
  expect(first.test('SCENE_REVIEW:1:0')).toBe(false);
});
