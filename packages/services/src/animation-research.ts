import { z } from 'zod';
import {
  animationCatalog,
  rankAnimations,
  animationResearchBriefSchema,
  animationConfigSchema,
  animationMotions,
  animationLayerSchema,
} from '@creatoros/domain/animation';
import { getCreativeTemplates } from './ugc-creative-templates';
import { designAnimationConfiguration } from './ai';
import { badRequest, type Ctx } from './types';
export const animationDesignInput = z
  .object({
    brief: animationResearchBriefSchema,
    candidateId: z.string().max(100).optional(),
    acceptBillable: z.literal(true),
  })
  .strict();
export async function getAnimationCatalog(ctx: Ctx, brandId: string) {
  const library = await getCreativeTemplates(ctx, brandId);
  return {
    version: 1,
    fps: 30,
    aspectRatios: ['9:16', '16:9', '1:1'],
    motions: animationMotions,
    configSchema: z.toJSONSchema(animationConfigSchema),
    layerSchema: z.toJSONSchema(animationLayerSchema),
    researchBriefSchema: z.toJSONSchema(animationResearchBriefSchema),
    presets: animationCatalog(
      library.saved.flatMap((s) =>
        s.template.animationConfig ? [{ id: String(s.id), config: s.template.animationConfig }] : [],
      ),
    ),
    limitations: [
      '2D layers and six-face cuboid packaging; use original supplied product views',
      'Background cutout supports uniform edge-connected colors; not general AI segmentation',
      'No arbitrary code or media URLs',
      'Research precedes matching; approved copy only',
    ],
  };
}
export async function matchAnimationCatalog(
  ctx: Ctx,
  brandId: string,
  brief: z.infer<typeof animationResearchBriefSchema>,
) {
  const catalog = await getAnimationCatalog(ctx, brandId);
  const ranked = rankAnimations(brief, catalog.presets);
  return { decision: ranked[0]?.decision ?? 'create', ranked };
}
export async function generateAnimationDraft(
  ctx: Ctx,
  brandId: string,
  input: z.infer<typeof animationDesignInput>,
) {
  const catalog = await getAnimationCatalog(ctx, brandId);
  const candidate = input.candidateId ? catalog.presets.find((p) => p.id === input.candidateId) : undefined;
  if (input.candidateId && !candidate)
    throw badRequest('Choose an existing configuration from this creator.');
  return designAnimationConfiguration(ctx, {
    brief: input.brief,
    base: candidate?.config,
    acceptBillable: input.acceptBillable,
  });
}
