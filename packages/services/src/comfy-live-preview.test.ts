import { describe, expect, it } from 'vitest';
import { decodeComfyPreview, decodeKjPreview } from './comfy-live-preview';

function packet(event: number, format: number, bytes: number[]) {
  const data = new ArrayBuffer(8 + bytes.length);
  const view = new DataView(data);
  view.setUint32(0, event);
  view.setUint32(4, format);
  new Uint8Array(data, 8).set(bytes);
  return data;
}
describe('ComfyUI preview packets', () => {
  it('accepts image previews with recognized signatures', () => {
    expect(decodeComfyPreview(packet(1, 1, [255, 216, 255, 0]))).toMatch('data:image/jpeg;base64,');
    expect(decodeComfyPreview(packet(1, 2, [137, 80, 78, 71, 13, 10, 26, 10]))).toMatch(
      'data:image/png;base64,',
    );
  });
  it('rejects unrelated, malformed and oversized packets', () => {
    expect(decodeComfyPreview(packet(4, 1, [255, 216, 255, 0]))).toBeNull();
    expect(decodeComfyPreview(packet(1, 1, [0, 0, 0, 0]))).toBeNull();
    expect(decodeComfyPreview(new ArrayBuffer(1024 * 1024 + 9))).toBeNull();
    expect(decodeComfyPreview(new ArrayBuffer(3))).toBeNull();
  });
});

describe('KJ animated preview packets', () => {
  it('accepts H3 WebP and MP4 with matching signatures', () => {
    const webp = Buffer.from('RIFFxxxxWEBP').toString('base64');
    const mp4 = Buffer.from('xxxxftypisom').toString('base64');
    expect(decodeKjPreview({ node_id: '21', mime: 'image/webp', image: webp })?.mime).toBe('image/webp');
    expect(decodeKjPreview({ node_id: 21, mime: 'video/mp4', image: mp4 })?.mime).toBe('video/mp4');
  });
  it('rejects other nodes and mismatched content', () => {
    const image = Buffer.from('RIFFxxxxWEBP').toString('base64');
    expect(decodeKjPreview({ node_id: 22, mime: 'image/webp', image })).toBeNull();
    expect(decodeKjPreview({ node_id: 21, mime: 'video/mp4', image })).toBeNull();
    expect(decodeKjPreview({ node_id: 21, mime: 'text/html', image })).toBeNull();
  });
});
