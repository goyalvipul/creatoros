import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generationJobs } from '@creatoros/db';
import { h3LivePreview, stopH3LiveRender } from '@creatoros/services';
import { freshDb, makeOrg } from '../src/helpers';

let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});

describe('H3 live preview ownership', () => {
  it('scopes previews and cancellation to the owning organization', async () => {
    const { ctx } = await makeOrg(fresh.handle);
    const { ctx: other } = await makeOrg(fresh.handle);
    const [job] = await ctx.db
      .insert(generationJobs)
      .values({
        orgId: ctx.orgId,
        provider: 'comfyui-h3',
        status: 'QUEUED',
      })
      .returning();
    await expect(h3LivePreview(other, job!.id)).rejects.toThrow();
    await expect(stopH3LiveRender(other, job!.id)).rejects.toThrow();
    expect((await h3LivePreview(ctx, job!.id)).state).toBe('queued');
    expect(await stopH3LiveRender(ctx, job!.id)).toEqual({ accepted: true });
    expect((await h3LivePreview(ctx, job!.id)).state).toBe('inactive');
    await expect(stopH3LiveRender(ctx, job!.id)).rejects.toThrow();
  });
});
