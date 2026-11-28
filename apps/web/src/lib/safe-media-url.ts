/** Only authenticated, same-origin API paths can be used as persisted media sources. */
export function safeFileSource(
  id: string | null | undefined,
  kind: 'preview' | 'stream',
): string | undefined {
  if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return undefined;
  return '/api/v1/files/' + encodeURIComponent(id) + '/' + kind;
}

export function safeWorkerSource(
  worker: string | null | undefined,
  name: string | null | undefined,
): string | undefined {
  if (!worker || !/^[a-zA-Z0-9_-]{1,128}$/.test(worker) || !name) return undefined;
  return '/api/v1/comfy/workers/' + encodeURIComponent(worker) + '/input?name=' + encodeURIComponent(name);
}
