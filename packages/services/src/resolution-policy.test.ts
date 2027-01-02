import { describe, expect, it } from 'vitest';
import { canvasDirection, resolveVideoCanvas } from './resolution-policy';

describe('shared video canvas', () => {
  it.each([
    [{ width: 927, height: 1648 }, '9:16'],
    [{ width: 1920, height: 1080 }, '16:9'],
    [{ width: 1024, height: 1024 }, '1:1'],
  ] as const)('uses source dimensions %j for framing', (source, aspect) => {
    const canvas = resolveVideoCanvas(source, '9:16');
    expect(canvas).toEqual({ ...source, aspect });
    expect(canvasDirection(canvas)).toContain(`${source.width} x ${source.height}`);
  });

  it('uses project defaults without a reference', () => {
    expect(resolveVideoCanvas(null, '16:9')).toEqual({ width: 1920, height: 1080, aspect: '16:9' });
  });

  it('rejects invalid dimensions before dispatch', () => {
    expect(() => resolveVideoCanvas({ width: 0, height: 1920 }, '9:16')).toThrow();
    expect(() => resolveVideoCanvas({ width: 1080, height: 1350 }, '9:16')).toThrow(/unsupported/);
  });
});
