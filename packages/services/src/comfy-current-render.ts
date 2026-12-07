import { conflict } from './types';

/** Only the live running prompt is a stop target. Pending jobs are not touched. */
export async function currentComfyRender(origin: string, request: typeof fetch = fetch) {
  const response = await request(new URL('/queue', origin), {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw conflict('Cannot verify the selected PC queue. No interrupt sent.');
  const queue = (await response.json()) as { queue_running?: unknown; queue_pending?: unknown };
  if (
    !Array.isArray(queue.queue_running) ||
    !Array.isArray(queue.queue_pending) ||
    queue.queue_running.some((entry) => !Array.isArray(entry) || typeof entry[1] !== 'string' || !entry[1])
  )
    throw conflict('Invalid GPU queue response. No interrupt sent.');
  if (queue.queue_running.length > 1) throw conflict('More than one render is running. No interrupt sent.');
  return {
    promptId: (queue.queue_running[0]?.[1] as string | undefined) ?? null,
    pending: queue.queue_pending.length,
  };
}

/** Re-check the confirmed prompt immediately before interrupt. No process kill, no queue wipe. */
export async function interruptCurrentComfyRender(
  origin: string,
  expectedPromptId: string,
  request: typeof fetch = fetch,
) {
  const live = await currentComfyRender(origin, request);
  if (live.promptId !== expectedPromptId)
    throw conflict('The running render changed or finished. No interrupt sent; check the selected PC again.');
  const response = await request(new URL('/interrupt', origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt_id: expectedPromptId }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw conflict('ComfyUI refused the interrupt. Check the selected PC.');
  // An HTTP acknowledgement is not proof that rendering stopped.
  const after = await currentComfyRender(origin, request).catch(() => null);
  return {
    accepted: true as const,
    promptId: expectedPromptId,
    stillRunning: after ? after.promptId === expectedPromptId : null,
  };
}
