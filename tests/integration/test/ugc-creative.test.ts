import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brands, creativeProjects, sql } from '@creatoros/db';
import {
  getCreativeTemplates,
  saveCreativeTemplate,
  deleteCreativeTemplate,
  getUgcWorkspace,
  saveUgcWorkspace,
  startUgcRun,
  stopUgcRun,
} from '@creatoros/services';
import { builtinCreativeTemplates, newCreativeComposition } from '@creatoros/domain/ugc-creative';
import { freshDb, makeOrg } from '../src/helpers';
import { defaultCaptionDesign } from '@creatoros/domain/ugc-captions';
import { randomUUID } from 'node:crypto';
let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});
describe('creative template and source isolation', () => {
  it('persists templates by creator and organization, supports replacement and deletion', async () => {
    const { ctx } = await makeOrg(fresh.handle);
    const { ctx: other } = await makeOrg(fresh.handle);
    const [brand] = await ctx.db
      .insert(brands)
      .values({ orgId: ctx.orgId, name: 'Creative test' })
      .returning();
    const [second] = await ctx.db
      .insert(brands)
      .values({ orgId: ctx.orgId, name: 'Second creator' })
      .returning();
    const t = { ...builtinCreativeTemplates[0]!, name: 'Test brand' };
    const saved = await saveCreativeTemplate(ctx, brand!.id, t);
    expect(saved.saved).toHaveLength(1);
    expect((await getCreativeTemplates(ctx, second!.id)).saved).toHaveLength(0);
    await expect(getCreativeTemplates(other, brand!.id)).rejects.toThrow();
    const revised = await saveCreativeTemplate(ctx, brand!.id, {
      ...t,
      style: { ...t.style, primary: '#123456' },
    });
    expect(revised.saved).toHaveLength(1);
    expect(revised.saved[0]!.template.style.primary).toBe('#123456');
    expect((await deleteCreativeTemplate(ctx, brand!.id, String(revised.saved[0]!.id))).saved).toHaveLength(
      0,
    );
  });
  it('admits only a source export from the same campaign and with matching duration', async () => {
    const { ctx } = await makeOrg(fresh.handle);
    const [brand] = await ctx.db
      .insert(brands)
      .values({ orgId: ctx.orgId, name: 'Creative source' })
      .returning();
    const [project] = await ctx.db
      .insert(creativeProjects)
      .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'Source' })
      .returning();
    const id = randomUUID();
    const c = {
      id: 'campaign',
      brand: 'Brand',
      product: 'Product',
      creator: 'Creator',
      duration: 5,
      projectId: project!.id,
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
      source: {},
      rightsConfirmed: true,
      creative: newCreativeComposition(id, 150),
      captionSourceId: id,
      captionDrafts: {
        [id]: {
          ...newCreativeComposition(id, 150),
          style: { ...newCreativeComposition(id, 150).style, captionDesign: defaultCaptionDesign },
        },
      },
    };
    let saved = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
    await expect(
      startUgcRun(ctx, brand!.id, { revision: saved.revision, campaignId: c.id, mode: 'creative' }),
    ).rejects.toThrow();
    await ctx.db.execute(
      sql`insert into ugc_exports(id,org_id,brand_id,campaign_id,project_id,status,byte_size,source_revision,edit_kind,report) values(${id},${ctx.orgId},${brand!.id},'other-campaign',${project!.id},'READY',1000,1,'original','{"durationSec":5}'::jsonb)`,
    );
    await expect(
      startUgcRun(ctx, brand!.id, { revision: saved.revision, campaignId: c.id, mode: 'creative' }),
    ).rejects.toThrow();
    await ctx.db.execute(sql`update ugc_exports set campaign_id=${c.id} where id=${id}`);
    saved = await getUgcWorkspace(ctx, brand!.id);
    const queued = await startUgcRun(ctx, brand!.id, {
      revision: saved.revision,
      campaignId: c.id,
      mode: 'creative',
    });
    expect(queued.run?.status).toBe('QUEUED');
    expect((await stopUgcRun(ctx, brand!.id)).run?.status).toBe('STOPPED');
  });
});
