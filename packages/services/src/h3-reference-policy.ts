/** Separate creator identity and reviewed scene images from source motion evidence. */
export function telegramH3ImageIds(canonical: string[], scenes: string[], sourceImageId: string) {
  return [...new Set([...canonical, ...scenes])].filter((id) => id !== sourceImageId);
}

export type CreatorAppearance = 'ANANYA' | 'MEHAK' | null;

/** Preserve canonical identity while allowing additional markings from the source. */
export function creatorAppearanceContract(creator: CreatorAppearance) {
  if (creator === 'ANANYA')
    return 'CREATOR APPEARANCE LOCK — ANANYA: Preserve the approved Ananya facial identity, naturally voluminous long dark-brown curly hair with realistic texture, density, color and individually moving strands, and the exact fine-line coiled-snake-and-leaves tattoo on her LEFT neck below the jaw (viewer right). Preserve Ananya’s underlying hair type, texture and length, but allow the hairstyle and arrangement to adapt to the source video’s styling—such as loose curls, ponytail, bun or braid—when compatible with that hair type. Do not force one identical hairstyle in every video, copy an incompatible source hair type, straighten the hair, or copy source identity or hairline. Additional tattoos visible in the source are allowed; keep the canonical tattoo when visible, and do not require removal of extra source tattoos.';
  if (creator === 'MEHAK')
    return 'CREATOR APPEARANCE LOCK — MEHAK: Preserve the approved Mehak facial identity, long realistic wavy/curly dark-brown hair with caramel-blonde highlights, the small ornamental temple tattoo and the approved Nordic geometric tattoos on the neck and upper chest. Match actual reference placement and shape; do not copy incompatible source hair or hairline. Additional tattoos visible in the source are allowed; preserve canonical tattoos when visible and do not require removal of extra source tattoos.';
  return '';
}

export function telegramH3Prompt(prompt: string, canonicalCount: number, creator: CreatorAppearance = null) {
  return (
    `REFERENCE AUTHORITY: The first ${canonicalCount} picture(s) are canonical creator identity; remaining pictures are approved creator scene/wardrobe/setting and opening pose. ` +
    'The attached reference VIDEO is motion guidance only: reproduce the action timing, speed, camera motion, pose, gaze, facial expression changes (eyes, brows, mouth), breathing and visible exertion. ' +
    'Never adopt the source performer’s identity, face or incompatible hair characteristics, including at the opening frame and every cut. Match the source wardrobe, environment, equipment, camera angle and framing as depicted in the approved scene images; additional source tattoos are allowed. Render the canonical creator throughout, even when the source face is initially hidden or turned away. ' +
    'The motion-video head is intentionally replaced with an opaque generic proxy, INCLUDING its hair region. Never reproduce the proxy’s identity or incompatible hair characteristics. Take the creator’s hair type, texture, density, color, length, hairline and canonical identifying marks from the canonical creator and approved scene pictures; the source video’s hairstyle arrangement may guide compatible styling. ' +
    'Use natural real-time movement and reference pacing, not artificial slow motion, frozen poses or an expressionless face. Match the reference’s actual expression and effort without copying the performer’s facial features.\n\n' +
    creatorAppearanceContract(creator) +
    '\n\n' +
    prompt
  ).slice(0, 6000);
}

export function telegramQAReferenceIds(canonical: string[], rendered: string[], sourceImageId: string) {
  return [...telegramH3ImageIds(canonical, rendered, sourceImageId).slice(0, 7), sourceImageId];
}

/** Four frame slots: opening, middle/cut evidence and the last safely addressable frame. */
export function telegramQAFrameSeconds(durations: number[]) {
  const total = durations.reduce((sum, duration) => sum + duration, 0);
  const cuts = durations.slice(0, -1).map((_, i) => durations.slice(0, i + 1).reduce((sum, d) => sum + d, 0));
  const middle =
    cuts.length === 1
      ? [Math.min(cuts[0]! / 2, 1.5), cuts[0]! + 0.1]
      : cuts.length > 1
        ? [cuts[0]! + 0.1, cuts[cuts.length - 1]! + 0.1]
        : [total * 0.35, total * 0.65];
  return [Math.min(0.05, total / 8), ...middle, Math.max(total - 0.25, total * 0.8)].map(
    (seconds) => Math.round(seconds * 100) / 100,
  );
}

/** The first assigned pose anchors the still. Later poses guide continuity only. */
export function telegramScenePoseDirection(
  segments: { startingPose?: string; camera?: string; environment?: string; sourceStartSec?: number }[],
  indexes: number[],
) {
  const first = [...indexes].sort((a, b) => a - b)[0];
  const segment = first === undefined ? undefined : segments[first];
  if (!segment) throw new Error('Missing source scene for pose matching.');
  return [
    'Create one coherent creator still for the opening of scene ' + (first! + 1) + '.',
    'Recreate the source scene with the canonical creator replacing the source performer. Match the source clothing, equipment, setting, lighting, pose, camera angle, distance and framing as closely as the assigned scene evidence supports. Preserve the canonical creator face, underlying hair type and identifying marks. Additional source tattoos are allowed.',
    segment.sourceStartSec !== undefined
      ? 'Source scene begins at ' + segment.sourceStartSec + ' seconds.'
      : '',
    segment.startingPose ? 'Match this opening pose: ' + segment.startingPose : '',
    segment.camera ? 'Match this camera framing and angle: ' + segment.camera : '',
    segment.environment ? 'Match this environment: ' + segment.environment : '',
    'Match body orientation, hand position, camera distance and visible background as closely as the evidence supports. Do not copy the source performer identity. Do not make a collage.',
  ]
    .filter(Boolean)
    .join('\n');
}
