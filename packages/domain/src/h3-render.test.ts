import { describe, expect, it } from 'vitest';
import { h3Canvas, longVideoH3Settings, LONG_VIDEO_H3_DEFAULTS, longVideoH3Resolutions } from './h3';
describe('Long Videos H3 settings', () => {
  it('uses the approved SelfLift defaults for new projects', () => {
    expect(longVideoH3Settings({})).toEqual({
      aspect: '16:9 (Widescreen)',
      resolution: 'width x height (megapixels)',
      megapixels: 1.5,
      upscaleBy: 1.5,
      samplingMode: 'selflift',
      transitionRatio: 0.5,
      lowresScale: 0.65,
      highresTiling: false,
      tileCount: 2,
    });
    expect(longVideoH3Settings({})).toEqual(LONG_VIDEO_H3_DEFAULTS);
  });

  it('preserves explicitly selected settings and normalizes legacy resolution mode', () => {
    expect(longVideoH3Settings({ resolution: '1', megapixels: 1, samplingMode: 'single' })).toMatchObject({
      resolution: 'width x height (megapixels)',
      megapixels: 1,
      samplingMode: 'single',
    });
    expect(
      longVideoH3Settings({ aspect: '9:16', megapixels: 1.2, upscaleBy: 1.35, samplingMode: 'dual' }),
    ).toMatchObject({
      aspect: '9:16 (Portrait Widescreen)',
      megapixels: 1.2,
      upscaleBy: 1.35,
      samplingMode: 'dual',
    });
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

describe('progressive sampling settings', () => {
  it('preserves project-specific SelfLift settings and accepts passthrough', () => {
    expect(
      longVideoH3Settings({
        samplingMode: 'selflift',
        transitionRatio: 0.75,
        lowresScale: 0.5,
        highresTiling: true,
        tileCount: 4,
      }),
    ).toMatchObject({
      samplingMode: 'selflift',
      transitionRatio: 0.75,
      lowresScale: 0.5,
      highresTiling: true,
      tileCount: 4,
    });
    expect(longVideoH3Settings({ samplingMode: 'passthrough' }).samplingMode).toBe('passthrough');
    expect(() => longVideoH3Settings({ transitionRatio: 1 })).toThrow();
    expect(() => longVideoH3Settings({ tileCount: 1 })).toThrow();
  });
});
