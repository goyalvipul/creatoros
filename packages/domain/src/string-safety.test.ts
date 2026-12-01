import { describe, expect, it } from 'vitest';
import { trimTrailingChars } from './string-safety';

describe('linear trailing character removal', () => {
  it('preserves leading and internal characters', () => {
    expect(trimTrailingChars('/a//b///', '/')).toBe('/a//b');
    expect(trimTrailingChars('a/b', '/')).toBe('a/b');
  });

  it('handles very long nonmatching and matching suffixes', () => {
    const long = '/'.repeat(100_000);
    expect(trimTrailingChars(long + 'x', '/')).toBe(long + 'x');
    expect(trimTrailingChars('a' + long, '/')).toBe('a');
    expect(trimTrailingChars(long, '/')).toBe('');
  });
});
