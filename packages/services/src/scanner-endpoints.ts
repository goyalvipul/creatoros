import { isIP } from 'node:net';

const DEFAULT_PORT = 7755;

/** A hint is accepted only as a literal IPv4 address in the Tailscale CGNAT range. */
export function isTailnetIp(value: string | null | undefined): value is string {
  if (!value || isIP(value) !== 4) return false;
  const [first, second] = value.split('.').map(Number);
  return first === 100 && second! >= 64 && second! <= 127;
}

/** Preserve paired explicit endpoints and prefer the reported Tailscale address.
 * Do not invent a port if a scanner explicitly advertises a different one. */
export function scannerEndpoints(
  advertised: readonly string[] | null | undefined,
  hint?: string | null,
  loopback?: string,
): string[] {
  const urls: string[] = [];
  for (const value of advertised ?? []) {
    try {
      const url = new URL(value);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== '/'
      )
        continue;
      if (loopback && ['localhost', '127.0.0.1'].includes(url.hostname)) url.hostname = loopback;
      urls.push(url.origin);
    } catch {
      // Ignore malformed legacy advertisements.
    }
  }
  const valid = [...new Set(urls)];
  if (isTailnetIp(hint)) {
    const known = valid.filter((value) => new URL(value).hostname === hint);
    const fallback = 'http://' + hint + ':' + DEFAULT_PORT;
    const defaultPort =
      valid.length === 0 || valid.some((value) => new URL(value).port === String(DEFAULT_PORT));
    return [...new Set([...known, ...(known.length === 0 && defaultPort ? [fallback] : []), ...valid])];
  }
  return valid;
}

/** Reachability probe only. Never send signed file requests or upload data during probing. */
export async function probeScannerEndpoint(base: string, fetchImpl: typeof fetch = fetch) {
  const start = Date.now();
  try {
    const response = await fetchImpl(new URL('/v1/health', base), {
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { reachable: false, latencyMs: Date.now() - start };
    }
    // Limit the response; an arbitrary HTTP 200 is not a scanner health result.
    const reader = response.body?.getReader();
    if (!reader) return { reachable: false, latencyMs: Date.now() - start };
    const decoder = new TextDecoder();
    let text = '';
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        text += decoder.decode(part.value, { stream: true });
        if (text.length > 2048) return { reachable: false, latencyMs: Date.now() - start };
      }
      text += decoder.decode();
      const data = JSON.parse(text) as { ok?: boolean; protocol?: number; version?: string };
      return { reachable: data.ok === true && data.protocol === 1, latencyMs: Date.now() - start };
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return { reachable: false, latencyMs: Date.now() - start };
  }
}

/** Select a reachable endpoint BEFORE a non-idempotent upload. Never replay a sent body. */
export async function reachableScannerEndpoint(urls: string[], fetchImpl: typeof fetch = fetch) {
  const candidates = urls.slice(0, 10);
  const results = await Promise.all(candidates.map((url) => probeScannerEndpoint(url, fetchImpl)));
  return candidates.find((_, index) => results[index]?.reachable);
}
