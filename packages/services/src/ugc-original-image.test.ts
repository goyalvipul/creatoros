import { describe, expect, it } from 'vitest';
import { isPublicImageAddress, originalImageUrl, downloadOriginalImage } from './ugc-original-image';

describe('original product image retrieval', () => {
  it('rejects internal, reserved and non-IPv4 endpoints', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.1.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '198.18.0.1',
      '192.0.2.1',
      '203.0.113.1',
      '198.51.100.1',
      '224.1.1.1',
      '::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPublicImageAddress(ip)).toBe(false);
    }
    expect(isPublicImageAddress('8.8.8.8')).toBe(true);
  });
  it('requires a public HTTPS hostname and rejects credentials and custom ports', async () => {
    const rejected = [
      'http://example.com/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://2130706433/a.jpg',
      'https://[::1]/a.jpg',
      'https://localhost/a.jpg',
      'https://user:pass@example.com/a.jpg',
      'https://example.com:8443/a.jpg',
    ];
    for (const url of rejected) expect(() => originalImageUrl(url)).toThrow();
    await expect(downloadOriginalImage(rejected)).rejects.toThrow('No supplied source');
    expect(originalImageUrl('https://media.example.com/a.jpg').hostname).toBe('media.example.com');
  });
});
