import { describe, expect, it, vi } from 'vitest';
import { stopOwnedComfyPrompts } from './comfy-stop';
describe('project-scoped ComfyUI cancellation', () => {
  it('deletes only matching pending jobs and sends a targeted interrupt, never a global wipe', async () => {
    let pending = [
      [1, 'ours-queued', {}, {}],
      [2, 'other-queued', {}, {}],
    ];
    let running = [[0, 'ours-running', {}, { client_id: 'ours-job' }]];
    const request = vi.fn(async (url: URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (url.pathname === '/queue') {
          expect(body).toEqual({ delete: ['ours-queued'] });
          pending = pending.filter((item) => item[1] !== 'ours-queued');
        } else {
          expect(body).toEqual({ prompt_id: 'ours-running' });
          running = [];
        }
      }
      return new Response(JSON.stringify({ queue_pending: pending, queue_running: running }), {
        status: 200,
      });
    });
    expect(
      await stopOwnedComfyPrompts(
        'http://localhost:8188',
        [
          { id: 'ours-job', promptId: null },
          { id: 'queued-job', promptId: 'ours-queued' },
        ],
        request as unknown as typeof fetch,
      ),
    ).toEqual(['ours-job', 'queued-job']);
    expect(pending).toHaveLength(1);
  });
  it('does not falsely confirm an offline machine', async () => {
    const request = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(
      await stopOwnedComfyPrompts(
        'http://localhost:8188',
        [{ id: 'job', promptId: 'prompt' }],
        request as unknown as typeof fetch,
      ),
    ).toEqual([]);
  });
});
