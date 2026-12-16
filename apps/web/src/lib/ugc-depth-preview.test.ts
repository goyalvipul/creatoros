import { describe, expect, it } from 'vitest';
import { matteAlpha, matteClock } from '../../creative-renderer/LiveDepthMatte';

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

describe('foreground playback clock', () => {
  it('tracks the source without repeatedly seeking for small playback drift', () => {
    expect(matteClock(1.04, 1, true, 30)).toMatchObject({ aligned: true, seek: false });
    expect(matteClock(1.04, 1, true, 30).rate).toBeGreaterThan(1);
    expect(matteClock(1, 1.04, true, 30).rate).toBeLessThan(1);
  });
  it('does not reveal unsynchronized captions after a scrub or large drift', () => {
    expect(matteClock(1.04, 1, false, 30)).toMatchObject({ aligned: false, seek: true });
    expect(matteClock(3, 1, true, 30)).toMatchObject({ aligned: false, seek: true });
    expect(matteClock(1, 1, false, 30)).toMatchObject({ aligned: true, seek: false });
  });
});
