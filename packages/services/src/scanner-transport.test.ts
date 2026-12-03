import { describe, expect, it } from 'vitest';
import { boundedScannerBody, fetchScannerMedia } from './scanner-transport';

const input = { rootId: 'root', displayPath: '/media/photo.png', exp: 123, sig: 'test-signature' };

describe('scanner transport', () => {
  it('tries another paired address after a rejected request and preserves Range', async () => {
    const calls: RequestInit[] = [];
    const response = await fetchScannerMedia(
      ['http://first.local', 'http://second.local'],
      { ...input, range: 'bytes=0-2' },
      async (_url, init) => {
        calls.push(init ?? {});
        return calls.length === 1
          ? new Response(null, { status: 403 })
          : new Response('abc', { status: 206 });
      },
    );
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('abc');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers).toEqual({ range: 'bytes=0-2' });
    expect(calls[1]?.redirect).toBe('error');
  });

  it('reports missing originals without including the signed URL', async () => {
    await expect(
      fetchScannerMedia(['http://scanner.local'], input, async () => new Response(null, { status: 404 })),
    ).rejects.toMatchObject({ code: 'FILE_MISSING', status: 410 });
  });

  it('preserves an unsatisfiable range response', async () => {
    const response = await fetchScannerMedia(
      ['http://scanner.local'],
      input,
      async () => new Response(null, { status: 416 }),
    );
    expect(response.status).toBe(416);
  });

  it('stops an idle body and cancels the upstream', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const reader = boundedScannerBody(body, 10).getReader();
    await expect(reader.read()).rejects.toMatchObject({ code: 'MEDIA_TIMEOUT' });
    expect(cancelled).toBe(true);
  });
});
