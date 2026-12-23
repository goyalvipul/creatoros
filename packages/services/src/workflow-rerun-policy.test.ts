import { describe, expect, it } from 'vitest';
import { canRerunFromStart } from './workflow-rerun-policy';

describe('rerun admission', () => {
  it.each(['BLOCKED', 'FAILED', 'STOPPED', 'COMPLETED'])('allows a new run after %s', (state) => {
    expect(canRerunFromStart(state)).toBe(true);
  });
  it.each(['QUEUED', 'ACTIVE', 'PAUSED', 'unknown'])('rejects an unsettled state %s', (state) => {
    expect(canRerunFromStart(state)).toBe(false);
  });
});
