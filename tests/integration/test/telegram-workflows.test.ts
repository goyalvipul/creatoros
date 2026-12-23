import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { sql } from '@creatoros/db';
import { runTelegramIntegration, beginTelegramPairing } from '@creatoros/services';
import { freshDb, makeApi, makeOrg, testEnv } from '../src/helpers';

const token = '123456:abcdefghijklmnopqrstuvwxyz_TEST';
const root = '/api/v1/integrations/telegram';
let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Awaited<ReturnType<typeof makeApi>>;
let cookie: string;
beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url, { KEMOKEM_TELEGRAM_BOT_TOKEN: token });
  const r = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'telegram-owner@test.local',
      password: 'violet harbor lantern quartz',
      name: 'Owner',
      orgName: 'Telegram test',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(r.status).toBe(201);
  cookie = r.cookie!;
});
afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});
it('pairs owner only, rejects cross-tenant bot reuse, deduplicates update delivery and disconnects', async () => {
  expect((await api.call('GET', root)).status).toBe(401);
  expect((await api.call('GET', root + '/reference-storage')).status).toBe(401);
  expect((await api.call('GET', root + '/analysis/01234567-89ab-4def-8abc-0123456789ab/0')).status).toBe(401);
  const initial = await api.call('GET', root, { cookie });
  expect(initial.status).toBe(200);
  expect(initial.body.data.state).toBe('DISCONNECTED');
  const fetchMe = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, result: { is_bot: true, username: 'TestKemokem_bot' } })),
    );
  let command: string;
  try {
    const result = await api.call('POST', root + '/pair', { cookie, body: {} });
    expect(result.status).toBe(200);
    command = result.body.data.command;
    expect(command).toMatch(/^\/pair [a-f0-9]{32}$/);
    expect(JSON.stringify(result.body)).not.toContain(token);
  } finally {
    fetchMe.mockRestore();
  }
  const env = testEnv({ processEnv: { KEMOKEM_TELEGRAM_BOT_TOKEN: token } });
  const other = await makeOrg(fresh.handle, env, 'Other owner');
  await expect(
    beginTelegramPairing(
      other.ctx,
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { is_bot: true, username: 'TestKemokem_bot' } })),
      ),
    ),
  ).rejects.toThrow('another owner');
  const now = Math.floor(Date.now() / 1000);
  const updates = [
    {
      update_id: 1,
      message: {
        message_id: 1,
        date: now,
        chat: { id: 12, type: 'group' },
        from: { id: 12, is_bot: false },
        text: command!,
      },
    },
    {
      update_id: 2,
      message: {
        message_id: 2,
        date: now,
        chat: { id: 17, type: 'private' },
        from: { id: 17, is_bot: false },
        text: command!,
      },
    },
    {
      update_id: 3,
      message: {
        message_id: 3,
        date: now,
        chat: { id: 19, type: 'private' },
        from: { id: 19, is_bot: false },
        text: 'hello',
      },
    },
    {
      update_id: 4,
      message: {
        message_id: 4,
        date: now,
        chat: { id: 17, type: 'private' },
        from: { id: 17, is_bot: false },
        text: '/status',
      },
    },
  ];
  const fetcher = vi.fn(async (url: RequestInfo | URL) => {
    if (String(url).endsWith('/getUpdates'))
      return new Response(JSON.stringify({ ok: true, result: updates }));
    if (String(url).endsWith('/sendMessage'))
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    throw Error('Unexpected request');
  });
  await runTelegramIntegration(fresh.handle.db, env, fetcher);
  await runTelegramIntegration(fresh.handle.db, env, fetcher);
  const state = await api.call('GET', root, { cookie });
  expect(state.body.data.state).toBe('PAIRED');
  expect(state.body.data.inputs).toHaveLength(2);
  expect(JSON.stringify(state.body)).not.toContain(command!);
  const result = await fresh.handle.db.execute(
    sql`select chat_id,pairing_hash,next_offset from telegram_connections`,
  );
  expect(result.rows[0]).toMatchObject({ chat_id: '17', pairing_hash: null });
  expect(String(result.rows[0]?.next_offset)).toBe('5');
  expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/sendMessage'))).toHaveLength(2);
  const board = await api.call('GET', '/api/v1/integrations/ai-gateway/agent-studio', { cookie });
  expect(board.status).toBe(200);
  expect(board.body.data.telegramRequests).toEqual([]);

  expect((await api.call('POST', root + '/disconnect', { cookie, body: {} })).status).toBe(200);
  fetcher.mockClear();
  await runTelegramIntegration(fresh.handle.db, env, fetcher);
  expect(fetcher).not.toHaveBeenCalled();
});
