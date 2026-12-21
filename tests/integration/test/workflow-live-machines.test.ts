import { gpuWorkers, sql } from '@creatoros/db';
import {
  selectWorkflowWorker,
  freeIdleComfyMemory,
  sweepIdleComfyMemory,
  saveWorkflowWorkerPolicy,
  workflowWorkerReachable,
  workflowQueue,
  workflowWorkerCompatible,
  workflowResourceSettings,
  saveWorkflowResourceSettings,
} from '@creatoros/services';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freshDb, makeOrg } from '../src/helpers';

let fresh: Awaited<ReturnType<typeof freshDb>>;
let owner: Awaited<ReturnType<typeof makeOrg>>;
let primary: string;
let secondary: string;
beforeAll(async () => {
  fresh = await freshDb();
  owner = await makeOrg(fresh.handle);
  const workers = await fresh.handle.db
    .insert(gpuWorkers)
    .values([
      {
        orgId: owner.orgId,
        label: 'Primary GPU',
        role: 'primary',
        baseUrl: 'http://100.64.1.2:8188',
        lastOk: false,
        enabled: true,
      },
      {
        orgId: owner.orgId,
        label: 'Secondary GPU',
        role: 'secondary',
        baseUrl: 'http://100.64.1.3:8188',
        lastOk: false,
        enabled: true,
      },
    ])
    .returning({ id: gpuWorkers.id });
  primary = workers[0]!.id;
  secondary = workers[1]!.id;
});
afterAll(async () => {
  await fresh?.drop();
});

it('uses current shared ComfyUI readings instead of failed cached health checks', async () => {
  let primaryState: 'free' | 'busy' | 'offline' = 'free';
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    const state = url.hostname === '100.64.1.2' ? primaryState : 'free';
    if (state === 'offline') throw new Error('ComfyUI unavailable');
    if (url.pathname === '/queue')
      return Response.json({ queue_running: state === 'busy' ? [1] : [], queue_pending: [] });
    if (url.pathname === '/system_stats')
      return Response.json({
        system: { ram_total: 32, ram_free: 16 },
        devices: [{ vram_total: 24, vram_free: 10 }],
      });
    throw new Error('Unexpected network request');
  });
  try {
    const initial = await workflowQueue(owner.ctx);
    expect(initial.workers.find((w) => w.id === primary)).toMatchObject({
      role: 'primary',
      priority: 1,
      configured: false,
      online: true,
      maxConcurrentGpuJobs: 1,
    });
    expect(initial.workers.find((w) => w.id === secondary)).toMatchObject({
      role: 'secondary',
      priority: 2,
      configured: false,
      online: true,
      maxConcurrentGpuJobs: 1,
    });
    expect(initial.monitor.machines.find((w) => w.id === primary)).toMatchObject({
      state: 'available',
      counts: { running: 0, pending: 0 },
      vram: { totalBytes: 24, usedBytes: 14 },
    });
    await saveWorkflowWorkerPolicy(owner.ctx, primary, { priority: 1, h3MaxSeconds: 30, ltxEnabled: true });
    await saveWorkflowWorkerPolicy(owner.ctx, secondary, { priority: 2, h3MaxSeconds: 5, ltxEnabled: false });
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 5)).toBe(primary);
    expect(await workflowWorkerReachable(owner.ctx, primary)).toBe(true);
    primaryState = 'busy';
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 5)).toBe(secondary);
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 6)).toBeNull();
    expect(await workflowWorkerCompatible(owner.ctx, 'H3_SHORT', 8, secondary)).toBe(false);
    await saveWorkflowWorkerPolicy(owner.ctx, secondary, { priority: 2, h3MaxSeconds: 8, ltxEnabled: false });
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 8)).toBe(secondary);
    expect(await workflowWorkerCompatible(owner.ctx, 'H3_SHORT', 8, secondary)).toBe(true);
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 9)).toBeNull();
    expect(await workflowWorkerReachable(owner.ctx, primary)).toBe(true);
    expect((await workflowQueue(owner.ctx)).workers.find((w) => w.id === primary)).toMatchObject({
      online: true,
      busy: true,
    });
    primaryState = 'offline';
    expect(await workflowWorkerReachable(owner.ctx, primary)).toBe(false);
    expect(await selectWorkflowWorker(owner.ctx, 'H3_SHORT', 5)).toBe(secondary);
    expect((await workflowQueue(owner.ctx)).workers.find((w) => w.id === primary)).toMatchObject({
      online: false,
    });
    expect(await workflowWorkerReachable(owner.ctx, null)).toBe(false);
    // The shared inventory result is preserved, not overwritten by a queue read.
    const cached = (await fresh.handle.db.execute(sql`select last_ok from gpu_workers where id=${primary}`))
      .rows;
    expect(cached).toEqual([{ last_ok: false }]);
    const other = await makeOrg(fresh.handle);
    expect(await workflowWorkerReachable(other.ctx, primary)).toBe(false);
    expect((await workflowQueue(other.ctx)).workers).toHaveLength(0);
  } finally {
    fetchMock.mockRestore();
  }
});

it('stores a separate default segment duration, preserving old client payloads', async () => {
  expect((await workflowResourceSettings(owner.ctx)).h3SegmentSeconds).toBe(8);
  await saveWorkflowResourceSettings(owner.ctx, {
    mcpConcurrency: 2,
    nativeConcurrency: 2,
    paused: false,
    h3SegmentSeconds: 7,
  });
  expect((await workflowResourceSettings(owner.ctx)).h3SegmentSeconds).toBe(7);
  await saveWorkflowResourceSettings(owner.ctx, { mcpConcurrency: 2, nativeConcurrency: 2, paused: false });
  expect((await workflowResourceSettings(owner.ctx)).h3SegmentSeconds).toBe(7);
  const other = await makeOrg(fresh.handle);
  expect((await workflowResourceSettings(other.ctx)).h3SegmentSeconds).toBe(8);
});

it('unloads only an idle GPU after the grace period and never interrupts queued work', async () => {
  let running = true;
  let releases = 0;
  let free = 2 * 1024 ** 3;
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== '100.64.1.2') throw new Error('Offline');
    if (url.pathname === '/queue')
      return Response.json({ queue_running: running ? [1] : [], queue_pending: [] });
    if (url.pathname === '/system_stats')
      return Response.json({ devices: [{ vram_total: 24 * 1024 ** 3, vram_free: free }] });
    if (url.pathname === '/free') {
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ unload_models: true, free_memory: true });
      releases++;
      free = 23 * 1024 ** 3;
      return Response.json({});
    }
    throw new Error('Unexpected request');
  });
  try {
    await expect(freeIdleComfyMemory(owner.ctx, primary)).rejects.toThrow('empty, reachable queue');
    const now = Date.now();
    await sweepIdleComfyMemory(fresh.handle.db, 60, now);
    running = false;
    for (const offset of [15, 30, 45, 60])
      await sweepIdleComfyMemory(fresh.handle.db, 60, now + offset * 1000);
    expect(releases).toBe(0);
    const result = await sweepIdleComfyMemory(fresh.handle.db, 60, now + 75_000);
    expect(result.find((r) => r.workerId === primary)).toMatchObject({
      state: 'requested',
      releasedBytes: 21 * 1024 ** 3,
    });
    await sweepIdleComfyMemory(fresh.handle.db, 60, now + 90_000);
    expect(releases).toBe(1);
    const other = await makeOrg(fresh.handle);
    await expect(freeIdleComfyMemory(other.ctx, primary)).rejects.toThrow('not found');
    expect(releases).toBe(1);
  } finally {
    fetchMock.mockRestore();
  }
});
