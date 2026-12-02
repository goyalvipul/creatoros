// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { rasterPreviewBlob } from './style-reference-preview';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=';

describe('style reference preview security', () => {
  it('decodes an approved raster image into a typed Blob rather than a data URL', async () => {
    const blob = await rasterPreviewBlob({ mime: 'image/png', base64: png });
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 8)).toEqual(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    );
  });

  it('rejects HTML, SVG, URL-like MIME types and disguised non-raster bytes', async () => {
    for (const mime of ['text/html', 'image/svg+xml', 'image/png;text/html', 'javascript:alert(1)']) {
      await expect(rasterPreviewBlob({ mime, base64: png })).rejects.toThrow('Unsupported');
    }
    await expect(
      rasterPreviewBlob({ mime: 'image/png', base64: btoa('<svg onload="alert(1)"/>') }),
    ).rejects.toThrow('signature');
    await expect(
      rasterPreviewBlob(new File(['<html>test</html>'], 'reference.png', { type: 'image/png' })),
    ).rejects.toThrow('signature');
  });

  it('rejects malformed or oversized data', async () => {
    await expect(rasterPreviewBlob({ mime: 'image/png', base64: '!!!' })).rejects.toThrow();
    await expect(rasterPreviewBlob({ mime: 'image/png', base64: 'A'.repeat(2796205) })).rejects.toThrow(
      'size',
    );
  });
});
