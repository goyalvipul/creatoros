'use client';
import { useState } from 'react';
import { useApi } from '@/lib/api';

type AudioFile = { fileId: string; fileName: string; durationMs: number };
export function AgentAudioPicker({
  brandId,
  value,
  onChange,
}: {
  brandId: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const { data, error } = useApi<AudioFile[]>(
    brandId ? '/integrations/ai-gateway/agent-studio/audio/' + brandId : null,
    { query: { search }, keepPreviousData: false },
  );
  const selected = data?.find((f) => f.fileId === value);
  return (
    <div className="space-y-2 text-sm sm:col-span-2">
      <label className="block">
        Find creator audio
        <input
          className="mt-1 block w-full rounded-lg border border-border bg-panel p-2"
          placeholder="Search audio library"
          value={search}
          maxLength={200}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <label className="block">
        Approved audio
        <select
          className="mt-1 block w-full rounded-lg border border-border bg-panel p-2"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose creator audio</option>
          {value && !selected && (
            <option value={value}>Previously selected audio (verify availability)</option>
          )}
          {(data ?? []).map((f) => (
            <option key={f.fileId} value={f.fileId}>
              {f.fileName} · {Math.floor(f.durationMs / 1000)}s
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="text-bad">
          {error.message}
        </p>
      )}
      {!error && data?.length === 0 && (
        <p className="text-muted">
          No matching measured audio. Sync and link an audio file to this creator first.
        </p>
      )}
      {selected && (
        <audio
          className="w-full"
          controls
          preload="none"
          src={'/api/v1/files/' + selected.fileId + '/stream'}
        />
      )}
      <p className="text-xs text-muted">
        Only available creator-linked audio with measured duration is listed. The server checks the selected
        start time and duration before saving.
      </p>
    </div>
  );
}
