import Fastify from 'fastify';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sendUgcVideo } from './ugc-export-media';

it('returns full video and exact byte ranges without a JSON envelope', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ugc-range-'));
  const path = join(dir, 'test.mp4');
  const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]);
  const app = Fastify();
  try {
    await writeFile(path, bytes);
    app.get('/video', async (req, reply) =>
      sendUgcVideo(reply, req.headers.range, { path, size: bytes.length }),
    );
    const full = await app.inject('/video');
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('video/mp4');
    expect(full.rawPayload).toEqual(bytes);
    for (const [range, expected, contentRange] of [
      ['bytes=0-1', bytes.subarray(0, 2), 'bytes 0-1/8'],
      ['bytes=3-', bytes.subarray(3), 'bytes 3-7/8'],
      ['bytes=-2', bytes.subarray(6), 'bytes 6-7/8'],
    ] as const) {
      const response = await app.inject({ url: '/video', headers: { range } });
      expect(response.statusCode).toBe(206);
      expect(response.headers['content-range']).toBe(contentRange);
      expect(response.headers['content-length']).toBe(String(expected.length));
      expect(response.rawPayload).toEqual(expected);
    }
    const invalid = await app.inject({ url: '/video', headers: { range: 'bytes=99-' } });
    expect(invalid.statusCode).toBe(416);
    expect(invalid.headers['content-range']).toBe('bytes */8');
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
