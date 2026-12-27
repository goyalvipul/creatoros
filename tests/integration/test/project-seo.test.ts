import { afterAll, beforeAll, it, expect } from 'vitest';
import {
  brands,
  creativeProjects,
  channels,
  socialAccounts,
  fileInstances,
  publishDrafts,
  eq,
} from '@creatoros/db';
import { projectSeoStatus, startProjectSeo } from '@creatoros/services';
import {
  ensureProjectSeoItem,
  applySeoDrafts,
  projectSeoAccounts,
} from '../../../packages/services/src/project-seo-data';
import { freshDb, makeOrg, pairTestDevice, makeRoot } from '../src/helpers';
let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});
it('uses linked project videos, creator accounts, one publish item and protected drafts', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const { ctx: other } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db.insert(brands).values({ orgId: ctx.orgId, name: 'SEO creator' }).returning();
  const [brand2] = await ctx.db
    .insert(brands)
    .values({ orgId: ctx.orgId, name: 'Different creator' })
    .returning();
  const [project] = await ctx.db
    .insert(creativeProjects)
    .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'Uploaded video' })
    .returning();
  const [channel] = await ctx.db
    .insert(channels)
    .values({ orgId: ctx.orgId, brandId: brand!.id, name: 'SEO channel' })
    .returning();
  const [channel2] = await ctx.db
    .insert(channels)
    .values({ orgId: ctx.orgId, brandId: brand2!.id, name: 'Other' })
    .returning();
  const [account] = await ctx.db
    .insert(socialAccounts)
    .values({ orgId: ctx.orgId, channelId: channel!.id, platform: 'youtube', handle: '@seo' })
    .returning();
  await ctx.db
    .insert(socialAccounts)
    .values({ orgId: ctx.orgId, channelId: channel2!.id, platform: 'youtube', handle: '@other' });
  const device = await pairTestDevice(ctx);
  const root = await makeRoot(ctx, device.deviceId, 'D:\\SEO', { projectId: project!.id });
  const [file] = await ctx.db
    .insert(fileInstances)
    .values({
      orgId: ctx.orgId,
      rootId: root.id,
      deviceId: device.deviceId,
      displayPath: 'D:\\SEO\\clip.mp4',
      canonicalPath: 'd:/seo/clip.mp4',
      fileName: 'clip.mp4',
      fileType: 'VIDEO',
      availability: 'AVAILABLE',
      size: 1234,
      mtime: new Date(),
    })
    .returning();
  expect((await projectSeoStatus(ctx, project!.id)).files.map((f) => f.fileId)).toContain(file!.id);
  await expect(projectSeoStatus(other, project!.id)).rejects.toThrow();
  await expect(startProjectSeo(ctx, project!.id, file!.id)).rejects.toThrow('Connect the ChatGPT');
  const accounts = await projectSeoAccounts(ctx.db, ctx.orgId, brand!.id);
  expect(accounts.map((a) => a.accountId)).toEqual([account!.id]);
  const ensure = () =>
    ctx.db.transaction((tx) => ensureProjectSeoItem(tx, ctx.orgId, project!.id, brand!.id, file!.id));
  const item = await ensure();
  expect(await ensure()).toBe(item);
  const result = {
    taskType: 'SEO_GENERATION' as const,
    drafts: [
      {
        accountId: account!.id,
        title: 'Generated title',
        caption: 'Generated caption',
        hashtags: ['sample'],
      },
    ],
    thumbnailPrompt: 'Sample',
  };
  expect(await applySeoDrafts(ctx.db, ctx.orgId, item, accounts, result)).toEqual({
    saved: 1,
    protectedDrafts: 0,
  });
  await ctx.db
    .update(publishDrafts)
    .set({ title: 'Owner title', uploadState: 'SCHEDULED' })
    .where(eq(publishDrafts.itemId, item));
  expect(await applySeoDrafts(ctx.db, ctx.orgId, item, accounts, result)).toEqual({
    saved: 0,
    protectedDrafts: 1,
  });
  const [draft] = await ctx.db.select().from(publishDrafts).where(eq(publishDrafts.itemId, item));
  expect(draft?.title).toBe('Owner title');
});
