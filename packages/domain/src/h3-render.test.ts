import { describe, expect, it } from 'vitest';
import { h3Canvas, longVideoH3Settings, LONG_VIDEO_H3_DEFAULTS, longVideoH3Resolutions } from './h3';
describe('Long Videos H3 settings', () => {
  it('keeps legacy defaults and preserves user selections', () => {
    expect(longVideoH3Settings({ resolution: '1' })).toEqual(LONG_VIDEO_H3_DEFAULTS);
    expect(longVideoH3Settings({ aspect: '9:16', megapixels: 1.2, upscaleBy: 1.35, samplingMode: 'dual' })).toMatchObject({ aspect: '9:16 (Portrait Widescreen)', megapixels: 1.2, upscaleBy: 1.35, samplingMode: 'dual' });
  });
  it('rejects mismatched resolution and invalid numeric values', () => {
    expect(() => longVideoH3Settings({ aspect: '9:16', resolution: '1536 x 864 (16:9)' })).toThrow();
    expect(() => longVideoH3Settings({ megapixels: NaN })).toThrow();
    expect(() => longVideoH3Settings({ upscaleBy: 3 })).toThrow();
  });
  it('calculates aligned landscape and portrait sizes', () => {
    expect(h3Canvas('16:9', 1)).toEqual({ width: 1376, height: 768 });
    expect(h3Canvas('9:16', 1.5)).toEqual({ width: 928, height: 1664 });
    expect(longVideoH3Resolutions('9:16')).not.toContain('1536 x 864 (16:9)');
  });
});
