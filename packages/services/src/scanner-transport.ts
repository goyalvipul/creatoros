import { AppError } from './types';

const HEADER_BUDGET_MS = 18000;
const ATTEMPT_MS = 6000;
const BODY_IDLE_MS = 15000;

/** Limit inactivity, not the total duration of a large valid media download. */
export function boundedScannerBody(body: ReadableStream<Uint8Array>, idleMs = BODY_IDLE_MS) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new AppError(504, 'MEDIA_TIMEOUT', 'Storage stopped sending media. Retry when the scanner is reachable.')), idleMs);
          }),
        ]);
        if (result.done) controller.close();
        else controller.enqueue(result.value);
      } catch (e) {
        controller.error(e);
        void reader.cancel().catch(() => {});
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

/** Existing paired scanner addresses only; never follow redirects or log signed URLs. */
export async function fetchScannerMedia(
  urls: string[],
  input: { rootId: string; displayPath: string; exp: number; sig: string; range?: string; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
) {
  if (!urls.length) throw new AppError(503, 'NO_LISTEN_URL', 'The scanner has no reachable address. Check Storage & Devices.');
  const deadline = Date.now() + HEADER_BUDGET_MS;
  let failure = 'AGENT_UNREACHABLE';
  for (const base of [...new Set(urls)]) {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || input.signal?.aborted) break;
    const connect = new AbortController();
    const timer = setTimeout(() => connect.abort(), Math.min(ATTEMPT_MS, remaining));
    try {
      const url = new URL(base);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const upstream = await fetchImpl(
        base.replace(/\/$/, '') + '/v1/stream?' + new URLSearchParams({
          root: input.rootId, path: input.displayPath, exp: String(input.exp), sig: input.sig,
        }),
        { redirect: 'error', headers: input.range ? { range: input.range } : {},
          signal: input.signal ? AbortSignal.any([input.signal, connect.signal]) : connect.signal },
      );
      if (upstream.ok || upstream.status === 416) return upstream;
      void upstream.body?.cancel().catch(() => {});
      if (upstream.status === 404) failure = 'FILE_MISSING';
      else if (upstream.status === 401 || upstream.status === 403) failure = 'AGENT_ACCESS_DENIED';
    } catch {
      // Try the next paired address within a single connection budget.
    } finally { clearTimeout(timer); }
  }
  if (failure === 'FILE_MISSING') throw new AppError(410, failure, 'Scanner could not find the indexed file. Rescan its storage folder.');
  if (failure === 'AGENT_ACCESS_DENIED') throw new AppError(502, failure, 'Scanner rejected the signed media request. Check pairing, clock synchronization and root permissions.');
  throw new AppError(503, failure, 'Server could not reach the storage scanner. Check its advertised address and connection in Storage & Devices.');
}
