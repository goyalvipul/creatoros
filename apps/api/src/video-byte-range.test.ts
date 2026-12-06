import { describe, expect, it } from 'vitest';
import { videoByteRange } from './video-byte-range';
describe('local scene media byte ranges', () => {
  it('serves Safari probes and normal seeking', () => {
    expect(videoByteRange('bytes=0-1', 100)).toEqual({ status: 206, start: 0, end: 1 });
    expect(videoByteRange('bytes=20-', 100)).toEqual({ status: 206, start: 20, end: 99 });
    expect(videoByteRange('bytes=-10', 100)).toEqual({ status: 206, start: 90, end: 99 });
    expect(videoByteRange('bytes=90-999', 100)).toEqual({ status: 206, start: 90, end: 99 });
    expect(videoByteRange(undefined, 100)).toEqual({ status: 200, start: 0, end: 99 });
  });
  it('rejects invalid and unsatisfiable ranges', () => {
    for (const value of [
      'bytes=100-',
      'bytes=5-2',
      'bytes=-0',
      'bytes=-',
      'bytes=0-1,3-4',
      'bytes=999999999999999999999-',
    ])
      expect(videoByteRange(value, 100)).toEqual({ status: 416 });
  });
});
