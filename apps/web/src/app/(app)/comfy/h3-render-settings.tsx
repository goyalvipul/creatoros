'use client';

import {
  H3_ASPECTS,
  H3_MEGAPIXEL_MODE,
  LONG_VIDEO_H3_ASPECTS,
  LONG_VIDEO_H3_MEGAPIXELS,
  longVideoH3Resolutions,
  longVideoH3Settings,
  h3Canvas,
  h3AspectRatio,
} from '@creatoros/domain';
import { Field, Input, Select } from '@/components/ui';

export type RenderDraft = {
  aspect: string;
  resolution: string;
  megapixels: string;
  upscaleBy: string;
  samplingMode: string;
  transitionRatio: string;
  lowresScale: string;
  highresTiling: boolean;
  tileCount: string;
};
export function renderDraft(input: {
  aspect: string;
  resolution: string;
  megapixels: number;
  upscaleBy: number;
  samplingMode: string;
  transitionRatio: number;
  lowresScale: number;
  highresTiling: boolean;
  tileCount: number;
}): RenderDraft {
  return {
    aspect: h3AspectRatio(input.aspect) ?? input.aspect,
    resolution: input.resolution === '1' ? H3_MEGAPIXEL_MODE : input.resolution,
    megapixels: String(input.megapixels),
    upscaleBy: String(input.upscaleBy),
    samplingMode: input.samplingMode,
    transitionRatio: String(input.transitionRatio),
    lowresScale: String(input.lowresScale),
    highresTiling: input.highresTiling,
    tileCount: String(input.tileCount),
  };
}
export function parseRenderDraft(value: RenderDraft) {
  return longVideoH3Settings({
    ...value,
    megapixels: Number(value.megapixels),
    upscaleBy: Number(value.upscaleBy),
    transitionRatio: Number(value.transitionRatio),
    lowresScale: Number(value.lowresScale),
    tileCount: Number(value.tileCount),
  });
}
export function RenderFields({
  value,
  onChange,
  disabled,
  standalone = false,
}: {
  value: RenderDraft;
  onChange: (value: RenderDraft) => void;
  disabled?: boolean;
  standalone?: boolean;
}) {
  const aspects: string[] = [...(standalone ? H3_ASPECTS : LONG_VIDEO_H3_ASPECTS)];
  if (!aspects.includes(value.aspect)) aspects.push(value.aspect);
  const resolutions = longVideoH3Resolutions(value.aspect);
  const mps = [...new Set([...LONG_VIDEO_H3_MEGAPIXELS.map(String), value.megapixels])].sort(
    (a, b) => Number(a) - Number(b),
  );
  const passthrough = value.samplingMode === 'passthrough';
  const progressive = value.samplingMode === 'selflift';
  const tiled = progressive || value.samplingMode === 'dual';
  let dimensions = '';
  try {
    const settings = parseRenderDraft(value);
    const canvas = h3Canvas(settings.aspect, settings.megapixels, settings.resolution);
    dimensions = `${canvas.width} × ${canvas.height}`;
  } catch {
    /* Incomplete numeric input is validated on save. */
  }
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Aspect ratio">
          <Select
            disabled={disabled || passthrough}
            value={value.aspect}
            onChange={(e) => onChange({ ...value, aspect: e.target.value, resolution: H3_MEGAPIXEL_MODE })}
          >
            {aspects.map((aspect) => (
              <option key={aspect} value={aspect}>
                {aspect}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Resolution">
          <Select
            disabled={disabled || passthrough}
            value={value.resolution}
            onChange={(e) => onChange({ ...value, resolution: e.target.value })}
          >
            {resolutions.map((resolution) => (
              <option key={resolution} value={resolution}>
                {resolution === H3_MEGAPIXEL_MODE ? 'Megapixels (adaptive)' : resolution}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Megapixels">
          <Select
            disabled={disabled || passthrough || value.resolution !== H3_MEGAPIXEL_MODE}
            value={value.megapixels}
            onChange={(e) => onChange({ ...value, megapixels: e.target.value })}
          >
            {mps.map((mp) => (
              <option key={mp} value={mp}>
                {mp} MP{mp === '0.5' ? ' (preview)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Sampling">
          <Select
            disabled={disabled}
            value={value.samplingMode}
            onChange={(e) => onChange({ ...value, samplingMode: e.target.value })}
          >
            <option value="single">Single — Standard</option>
            <option value="dual">Dual — High resolution</option>
            <option value="selflift">SelfLift — Progressive</option>
            <option value="passthrough">Passthrough — Existing footage</option>
          </Select>
        </Field>
        <Field label="Upscale by (×)">
          <Input
            disabled={disabled || value.samplingMode !== 'dual'}
            type="number"
            min="1"
            max="2"
            step="0.001"
            value={value.upscaleBy}
            onChange={(e) => onChange({ ...value, upscaleBy: e.target.value })}
          />
        </Field>
      </div>
      {tiled ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {progressive ? (
            <>
              <Field label="Transition ratio">
                <Input
                  type="number"
                  min="0.05"
                  max="0.95"
                  step="0.05"
                  disabled={disabled}
                  value={value.transitionRatio}
                  onChange={(e) => onChange({ ...value, transitionRatio: e.target.value })}
                />
              </Field>
              <Field label="Low-res scale">
                <Input
                  type="number"
                  min="0.25"
                  max="1"
                  step="0.001"
                  disabled={disabled}
                  value={value.lowresScale}
                  onChange={(e) => onChange({ ...value, lowresScale: e.target.value })}
                />
              </Field>
            </>
          ) : null}
          <Field label="High-res tiling">
            <Select
              disabled={disabled}
              value={String(value.highresTiling)}
              onChange={(e) => onChange({ ...value, highresTiling: e.target.value === 'true' })}
            >
              <option value="false">Off</option>
              <option value="true">On</option>
            </Select>
          </Field>
          {value.highresTiling ? (
            <Field label="Tile count">
              <Input
                type="number"
                min="2"
                max="8"
                step="1"
                disabled={disabled}
                value={value.tileCount}
                onChange={(e) => onChange({ ...value, tileCount: e.target.value })}
              />
            </Field>
          ) : null}
        </div>
      ) : null}
      <p className="text-xs text-muted">
        {passthrough
          ? 'Uses existing footage, not diffusion. Each scene needs a reference video covering its full song range.'
          : dimensions
            ? `Estimated base canvas: ${dimensions}. `
            : ''}
        {progressive
          ? 'SelfLift samples from a reduced canvas to the selected target resolution. Test one short segment first.'
          : value.samplingMode === 'dual'
            ? 'Dual pass increases GPU memory and render time. Test one short segment first.'
            : ''}{' '}
        {standalone
          ? 'These settings apply to every segment in this execution.'
          : 'These settings apply to every new segment in the project.'}
      </p>
    </div>
  );
}
