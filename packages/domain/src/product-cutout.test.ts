import { describe, it, expect } from 'vitest';
import { cutoutBackground } from './product-cutout';
import {
  animationConfigSchema,
  animationPresets,
  makeAnimationLayer,
  requiredAnimationSlots,
} from './animation';
describe('product cutout and packaging', () => {
  it('removes only edge-connected flat background, retains original subject RGB and enclosed regions', () => {
    const w = 7,
      h = 7,
      pixels = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 2; y < 5; y++)
      for (let x = 2; x < 5; x++) {
        if (x === 3 && y === 3) continue;
        pixels.set([40, 90, 150, 255], (y * w + x) * 4);
      }
    const result = cutoutBackground(pixels, w, h, { tolerance: 10, feather: 5 });
    expect(result[3]).toBe(0);
    expect([...result.slice((2 * w + 2) * 4, (2 * w + 2) * 4 + 4)]).toEqual([40, 90, 150, 255]);
    expect(result[(3 * w + 3) * 4 + 3]).toBe(255);
    expect(pixels[3]).toBe(255);
  });
  it('requires six explicitly bound face slots and rejects missing 3D metadata', () => {
    const config = { ...animationPresets[0]!.config, layers: [makeAnimationLayer('carton', 'box3d')] };
    expect(animationConfigSchema.safeParse(config).success).toBe(true);
    expect(requiredAnimationSlots(config)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(
      animationConfigSchema.safeParse({ ...config, layers: [{ ...config.layers[0], box3d: undefined }] })
        .success,
    ).toBe(false);
  });
});
