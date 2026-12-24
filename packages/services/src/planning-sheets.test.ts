import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planningSheets } from './telegram-reference';

it('splits on row boundaries and retains all intervals when no slots remain', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'planning-'));
  try {
    const path = join(dir, 'grid.jpg');
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1440x1800,noise=alls=30:allf=u',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      path,
    ]);
    expect((await stat(path)).size).toBeGreaterThan(300000);
    const split = await planningSheets([path, path], 17.134);
    expect(split.map((f) => f.second)).toEqual([0, 7.5, 15]);
    const full = await planningSheets([path, path, path, path], 60, true);
    expect(full.map((f) => f.second)).toEqual([0, 15, 30, 45]);
    for (const f of [...split, ...full])
      expect(Buffer.from(f.base64, 'base64').length).toBeLessThanOrEqual(full.includes(f) ? 180000 : 290000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
