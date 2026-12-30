export type SceneDecision = {
  revision: number;
  acceptedReviewId?: string;
  instructions?: string;
};

/** Only a scene-review block may be overridden. Other blocked stages stay protected. */
export function sceneReviewBlockIndex(detail: string | null | undefined): number | null {
  const match = /^Scene asset ([1-9]\d*) did not pass review\. Owner review is required\./.exec(detail ?? '');
  return match ? Number(match[1]) - 1 : null;
}

export function nextSceneDecision(
  prior: SceneDecision | undefined,
  action: 'accept' | 'regenerate',
  reviewId: string,
  instructions?: string,
): SceneDecision {
  return action === 'accept'
    ? { revision: prior?.revision ?? 0, acceptedReviewId: reviewId, instructions: prior?.instructions }
    : { revision: (prior?.revision ?? 0) + 1, instructions: instructions?.trim() || undefined };
}
