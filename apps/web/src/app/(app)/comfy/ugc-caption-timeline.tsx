'use client';
import { useState } from 'react';
import { TimelineClip } from './ugc-timeline-clip';
import { Button } from '@/components/ui';
import { ProfileFileLabel, ProfileLibraryPicker } from '../settings/creator-production-assets';
import type { CreativeComposition, TimedText, TimedAudio } from '@creatoros/domain/ugc-creative';

const field = 'w-full min-w-0 rounded-md border border-border bg-panel2 px-2 py-1.5 text-sm';
const label = 'block min-w-0 space-y-1 text-xs text-muted';
const seconds = (frame: number) => Number((frame / 30).toFixed(2));
function TimeFields({
  item,
  duration,
  change,
}: {
  item: { startFrame: number; endFrame: number };
  duration: number;
  change: (p: { startFrame?: number; endFrame?: number }) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className={label}>
        Start (seconds)
        <input
          className={field}
          type="number"
          min={0}
          max={seconds(item.endFrame - 1)}
          step={0.01}
          value={seconds(item.startFrame)}
          onChange={(e) =>
            change({
              startFrame: Math.max(0, Math.min(item.endFrame - 1, Math.round(Number(e.target.value) * 30))),
            })
          }
        />
      </label>
      <label className={label}>
        End (seconds)
        <input
          className={field}
          type="number"
          min={seconds(item.startFrame + 1)}
          max={seconds(duration)}
          step={0.01}
          value={seconds(item.endFrame)}
          onChange={(e) =>
            change({
              endFrame: Math.max(
                item.startFrame + 1,
                Math.min(duration, Math.round(Number(e.target.value) * 30)),
              ),
            })
          }
        />
      </label>
      <p className="col-span-2 text-xs text-muted">
        Duration: {seconds(item.endFrame - item.startFrame)}s · 30 fps
      </p>
    </div>
  );
}
export function CaptionTimeline({
  spec,
  disabled,
  currentFrame,
  seek,
  onChange,
}: {
  spec: CreativeComposition;
  disabled: boolean;
  currentFrame: () => number;
  seek: (frame: number) => void;
  onChange: (p: Partial<CreativeComposition>) => void;
}) {
  const [picker, setPicker] = useState(false);
  const texts = spec.textOverlays ?? [],
    audio = spec.audioTracks ?? [];
  const range = () => {
    const startFrame = Math.max(0, Math.min(spec.durationFrames - 1, currentFrame()));
    return { startFrame, endFrame: Math.min(spec.durationFrames, startFrame + 90) };
  };
  const changeText = (id: string, p: Partial<TimedText>) =>
    onChange({ textOverlays: texts.map((t) => (t.id === id ? { ...t, ...p } : t)) });
  const changeAudio = (id: string, p: Partial<TimedAudio>) =>
    onChange({ audioTracks: audio.map((t) => (t.id === id ? { ...t, ...p } : t)) });
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-2 rounded-xl border border-border p-3">
        <h3 className="text-sm font-semibold">Timeline · {seconds(spec.durationFrames)}s</h3>
        <p className="text-xs text-muted">
          Drag a clip to move it; pull either edge to change its duration. Click to seek. Arrow keys move or
          resize the focused control by one frame (Shift: one second). Exact timing fields remain below.
        </p>
        <div className="overflow-x-auto">
          <div className="min-w-[480px] space-y-2 px-4 pb-2">
            <div className="flex justify-between text-xs text-muted">
              <span>0s</span>
              <span>{seconds(spec.durationFrames / 2)}s</span>
              <span>{seconds(spec.durationFrames)}s</span>
            </div>
            {texts.map((t, i) => (
              <TimelineClip
                key={'text-' + t.id}
                item={t}
                name={'Text ' + (i + 1) + ': ' + t.text}
                color="bg-accent text-white"
                duration={spec.durationFrames}
                disabled={disabled}
                seek={seek}
                change={(p) => changeText(t.id, p)}
              />
            ))}
            {audio.map((t, i) => (
              <TimelineClip
                key={'audio-' + t.id}
                item={t}
                name={'Audio ' + (i + 1)}
                color="bg-emerald-700 text-white"
                duration={spec.durationFrames}
                disabled={disabled}
                seek={seek}
                change={(p) => changeAudio(t.id, p)}
              />
            ))}
          </div>
        </div>
        {!texts.length && !audio.length && <p className="text-xs text-muted">No additional clips yet.</p>}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Text overlays · {texts.length}/16</h3>
          <Button
            size="sm"
            disabled={disabled || texts.length >= 16}
            onClick={() => {
              const r = range();
              onChange({
                textOverlays: [
                  ...texts,
                  {
                    id: crypto.randomUUID(),
                    text: 'Your text',
                    ...r,
                    x: 50,
                    y: 35,
                    width: 80,
                    size: 64,
                    color: '#FFFFFF',
                    background: '#000000',
                    backgroundOpacity: 0,
                  },
                ],
              });
              seek(r.startFrame);
            }}
          >
            Add text
          </Button>
        </div>
        {texts.map((t, i) => (
          <div key={t.id} className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <b className="text-xs">Text {i + 1}</b>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => seek(t.startFrame)}>
                  Preview
                </Button>
                <Button
                  size="sm"
                  onClick={() => onChange({ textOverlays: texts.filter((x) => x.id !== t.id) })}
                >
                  Remove
                </Button>
              </div>
            </div>
            <label className={label}>
              Text
              <textarea
                className={field}
                maxLength={300}
                value={t.text}
                onChange={(e) => changeText(t.id, { text: e.target.value })}
              />
            </label>
            <TimeFields item={t} duration={spec.durationFrames} change={(p) => changeText(t.id, p)} />
            <div className="grid grid-cols-2 gap-2">
              {(['x', 'y', 'width', 'size'] as const).map((k) => (
                <label className={label} key={k}>
                  {{ x: 'Horizontal', y: 'Vertical', width: 'Width', size: 'Font size' }[k]} · {t[k]}
                  <input
                    type="range"
                    className="w-full"
                    min={k === 'size' ? 24 : 10}
                    max={k === 'size' ? 160 : k === 'width' ? 100 : 90}
                    value={t[k]}
                    onChange={(e) => changeText(t.id, { [k]: Number(e.target.value) })}
                  />
                </label>
              ))}
              <label className={label}>
                Text color
                <input
                  type="color"
                  className={field}
                  value={t.color}
                  onChange={(e) => changeText(t.id, { color: e.target.value })}
                />
              </label>
              <label className={label}>
                Background opacity · {Math.round(t.backgroundOpacity * 100)}%
                <input
                  type="range"
                  className="w-full"
                  min={0}
                  max={1}
                  step={0.05}
                  value={t.backgroundOpacity}
                  onChange={(e) => changeText(t.id, { backgroundOpacity: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="text-xs text-muted">
              Drag the visible text on the preview. When depth is enabled, text overlays also appear behind
              the detected foreground.
            </p>
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Audio clips · {audio.length}/6</h3>
          <Button size="sm" disabled={disabled || audio.length >= 6} onClick={() => setPicker((v) => !v)}>
            {picker ? 'Close library' : 'Add audio'}
          </Button>
        </div>
        {picker && (
          <ProfileLibraryPicker
            kind="AUDIO"
            selectedIds={[]}
            disabled={disabled || audio.length >= 6}
            onAdded={(fileId) => {
              const r = range();
              onChange({
                audioTracks: [
                  ...audio,
                  { id: crypto.randomUUID(), fileId, ...r, trimBefore: 0, volume: 0.25 },
                ],
              });
              setPicker(false);
              seek(r.startFrame);
            }}
          />
        )}
        <p className="text-xs text-muted">
          Choose indexed music, speech or sound effects you have rights to use. Moving or resizing a clip
          keeps its source trim-in unchanged. Audio is mixed with the existing soundtrack and stops at the
          clip end or when the file ends. Keep gains low when adding music under speech.
        </p>
        {audio.map((t, i) => (
          <div className="space-y-2 rounded-xl border border-border p-3" key={t.id}>
            <div className="flex items-center justify-between gap-2">
              <b className="text-xs">Audio {i + 1}</b>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => seek(t.startFrame)}>
                  Preview
                </Button>
                <Button
                  size="sm"
                  onClick={() => onChange({ audioTracks: audio.filter((x) => x.id !== t.id) })}
                >
                  Remove
                </Button>
              </div>
            </div>
            <ProfileFileLabel fileId={t.fileId} />
            <audio
              controls
              preload="none"
              className="w-full"
              src={'/api/v1/files/' + encodeURIComponent(t.fileId) + '/stream'}
            />
            <TimeFields item={t} duration={spec.durationFrames} change={(p) => changeAudio(t.id, p)} />
            <div className="grid grid-cols-2 gap-2">
              <label className={label}>
                Start within audio (seconds)
                <input
                  type="number"
                  className={field}
                  min={0}
                  max={120}
                  step={0.01}
                  value={seconds(t.trimBefore)}
                  onChange={(e) =>
                    changeAudio(t.id, {
                      trimBefore: Math.min(3600, Math.max(0, Math.round(Number(e.target.value) * 30))),
                    })
                  }
                />
              </label>
              <label className={label}>
                Volume · {Math.round(t.volume * 100)}%
                <input
                  type="range"
                  className="w-full"
                  min={0}
                  max={1}
                  step={0.01}
                  value={t.volume}
                  onChange={(e) => changeAudio(t.id, { volume: Number(e.target.value) })}
                />
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
