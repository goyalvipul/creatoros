import { describe, expect, it } from 'vitest';
import { canvasDirection, resolveVideoCanvas } from './resolution-policy';

describe('shared video canvas', () => {
  it.each([
    [{ width: 927, height: 1648 }, '9:16', 1080, 1920],
    [{ width: 464, height: 848 }, '9:16', 1080, 1920],
    [{ width: 1920, height: 1080 }, '16:9', 1920, 1080],
    [{ width: 1024, height: 1024 }, '1:1', 1080, 1080],
  ] as const)('uses source orientation %j for a supported canvas', (source, aspect, width, height) => {
    const canvas = resolveVideoCanvas(source, '9:16');
    expect(canvas).toEqual({ width, height, aspect });
    expect(canvasDirection(canvas)).toContain(`${width} x ${height}`);
  });

  it('uses project defaults without a reference', () => {
    expect(resolveVideoCanvas(null, '16:9')).toEqual({ width: 1920, height: 1080, aspect: '16:9' });
  });

  it('rejects invalid dimensions before dispatch', () => {
    expect(() => resolveVideoCanvas({ width: 0, height: 1920 }, '9:16')).toThrow();
    expect(() => resolveVideoCanvas({ width: 1080, height: 1350 }, '9:16')).toThrow(/unsupported/);
  });
});
