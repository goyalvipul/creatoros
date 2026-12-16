import { describe, it, expect } from 'vitest';
import { animationPresets } from '@creatoros/domain/animation';
import { creativeRecipeSchema } from '@creatoros/domain/ugc-creative';
import { animationJobInput, standaloneRecipe } from './animation-jobs';
const id = '11111111-1111-4111-8111-111111111111';
const photo = '22222222-2222-4222-8222-222222222222';
const audio = '33333333-3333-4333-8333-333333333333';
describe('standalone animation jobs', () => {
  it('requires rights and all original assets', () => {
    const config = animationPresets[0]!.config;
    expect(animationJobInput.safeParse({ config, bindings: [], rightsConfirmed: true }).success).toBe(false);
    expect(animationJobInput.safeParse({ config, bindings: [photo], rightsConfirmed: false }).success).toBe(
      false,
    );
  });
  it('creates an exact full-duration clip and a validated soundtrack for each aspect', () => {
    for (const aspect of ['9:16', '16:9', '1:1'] as const) {
      const config = { ...animationPresets[0]!.config, aspect };
      const recipe = standaloneRecipe(
        id,
        animationJobInput.parse({
          config,
          bindings: [photo],
          soundtrack: { fileId: audio, volume: 0.5 },
          rightsConfirmed: true,
        }),
      );
      expect(recipe.standaloneAspect).toBe(aspect);
      expect(recipe.photos).toEqual([{ assetId: 'slot-0', fileId: photo }]);
      expect(recipe.composition.animations?.[0]?.endFrame).toBe(config.durationFrames);
      expect(recipe.composition.audioTracks?.[0]?.fileId).toBe(audio);
      expect(creativeRecipeSchema.safeParse({ ...recipe, standaloneAspect: undefined }).success).toBe(
        aspect === '9:16',
      );
      expect(creativeRecipeSchema.safeParse({ ...recipe, photos: [] }).success).toBe(false);
    }
  });
});
