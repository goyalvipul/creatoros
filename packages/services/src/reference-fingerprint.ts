/** Only a complete SHA-256 digest can identify content independently of scanner metadata. */
export function contentReferenceFingerprint(hash: string | null, algorithm: string | null): string | null {
  if (algorithm?.toLowerCase() !== 'sha256' || !hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  return 'sha256:' + hash.toLowerCase();
}
