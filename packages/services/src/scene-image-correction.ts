/** A correction must be able to edit the actual candidate, not merely its identity/style references. */
export function correctionReferences(references: string[], candidateId: string): string[] {
  const assigned = [...new Set([...references, candidateId])];
  if (assigned.length > 8) throw new Error('Too many reference images for scene correction.');
  return assigned;
}

export const correctionDirection =
  'Edit the final assigned reference image as the existing scene still. Preserve its identity, pose, wardrobe and background. The other assigned images are identity and style evidence only.';

export function assignCorrectionCandidate<T extends { referenceFileIds: string[]; instructions: string }>(
  input: T,
  candidateId: string,
): T {
  return {
    ...input,
    referenceFileIds: correctionReferences(input.referenceFileIds, candidateId),
    instructions: input.instructions.includes(correctionDirection)
      ? input.instructions
      : correctionDirection + '\n\n' + input.instructions,
  };
}

export function correctionPredecessor(stageKey: string): string | null {
  const match = stageKey.match(/(?:^|:)SCENE_IMAGE:(\d+):(\d+)(?::|$)/);
  if (!match || Number(match[2]) < 1) return null;
  return 'SCENE_IMAGE:' + match[1] + ':' + (Number(match[2]) - 1);
}
