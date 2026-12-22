import { afterAll, beforeAll, expect, it } from 'vitest';
import { eq, gpuWorkers, longVideoProjects, longVideoRefs, longVideoScenes } from '@creatoros/db';
import { importLongVideoPlan } from '@creatoros/services';
import { freshDb, makeOrg } from '../src/helpers';

let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});

it('reapplies all 70 prompts and ordered pictures while retaining completed takes', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  await ctx.db.insert(gpuWorkers).values({
    orgId: ctx.orgId,
    label: 'RTX 3090',
    baseUrl: 'http://127.0.0.1:9',
  });
  const [project] = await ctx.db
    .insert(longVideoProjects)
    .values({ orgId: ctx.orgId, title: 'Plan import regression', durationMs: 280000 })
    .returning();
  const id = project!.id;
  const clips = Array.from({ length: 70 }, (_, i) => ({
    clip_name: `Updated section ${i + 1}`,
    images_attached: i % 2 ? ['face.png', 'temple.png'] : ['mountain.png', 'face.png'],
    clip_duration: 4,
    context: false,
    vocal: 'no',
    prompt: `New full prompt ${i + 1}\nPicture order must match.`,
    song_details: '',
    image_details: '',
    song_start_ms: i * 4000,
    song_end_ms: (i + 1) * 4000,
  }));
  const old = await ctx.db
    .insert(longVideoScenes)
    .values(
      clips.map((_, i) => ({
        projectId: id,
        position: i + 1,
        startMs: i * 4000,
        endMs: (i + 1) * 4000,
        label: `Old section ${i + 1}`,
        prompt: `Old prompt ${i + 1}`,
        status: 'READY',
        takePath: `long-videos/${id}/scenes/take-${i + 1}.mp4`,
      })),
    )
    .returning();
  const files = ['face.png', 'temple.png', 'mountain.png'].map((name) => ({
    name,
    bytes: Buffer.from('reference fixture'),
  }));
  const result = await importLongVideoPlan(ctx, id, JSON.stringify({ clips }), files);
  expect(result.sceneCount).toBe(70);
  expect(result.verifiedScenes).toHaveLength(70);
  expect(result.globalImages).toEqual(['face.png']);
  const rows = await ctx.db
    .select()
    .from(longVideoScenes)
    .where(eq(longVideoScenes.projectId, id))
    .orderBy(longVideoScenes.position);
  const refs = await ctx.db.select().from(longVideoRefs).where(eq(longVideoRefs.projectId, id));
  expect(refs).toHaveLength(71);
  for (const [i, row] of rows.entries()) {
    const clip = clips[i]!;
    expect(row.id).toBe(old[i]!.id);
    expect(row.takePath).toBe(old[i]!.takePath);
    expect(row.status).toBe('READY');
    expect(row.outdated).toBe(true);
    expect(row.prompt).toBe(clip.prompt);
    expect(row.label).toBe(clip.clip_name);
    expect(row.imageOrder).toEqual(clip.images_attached);
    expect(result.verifiedScenes[i]?.prompt).toBe(clip.prompt);
    expect(refs.filter((ref) => ref.sceneId === row.id).map((ref) => ref.name)).toEqual(
      clip.images_attached.filter((name) => name !== 'face.png'),
    );
  }
});
