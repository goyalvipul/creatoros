import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@creatoros/db';
import { faceStageSource, faceFileHash, saveVerifiedFaceLibrary, type FaceAgent } from './face-agent-media';
import type { Ctx } from './types';

vi.mock('./devices', () => ({
  getDeviceSigningKey: async () => 'fixture-key',
  signAgentFetch: () => 'fixture-signature',
}));
vi.mock('./scanner-endpoints', () => ({
  reachableScannerEndpoint: async () => 'http://fixture-agent:7755',
  scannerEndpoints: () => ['http://fixture-agent:7755'],
}));

const job = '44444444-4444-4444-8444-444444444444';
const org = '11111111-1111-4111-8111-111111111111';
const root = {
  id: '22222222-2222-4222-8222-222222222222',
  deviceId: '33333333-3333-4333-8333-333333333333',
  path: 'D:\\ComfyUI\\input',
  os: 'windows',
  urls: ['http://fixture-agent:7755'],
  hint: null,
};
const agent: FaceAgent = { input: root, output: root, base: root.urls[0]!, key: 'fixture-key' };
afterEach(() => vi.unstubAllGlobals());

describe('agent face media transfer', () => {
  it('retries a prior video upload failure using the agent only, and verifies the receipt', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'face-stage-'));
    try {
      const local = join(dir, 'source');
      const bytes = Buffer.from('original video bytes');
      await writeFile(local, bytes);
      const expected = createHash('sha256').update(bytes).digest('hex');
      let staged = false;
      const fetcher = vi.fn(async (url: URL, request?: RequestInit) => {
        expect(url.hostname).toBe('fixture-agent');
        if (url.pathname === '/v1/upload') {
          const data = await new Response(request?.body).arrayBuffer();
          expect(Buffer.from(data)).toEqual(bytes);
          staged = true;
          return new Response('{}');
        }
        expect(url.pathname).toBe('/v1/face-media');
        return staged
          ? Response.json({
              ok: true,
              name: 'kk_face_' + job + '_source.mp4',
              sha256: expected,
              size: bytes.length,
            })
          : new Response('not found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetcher);
      await faceStageSource({} as Db, org, agent, job, local, expected);
      expect(fetcher).toHaveBeenCalledTimes(3);
      await faceStageSource({} as Db, org, agent, job, local, expected);
      expect(fetcher).toHaveBeenCalledTimes(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('registers a verified output larger than 50 MiB without buffering it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'face-library-'));
    try {
      const file = join(dir, 'final.mp4');
      const size = 52 * 1024 ** 2;
      const handle = await open(file, 'w');
      await handle.truncate(size);
      await handle.close();
      const expected = await faceFileHash(file);
      let saved = false;
      const fetcher = vi.fn(async (url: URL, request?: RequestInit) => {
        if (url.pathname === '/v1/upload') {
          expect((request?.headers as Record<string, string>)['content-length']).toBe(String(size));
          const body = new Response(request?.body).body!;
          const reader = body.getReader();
          const hash = createHash('sha256');
          let count = 0;
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            hash.update(next.value);
            count += next.value.byteLength;
          }
          expect(count).toBe(size);
          expect(hash.digest('hex')).toBe(expected);
          saved = true;
          return new Response('{}');
        }
        expect(url.pathname).toBe('/v1/stream');
        return saved
          ? new Response(Readable.toWeb(createReadStream(file)) as unknown as BodyInit)
          : new Response('not found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetcher);
      const values = vi.fn().mockReturnValue({
        onConflictDoNothing: () => ({ returning: async () => [{ id: 'indexed-file' }] }),
      });
      const tx = {
        insert: () => ({ values }),
        execute: vi
          .fn()
          .mockResolvedValueOnce({ rows: [{ id: 'indexed-file' }] })
          .mockResolvedValueOnce({ rows: [{ id: 'existing-asset' }] }),
      };
      const db = {
        execute: vi
          .fn()
          .mockResolvedValueOnce({ rows: [{ id: 'creator' }] })
          .mockResolvedValueOnce({ rows: [root] }),
        transaction: async (fn: (transaction: typeof tx) => unknown) => fn(tx),
      };
      const ctx = {
        db,
        orgId: org,
        env: { processEnv: {} },
        now: () => new Date(),
        userId: null,
      } as unknown as Ctx;
      const result = await saveVerifiedFaceLibrary(
        ctx,
        job,
        { brandId: 'creator', rootId: root.id },
        file,
        expected,
        { width: 1504, height: 832, durationMs: 10000, hasAudio: true },
      );
      expect(result).toEqual({ fileId: 'indexed-file' });
      expect(values).toHaveBeenCalledWith(
        expect.objectContaining({ size, fileType: 'VIDEO', rootId: root.id }),
      );
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
