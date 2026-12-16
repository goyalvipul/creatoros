import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CaptionDepthMode } from '@creatoros/domain/ugc-captions';
import type { Ctx } from './types';
import { openUgcExport, openUgcMatte } from './ugc-workspace';

const orgId = '11111111-1111-4111-8111-111111111111';
const sourceId = '22222222-2222-4222-8222-222222222222';

describe('private UGC matte access', () => {
  let root: string;
  let ctx: Ctx;
  let execute: ReturnType<typeof vi.fn>;
  let source: string;
  let matte: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ugc-matte-access-'));
    const exports = join(root, 'ugc-exports', orgId);
    const depth = join(root, 'ugc-depth', orgId);
    await mkdir(exports, { recursive: true });
    await mkdir(depth, { recursive: true });
    source = join(exports, sourceId + '.mp4');
    matte = join(depth, sourceId + '-person-v1.mp4');
    await writeFile(source, 'source fixture');
    execute = vi.fn().mockResolvedValue({ rows: [{ id: sourceId }] });
    ctx = { orgId, env: { attachmentsDir: root }, db: { execute } } as unknown as Ctx;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('serves a regular cached matte for an authorized source only', async () => {
    expect(await openUgcMatte(ctx, sourceId, 'person')).toBeNull();
    await writeFile(matte, 'matte fixture');
    expect(await openUgcMatte(ctx, sourceId, 'person')).toMatchObject({ path: matte, size: 13 });
    execute.mockResolvedValue({ rows: [] });
    await expect(openUgcMatte(ctx, sourceId, 'person')).rejects.toMatchObject({ status: 404 });
  });

  it('rejects traversal in the source ID or depth mode before file access', async () => {
    await expect(openUgcMatte(ctx, '../outside', 'person')).rejects.toThrow();
    await expect(openUgcMatte(ctx, sourceId, '../outside' as CaptionDepthMode)).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
    execute.mockResolvedValue({ rows: [{ id: '../outside' }] });
    await expect(openUgcExport(ctx, sourceId)).rejects.toThrow();
  });

  it.skipIf(process.platform === 'win32')('does not serve symlinked matte or source files', async () => {
    const outside = join(root, 'outside.mp4');
    await writeFile(outside, 'private fixture');
    await symlink(outside, matte);
    expect(await openUgcMatte(ctx, sourceId, 'person')).toBeNull();
    await rm(source);
    await symlink(outside, source);
    await expect(openUgcMatte(ctx, sourceId, 'person')).rejects.toMatchObject({ status: 404 });
  });
});
