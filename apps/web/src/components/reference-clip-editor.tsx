'use client';
import { useState } from 'react';
import { Button } from '@/components/ui';
import type { Board } from './agent-studio-card';

type Plan = NonNullable<Board['referenceClipPlans']>[number];
export function ReferenceClipEditor({
  plan,
  busy,
  perform,
}: {
  plan: Plan;
  busy: boolean;
  perform: (path: string, body?: unknown) => Promise<boolean>;
}) {
  const [index, setIndex] = useState(0);
  const segment = plan.segments[index];
  const [prompt, setPrompt] = useState(plan.segments[0]?.prompt ?? '');
  const [image, setImage] = useState('');
  const [custom, setCustom] = useState('');
  const customValid = () =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(custom.trim());
  const active = plan.edits.some((e) => ['WAIT_CLIP', 'ASSEMBLING', 'INDEXING'].includes(e.state));
  if (!segment) return null;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-panel p-3">
      <h4 className="text-sm font-semibold">Edit a reference clip</h4>
      <p className="text-xs text-muted">
        Regenerate one segment and assemble a new revision. The original stays available.
      </p>
      <label className="block space-y-1 text-xs">
        Segment
        <select
          className="w-full rounded-lg border border-border bg-panel p-2"
          value={index}
          onChange={(e) => {
            const i = Number(e.target.value);
            setIndex(i);
            setPrompt(plan.segments[i]?.prompt ?? '');
            setImage('');
          }}
        >
          {plan.segments.map((s) => (
            <option key={s.index} value={s.index}>
              Clip {s.index + 1} · {s.durationSec}s
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-xs">
        Clip prompt
        <textarea
          className="min-h-24 w-full rounded-lg border border-border bg-panel p-2"
          maxLength={6000}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </label>
      <label className="block space-y-1 text-xs">
        Starting image
        <select
          className="w-full rounded-lg border border-border bg-panel p-2"
          value={image}
          onChange={(e) => setImage(e.target.value)}
        >
          <option value="">Keep existing image references</option>
          {segment.imageFileIds.map((id) => (
            <option key={id} value={id}>
              Current image · {id.slice(0, 8)}
            </option>
          ))}
          <option value="custom">Approved image ID</option>
        </select>
      </label>
      {image === 'custom' && (
        <input
          className="w-full rounded-lg border border-border bg-panel p-2 text-xs"
          placeholder="Approved creator or run image UUID"
          onChange={(e) => setCustom(e.target.value)}
        />
      )}
      <Button
        size="sm"
        disabled={busy || active || !prompt.trim() || (image === 'custom' && !customValid())}
        onClick={() => {
          if (window.confirm('Queue GPU generation for this clip and assemble a new revision?'))
            void perform('/runs/' + plan.runId + '/reference-clips', {
              index,
              prompt,
              confirm: true,
              ...(image === 'custom' ? { imageFileId: custom.trim() } : image ? { imageFileId: image } : {}),
            });
        }}
      >
        Regenerate clip
      </Button>
      {plan.edits.map((e) => (
        <div key={e.id} className="space-y-2 rounded-lg border border-border p-2">
          <p className="text-xs font-semibold">
            Clip {e.index + 1} · {e.state}
          </p>
          <p className="text-xs text-muted">{e.detail}</p>
          {e.outputFileId && (
            <>
              <video
                controls
                preload="metadata"
                className="max-h-64 w-full rounded-lg bg-black"
                src={'/api/v1/files/' + e.outputFileId + '/stream'}
              />
              <a className="text-xs underline" href={'/api/v1/files/' + e.outputFileId + '/stream'} download>
                Download revision
              </a>
            </>
          )}
          {e.state === 'FAILED' && e.canRetryAssembly && (
            <Button
              size="sm"
              disabled={busy || active}
              onClick={() => void perform('/reference-clips/' + e.id + '/retry-assembly')}
            >
              Retry assembly
            </Button>
          )}
        </div>
      ))}
    </section>
  );
}
