import { describe, expect, it } from 'vitest';
import { matteAlpha } from '../../creative-renderer/LiveDepthMatte';

describe('foreground confidence preview', () => {
  it('preserves foreground and background with a smooth boundary', () => {
    expect(matteAlpha(0, 0.5, 0.2)).toBe(0);
    expect(matteAlpha(255, 0.5, 0.2)).toBe(255);
    expect(matteAlpha(128, 0.5, 0.2)).toBeGreaterThan(120);
    expect(matteAlpha(128, 0.5, 0.2)).toBeLessThan(135);
  });
  it('threshold and feather operate on the same cached confidence', () => {
    expect(matteAlpha(150, 0.4, 0.2)).toBeGreaterThan(matteAlpha(150, 0.7, 0.2));
    expect(matteAlpha(115, 0.5, 0.4)).toBeGreaterThan(matteAlpha(115, 0.5, 0.02));
  });
});
