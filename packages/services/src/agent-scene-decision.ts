export type SceneDecision = {
  revision: number;
  acceptedReviewId?: string;
  acceptedFingerprint?: string;
  instructions?: string;
};

/** Only a scene-review block may be overridden. Other blocked stages stay protected. */
export function sceneReviewBlockIndex(detail: string | null | undefined): number | null {
  const match = /^Scene asset ([1-9]\d*) did not pass review\. Owner review is required\./.exec(detail ?? '');
  return match ? Number(match[1]) - 1 : null;
}

/** A failed correction can be superseded only by explicitly accepting its prior review. */
export function failedSceneCorrection(detail: string | null | undefined) {
  const match =
    /^(?:video:\d+:)?SCENE_IMAGE:(\d+):([1-9]\d*) · (?:CAPABILITY_UNAVAILABLE|task_timeout)$/.exec(
      detail ?? '',
    );
  return match ? { index: Number(match[1]), attempt: Number(match[2]) } : null;
}

/** A verified Telegram frame can restore a correction error displaced by a
 * later metadata-only block. Other block reasons never inherit that action. */
export function displacedSceneCorrection(
  currentDetail: string | null | undefined,
  priorDetail: string | null | undefined,
  verifiedTelegramFrame: boolean,
) {
  return verifiedTelegramFrame &&
    currentDetail === 'Telegram style reference changed before scene approval. Review the extracted frame.'
    ? failedSceneCorrection(priorDetail)
    : null;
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

/** Match review tasks for the selected video and scene, including owner retries. */
export function sceneReviewStagePattern(index: number, videoIndex = 1): string {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(videoIndex) || videoIndex < 1)
    throw new Error('Invalid scene address.');
  const prefix = videoIndex === 1 ? '' : 'video:' + videoIndex + ':';
  return '^' + prefix + 'SCENE_REVIEW:' + index + ':[0-9]+(:revision:[0-9]+)?(:retry:.*)?$';
}
