import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, makeApi, type Api } from '../src/helpers';

let fresh: Awaited<ReturnType<typeof freshDb>>;
let api: Api;
let cookie: string;
const path = '/api/v1/ai/profile';
const headers = { 'x-requested-with': 'creatoros' };

beforeAll(async () => {
  fresh = await freshDb();
  api = await makeApi(fresh.handle, fresh.url);
  const result = await api.call('POST', '/api/v1/setup/bootstrap', {
    body: {
      email: 'profiles@test.local',
      password: 'violet harbor lantern quartz',
      name: 'Owner',
      orgName: 'Profiles',
      timezone: 'America/Vancouver',
      currency: 'CAD',
    },
  });
  expect(result.status).toBe(201);
  cookie = result.cookie!;
});

afterAll(async () => {
  await api?.close();
  await fresh?.drop();
});

describe('creator profiles', () => {
  it('keeps creator identities separate and preserves fields during a partial update', async () => {
    const a = await api.call('POST', '/api/v1/brands', { cookie, body: { name: 'Creator A' } });
    const b = await api.call('POST', '/api/v1/brands', { cookie, body: { name: 'Creator B' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const first = a.body.data.id;
    const second = b.body.data.id;
    expect(
      (
        await api.call('PUT', path, {
          cookie,
          headers,
          body: { brandId: first, name: 'A', voice: 'A voice', themes: 'A themes' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api.call('PUT', path, {
          cookie,
          headers,
          body: { brandId: second, name: 'B', voice: 'B voice' },
        })
      ).status,
    ).toBe(200);
    expect(
      (await api.call('PUT', path, { cookie, headers, body: { brandId: first, tone: 'Warm' } })).status,
    ).toBe(200);
    const profileA = await api.call('GET', path + '?brandId=' + first, { cookie });
    const profileB = await api.call('GET', path + '?brandId=' + second, { cookie });
    expect(profileA.body.data).toMatchObject({
      name: 'A',
      voice: 'A voice',
      themes: 'A themes',
      tone: 'Warm',
    });
    expect(profileB.body.data).toMatchObject({ name: 'B', voice: 'B voice' });
    expect((await api.call('GET', path, { cookie })).body.data).toBeNull();
    expect(
      (
        await api.call('PUT', path, {
          cookie,
          headers,
          body: { brandId: first, referenceFileIds: [randomUUID()] },
        })
      ).status,
    ).toBe(400);
    expect(
      (await api.call('PUT', path, { cookie, headers, body: { brandId: first, name: 'x'.repeat(121) } }))
        .status,
    ).toBe(400);
    expect(
      (await api.call('PUT', path, { cookie, headers, body: { brandId: randomUUID(), name: 'Unknown' } }))
        .status,
    ).toBe(404);
    expect((await api.call('PUT', path, { body: { brandId: first, name: 'Unauthorized' } })).status).toBe(
      401,
    );
  });
});

describe('shared creator identity admission', () => {
  it('keeps independent profiles compatible and rejects invalid identity links', async () => {
    const a = await api.call('POST', '/api/v1/brands', { cookie, body: { name: 'Identity source' } });
    const b = await api.call('POST', '/api/v1/brands', { cookie, body: { name: 'Linked creator' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const first = a.body.data.id;
    const second = b.body.data.id;
    expect((await api.call('PUT', path, {
      cookie, headers, body: { brandId: first, characterName: 'Source character' },
    })).status).toBe(200);
    expect((await api.call('PUT', path, {
      cookie, headers, body: { brandId: second, characterName: 'Independent character' },
    })).status).toBe(200);

    const effective = await api.call('GET', path + '/effective?brandId=' + second, { cookie });
    expect(effective.status).toBe(200);
    expect(effective.body.data).toMatchObject({
      sourceBrandId: second, characterName: 'Independent character', referenceFileIds: [],
    });
    for (const sourceBrandId of [second, first]) {
      const result = await api.call('PUT', path, {
        cookie, headers, body: { brandId: second, productionDefaults: {
          sharedIdentity: { sourceBrandId, shareVoice: false },
        } },
      });
      expect(result.status).toBe(400);
    }
    const missing = await api.call('PUT', path, {
      cookie, headers, body: { brandId: second, productionDefaults: {
        sharedIdentity: { sourceBrandId: randomUUID(), shareVoice: false },
      } },
    });
    expect(missing.status).toBe(404);
    const unchanged = await api.call('GET', path + '?brandId=' + second, { cookie });
    expect(unchanged.body.data.characterName).toBe('Independent character');
    expect((await api.call('GET', path + '/effective?brandId=' + second, {})).status).toBe(401);
    expect((await api.call('GET', path + '/readiness?brandId=' + second, {})).status).toBe(401);
  });
});
