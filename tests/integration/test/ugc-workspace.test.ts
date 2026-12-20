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

it('attaches a first successful Remotion narration and leaves its visual configuration intact', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db
    .insert(brands)
    .values({ orgId: ctx.orgId, name: 'Animation narration' })
    .returning();
  const [project] = await ctx.db
    .insert(creativeProjects)
    .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'Narration' })
    .returning();
  const [voice] = await ctx.db
    .insert(generationJobs)
    .values({
      orgId: ctx.orgId,
      projectId: project!.id,
      provider: 'comfyui-voicestudio-tts',
      status: 'SUCCEEDED',
      settings: { audioDurationMs: 3000 },
      workflow: {},
    })
    .returning();
  const { animationPresets } = await import('@creatoros/domain/animation');
  const { randomUUID } = await import('node:crypto');
  const config = animationPresets[0]!.config;
  const animation = { id: 'anim', startFrame: 0, endFrame: 150, mode: 'replace', config, assets: ['P'] };
  const c = {
    ...campaign(),
    projectId: project!.id,
    assets: [{ id: 'P', kind: 'original_product_photo', path: 'p.png' }],
    shots: [
      {
        ...campaign().shots[0]!,
        type: 'remotion',
        mode: 'vo',
        script: 'The product benefit.',
        editAudio: 'narration',
        animation,
        speechCandidate: {
          jobId: voice!.id,
          requestId: randomUUID(),
          workerId: randomUUID(),
          profileId: randomUUID(),
          profileRevision: 'rev',
          text: 'The product benefit.',
          speed: 1,
        },
      },
    ],
  };
  const w = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
  await startUgcRun(ctx, brand!.id, {
    revision: w.revision,
    campaignId: c.id,
    mode: 'retake',
    shotId: 'S01',
  });
  // Simulate a committed admission receipt; no real VoiceStudio job is submitted.
  await ctx.db.execute(
    sql`update ugc_workspaces set run=run||'{"submitted":true}'::jsonb where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  await runDueUgc(ctx.db, ctx.env);
  const done = await getUgcWorkspace(ctx, brand!.id);
  expect(done.run?.status).toBe('SUCCEEDED');
  const s = JSON.parse(done.campaignsJson)[0].shots[0];
  expect(s.voiceJob).toBe(voice!.id);
  expect(s.speechCandidate).toBeUndefined();
  expect(s.animation).toEqual(animation);
  expect(s.audioDirty).toBeFalsy();
});

it('pending render pass skips a failed take and monitors a later running shot', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db.insert(brands).values({ orgId: ctx.orgId, name: 'Pending batch' }).returning();
  const [project] = await ctx.db
    .insert(creativeProjects)
    .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'Batch' })
    .returning();
  const base = { orgId: ctx.orgId, projectId: project!.id, settings: {}, workflow: {} };
  const [failed, running, voice] = await ctx.db
    .insert(generationJobs)
    .values([
      { ...base, provider: 'comfyui-h3', status: 'FAILED' },
      { ...base, provider: 'comfyui-h3', status: 'RUNNING' },
      {
        ...base,
        provider: 'comfyui-voicestudio-tts',
        status: 'SUCCEEDED',
        settings: { audioDurationMs: 2000 },
      },
    ])
    .returning();
  const s = {
    ...campaign().shots[0]!,
    mode: 'dialogue',
    script: 'A spoken line.',
    voiceJob: voice!.id,
    audioSource: 'voice',
    audioLock: true,
  };
  const c = {
    ...campaign(),
    projectId: project!.id,
    duration: 10,
    shots: [
      { ...s, job: failed!.id },
      { ...s, id: 'S02', startSec: 5, endSec: 10, job: running!.id },
    ],
  };
  const w = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
  await startUgcRun(ctx, brand!.id, { revision: w.revision, campaignId: c.id, mode: 'videos' });
  await runDueUgc(ctx.db, ctx.env);
  const mid = await getUgcWorkspace(ctx, brand!.id);
  expect(mid.run?.detail).toContain('Waiting for S02 video');
  await ctx.db.execute(sql`update generation_jobs set status='CANCELLED' where id=${running!.id}`);
  await runDueUgc(ctx.db, ctx.env);
  const done = await getUgcWorkspace(ctx, brand!.id);
  expect(done.run?.status).toBe('FAILED');
  expect(done.run?.detail).toContain('S01, S02');
  expect(JSON.parse(done.campaignsJson)[0].shots.map((x: { job: string }) => x.job)).toEqual([
    failed!.id,
    running!.id,
  ]);
});

it('merges unsubmitted visual edits against the locked latest workspace without replacing active render receipts', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db
    .insert(brands)
    .values({ orgId: ctx.orgId, name: 'Concurrent visual draft' })
    .returning();
  const [project] = await ctx.db
    .insert(creativeProjects)
    .values({ orgId: ctx.orgId, brandId: brand!.id, title: 'Batch' })
    .returning();
  const [job] = await ctx.db
    .insert(generationJobs)
    .values({
      orgId: ctx.orgId,
      projectId: project!.id,
      provider: 'comfyui-h3',
      status: 'RUNNING',
      settings: {},
      workflow: {},
    })
    .returning();
  const [voice] = await ctx.db
    .insert(generationJobs)
    .values({
      orgId: ctx.orgId,
      projectId: project!.id,
      provider: 'comfyui-voicestudio-tts',
      status: 'SUCCEEDED',
      settings: {},
      workflow: {},
    })
    .returning();
  const base = campaign();
  const first = {
    ...base.shots[0]!,
    job: job!.id,
    voiceJob: voice!.id,
    mode: 'dialogue',
    script: 'Ready',
    audioSource: 'voice',
    audioLock: true,
  };
  const second = {
    ...base.shots[0]!,
    id: 'S02',
    startSec: 5,
    endSec: 10,
    mode: 'dialogue',
    script: 'Next',
    audioSource: 'voice',
    audioLock: true,
  };
  const c = { ...base, projectId: project!.id, duration: 10, shots: [first, second] };
  const saved = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
  // Emulate the durable worker advancing its receipt while a browser draft is in flight.
  const active = {
    id: 'run-test',
    campaignId: c.id,
    mode: 'videos',
    status: 'RUNNING',
    detail: 'Waiting for S01 video',
  };
  await ctx.db.execute(
    sql`update ugc_workspaces set run=${JSON.stringify(active)}::jsonb,revision=revision+1 where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  const visual = { prompt: second.prompt, references: second.references };
  const request = {
    revision: saved.revision,
    campaignsJson: JSON.stringify([{ ...c, shots: [second] }]),
    visualEdit: {
      campaignId: c.id,
      shotId: second.id,
      before: visual,
      after: { ...visual, prompt: 'Refined future shot' },
    },
  };
  const updated = await saveUgcWorkspace(ctx, brand!.id, request);
  const result = JSON.parse(updated.campaignsJson)[0];
  expect(result.shots[0].job).toBe(job!.id);
  expect(result.shots[1].prompt).toBe('Refined future shot');
  expect(updated.run).toMatchObject(active);
  await expect(saveUgcWorkspace(ctx, brand!.id, request)).rejects.toMatchObject({ status: 409 });
  await expect(
    saveUgcWorkspace(ctx, brand!.id, {
      ...request,
      visualEdit: {
        ...request.visualEdit,
        shotId: first.id,
        before: { prompt: first.prompt, references: first.references },
      },
    }),
  ).rejects.toMatchObject({ status: 409 });
  const preference = { workerId: project!.id, profileId: 'next-profile', profileRevision: 'v2' };
  const voiceEdit = { campaignId: c.id, shotId: first.id, after: preference };
  const changedVoice = await saveUgcWorkspace(ctx, brand!.id, {
    revision: saved.revision,
    campaignsJson: '[]',
    voiceEdit,
  });
  const changed = JSON.parse(changedVoice.campaignsJson)[0].shots[0];
  expect(changed.voiceOverride).toEqual(preference);
  expect(changed.job).toBe(job!.id);
  expect(changed.voiceJob).toBe(voice!.id);
  await expect(
    saveUgcWorkspace(ctx, brand!.id, {
      revision: saved.revision,
      campaignsJson: '[]',
      voiceEdit,
    }),
  ).rejects.toMatchObject({ status: 409 });
  // Even before receipt admission, the target of an individual run is locked.
  await ctx.db.execute(
    sql`update ugc_workspaces set run=run||'{"mode":"shot","shotId":"S02"}'::jsonb where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  await expect(
    saveUgcWorkspace(ctx, brand!.id, {
      ...request,
      visualEdit: { ...request.visualEdit, before: { ...visual, prompt: 'Refined future shot' } },
    }),
  ).rejects.toMatchObject({ status: 409 });
  await ctx.db.execute(
    sql`update ugc_workspaces set run=run||'{"mode":"retake","shotId":"S01"}'::jsonb where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  await expect(
    saveUgcWorkspace(ctx, brand!.id, {
      revision: saved.revision,
      campaignsJson: '[]',
      voiceEdit: { ...voiceEdit, before: preference, after: { ...preference, profileId: 'another' } },
    }),
  ).rejects.toMatchObject({ status: 409 });
});

it('queues another generation behind active H3 and protects its frozen draft while editing', async () => {
  const { ctx } = await makeOrg(fresh.handle);
  const [brand] = await ctx.db.insert(brands).values({ orgId: ctx.orgId, name: 'H3 queue' }).returning();
  const c = campaign();
  const saved = await saveUgcWorkspace(ctx, brand!.id, { revision: 0, campaignsJson: JSON.stringify([c]) });
  const run = {
    id: 'existing-h3',
    campaignId: c.id,
    mode: 'shot',
    shotId: 'S01',
    status: 'RUNNING',
    detail: 'Active generation',
    startedAt: new Date().toISOString(),
  };
  await ctx.db.execute(
    sql`update ugc_workspaces set run=${JSON.stringify(run)}::jsonb,revision=revision+1 where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  const draft = { ...c, product: 'Updated label', shots: [{ ...c.shots[0]!, prompt: 'New prompt' }] };
  const changed = await saveUgcWorkspace(ctx, brand!.id, {
    revision: saved.revision,
    draftBaseJson: JSON.stringify([c]),
    campaignsJson: JSON.stringify([draft]),
  });
  expect(JSON.parse(changed.campaignsJson)[0].shots[0].prompt).toBe('New prompt');
  const queued = await startUgcRun(ctx, brand!.id, {
    revision: changed.revision,
    campaignId: c.id,
    mode: 'audio',
  });
  expect(queued.run?.id).toBe(run.id);
  expect(queued.run?.queue).toHaveLength(1);
  expect(queued.run?.queue?.[0]?.mode).toBe('audio');
  const persisted = await ctx.db.execute(
    sql`select run from ugc_workspaces where org_id=${ctx.orgId} and brand_id=${brand!.id}`,
  );
  const stored = persisted.rows[0]!.run as { snapshot: typeof c; queue: { snapshot: typeof c }[] };
  expect(stored.snapshot.shots[0]!.prompt).toBe('Natural scene');
  expect(stored.queue[0]!.snapshot.shots[0]!.prompt).toBe('New prompt');
  // The original fixture lacks a render reference, so it fails before any provider
  // submission. The durable follow-up must still be promoted without a new click.
  await runDueUgc(ctx.db, ctx.env);
  await runDueUgc(ctx.db, ctx.env);
  const promoted = await getUgcWorkspace(ctx, brand!.id);
  expect(promoted.run?.id).toBe(queued.run?.queue?.[0]?.id);
  expect(promoted.run?.mode).toBe('audio');
  expect(promoted.run?.queue).toEqual([]);
  expect((await stopUgcRun(ctx, brand!.id)).run?.queue).toEqual([]);
});
