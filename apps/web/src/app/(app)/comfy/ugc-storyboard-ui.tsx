'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Clapperboard,
  Film,
  ImageIcon,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { Campaign, Shot } from './ugc-v2-model';
import { animationRenderKey, dialogueVerified } from './ugc-v2-model';
import styles from './ugc-storyboard.module.css';

type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'animation' | 'active' | 'queued';
export type StoryboardStatus = { label: string; tone: Tone };
export function shotStatus(c: Campaign, s: Shot, status: string | undefined): StoryboardStatus {
  if (s.pending) return { label: 'Check submission', tone: 'warning' };
  if (status === 'QUEUED' || status === 'RUNNING')
    return { label: status === 'QUEUED' ? 'Queued' : 'Rendering', tone: 'active' };
  if (status === 'FAILED') return { label: 'Render failed', tone: 'error' };
  if (status === 'CANCELLED') return { label: 'Cancelled', tone: 'warning' };
  if (s.imageDirty || s.audioDirty) return { label: 'Needs rerender', tone: 'warning' };
  if (s.type === 'photo')
    return c.assets.some((a) => a.id === s.photo && a.fileId)
      ? { label: 'Photo ready', tone: 'success' }
      : { label: 'Missing photo', tone: 'warning' };
  if (s.type === 'remotion' && (!s.animationJob || s.animationRenderKey !== animationRenderKey(c, s)))
    return { label: 'Needs render', tone: 'animation' };
  if (status === 'SUCCEEDED')
    return s.type === 'h3' && !dialogueVerified(s)
      ? { label: 'Check rendered audio', tone: 'warning' }
      : { label: 'Render ready', tone: 'success' };
  return { label: 'Needs render', tone: 'neutral' };
}
export function StatusPill({ status }: { status: StoryboardStatus }) {
  const Icon =
    status.tone === 'success'
      ? CheckCircle2
      : status.tone === 'error'
        ? AlertCircle
        : status.tone === 'active'
          ? Loader2
          : status.tone === 'queued'
            ? Clock3
            : status.tone === 'animation'
              ? Sparkles
              : status.tone === 'warning'
                ? Clock3
                : Film;
  return (
    <span className={styles.pill} data-tone={status.tone}>
      <Icon size={12} className={status.tone === 'active' ? 'animate-spin' : ''} aria-hidden="true" />
      {status.label}
    </span>
  );
}
export function storyboardFailure(error: string | undefined) {
  if (/application control|blocked this file|code integrity|windows security policy/i.test(error ?? ''))
    return {
      title: 'Render blocked by Windows security policy',
      message:
        'Windows blocked a required worker library. Your source images and saved voice recording are safe. Resolve the worker issue, then retry this shot.',
    };
  if (/out of memory|cuda.*memory|allocation failed/i.test(error ?? ''))
    return {
      title: 'Worker ran out of memory',
      message: 'Check available GPU memory before retrying. Your existing assets and audio remain saved.',
    };
  if (/timeout|timed out|unreachable|connection refused|offline/i.test(error ?? ''))
    return {
      title: 'Video worker could not complete the request',
      message: 'Check the selected worker and its connection before retrying.',
    };
  return {
    title: 'Shot rendering failed',
    message:
      'The selected worker did not finish this shot. Review the technical details before retrying. Existing assets are retained.',
  };
}
export function StoryboardInspector({
  shot,
  status,
  audio,
  refs,
  diagnostics,
}: {
  shot: Shot;
  status: StoryboardStatus;
  audio: ReactNode;
  refs: ReactNode;
  diagnostics: ReactNode;
}) {
  const [selected, setSelected] = useState(0);
  const prefix = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const labels = ['Audio', 'Refs & prompt (' + shot.references.length + ')', 'Diagnostics'];
  return (
    <section
      aria-label="Shot inspector"
      className={styles.panel + ' ' + styles.inspector + ' min-w-0 space-y-4'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{shot.id} · Inspector</h3>
        <StatusPill status={status} />
      </div>
      <div role="tablist" aria-label="Shot inspector sections" className={styles.inspectorTabs}>
        {labels.map((label, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            id={prefix + '-tab-' + i}
            aria-controls={prefix + '-panel-' + i}
            aria-selected={selected === i}
            tabIndex={selected === i ? 0 : -1}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            onClick={() => setSelected(i)}
            onKeyDown={(e) => {
              let next = i;
              if (e.key === 'ArrowRight') next = (i + 1) % 3;
              else if (e.key === 'ArrowLeft') next = (i + 2) % 3;
              else if (e.key === 'Home') next = 0;
              else if (e.key === 'End') next = 2;
              else return;
              e.preventDefault();
              setSelected(next);
              buttons.current[next]?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {[audio, refs, diagnostics].map((node, i) => (
        <div
          role="tabpanel"
          key={i}
          id={prefix + '-panel-' + i}
          aria-labelledby={prefix + '-tab-' + i}
          hidden={selected !== i}
          className="min-w-0 space-y-3"
        >
          {selected === i ? node : null}
        </div>
      ))}
    </section>
  );
}
export function ShotThumbnailFallback({ shot }: { shot: Shot }) {
  const Icon = shot.type === 'remotion' ? Sparkles : shot.type === 'photo' ? ImageIcon : Clapperboard;
  return (
    <span className="flex h-16 w-11 shrink-0 items-center justify-center rounded-md bg-panel2 text-muted">
      <Icon size={20} aria-hidden="true" />
    </span>
  );
}
