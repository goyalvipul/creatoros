/** Only delete and interrupt prompts belonging to the requested project jobs. Never wipe a machine queue. */
type StopTarget = { id: string; promptId: string | null };
type Queue = { queue_pending?: unknown; queue_running?: unknown };
function queueItems(value: unknown) {
  if (!Array.isArray(value) || value.some((item) => !Array.isArray(item) || typeof item[1] !== 'string'))
    throw new Error('Invalid GPU queue item');
  return value as unknown[][];
}
function belongs(item: unknown[], target: StopTarget) {
  const extra = item[3] as { client_id?: unknown } | null;
  return item[1] === target.promptId || extra?.client_id === target.id;
}
export async function stopOwnedComfyPrompts(
  origin: string,
  targets: StopTarget[],
  request: typeof fetch = fetch,
): Promise<string[]> {
  try {
    const get = async () => {
      const response = await request(new URL('/queue', origin), {
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('GPU queue unavailable');
      const data = (await response.json()) as Queue;
      if (!Array.isArray(data.queue_pending) || !Array.isArray(data.queue_running))
        throw new Error('Invalid GPU queue');
      return { pending: queueItems(data.queue_pending), running: queueItems(data.queue_running) };
    };
    const queue = await get();
    const pending = queue.pending
      .filter((item) => targets.some((target) => belongs(item, target)))
      .map((item) => item[1]);
    if (pending.length) {
      const response = await request(new URL('/queue', origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: pending }),
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
      if (!response.ok) return [];
    }
    const live = await get();
    for (const item of live.running.filter((item) => targets.some((target) => belongs(item, target)))) {
      const response = await request(new URL('/interrupt', origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt_id: item[1] }),
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
      if (!response.ok) return [];
    }
    const remaining = await get();
    return targets
      .filter((target) => ![...remaining.pending, ...remaining.running].some((item) => belongs(item, target)))
      .map((target) => target.id);
  } catch {
    // Worker reconciliation retries until the machine confirms its queue is clear.
    return [];
  }
}
