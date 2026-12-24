import { describe, expect, it } from 'vitest';
import { contentReferenceFingerprint } from './reference-fingerprint';

describe('content reference fingerprints', () => {
  it('normalizes a SHA-256 content digest independently of metadata', () => {
    expect(contentReferenceFingerprint('A'.repeat(64), 'SHA256')).toBe('sha256:' + 'a'.repeat(64));
  });
  it('does not treat missing, truncated or unknown hashes as content identity', () => {
    expect(contentReferenceFingerprint(null, 'sha256')).toBeNull();
    expect(contentReferenceFingerprint('abc', 'sha256')).toBeNull();
    expect(contentReferenceFingerprint('a'.repeat(64), 'unknown')).toBeNull();
  });
  it('distinguishes different file contents', () => {
    expect(contentReferenceFingerprint('a'.repeat(64), 'sha256')).not.toBe(
      contentReferenceFingerprint('b'.repeat(64), 'sha256'),
    );
  });
});
