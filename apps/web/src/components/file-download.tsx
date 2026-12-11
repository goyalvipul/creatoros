'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';

function installedApp() {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * A normal browser saves the file in this tab.
 * An installed phone app must not follow the link. Following it replaces the app
 * with a blank page. The tap fetches the file and hands it to the phone share sheet.
 */
export function downloadAnchor(installed: boolean, name: string): { download: string } {
  void installed;
  return { download: name };
}

export async function saveInstalledFile(href: string, name: string) {
  const res = await fetch(href, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('The file did not download.');
  const blob = await res.blob();
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  const share = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (share.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Saves the original bytes. The preview image is a separate, smaller file. */
export function FileDownload({
  href,
  name,
  icon = false,
  label = 'Download',
  busyLabel,
}: {
  href: string;
  name: string;
  icon?: boolean;
  label?: string;
  busyLabel?: string;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const anchor = downloadAnchor(false, name);
  const wait = Boolean(busyLabel) || installedApp();
  return (
    <a
      href={href}
      {...anchor}
      aria-disabled={busy || undefined}
      aria-label={icon ? 'Download original' : undefined}
      title={icon ? 'Download original' : (note ?? undefined)}
      className={
        icon
          ? `inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-panel hover:bg-panel2${busy ? ' pointer-events-none opacity-60' : ''}`
          : `inline-flex shrink-0 items-center self-center rounded border border-border px-2 py-1 text-xs hover:border-accent${busy ? ' pointer-events-none opacity-60' : ''}`
      }
      onClick={(event) => {
        event.stopPropagation();
        if (busy) {
          event.preventDefault();
          return;
        }
        if (!wait) return;
        event.preventDefault();
        setNote(null);
        setBusy(true);
        void saveInstalledFile(href, name)
          .catch((error: unknown) => {
            setNote(error instanceof Error ? error.message : 'The file did not download.');
          })
          .finally(() => setBusy(false));
      }}
    >
      {icon ? <Download className="size-4" aria-hidden /> : busy ? busyLabel : (note ?? label)}
    </a>
  );
}

/** Prepare the WAV first, then share from a fresh tap (iOS requires user activation). */
export function VoiceWavDownload({ href, name }: { href: string; name: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const downloadHref = href + '?download=1';

  async function prepare() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(href, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status !== 200) throw new Error('Could not download the complete WAV. Try again.');
      const blob = await response.blob();
      const type = blob.type.split(';')[0]?.toLowerCase();
      if (!blob.size || !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(type ?? ''))
        throw new Error('The server did not return a WAV file. Try again.');
      setFile(new File([blob], name, { type: 'audio/wav' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare the WAV. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function shareFile() {
    if (!file || busy) return;
    setError(null);
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
      setError('File sharing is unavailable. Try the direct download below.');
      return;
    }
    setBusy(true);
    // Call share synchronously from this tap, not after a network request.
    void navigator
      .share({ files: [file] })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === 'AbortError'))
          setError('Could not open the share sheet. Try again or use direct download.');
      })
      .finally(() => setBusy(false));
  }

  if (!installedApp()) return <FileDownload href={downloadHref} name={name} label="Download WAV" />;

  return (
    <div className="min-w-0 space-y-2">
      <button
        type="button"
        disabled={busy}
        className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium"
        onClick={() => (file ? shareFile() : void prepare())}
      >
        <Download className="size-4 shrink-0" aria-hidden />
        {busy ? 'Preparing…' : file ? 'Save / Share WAV' : 'Download WAV'}
      </button>
      {file && !busy && !error ? (
        <p className="text-xs text-muted">Tap Save / Share WAV, then choose Save to Files.</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      ) : null}
      {file || error ? (
        <a className="block text-xs text-muted underline" href={downloadHref} download={name}>
          Direct download
        </a>
      ) : null}
    </div>
  );
}
