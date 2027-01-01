import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from './types';

const evidence = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('./agent-file', async (original) => ({
  ...(await original<typeof import('./agent-file')>()),
  readAgentFileBytes: evidence.read,
}));
import { inspectSavedH3ShotForRecovery } from './h3';

const imageBytes = Buffer.from('owner-approved-image');
const promptId = '2e2f6077-f437-47d6-a672-89f4159e2faa';
const output = { node: '25', filename: 'finished_00001_.mp4', subfolder: 'output', type: 'output' };
function fixture() {
  const job = {
    id: 'job',
    orgId: 'org',
    promptId,
    status: 'FAILED',
    error: 'Shot 1 has no MP4. Previously completed shots remain saved.',
    baseUrl: 'http://worker.test:8188',
    workerEnabled: true,
    settings: {
      segmentDispatch: true,
      segments: [{ images: [{ fileId: 'scene-1' }] }, { images: [{ fileId: 'scene-2' }] }],
      segmentExecution: {
        index: 0,
        completed: [],
        built: [{ images: [{ name: 'one.png' }] }, { images: [{ name: 'two.png' }] }],
      },
    },
  };
  const ctx = {
    orgId: 'org',
    env: {},
    db: { execute: vi.fn(async () => ({ rows: [job] })) },
  } as unknown as Ctx;
  evidence.read.mockResolvedValue({ bytes: imageBytes });
  return { ctx, job };
}
function mockWorker(options: { changed?: boolean; queued?: boolean; noOutput?: boolean } = {}) {
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(init?.method ?? 'GET').toBe('GET');
    if (url.pathname === '/queue')
      return Response.json({ queue_running: options.queued ? [[1, promptId]] : [], queue_pending: [] });
    if (url.pathname === '/history/' + promptId)
      return Response.json({
        [promptId]: {
          status: { status_str: 'success', completed: true },
          outputs: options.noOutput ? {} : { '25': { images: [output] } },
        },
      });
    if (url.pathname === '/view' && url.searchParams.get('type') === 'output')
      return new Response(new Uint8Array([0]), { status: 206, headers: { 'content-type': 'video/mp4' } });
    if (url.pathname === '/view' && url.searchParams.get('type') === 'input')
      return new Response(options.changed ? 'changed' : imageBytes);
    throw new Error('Unexpected worker request ' + url.pathname);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe('saved H3 shot recovery inspection', () => {
  it('verifies the finished shot and all original scene images without dispatching work', async () => {
    const { ctx } = fixture();
    const fetcher = mockWorker();
    const result = await inspectSavedH3ShotForRecovery(ctx, 'job');
    expect(result).toMatchObject({ promptId, index: 0, output });
    expect(result.images).toHaveLength(2);
    expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });
  it('refuses a changed image without starting a render', async () => {
    const { ctx } = fixture();
    mockWorker({ changed: true });
    await expect(inspectSavedH3ShotForRecovery(ctx, 'job')).rejects.toThrow('differs');
  });
  it('refuses an active original prompt', async () => {
    const { ctx } = fixture();
    mockWorker({ queued: true });
    await expect(inspectSavedH3ShotForRecovery(ctx, 'job')).rejects.toThrow('still running');
  });
  it('refuses a missing finished video', async () => {
    const { ctx } = fixture();
    mockWorker({ noOutput: true });
    await expect(inspectSavedH3ShotForRecovery(ctx, 'job')).rejects.toThrow('unavailable in ComfyUI history');
  });
});
