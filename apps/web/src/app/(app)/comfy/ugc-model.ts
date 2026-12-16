export type UgcMode = 'dialogue' | 'vo' | 'nat';
export type UgcSegment = {
  durationSec: number;
  continuity: 'shot' | 'context' | 'context_swap';
  prompt: string;
  mode: UgcMode;
  script: string;
  voiceJobId?: string;
  voiceRequestId?: string;
  audioFileId?: string;
  audioDurationMs?: number;
};
export type UgcCampaign = {
  id: string;
  brand: string;
  product: string;
  title: string;
  projectId: string;
  refs: string[];
  referenceNames: string[];
  segments: UgcSegment[];
  voiceWorkerId?: string;
  voiceId?: string;
  voiceRevision?: string;
  speed?: number;
  videoWorkerId?: string;
  megapixels?: number;
  upscaleBy?: number;
  renderId?: string;
  renderPending?: boolean;
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
}
function str(value: unknown, max: number, name: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid ' + name);
  return value.trim();
}
export function importUgc(raw: unknown): UgcCampaign[] {
  const root = object(raw);
  const entries = Array.isArray(root.campaigns) ? root.campaigns : [root];
  if (!entries.length || entries.length > 100) throw new Error('Import 1–100 campaigns.');
  const seen = new Set<string>();
  return entries.map((entry) => {
    const c = object(entry);
    const id = str(c.id, 120, 'campaign id');
    if (seen.has(id)) throw new Error('Duplicate campaign id: ' + id);
    seen.add(id);
    if (!Array.isArray(c.segments) || !c.segments.length || c.segments.length > 8)
      throw new Error(id + ': expected 1–8 segments.');
    const segments: UgcSegment[] = c.segments.map((value, i) => {
      const s = object(value);
      const durationSec = s.durationSec;
      if (
        typeof durationSec !== 'number' ||
        !Number.isFinite(durationSec) ||
        durationSec < 1 ||
        durationSec > 10
      )
        throw new Error(id + ': segment ' + (i + 1) + ' duration must be 1–10 seconds.');
      const mode = s.audio_mode ?? s.mode;
      if (mode !== 'dialogue' && mode !== 'vo' && mode !== 'nat')
        throw new Error(id + ': unknown audio mode.');
      const continuity = i === 0 ? 'shot' : (s.continuity ?? 'context');
      if (continuity !== 'shot' && continuity !== 'context' && continuity !== 'context_swap')
        throw new Error(id + ': invalid continuity.');
      return {
        durationSec,
        continuity,
        mode,
        prompt: str(s.h3_prompt ?? s.prompt, 30000, 'H3 prompt'),
        script: mode === 'nat' ? '' : str(s.audio_script ?? s.script, 4000, 'speech script'),
      };
    });
    const brand = str(c.brand, 200, 'brand');
    const product = str(c.product, 200, 'product');
    const referenceNames = Array.isArray(c.reference_images)
      ? ['P2', 'P3', 'P4'].map((slot) => {
          const ref = c.reference_images as unknown[];
          const item = ref.map(object).find((x) => x.slot === slot);
          return typeof item?.path === 'string' ? item.path.split('/').pop() || slot : slot;
        })
      : ['P2', 'P3', 'P4'];
    return {
      id,
      brand,
      product,
      title: (brand + ' — ' + product).slice(0, 200),
      projectId: '',
      refs: ['', '', ''],
      referenceNames,
      segments,
    };
  });
}
export function speechFits(segment: UgcSegment, durationMs: number | undefined) {
  return (
    segment.mode === 'nat' ||
    (typeof durationMs === 'number' &&
      Number.isFinite(durationMs) &&
      durationMs > 0 &&
      durationMs <= segment.durationSec * 1000)
  );
}
export function mergeUgc(existing: UgcCampaign[], incoming: UgcCampaign[]) {
  const ids = new Set(existing.map((c) => c.id));
  return [...existing, ...incoming.filter((c) => !ids.has(c.id))];
}
