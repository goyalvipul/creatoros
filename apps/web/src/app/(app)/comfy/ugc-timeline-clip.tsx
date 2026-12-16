'use client';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  editClipRange,
  pointerFrameDelta,
  type ClipGesture,
  type ClipRange,
} from '@/lib/ugc-timeline-gesture';

type ActiveGesture = {
  pointer: number;
  mode: ClipGesture;
  origin: ClipRange;
  x: number;
  width: number;
  moved: boolean;
};

export function TimelineClip({
  item,
  name,
  color,
  duration,
  disabled,
  seek,
  change,
}: {
  item: ClipRange;
  name: string;
  color: string;
  duration: number;
  disabled: boolean;
  seek: (frame: number) => void;
  change: (range: ClipRange) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const active = useRef<ActiveGesture | null>(null);
  const [draft, setDraft] = useState<ClipRange | null>(null);
  const shown = draft ?? item;
  const start = (shown.startFrame / duration) * 100;
  const end = (shown.endFrame / duration) * 100;
  const stamp = (frame: number) => (frame / 30).toFixed(2) + 's';
  const commit = (next: ClipRange, mode: ClipGesture) => {
    if (disabled) return;
    if (next.startFrame !== item.startFrame || next.endFrame !== item.endFrame) change(next);
    seek(mode === 'end' ? next.endFrame - 1 : next.startFrame);
  };

  function begin(e: PointerEvent<HTMLButtonElement>, mode: ClipGesture) {
    if (disabled || e.button !== 0 || active.current) return;
    const width = track.current?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current = { pointer: e.pointerId, mode, origin: { ...item }, x: e.clientX, width, moved: false };
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const g = active.current;
    if (!g || g.pointer !== e.pointerId || disabled) return;
    if (Math.abs(e.clientX - g.x) >= 3) g.moved = true;
    if (g.moved)
      setDraft(
        editClipRange(g.origin, g.mode, pointerFrameDelta(e.clientX - g.x, g.width, duration), duration),
      );
  }

  function finish(e: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const g = active.current;
    if (!g || g.pointer !== e.pointerId) return;
    active.current = null;
    setDraft(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (cancelled || disabled) return;
    const moved = g.moved || Math.abs(e.clientX - g.x) >= 3;
    const next = moved
      ? editClipRange(g.origin, g.mode, pointerFrameDelta(e.clientX - g.x, g.width, duration), duration)
      : g.origin;
    commit(next, g.mode);
  }

  function key(e: KeyboardEvent<HTMLButtonElement>, mode: ClipGesture) {
    if (disabled || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    commit(
      editClipRange(item, mode, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 30 : 1), duration),
      mode,
    );
  }

  const controls = (mode: ClipGesture) => ({
    disabled,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => begin(e, mode),
    onPointerMove: move,
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => finish(e),
    onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => finish(e, true),
    onLostPointerCapture: (e: PointerEvent<HTMLButtonElement>) => finish(e, true),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => key(e, mode),
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.detail === 0 && !disabled) seek(mode === 'end' ? item.endFrame - 1 : item.startFrame);
    },
  });

  return (
    <div>
      <div className="mb-1 flex min-w-0 items-center justify-between gap-2 text-xs text-muted">
        <span className="truncate">{name}</span>
        <span className="shrink-0 tabular-nums">
          {stamp(shown.startFrame)} – {stamp(shown.endFrame)} · {stamp(shown.endFrame - shown.startFrame)}
        </span>
      </div>
      <div ref={track} className="relative h-9 rounded bg-panel2">
        <button
          type="button"
          {...controls('move')}
          aria-label={'Move ' + name}
          title="Drag to move; click to seek"
          className={
            'absolute inset-y-1 touch-none select-none overflow-hidden rounded px-1 text-left text-xs font-medium cursor-grab active:cursor-grabbing disabled:cursor-not-allowed ' +
            color
          }
          style={{ left: start + '%', width: end - start + '%' }}
        >
          <span className="pointer-events-none block truncate">{name}</span>
        </button>
        <button
          type="button"
          {...controls('start')}
          aria-label={'Resize start of ' + name}
          title="Drag to resize start"
          className="absolute inset-y-0 z-10 w-3 -translate-x-full touch-none cursor-ew-resize rounded-l border border-border bg-panel text-text disabled:cursor-not-allowed"
          style={{ left: start + '%' }}
        >
          ⋮
        </button>
        <button
          type="button"
          {...controls('end')}
          aria-label={'Resize end of ' + name}
          title="Drag to resize end"
          className="absolute inset-y-0 z-10 w-3 touch-none cursor-ew-resize rounded-r border border-border bg-panel text-text disabled:cursor-not-allowed"
          style={{ left: end + '%' }}
        >
          ⋮
        </button>
      </div>
    </div>
  );
}
