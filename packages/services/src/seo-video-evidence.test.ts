import { sameSeoAccounts } from './project-seo-data';
import { describe, it, expect, vi } from 'vitest';
import { seoSampleTimes, prepareSeoEvidence, prepareQueuedSeoEvidence } from './seo-video-evidence';
import { agentTaskInput } from './agent-task-contract';
describe('shared project SEO evidence', () => {
  const id = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
  const source = {
    taskType: 'SEO_GENERATION',
    projectId: id,
    brandId: id,
    fileId: id,
    accounts: [{ accountId: id, platform: 'youtube' }],
    instructions: 'Analyze assigned evidence',
    frameSeconds: [0],
    preparedEvidence: true,
  };
  it('accepts linked videos without inventing a generation job', () => {
    expect(agentTaskInput.safeParse({ ...source, projectSeo: true }).success).toBe(true);
    expect(agentTaskInput.safeParse(source).success).toBe(false);
    expect(agentTaskInput.safeParse({ ...source, jobId: id }).success).toBe(true);
    expect(agentTaskInput.safeParse({ ...source, projectSeo: true, jobId: id }).success).toBe(false);
  });
  it('compares creator account identities independent of JSONB key order', () => {
    expect(
      sameSeoAccounts([{ accountId: id, platform: 'youtube' }], [{ platform: 'youtube', accountId: id }]),
    ).toBe(true);
    expect(
      sameSeoAccounts([{ accountId: id, platform: 'youtube' }], [{ platform: 'facebook', accountId: id }]),
    ).toBe(false);
  });
  it('samples across the actual duration including long and very short clips', () => {
    for (const duration of [0.15, 2, 20, 1800, 8000]) {
      const times = seoSampleTimes(duration);
      expect(times).toHaveLength(16);
      expect(times[0]).toBeLessThan(duration * 0.1);
      expect(times.at(-1)).toBeGreaterThan(duration * 0.9);
      expect(times.every((t, i) => t >= 0 && t < duration && (i === 0 || t > times[i - 1]!))).toBe(true);
    }
    expect(() => seoSampleTimes(0)).toThrow();
  });
});

import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ctx, Db, ServiceEnv } from './types';
import { openAgentFile } from './agent-file';
vi.mock('./agent-file', () => ({ openAgentFile: vi.fn() }));
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
it.skipIf(!hasFfmpeg)(
  'extracts real contact sheets from a user-file transport without external services',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seo-fixture-'));
    try {
      const file = join(dir, 'clip.mp4');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=blue:s=160x120:r=24',
        '-t',
        '2',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        file,
      ]);
      const bytes = await readFile(file);
      vi.mocked(openAgentFile).mockResolvedValue({
        body: new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(bytes));
            c.close();
          },
        }),
        size: bytes.length,
        mime: 'video/mp4',
        name: 'clip.mp4',
      });
      const ctx = {
        orgId: 'test',
        db: { execute: async () => ({ rows: [{ fingerprint: 'fixture' }] }) },
        env: { processEnv: {} },
      } as unknown as Ctx;
      const evidence = await prepareSeoEvidence(ctx, 'test-file');
      expect(evidence.duration).toBeCloseTo(2);
      expect(evidence.frames).toHaveLength(4);
      expect(
        evidence.frames.every((f) =>
          Buffer.from(f.base64, 'base64')
            .subarray(0, 2)
            .equals(Buffer.from([255, 216])),
        ),
      ).toBe(true);
      expect(evidence.audio).toBe('NO_AUDIO');
      expect(evidence.sampleSeconds).toHaveLength(16);
      expect(evidence.timing.totalMs).toBeGreaterThan(0);
      expect(evidence.timing.transferMs).toBeGreaterThanOrEqual(0);
      expect(evidence.timing.visualMs).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  60_000,
);

it('reuses existing scoped evidence without reading original video again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'seo-cache-fixture-'));
  try {
    const receipt = 'c17b22af-4153-4a42-abf6-f8a5934cf933';
    await mkdir(join(dir, 'seo-evidence', 'org'), { recursive: true });
    await writeFile(
      join(dir, 'seo-evidence', 'org', receipt + '.json'),
      JSON.stringify({
        frames: Array.from({ length: 4 }, (_, i) => ({ second: i, mime: 'image/jpeg', base64: 'fixture' })),
      }),
    );
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'task',
            org_id: 'org',
            file_id: 'file',
            owner_id: 'owner',
            project_id: 'project',
            brand_id: 'brand',
            token: 'token',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ fingerprint: 'same' }] })
      .mockResolvedValueOnce({ rows: [{ metadata: { fingerprint: 'same', receipt, audio: 'NO_AUDIO' } }] })
      .mockResolvedValueOnce({ rows: [{ fingerprint: 'same' }] })
      .mockResolvedValueOnce({ rows: [] });
    vi.mocked(openAgentFile).mockClear();
    expect(
      await prepareQueuedSeoEvidence(
        { execute } as unknown as Db,
        { attachmentsDir: dir, processEnv: {} } as ServiceEnv,
      ),
    ).toEqual({ prepared: true, cacheHit: true });
    expect(openAgentFile).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(5);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
