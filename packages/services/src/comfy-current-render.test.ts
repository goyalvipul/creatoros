import { describe, expect, it, vi } from 'vitest';
import { currentComfyRender, interruptCurrentComfyRender } from './comfy-current-render';

const origin = 'http://100.64.0.1:8188';
const queue = (running: string[], pending: string[] = []) =>
  Response.json({ queue_running: running.map((id) => [0, id]), queue_pending: pending.map((id) => [0, id]) });

describe('selected PC render interrupt', () => {
  it('interrupts only the confirmed prompt at the selected origin and leaves the pending queue alone', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(queue(['current'], ['next']))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(queue([], ['next']));
    expect(await interruptCurrentComfyRender(origin, 'current', request)).toEqual({
      accepted: true,
      promptId: 'current',
      stillRunning: false,
    });
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      origin + '/queue',
      origin + '/interrupt',
      origin + '/queue',
    ]);
    expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({ prompt_id: 'current' });
  });
  it('does not interrupt when the live prompt has changed', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(queue(['different']));
    await expect(interruptCurrentComfyRender(origin, 'current', request)).rejects.toThrow(
      /changed or finished/,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('never deletes queued jobs or interrupts an ambiguous or offline machine', async () => {
    const empty = vi.fn<typeof fetch>().mockResolvedValueOnce(queue([], ['queued']));
    expect(await currentComfyRender(origin, empty)).toEqual({ promptId: null, pending: 1 });
    const multiple = vi.fn<typeof fetch>().mockResolvedValueOnce(queue(['a', 'b']));
    await expect(interruptCurrentComfyRender(origin, 'a', multiple)).rejects.toThrow(/More than one/);
    expect(multiple).toHaveBeenCalledTimes(1);
    const offline = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(interruptCurrentComfyRender(origin, 'a', offline)).rejects.toThrow(/Cannot verify/);
    expect(offline).toHaveBeenCalledTimes(1);
  });
  it('reports an acknowledgement without claiming completion if the queue is still running or unavailable', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(queue(['current']))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(queue(['current']));
    expect((await interruptCurrentComfyRender(origin, 'current', request)).stillRunning).toBe(true);
    const uncertain = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(queue(['current']))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockRejectedValueOnce(new Error('offline'));
    expect((await interruptCurrentComfyRender(origin, 'current', uncertain)).stillRunning).toBeNull();
  });
});
