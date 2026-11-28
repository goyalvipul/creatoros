import { describe, expect, it } from 'vitest';
import { safeFileSource, safeWorkerSource } from './safe-media-url';

describe('safe media sources', () => {
  it('builds fixed same-origin API routes from valid identifiers', () => {
    expect(safeFileSource('a-123', 'preview')).toBe('/api/v1/files/a-123/preview');
    expect(safeWorkerSource('worker_1', 'a & b.png')).toBe(
      '/api/v1/comfy/workers/worker_1/input?name=a%20%26%20b.png',
    );
  });

  it('rejects untrusted path fragments and arbitrary URLs', () => {
    for (const id of ['../x', '/evil', 'javascript:alert(1)', '%2f', 'https://example.test', '']) {
      expect(safeFileSource(id, 'stream')).toBeUndefined();
      expect(safeWorkerSource(id, 'file.png')).toBeUndefined();
    }
  });
});
