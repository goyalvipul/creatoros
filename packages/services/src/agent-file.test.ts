import { describe, expect, it, vi } from 'vitest';
import { openAgentFile } from './agent-file';

vi.mock('./devices', () => ({
  getDeviceSigningKey: vi.fn(async () => 'test-key'),
  signAgentFetch: vi.fn(() => 'test-signature'),
}));

function fixture(deviceState: string, rootState = 'ACTIVE') {
  const db = {
    execute: vi.fn(async () => ({
      rows: [
        {
          id: 'file-id',
          rootId: 'root-id',
          displayPath: 'D:/ComfyUI/output/ananya.png',
          fileName: 'ananya.png',
          mime: 'image/png',
          size: 3,
          availability: 'AVAILABLE',
          deviceId: 'device-id',
          deviceState,
          listenUrls: ['http://scanner.test:8123'],
          tailscaleHint: null,
          rootState,
        },
      ],
    })),
  };
  const env = { processEnv: {} };
  return { db, env };
}

describe('canonical file scanner reachability', () => {
  it('reads through a signed scanner when the stored heartbeat is OFFLINE', async () => {
    const { db, env } = fixture('OFFLINE');
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return new Response('abc', { status: 200 });
    });
    const file = await openAgentFile(db as never, env as never, 'org-id', 'file-id', fetcher as never);
    expect(await new Response(file.body).text()).toBe('abc');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rechecks an UNREACHABLE root through signed authorization', async () => {
    const { db, env } = fixture('OFFLINE', 'UNREACHABLE');
    const fetcher = vi.fn(async () => new Response('abc', { status: 200 }));
    const file = await openAgentFile(db as never, env as never, 'org-id', 'file-id', fetcher as never);
    expect(file.name).toBe('ananya.png');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('blocks retired roots without contacting the scanner', async () => {
    const { db, env } = fixture('OFFLINE', 'RETIRED');
    const fetcher = vi.fn(async () => new Response('abc', { status: 200 }));
    await expect(
      openAgentFile(db as never, env as never, 'org-id', 'file-id', fetcher as never),
    ).rejects.toMatchObject({ code: 'FILE_ACCESS_DENIED', status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not return media if the scanner rejects authentication', async () => {
    const { db, env } = fixture('OFFLINE');
    const fetcher = vi.fn(async () => new Response(null, { status: 403 }));
    await expect(
      openAgentFile(db as never, env as never, 'org-id', 'file-id', fetcher as never),
    ).rejects.toMatchObject({ code: 'AGENT_ACCESS_DENIED' });
  });
});
