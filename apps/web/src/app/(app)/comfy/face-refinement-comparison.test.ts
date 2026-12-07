import { describe, expect, it } from 'vitest';
import { parseComparisonFps } from './face-refinement-comparison';

describe('Face refinement comparison frame rates', () => {
  it('handles real ffprobe rational frame rates and numeric rates', () => {
    expect(parseComparisonFps('24/1')).toBe(24);
    expect(parseComparisonFps('30000/1001')).toBeCloseTo(29.97003, 5);
    expect(parseComparisonFps('60')).toBe(60);
  });

  it('does not enable approximate frame controls for invalid rates', () => {
    for (const value of ['', '0/0', '24/0', 'NaN', '-24', 'Infinity']) {
      expect(parseComparisonFps(value)).toBeNull();
    }
  });
});
