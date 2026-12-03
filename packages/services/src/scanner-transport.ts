import { AppError } from './types';

const HEADER_BUDGET_MS = 18000;
const ATTEMPT_MS = 6000;
const BODY_IDLE_MS = 15000;
const recentEndpoints = new Map<string, { endpoint: string; at: number }>();

/** Retry only read-only work whose partial output has not been exposed. */
export async function retryScannerRead<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const code =
      (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    const transient =
      [
        'AGENT_UNREACHABLE',
        'MEDIA_TIMEOUT',
        'MEDIA_INCOMPLETE',
        'ECONNRESET',
        'ETIMEDOUT',
        'EPIPE',
        'ERR_STREAM_PREMATURE_CLOSE',
        'UND_ERR_SOCKET',
      ].includes(code ?? '') ||
      error instanceof TypeError ||
      (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name));
    if (!transient || signal?.aborted) throw error;
    return read();
  }
}

/** Limit inactivity, not the total duration of a large valid media download. */
export function boundedScannerBody(
  body: ReadableStream<Uint8Array>,
  idleMs = BODY_IDLE_MS,
  expectedSize?: number,
) {
  const reader = body.getReader();
  let received = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new AppError(
                    504,
                    'MEDIA_TIMEOUT',
                    'Storage stopped sending media. Retry when the scanner is reachable.',
                  ),
                ),
              idleMs,
            );
          }),
        ]);
        if (result.done) {
          if (expectedSize !== undefined && received !== expectedSize)
            throw new AppError(
              502,
              'MEDIA_INCOMPLETE',
              'The scanner download ended before the expected size.',
            );
          controller.close();
        } else {
          received += result.value.byteLength;
          if (expectedSize !== undefined && received > expectedSize)
            throw new AppError(502, 'MEDIA_INCOMPLETE', 'The scanner download exceeded the expected size.');
          controller.enqueue(result.value);
        }
      } catch (e) {
        controller.error(e);
        void reader.cancel().catch(() => {});
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/** Existing paired scanner addresses only; never follow redirects or log signed URLs. */
export async function fetchScannerMedia(
  urls: string[],
  input: {
    rootId: string;
    displayPath: string;
    exp: number;
    sig: string;
    range?: string;
    signal?: AbortSignal;
    deviceId?: string;
  },
  fetchImpl: typeof fetch = fetch,
) {
  if (!urls.length)
    throw new AppError(
      503,
      'NO_LISTEN_URL',
      'The scanner has no reachable address. Check Storage & Devices.',
    );
  const deadline = Date.now() + HEADER_BUDGET_MS;
  let failure = 'AGENT_UNREACHABLE';
  const candidates = [...new Set(urls)];
  const cached = input.deviceId ? recentEndpoints.get(input.deviceId) : undefined;
  if (cached && Date.now() - cached.at < 120_000 && candidates.includes(cached.endpoint)) {
    candidates.splice(candidates.indexOf(cached.endpoint), 1);
    candidates.unshift(cached.endpoint);
  }
  for (const base of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || input.signal?.aborted) break;
    const connect = new AbortController();
    const timer = setTimeout(() => connect.abort(), Math.min(ATTEMPT_MS, remaining));
    try {
      const url = new URL(base);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const upstream = await fetchImpl(
        base.replace(/\/$/, '') +
          '/v1/stream?' +
          new URLSearchParams({
            root: input.rootId,
            path: input.displayPath,
            exp: String(input.exp),
            sig: input.sig,
          }),
        {
          redirect: 'error',
          headers: input.range ? { range: input.range } : {},
          signal: input.signal ? AbortSignal.any([input.signal, connect.signal]) : connect.signal,
        },
      );
      if (upstream.ok || upstream.status === 416) {
        if (input.deviceId && upstream.ok) {
          if (recentEndpoints.size >= 1000) recentEndpoints.delete(recentEndpoints.keys().next().value!);
          recentEndpoints.set(input.deviceId, { endpoint: base, at: Date.now() });
        }
        return upstream;
      }
      void upstream.body?.cancel().catch(() => {});
      if (upstream.status === 404) failure = 'FILE_MISSING';
      else if (upstream.status === 401 || upstream.status === 403) failure = 'AGENT_ACCESS_DENIED';
    } catch {
      // Try the next paired address within a single connection budget.
      if (input.deviceId && recentEndpoints.get(input.deviceId)?.endpoint === base)
        recentEndpoints.delete(input.deviceId);
    } finally {
      clearTimeout(timer);
    }
  }
  if (failure === 'FILE_MISSING')
    throw new AppError(410, failure, 'Scanner could not find the indexed file. Rescan its storage folder.');
  if (failure === 'AGENT_ACCESS_DENIED')
    throw new AppError(
      502,
      failure,
      'Scanner rejected the signed media request. Check pairing, clock synchronization and root permissions.',
    );
  throw new AppError(
    503,
    failure,
    'Server could not reach the storage scanner. Check its advertised address and connection in Storage & Devices.',
  );
}
