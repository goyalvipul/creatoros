'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, Notice } from '@/components/ui';
import { ProfileLibraryPicker, ProfileUpload } from '../settings/creator-production-assets';

export type ReferenceSource = 'library' | 'upload';

export function UgcReferencePicker({
  brandId,
  label,
  expectedName,
  initialSource,
  value,
  onChange,
  onClose,
  onBusyChange,
}: {
  brandId: string;
  label: string;
  expectedName: string;
  initialSource: ReferenceSource;
  value: string;
  onChange: (id: string) => void;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [source, setSource] = useState(initialSource);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function updateBusy(next: boolean) {
    pending.current = next;
    if (mounted.current) {
      setBusy(next);
      onBusyChange(next);
    }
  }
  function close() {
    if (!pending.current) onClose();
  }
  return (
    <Dialog open wide title={label} onClose={close}>
      <div className="space-y-3">
        <p className="break-all text-sm text-muted">Expected reference: {expectedName}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={busy}
            variant={source === 'library' ? 'primary' : 'secondary'}
            onClick={() => setSource('library')}
          >
            Search Library
          </Button>
          <Button
            type="button"
            disabled={busy}
            variant={source === 'upload' ? 'primary' : 'secondary'}
            onClick={() => setSource('upload')}
          >
            Upload image
          </Button>
        </div>
        {source === 'library' ? (
          <ProfileLibraryPicker
            kind="IMAGE"
            disabled={busy}
            selectedIds={value ? [value] : []}
            onAdded={(id) => {
              if (!mounted.current || pending.current) return;
              try {
                onChange(id);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not save reference.');
              }
            }}
          />
        ) : (
          <ProfileUpload
            brandId={brandId}
            kind="IMAGE"
            maxFiles={1}
            disabled={false}
            onBusyChange={updateBusy}
            attachmentHint="Selected for this campaign reference. The creator profile is unchanged."
            onAdded={(id) => {
              if (mounted.current) onChange(id);
            }}
          />
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        {busy && (
          <Notice dismissible={false}>
            Keep this picker open until the original image has been uploaded and indexed.
          </Notice>
        )}
        <div className="flex justify-end">
          <Button type="button" disabled={busy} onClick={close}>
            Done
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
