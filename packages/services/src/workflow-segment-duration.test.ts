import { describe, expect, it } from 'vitest';
import { agentConfigSchema, assertH3SegmentDurations, h3SegmentDurations } from './agent-studio-contract';
describe('Minimax segment timing', () => {
  it('preserves total length, uses configured segments and a final remainder', () => {
    expect(h3SegmentDurations(24, 8)).toEqual([8, 8, 8]);
    expect(h3SegmentDurations(10, 8)).toEqual([8, 2]);
    expect(h3SegmentDurations(5, 8)).toEqual([5]);
    const fractional = h3SegmentDurations(17.2, 8);
    expect(fractional).toHaveLength(3);
    const shortTail = h3SegmentDurations(16.2, 8);
    expect(shortTail.every((duration) => duration >= 1 && duration <= 8)).toBe(true);
    expect(shortTail.reduce((sum, duration) => sum + duration, 0)).toBeCloseTo(16.2, 8);
    expect(fractional.reduce((sum, duration) => sum + duration, 0)).toBeCloseTo(17.2, 8);
    expect(h3SegmentDurations(30, 4)).toEqual([4, 4, 4, 4, 4, 4, 4, 2]);
    expect(h3SegmentDurations(30, 3)).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
  });
  it('rejects incorrect plans without changing imported legacy JSON or old run snapshots', () => {
    const config = agentConfigSchema.parse({
      name: 'Timing',
      brandId: 'a6faeabc-8a9f-4fb2-b099-c6faee3bb96d',
      subscriptionId: '',
      workflow: 'H3_SHORT',
      schedule: { kind: 'MANUAL', time: '01:00' },
      instructions: 'Original',
      skills: [],
      memory: [],
      projectId: null,
      workerId: 'a6faeabc-8a9f-4fb2-b099-c6faee3bb96d',
      aspect: '9:16',
      durationSec: 16,
      research: 'NONE',
      dailyTasks: 5,
      dailyImages: 2,
      vidiqCredits: 0,
    });
    expect(config.h3SegmentSeconds).toBeUndefined();
    expect(() => assertH3SegmentDurations(config, [{ durationSec: 7 }, { durationSec: 9 }])).not.toThrow();
    const snapshot = { ...config, h3SegmentSeconds: 8 };
    expect(() => assertH3SegmentDurations(snapshot, [{ durationSec: 8 }, { durationSec: 8 }])).not.toThrow();
    expect(() => assertH3SegmentDurations(snapshot, [{ durationSec: 7 }, { durationSec: 9 }])).toThrow(
      /8 \+ 8/,
    );
  });
});
