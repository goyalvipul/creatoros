import { describe, expect, it } from 'vitest';
import { shotProductionState } from './ugc-production-queue';

const request = (campaignId: string, shotId: string, status = 'QUEUED') => ({
  campaignId,
  shotId,
  mode: 'shot',
  status,
});
describe('shot production visibility', () => {
  const active = request('c1', 'S01', 'RUNNING');
  it('shows immediate submission feedback before a server receipt arrives', () => {
    expect(shotProductionState(null, 'c1', 'S04', 'SUCCEEDED', true)?.status.label).toBe('Submitting…');
  });
  it('shows global FIFO position rather than old render status', () => {
    const run = { ...active, queue: [request('c2', 'S04'), request('c1', 'S04'), request('c1', 'S05')] };
    expect(shotProductionState(run, 'c1', 'S04', 'SUCCEEDED')?.status).toEqual({
      label: 'Queued · #2',
      tone: 'queued',
    });
    expect(shotProductionState(run, 'c1', 'S05', 'FAILED')?.status.label).toBe('Queued · #3');
    expect(shotProductionState(run, 'c3', 'S04')).toBeUndefined();
  });
  it('shows existing duplicate positions and the current rendering receipt', () => {
    const run = { ...active, queue: [request('c1', 'S01'), request('c1', 'S04'), request('c1', 'S04')] };
    expect(shotProductionState(run, 'c1', 'S01', 'RUNNING')?.status.label).toBe('Rendering · 1 queued');
    expect(shotProductionState(run, 'c1', 'S04')?.status.label).toBe('Queued · #2, #3');
  });
  it('represents promoted runs even while the previous take is succeeded', () => {
    expect(shotProductionState({ ...active, status: 'QUEUED' }, 'c1', 'S01', 'SUCCEEDED')?.status.label).toBe(
      'Generation scheduled',
    );
    expect(shotProductionState({ ...active, status: 'SUCCEEDED' }, 'c1', 'S01')).toBeUndefined();
    expect(shotProductionState({ ...active, status: 'STOPPED' }, 'c1', 'S01')).toBeUndefined();
  });
});
