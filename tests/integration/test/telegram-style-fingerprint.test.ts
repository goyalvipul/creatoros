import { randomUUID } from 'node:crypto';
import { auditEvents, brands, fileInstances, sql } from '@creatoros/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { freshDb, makeOrg, makeRoot, pairTestDevice } from '../src/helpers';
import { verifiedTelegramStyleFingerprint } from '../../../packages/services/src/agent-p0';

let fresh: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  fresh = await freshDb();
});
afterAll(async () => {
  await fresh?.drop();
});

it('accepts scanner metadata drift only with the exact Telegram upload content and scope', async () => {
  const { ctx, orgId, userId } = await makeOrg(fresh.handle);
  const device = await pairTestDevice(ctx);
  const root = await makeRoot(ctx, device.deviceId);
  const [brand] = await fresh.handle.db
    .insert(brands)
    .values({ orgId, name: 'Reference creator' })
    .returning({ id: brands.id });
  const inputId = randomUUID();
  const hash = 'a'.repeat(64);
  const [file] = await fresh.handle.db
    .insert(fileInstances)
    .values({
      orgId,
      deviceId: device.deviceId,
      rootId: root.id,
      canonicalPath: 'd:/media/telegram-style.jpg',
      displayPath: 'D:\\Media\\telegram-style.jpg',
      fileName: 'telegram-style.jpg',
      fileType: 'IMAGE',
      size: 38179,
      fullHash: hash,
      hashAlg: 'sha256',
    })
    .returning({ id: fileInstances.id });
  await fresh.handle.db.execute(sql`
    insert into telegram_workflow_inputs
      (id,bot_key,org_id,owner_id,update_id,chat_id,command,media_kind,brand_id,state,source_image_id)
    values (${inputId},'test-bot',${orgId},${userId},1,'test-chat','create mehak video',
      'VIDEO',${brand!.id},'STARTED',${file!.id})
  `);
  await fresh.handle.db.insert(auditEvents).values({
    orgId,
    action: 'ai_gateway.media.upload',
    objectType: 'file_instance',
    objectId: file!.id,
    after: { requestId: inputId, brandId: brand!.id, sha256: hash, size: 38179 },
  });

  expect(await verifiedTelegramStyleFingerprint(ctx.db, orgId, inputId, file!.id)).toBe('sha256:' + hash);
  expect(await verifiedTelegramStyleFingerprint(ctx.db, orgId, randomUUID(), file!.id)).toBeNull();
  await fresh.handle.db.execute(sql`update file_instances set mtime=now() where id=${file!.id}`);
  expect(await verifiedTelegramStyleFingerprint(ctx.db, orgId, inputId, file!.id)).toBe('sha256:' + hash);
  await fresh.handle.db.execute(
    sql`update file_instances set full_hash=${'b'.repeat(64)} where id=${file!.id}`,
  );
  expect(await verifiedTelegramStyleFingerprint(ctx.db, orgId, inputId, file!.id)).toBeNull();
});
