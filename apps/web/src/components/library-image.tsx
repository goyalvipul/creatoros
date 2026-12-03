'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ImageOff } from 'lucide-react';
import clsx from 'clsx';

const waiting: Array<() => void> = [];
let active = 0;
async function limited<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  if (active >= 4)
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        const index = waiting.indexOf(start);
        if (index >= 0) waiting.splice(index, 1);
        reject(signal.reason);
      };
      if (signal.aborted) return reject(signal.reason);
      waiting.push(start);
      signal.addEventListener('abort', cancel, { once: true });
    });
  else active++;
  try {
    signal.throwIfAborted();
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function LibraryImage({
  fileId,
  alt = '',
  className,
  style,
  onRatio,
  contain = false,
  compact = false,
}: {
  fileId: string;
  alt?: string;
  className?: string;
  style?: CSSProperties;
  onRatio?: (ratio: number) => void;
  contain?: boolean;
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: string; attempt: number; url?: string; error?: string } | null>(
    null,
  );
  const current = result?.id === fileId && result.attempt === attempt ? result : null;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void limited(controller.signal, async () => {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fileId))
        throw new Error('Invalid image reference.');
      const res = await fetch('/api/v1/files/' + encodeURIComponent(fileId) + '/image-preview', {
        credentials: 'same-origin',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(50000)]),
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? 'Preview unavailable (HTTP ' + res.status + ').');
      }
      const blob = await res.blob();
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type) ||
        !blob.size ||
        blob.size > 2_000_000
      )
        throw new Error('Invalid preview response.');
      controller.signal.throwIfAborted();
      objectUrl = URL.createObjectURL(blob);
      setResult({ id: fileId, attempt, url: objectUrl });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted)
        setResult({
          id: fileId,
          attempt,
          error:
            error instanceof Error && error.name === 'TimeoutError'
              ? 'Storage preview timed out.'
              : error instanceof Error
                ? error.message
                : 'Preview unavailable.',
        });
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId, attempt, seen]);
  return (
    <div ref={box} className={clsx('relative overflow-hidden bg-panel2', className)} style={style}>
      {current?.url ? (
        <img
          src={current.url}
          alt={alt}
          className={clsx('h-full w-full', contain ? 'object-contain' : 'object-cover')}
          decoding="async"
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth && naturalHeight) onRatio?.(naturalWidth / naturalHeight);
          }}
          onError={() => setResult({ id: fileId, attempt, error: 'Image could not be decoded.' })}
        />
      ) : current?.error ? (
        <div
          title={current.error}
          className="flex h-full min-h-8 flex-col items-center justify-center gap-1 p-1 text-center text-xs text-muted"
        >
          <ImageOff className="size-4 shrink-0" />
          {!compact && (
            <>
              <span className="font-medium">Preview unavailable</span>
              <span className="line-clamp-3 text-[11px]">{current.error}</span>
              <button
                type="button"
                className="underline"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setAttempt((v) => v + 1);
                }}
              >
                Retry
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="grid h-full min-h-8 place-items-center text-xs text-muted" aria-label="Loading image">
          {!compact && 'Loading preview…'}
        </div>
      )}
    </div>
  );
}
