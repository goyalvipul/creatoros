import { describe, expect, it } from 'vitest';
import { nextSceneDecision, sceneReviewBlockIndex } from './agent-scene-decision';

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
