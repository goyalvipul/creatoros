import { expect, it, vi } from 'vitest';
import { sql } from '@creatoros/db';
import {
  beginTelegramPairing,
  createBrand,
  runTelegramIntegration,
  saveTelegramTrigger,
} from '@creatoros/services';
import { freshDb, makeOrg, testEnv } from '../src/helpers';

it('prompts for a separate video, consumes it once and cancels pending requests', async () => {
  const fresh = await freshDb();
  const token = '123456:abcdefghijklmnopqrstuvwxyz_TEST';
  const env = testEnv({ processEnv: { KEMOKEM_TELEGRAM_BOT_TOKEN: token } });
  try {
    const { ctx } = await makeOrg(fresh.handle, env, 'Pending video owner');
    const brand = await createBrand(ctx, { name: 'Ananya' });
    const [executor] = (
      (await ctx.db.execute(sql`insert into agent_definitions(org_id,owner_id,brand_id,name,config)
      values(${ctx.orgId},${ctx.userId},${brand.id},'Workout','{}'::jsonb) returning id`)) as {
        rows: { id: string }[];
      }
    ).rows;
    const [workflow] = (
      (await ctx.db.execute(sql`insert into composed_workflows(org_id,owner_id,executor_id,definition)
      values(${ctx.orgId},${ctx.userId},${executor!.id},'{"config":{"workflow":"H3_SHORT","videosPerRun":1,"research":"NONE"}}'::jsonb) returning id`)) as {
        rows: { id: string }[];
      }
    ).rows;
    await saveTelegramTrigger(ctx, {
      workflowId: workflow!.id,
      command: 'create ananya workout video',
      mediaKind: 'VIDEO',
      rightsConfirmed: true,
      analysisOnly: false,
      enabled: true,
    });
    const response = (result: unknown) => new Response(JSON.stringify({ ok: true, result }));
    const pair = await beginTelegramPairing(
      ctx,
      vi.fn(async () => response({ is_bot: true, username: 'TestKemokem_bot' })),
    );
    const message = (id: number, content: object) => ({
      update_id: id,
      message: {
        message_id: id,
        date: 123,
        chat: { id: 17, type: 'private' },
        from: { id: 17, is_bot: false },
        ...content,
      },
    });
    let updates = [message(1, { text: pair.command }), message(2, { text: 'create ananya workout video' })];
    const sent: string[] = [];
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/getUpdates')) return response(updates);
      if (String(url).endsWith('/sendMessage')) {
        sent.push(JSON.parse(String(init?.body)).text);
        return response({ message_id: 1 });
      }
      throw Error('No external processing expected');
    });
    await runTelegramIntegration(ctx.db, env, fetcher);
    expect(sent.some((s) => s.includes('Send the reference MP4'))).toBe(true);
    const pending = async () =>
      ((await ctx.db.execute(sql`select * from telegram_pending_video_requests`)) as { rows: unknown[] })
        .rows;
    expect(await pending()).toHaveLength(1);
    updates = [message(3, { video: { file_id: 'video' } })];
    await runTelegramIntegration(ctx.db, env, fetcher);
    expect(await pending()).toHaveLength(0);
    const inputs = (
      (await ctx.db.execute(
        sql`select command,media_kind,workflow_id from telegram_workflow_inputs where media_kind='VIDEO' and workflow_id is not null`,
      )) as { rows: unknown[] }
    ).rows;
    expect(inputs).toEqual([
      { command: 'create ananya workout video', media_kind: 'VIDEO', workflow_id: workflow!.id },
    ]);
    await runTelegramIntegration(ctx.db, env, fetcher);
    expect(
      (
        (await ctx.db.execute(
          sql`select id from telegram_workflow_inputs where media_kind='VIDEO' and workflow_id is not null`,
        )) as { rows: unknown[] }
      ).rows,
    ).toHaveLength(1);
    updates = [message(4, { text: 'create ananya workout video' }), message(5, { text: '/cancel' })];
    await runTelegramIntegration(ctx.db, env, fetcher);
    expect(await pending()).toHaveLength(0);
    expect(sent.some((s) => s.includes('Pending video request cancelled'))).toBe(true);
  } finally {
    await fresh.drop();
  }
});
