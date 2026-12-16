import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brands, creativeProjects, generationJobs, sql } from '@creatoros/db';
import {
  getUgcWorkspace,
  saveUgcWorkspace,
  startUgcRun,
  stopUgcRun,
  runDueUgc,
  openUgcExport,
} from '@creatoros/services';
import { freshDb, makeOrg } from '../src/helpers';

let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});
const campaign = () => ({
  id: 'ysl-v3',
  brand: 'YSL',
  product: 'Libre',
  creator: 'Mehak',
  duration: 5,
  assets: [],
  shots: [
    {
      id: 'S01',
      startSec: 0,
      endSec: 5,
      durationSec: 5,
      type: 'h3',
      mode: 'nat',
      script: '',
      prompt: 'Natural scene',
      references: [],
    },
  ],
  source: { schema_version: 'kemokem-ugc/2.0', asset_id: 'A01' },
  rightsConfirmed: true,
});

describe('shared UGC workspaces', () => {
  it('round trips original project and take IDs, source keys and rights across independent reads; rejects stale revisions', async () => {
    const { ctx } = await makeOrg(fresh.handle);
    const [brand] = await ctx.db.insert(brands).values({ orgId: ctx.orgId, name: 'UGC creator' }).returning();
    const [project] = await ctx.db
      .insert(creativeProjects)
      .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'YSL' })
      .returning();
    const [job] = await ctx.db
      .insert(generationJobs)
      .values({
        orgId: ctx.orgId,
        projectId: project!.id,
        provider: 'comfyui-h3',
        status: 'SUCCEEDED',
        settings: {},
        workflow: {},
      })
      .returning();
    const c = {
      ...campaign(),
      projectId: project!.id,
      shots: [{ ...campaign().shots[0]!, job: job!.id, accepted: true }],
    };
    const initial = await getUgcWorkspace(ctx, brand!.id);
    expect(initial.revision).toBe(0);
    const saved = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
    expect(JSON.parse(saved.campaignsJson)).toEqual([c]);
    const phone = await getUgcWorkspace({ ...ctx }, brand!.id);
    expect(phone.revision).toBe(1);
    expect(JSON.parse(phone.campaignsJson)).toEqual([c]);
    await saveUgcWorkspace(ctx, brand!.id, {
      revision: phone.revision,
      campaignsJson: JSON.stringify([{ ...c, product: 'Libre revised' }]),
    });
    await expect(
      saveUgcWorkspace(ctx, brand!.id, { revision: saved.revision, campaignsJson: JSON.stringify([c]) }),
    ).rejects.toMatchObject({ status: 409 });
    expect(JSON.parse((await getUgcWorkspace(ctx, brand!.id)).campaignsJson)[0].product).toBe(
      'Libre revised',
    );
    const { ctx: other } = await makeOrg(fresh.handle);
    await expect(getUgcWorkspace(other, brand!.id)).rejects.toThrow();
    await expect(openUgcExport(other, job!.id)).rejects.toThrow();
    const [otherBrand] = await other.db
      .insert(brands)
      .values({ orgId: other.orgId, name: 'Other' })
      .returning();
    await expect(
      saveUgcWorkspace(other, otherBrand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) }),
    ).rejects.toThrow();
  });
  it('persists queued runs, blocks conflicting edits, and creates a single project during worker continuation', async () => {
    const { ctx } = await makeOrg(fresh.handle);
    const [brand] = await ctx.db
      .insert(brands)
      .values({ orgId: ctx.orgId, name: 'Restart fixture' })
      .returning();
    const c = campaign();
    const saved = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
    const run = await startUgcRun(ctx, brand!.id, {
      revision: saved.revision,
      campaignId: c.id,
      mode: 'audio',
    });
    expect(run.run?.status).toBe('QUEUED');
    await expect(
      saveUgcWorkspace(ctx, brand!.id, { revision: run.revision, campaignsJson: JSON.stringify([c]) }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      startUgcRun(ctx, brand!.id, { revision: run.revision, campaignId: c.id, mode: 'audio' }),
    ).rejects.toThrow();
    await runDueUgc(ctx.db, ctx.env);
    const midway = await getUgcWorkspace(ctx, brand!.id);
    expect(JSON.parse(midway.campaignsJson)[0].projectId).toBeTruthy();
    await runDueUgc(ctx.db, ctx.env);
    const finished = await getUgcWorkspace(ctx, brand!.id);
    expect(finished.run?.status).toBe('SUCCEEDED');
    const count = await ctx.db.execute(
      sql`select count(*)::int as n from creative_projects where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
    );
    expect(count.rows[0]?.n).toBe(1);
    const next = await startUgcRun(ctx, brand!.id, {
      revision: finished.revision,
      campaignId: c.id,
      mode: 'audio',
    });
    expect(next.run?.status).toBe('QUEUED');
    expect((await stopUgcRun(ctx, brand!.id)).run?.status).toBe('STOPPED');
  });
});
