import {
  and,
  conversationThreads,
  eq,
  gt,
  isNull,
  oauthStates,
  providerConnections,
  socialAccounts,
  sql,
  syncCursors,
  taskIntegrations,
  type Db,
} from '@creatoros/db';
import {
  CONNECTORS,
  ConnectorError,
  exchangeGoogleCode,
  exchangeInstagramCode,
  fetchInstagramProfile,
  getConnector,
  tiktokConnector,
  snapchatConnector,
  instagramCapabilityMatrix,
  exchangeThreadsCode,
  fetchThreadsProfile,
  readThreadsClientConfig,
  threadsCapabilityMatrix,
  readGoogleClientConfig,
  buildGoogleAuthUrl,
  GOOGLE_SCOPES,
  generatePkce,
  randomState,
  readInstagramClientConfig,
  refreshInstagramToken,
  revokeGoogleToken,
  type ConnectorContext,
  type Credentials,
  type NormalizedEmail,
  type NormalizedPost,
} from '@creatoros/connectors';
import { PROVIDER, type Provider } from '@creatoros/domain';
import {
  autoReconcileConnection,
  confirmAccountLink,
  inspectIdentity,
  needsAccountLink,
  unlinkAccount,
} from './identity';
import { completeFacebookOAuth, startFacebookOAuth } from './facebook';
import { scanEmailInvoices } from './invoice-suggestions';
import { syncGmailInvoices, syncGmailStars } from './gmail-extras';
import { audit, emit } from './audit';
import { decrypt, decryptJson, encrypt, encryptJson, oauthStateDigest } from './crypto';
import { importPublications } from './publishing';
import { ingestMessage } from './crm';
import { workspaceOrigin } from '@creatoros/connectors';
import { badRequest, notFound, systemCtx, type Ctx, type ServiceEnv } from './types';

type Conn = typeof providerConnections.$inferSelect;

export function loadCredentials(env: ServiceEnv, conn: Conn | null | undefined): Credentials {
  if (!conn?.encryptedTokenRef) return {};
  try {
    return decryptJson<Credentials>(conn.encryptedTokenRef, env.encryptionKey);
  } catch {
    return {};
  }
}

/** Builds the connector runtime context. Token refreshes are persisted encrypted; the real `fetch` is used (inject another for tests). */
export function connectorContext(
  db: Db,
  env: ServiceEnv,
  conn: Conn | null | undefined,
  overrides: Partial<ConnectorContext> = {},
  provider?: string,
): ConnectorContext {
  return {
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    credentials: loadCredentials(env, conn),
    config: {
      googleClient: readGoogleClientConfig(env.processEnv, conn?.provider ?? provider) ?? undefined,
      instagramClient: readInstagramClientConfig(env.processEnv) ?? undefined,
      threadsClient: readThreadsClientConfig(env.processEnv, env.appBaseUrl) ?? undefined,
      ...((conn?.provider ?? provider) === 'tiktok'
        ? {
            clientKey: env.processEnv.TIKTOK_CLIENT_KEY,
            clientSecret: env.processEnv.TIKTOK_CLIENT_SECRET,
            redirectUri:
              env.processEnv.TIKTOK_REDIRECT_URI ||
              `${env.appBaseUrl.replace(/\/$/, '')}/api/v1/integrations/tiktok/callback`,
          }
        : {}),
      ...((conn?.provider ?? provider) === 'snapchat'
        ? {
            clientId: env.processEnv.SNAPCHAT_CLIENT_ID,
            clientSecret: env.processEnv.SNAPCHAT_CLIENT_SECRET,
            redirectUri:
              env.processEnv.SNAPCHAT_REDIRECT_URI ||
              `${env.appBaseUrl.replace(/\/$/, '')}/api/v1/integrations/snapchat/callback`,
          }
        : {}),
      ...(conn?.config ?? {}),
    },
    onCredentials: async (c) => {
      if (!conn) return;
      await db
        .update(providerConnections)
        .set({
          encryptedTokenRef: encryptJson(c, env.encryptionKey),
          expiresAt: c.expiresAt ? new Date(c.expiresAt) : null,
          updatedAt: new Date(),
        })
        .where(eq(providerConnections.id, conn.id));
    },
    ...overrides,
  };
}

const publicConn = (c: Conn, identity: unknown = null) => ({
  identity,
  account:
    c.provider === 'instagram'
      ? instagramAccount(c)
      : c.provider === 'threads'
        ? threadsAccount(c)
        : undefined,
  id: c.id,
  provider: c.provider,
  label: c.label,
  principalHint: c.principalHint,
  state: c.state,
  scopes: c.scopes,
  expiresAt: c.expiresAt,
  lastSyncAt: c.lastSyncAt,
  lastError: c.lastError,
  config: redactConfig(c.config),
});
/** Browser-safe summary of a connected Instagram account: profile, permissions, capabilities, token health. Never tokens. */
function instagramAccount(c: Conn) {
  const cfg = (c.config ?? {}) as Record<string, any>;
  const { flags, missing } = instagramCapabilityMatrix(c.scopes ?? []);
  const days = c.expiresAt ? Math.floor((c.expiresAt.getTime() - Date.now()) / 86_400_000) : null;
  return {
    accountId: c.principalHint,
    username: cfg.username ?? null,
    name: cfg.name ?? null,
    accountType: cfg.accountType ?? null,
    profilePictureUrl: cfg.profilePictureUrl ?? null,
    followersCount: cfg.followersCount ?? null,
    mediaCount: cfg.mediaCount ?? null,
    grantedPermissions: c.scopes ?? [],
    missingPermissions: missing,
    capabilities: flags,
    token: {
      expiresAt: c.expiresAt,
      daysRemaining: days,
      status: days === null ? 'UNKNOWN' : days < 0 ? 'EXPIRED' : days <= 10 ? 'RENEWAL_DUE' : 'OK',
      lastRenewedAt: cfg.issuedAt ?? null,
    },
    lastApiCheckAt: cfg.lastCheckAt ?? null,
  };
}

function threadsAccount(c: Conn) {
  const cfg = (c.config ?? {}) as Record<string, any>;
  const { flags, missing } = threadsCapabilityMatrix(c.scopes ?? []);
  const days = c.expiresAt ? Math.floor((c.expiresAt.getTime() - Date.now()) / 86_400_000) : null;
  return {
    accountId: c.principalHint,
    username: cfg.username ?? null,
    name: cfg.name ?? null,
    profilePictureUrl: cfg.profilePictureUrl ?? null,
    grantedPermissions: c.scopes ?? [],
    missingPermissions: missing,
    capabilities: flags,
    token: {
      expiresAt: c.expiresAt,
      daysRemaining: days,
      status: days === null ? 'UNKNOWN' : days < 0 ? 'EXPIRED' : days <= 10 ? 'RENEWAL_DUE' : 'OK',
    },
  };
}
function redactConfig(cfg: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg ?? {})) out[k] = /secret|token|key|password/i.test(k) ? '***' : v;
  return out;
}

/** One row per provider: honest state + capabilities + exact setup steps. Never exposes secrets. */
export async function listIntegrations(ctx: Ctx, overrides: Partial<ConnectorContext> = {}) {
  const conns = await ctx.db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.orgId, ctx.orgId));
  const identityMap = new Map<string, unknown>();
  for (const c of conns)
    if (needsAccountLink(c.provider) && c.state !== 'NOT_CONFIGURED')
      identityMap.set(c.id, await inspectIdentity(ctx, c));
  const out = [];
  for (const provider of PROVIDER) {
    // A later empty attempt must not hide an account that is already connected.
    const rank = (state: string) =>
      state === 'ACTIVE'
        ? 0
        : state === 'PARTIAL_SYNC'
          ? 1
          : state === 'PAUSED'
            ? 2
            : state === 'AUTH_EXPIRED'
              ? 3
              : state === 'OFFLINE'
                ? 4
                : state === 'ERROR'
                  ? 5
                  : state === 'NOT_CONFIGURED'
                    ? 9
                    : 6;
    const conn =
      conns
        .filter((c) => c.provider === provider)
        .sort((a, b) => rank(a.state) - rank(b.state) || b.createdAt.getTime() - a.createdAt.getTime())[0] ??
      null;
    const connector = getConnector(provider);
    let caps;
    try {
      caps = await connector.getCapabilities(connectorContext(ctx.db, ctx.env, conn, overrides, provider));
    } catch (e) {
      caps = {
        provider,
        state: 'ERROR' as const,
        read: false,
        write: false,
        incrementalSync: false,
        flags: {},
        blockers: [(e as Error).message],
        setupSteps: [],
      };
    }
    const cursors = conn
      ? await ctx.db.select().from(syncCursors).where(eq(syncCursors.connectionId, conn.id))
      : [];
    out.push({
      provider,
      connection: conn ? publicConn(conn, identityMap.get(conn.id) ?? null) : null,
      connections: conns
        .filter((c) => c.provider === provider && c.state !== 'NOT_CONFIGURED')
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((c) => publicConn(c, identityMap.get(c.id) ?? null)),
      state: conn && conn.state !== 'NOT_CONFIGURED' ? conn.state : caps.state,
      capabilities: caps,
      cursors: cursors.map((c) => ({
        scope: c.scope,
        lastSuccessAt: c.lastSuccessAt,
        restartRequired: c.restartRequired,
      })),
    });
  }
  return out;
}

async function setState(db: Db, conn: Conn, state: Conn['state'], lastError: string | null) {
  await db
    .update(providerConnections)
    .set({ state, lastError, updatedAt: new Date() })
    .where(eq(providerConnections.id, conn.id));
}

// -------------------------------------------------------------------- OAuth

export async function startOAuth(
  ctx: Ctx,
  provider: 'google' | 'gmail' | 'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'snapchat',
  input: {
    drafts?: boolean;
    drive?: boolean;
    send?: boolean;
    analytics?: boolean;
    loginHint?: string;
    publish?: boolean;
    comments?: boolean;
    upload?: boolean;
    videos?: boolean;
    messages?: boolean;
    reconnect?: boolean;
    scopes?: string[];
  } = {},
  overrides: Partial<ConnectorContext> = {},
) {
  if (provider === 'facebook')
    return startFacebookOAuth(ctx, {
      videos: input.videos,
      scopes: input.scopes,
      reconnect: input.reconnect,
    });
  const cctx = connectorContext(ctx.db, ctx.env, null, overrides, provider);
  // Separate Google OAuth connection: Drive grants do not alter Gmail or YouTube permissions.
  const res =
    provider === 'google'
      ? (() => {
          const client = readGoogleClientConfig(ctx.env.processEnv, 'google');
          if (!client)
            return {
              status: 'NOT_CONFIGURED' as const,
              steps: ['Configure DRIVE_GOOGLE_CLIENT_ID and DRIVE_GOOGLE_REDIRECT_URI.'],
              oauth: null,
              authorizeUrl: null,
            };
          const pkce = generatePkce();
          const state = randomState();
          const scopes = [...GOOGLE_SCOPES.identity, ...GOOGLE_SCOPES.driveFile];
          return {
            status: 'REDIRECT' as const,
            steps: [],
            authorizeUrl: buildGoogleAuthUrl({
              client,
              scopes,
              state,
              codeChallenge: pkce.challenge,
              loginHint: input.loginHint,
            }),
            oauth: { state, verifier: pkce.verifier, scopes },
          };
        })()
      : await getConnector(provider).connect(cctx, input);
  if (res.status !== 'REDIRECT' || !res.oauth)
    return { status: res.status, steps: res.steps ?? [], authorizeUrl: null };
  await ctx.db.insert(oauthStates).values({
    orgId: ctx.orgId,
    userId: ctx.userId,
    provider,
    stateHash: oauthStateDigest(ctx.env.encryptionKey, res.oauth.state),
    codeVerifierEnc: encrypt(res.oauth.verifier, ctx.env.encryptionKey),
    scopes: res.oauth.scopes,
    redirectUri:
      provider === 'tiktok' || provider === 'snapchat'
        ? (cctx.config.redirectUri ?? '')
        : provider === 'threads'
          ? ((cctx.config.threadsClient as { redirectUri?: string } | undefined)?.redirectUri ?? '')
          : (((provider === 'instagram' ? cctx.config.instagramClient : cctx.config.googleClient) as any)
              ?.redirectUri ?? ''),
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  await audit(ctx, 'integration.oauth.start', { type: 'provider', id: provider }, undefined, {
    scopes: res.oauth.scopes,
  });
  return { status: 'REDIRECT' as const, authorizeUrl: res.authorizeUrl!, steps: [] };
}

/** OAuth callback: validates single-use state (CSRF + PKCE), exchanges the code and stores tokens encrypted. */
export async function completeOAuth(
  db: Db,
  env: ServiceEnv,
  input: { state: string; code?: string; error?: string },
  overrides: Partial<ConnectorContext> = {},
) {
  // Consume exactly once, even if two callbacks arrive concurrently.
  const now = new Date();
  const [st] = await db
    .update(oauthStates)
    .set({ usedAt: now })
    .where(
      and(
        eq(oauthStates.stateHash, oauthStateDigest(env.encryptionKey, input.state)),
        isNull(oauthStates.usedAt),
        gt(oauthStates.expiresAt, now),
      ),
    )
    .returning();
  if (!st)
    throw badRequest(
      'This authorization request is invalid or has expired. Start the connection again.',
      undefined,
      'OAUTH_STATE_INVALID',
    );
  if (input.error || !input.code)
    throw badRequest(
      `Authorization was not granted${input.error ? `: ${input.error}` : ''}.`,
      undefined,
      'OAUTH_DENIED',
    );
  if (st.provider === 'instagram') return completeInstagramOAuth(db, env, st, input.code, overrides);
  if (st.provider === 'facebook') return completeFacebookOAuth(db, env, st, input.code, overrides);
  if (st.provider === 'tiktok') return completeTikTokOAuth(db, env, st, input.code, overrides);
  if (st.provider === 'snapchat') return completeSnapchatOAuth(db, env, st, input.code, overrides);
  if (st.provider === 'threads') return completeThreadsOAuth(db, env, st, input.code, overrides);
  const client = readGoogleClientConfig(env.processEnv, st.provider);
  if (!client)
    throw badRequest('Google OAuth client is not configured on the server.', undefined, 'NOT_CONFIGURED');
  const cctx = connectorContext(db, env, null, overrides, st.provider);
  const creds = await exchangeGoogleCode(
    cctx,
    client,
    input.code,
    decrypt(st.codeVerifierEnc, env.encryptionKey),
  );
  const existing = (
    await db
      .select()
      .from(providerConnections)
      .where(and(eq(providerConnections.orgId, st.orgId), eq(providerConnections.provider, st.provider)))
  ).find((c) => !creds.principal || !c.principalHint || c.principalHint === creds.principal);
  const values = {
    encryptedTokenRef: encryptJson(creds, env.encryptionKey),
    scopes: creds.scopes?.length ? creds.scopes : st.scopes,
    principalHint: creds.principal ?? existing?.principalHint ?? null,
    expiresAt: creds.expiresAt ? new Date(creds.expiresAt) : null,
    state: 'ACTIVE' as const,
    lastError: null,
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    // keep the old refresh token if Google did not return a new one
    if (!creds.refreshToken) {
      const old = loadCredentials(env, existing);
      if (old.refreshToken)
        values.encryptedTokenRef = encryptJson(
          { ...creds, refreshToken: old.refreshToken },
          env.encryptionKey,
        );
    }
    await db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await db
      .insert(providerConnections)
      .values({
        orgId: st.orgId,
        provider: st.provider,
        label: creds.principal ?? st.provider,
        config: {},
        ...values,
      })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  await audit(
    { db, orgId: st.orgId, actor: { type: 'user', id: st.userId }, userId: st.userId },
    'integration.connected',
    { type: 'provider_connection', id },
    undefined,
    { provider: st.provider, scopes: values.scopes },
  );
  return { connectionId: id, provider: st.provider, principal: creds.principal ?? null };
}

/**
 * Instagram Login callback: exchange the code, discover the account, verify permissions and store the token
 * encrypted. One connection per Instagram account (multiple accounts supported); reconnecting updates the row.
 */
async function completeInstagramOAuth(
  db: Db,
  env: ServiceEnv,
  st: typeof oauthStates.$inferSelect,
  code: string,
  overrides: Partial<ConnectorContext>,
) {
  const client = readInstagramClientConfig(env.processEnv);
  if (!client)
    throw badRequest('Instagram app is not configured on the server.', undefined, 'NOT_CONFIGURED');
  const cctx = connectorContext(db, env, null, overrides);
  const creds = await exchangeInstagramCode(cctx, client, code);
  const profile = await fetchInstagramProfile(
    { ...cctx, credentials: creds, config: { ...cctx.config, instagramClient: client } },
    client.graphVersion,
  );
  const accountId = profile.userId;
  const nowIso = new Date().toISOString();
  const existing = (
    await db
      .select()
      .from(providerConnections)
      .where(and(eq(providerConnections.orgId, st.orgId), eq(providerConnections.provider, 'instagram')))
  ).find((c) => c.principalHint === accountId);
  const values = {
    label: profile.username ? `@${profile.username}` : accountId,
    principalHint: accountId,
    encryptedTokenRef: encryptJson({ ...creds, principal: accountId }, env.encryptionKey),
    scopes: creds.scopes?.length ? creds.scopes : st.scopes,
    expiresAt: creds.expiresAt ? new Date(creds.expiresAt) : null,
    state: 'ACTIVE' as const,
    lastError: null,
    config: {
      ...((existing?.config as Record<string, unknown>) ?? {}),
      username: profile.username,
      name: profile.name,
      accountType: profile.accountType,
      profilePictureUrl: profile.profilePictureUrl,
      followersCount: profile.followersCount,
      mediaCount: profile.mediaCount,
      issuedAt: nowIso,
      lastCheckAt: nowIso,
    },
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await db
      .insert(providerConnections)
      .values({ orgId: st.orgId, provider: 'instagram', ...values })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  await audit(
    { db, orgId: st.orgId, actor: { type: 'user', id: st.userId }, userId: st.userId },
    existing ? 'integration.reconnected' : 'integration.connected',
    { type: 'provider_connection', id },
    undefined,
    { provider: 'instagram', accountId, scopes: values.scopes },
  );
  // Reuse the existing channel account when its verified provider id matches. Username-only matches wait for owner confirmation.
  await autoReconcileConnection(systemCtx({ db, env }, st.orgId), id).catch(() => null);
  return { connectionId: id, provider: 'instagram' as const, principal: accountId };
}

/** Threads Login callback. The code is exchanged on the server. Facebook Page tokens are not reused. */
async function completeThreadsOAuth(
  db: Db,
  env: ServiceEnv,
  st: typeof oauthStates.$inferSelect,
  code: string,
  overrides: Partial<ConnectorContext>,
) {
  const client = readThreadsClientConfig(env.processEnv, env.appBaseUrl);
  if (!client) throw badRequest('Threads app is not configured on the server.', undefined, 'NOT_CONFIGURED');
  const cctx = connectorContext(db, env, null, overrides, 'threads');
  const creds = await exchangeThreadsCode(cctx, client, code);
  const profile = await fetchThreadsProfile({
    ...cctx,
    credentials: creds,
    config: { ...cctx.config, threadsClient: client },
  });
  const accountId = profile.userId;
  const nowIso = new Date().toISOString();
  const existing = (
    await db
      .select()
      .from(providerConnections)
      .where(and(eq(providerConnections.orgId, st.orgId), eq(providerConnections.provider, 'threads')))
  ).find((c) => c.principalHint === accountId);
  const values = {
    label: profile.username ? `@${profile.username}` : accountId,
    principalHint: accountId,
    encryptedTokenRef: encryptJson(
      { ...creds, principal: accountId, scopes: creds.scopes?.length ? creds.scopes : st.scopes },
      env.encryptionKey,
    ),
    scopes: creds.scopes?.length ? creds.scopes : st.scopes,
    expiresAt: creds.expiresAt ? new Date(creds.expiresAt) : null,
    state: 'ACTIVE' as const,
    lastError: null,
    config: {
      ...((existing?.config as Record<string, unknown>) ?? {}),
      username: profile.username,
      name: profile.name,
      profilePictureUrl: profile.profilePictureUrl,
      biography: profile.biography,
      issuedAt: nowIso,
      lastCheckAt: nowIso,
    },
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await db
      .insert(providerConnections)
      .values({ orgId: st.orgId, provider: 'threads', ...values })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  await audit(
    { db, orgId: st.orgId, actor: { type: 'user', id: st.userId }, userId: st.userId },
    existing ? 'integration.reconnected' : 'integration.connected',
    { type: 'provider_connection', id },
    undefined,
    { provider: 'threads', accountId, scopes: values.scopes },
  );
  await autoReconcileConnection(systemCtx({ db, env }, st.orgId), id).catch(() => null);
  return { connectionId: id, provider: 'threads' as const, principal: accountId };
}

/** TikTok Login Kit callback. The authorization code is exchanged on the server. The browser never sees the token. */
async function completeTikTokOAuth(
  db: Db,
  env: ServiceEnv,
  st: typeof oauthStates.$inferSelect,
  code: string,
  overrides: Partial<ConnectorContext>,
) {
  const cctx = connectorContext(db, env, null, overrides, 'tiktok');
  if (!cctx.config.clientKey || !cctx.config.clientSecret || !cctx.config.redirectUri)
    throw badRequest('TikTok app is not configured on the server.', undefined, 'NOT_CONFIGURED');
  const creds = await tiktokConnector.exchangeCode(
    cctx,
    code,
    decrypt(st.codeVerifierEnc, env.encryptionKey),
  );
  let displayName: string | null = null;
  let avatarUrl: string | null = null;
  try {
    const profile = await tiktokConnector.profile({ ...cctx, credentials: creds });
    displayName = profile.displayName;
    avatarUrl = profile.avatarUrl;
    if (profile.openId) creds.principal = profile.openId;
  } catch {
    // The token is still stored. Test shows the profile error.
  }
  const openId = creds.principal ?? null;
  const existing = (
    await db
      .select()
      .from(providerConnections)
      .where(and(eq(providerConnections.orgId, st.orgId), eq(providerConnections.provider, 'tiktok')))
  ).find((c) => !openId || !c.principalHint || c.principalHint === openId);
  const values = {
    label: displayName ?? openId ?? 'TikTok',
    principalHint: openId,
    encryptedTokenRef: encryptJson(creds, env.encryptionKey),
    scopes: creds.scopes?.length ? creds.scopes : st.scopes,
    expiresAt: creds.expiresAt ? new Date(creds.expiresAt) : null,
    state: 'ACTIVE' as const,
    lastError: null,
    config: {
      ...((existing?.config as Record<string, unknown>) ?? {}),
      displayName,
      avatarUrl,
    },
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await db
      .insert(providerConnections)
      .values({ orgId: st.orgId, provider: 'tiktok', ...values })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  await audit(
    { db, orgId: st.orgId, actor: { type: 'user', id: st.userId }, userId: st.userId },
    existing ? 'integration.reconnected' : 'integration.connected',
    { type: 'provider_connection', id },
    undefined,
    { provider: 'tiktok', scopes: values.scopes },
  );
  await autoReconcileConnection(systemCtx({ db, env }, st.orgId), id).catch(() => null);
  return { connectionId: id, provider: 'tiktok' as const, principal: openId };
}

/** Snapchat Public Profile callback. The code is exchanged on the server. The browser never sees the token. */
async function completeSnapchatOAuth(
  db: Db,
  env: ServiceEnv,
  st: typeof oauthStates.$inferSelect,
  code: string,
  overrides: Partial<ConnectorContext>,
) {
  const cctx = connectorContext(db, env, null, overrides, 'snapchat');
  if (!cctx.config.clientId || !cctx.config.clientSecret || !cctx.config.redirectUri)
    throw badRequest('Snapchat app is not configured on the server.', undefined, 'NOT_CONFIGURED');
  const creds = await snapchatConnector.exchangeCode(cctx, code);
  const access = await snapchatConnector.inspectAccess({ ...cctx, credentials: creds });
  const profile = access.profile;
  const displayName = profile?.displayName ?? null;
  const username = profile?.username ?? null;
  const avatarUrl = profile?.avatarUrl ?? null;
  const organizationId = profile?.organizationId ?? null;
  if (profile?.id) creds.principal = profile.id;
  const profileId = creds.principal ?? null;
  const existing = (
    await db
      .select()
      .from(providerConnections)
      .where(and(eq(providerConnections.orgId, st.orgId), eq(providerConnections.provider, 'snapchat')))
  ).find((c) => !profileId || !c.principalHint || c.principalHint === profileId);
  const values = {
    label: username ? `@${username.replace(/^@/, '')}` : (displayName ?? 'Snapchat'),
    principalHint: profileId,
    encryptedTokenRef: encryptJson(creds, env.encryptionKey),
    scopes: creds.scopes?.length ? creds.scopes : st.scopes,
    expiresAt: creds.expiresAt ? new Date(creds.expiresAt) : null,
    state: (access.publicProfile ? 'ACTIVE' : 'PARTIAL_SYNC') as 'ACTIVE' | 'PARTIAL_SYNC',
    lastError: access.detail,
    config: {
      ...((existing?.config as Record<string, unknown>) ?? {}),
      displayName,
      username,
      avatarUrl,
      organizationId,
      access: {
        publicProfile: access.publicProfile,
        stories: access.stories,
        publish: false,
        analytics: false,
      },
    },
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await db
      .insert(providerConnections)
      .values({ orgId: st.orgId, provider: 'snapchat', ...values })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  await audit(
    { db, orgId: st.orgId, actor: { type: 'user', id: st.userId }, userId: st.userId },
    existing ? 'integration.reconnected' : 'integration.connected',
    { type: 'provider_connection', id },
    undefined,
    { provider: 'snapchat', scopes: values.scopes },
  );
  await autoReconcileConnection(systemCtx({ db, env }, st.orgId), id).catch(() => null);
  return { connectionId: id, provider: 'snapchat' as const, principal: profileId };
}

/**
 * Renews Instagram long-lived tokens that expire within `withinDays`. Meta only allows renewal once the token is
 * at least 24h old and not yet expired; an expired token becomes AUTH_EXPIRED and needs Reconnect.
 */
export async function renewInstagramTokens(
  db: Db,
  env: ServiceEnv,
  overrides: Partial<ConnectorContext> = {},
  withinDays = 10,
) {
  const conns = await db
    .select()
    .from(providerConnections)
    .where(eq(providerConnections.provider, 'instagram'));
  const result = { renewed: 0, expired: 0, skipped: 0, failed: 0 };
  for (const conn of conns) {
    if (!conn.encryptedTokenRef || !['ACTIVE', 'PARTIAL_SYNC', 'AUTH_EXPIRED'].includes(conn.state)) continue;
    const cfg = (conn.config ?? {}) as Record<string, any>;
    const msLeft = conn.expiresAt ? conn.expiresAt.getTime() - Date.now() : Infinity;
    if (msLeft <= 0) {
      await setState(db, conn, 'AUTH_EXPIRED', 'Instagram token expired. Reconnect the account.');
      result.expired += 1;
      continue;
    }
    const young = cfg.issuedAt && Date.now() - Date.parse(cfg.issuedAt) < 24 * 3_600_000;
    if (msLeft > withinDays * 86_400_000 || young) {
      result.skipped += 1;
      continue;
    }
    try {
      const cctx = connectorContext(db, env, conn, overrides);
      const fresh = await refreshInstagramToken(cctx);
      await db
        .update(providerConnections)
        .set({
          encryptedTokenRef: encryptJson(fresh, env.encryptionKey),
          expiresAt: fresh.expiresAt ? new Date(fresh.expiresAt) : null,
          config: { ...cfg, issuedAt: new Date().toISOString() },
          state: 'ACTIVE',
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(providerConnections.id, conn.id));
      result.renewed += 1;
    } catch (e) {
      const err = e instanceof ConnectorError ? e : new ConnectorError('SERVER', (e as Error).message);
      if (err.kind === 'AUTH_REVOKED' || err.kind === 'AUTH_EXPIRED')
        await setState(db, conn, 'AUTH_EXPIRED', err.message);
      else await setState(db, conn, conn.state, err.message);
      result.failed += 1;
    }
  }
  return result;
}

export async function disconnect(ctx: Ctx, connectionId: string, overrides: Partial<ConnectorContext> = {}) {
  const [conn] = await ctx.db
    .select()
    .from(providerConnections)
    .where(and(eq(providerConnections.id, connectionId), eq(providerConnections.orgId, ctx.orgId)));
  if (!conn) throw notFound('Connection');
  const cctx = connectorContext(ctx.db, ctx.env, conn, overrides);
  if (conn.provider === 'gmail' || conn.provider === 'youtube') await revokeGoogleToken(cctx);
  await ctx.db
    .update(providerConnections)
    .set({
      encryptedTokenRef: null,
      state: 'NOT_CONFIGURED',
      expiresAt: null,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(providerConnections.id, connectionId));
  await ctx.db.delete(syncCursors).where(eq(syncCursors.connectionId, connectionId));
  await audit(ctx, 'integration.disconnected', { type: 'provider_connection', id: connectionId }, undefined, {
    provider: conn.provider,
  });
  return { disconnected: true }; // imported records stay; only credentials and cursors are removed
}

export async function setConnectionPaused(ctx: Ctx, connectionId: string, paused: boolean) {
  const [conn] = await ctx.db
    .select()
    .from(providerConnections)
    .where(and(eq(providerConnections.id, connectionId), eq(providerConnections.orgId, ctx.orgId)));
  if (!conn) throw notFound('Connection');
  await setState(ctx.db, conn, paused ? 'PAUSED' : 'ACTIVE', conn.lastError);
  return { state: paused ? 'PAUSED' : 'ACTIVE' };
}

/** Todo (and other key-based) providers: store config + secret. The state only becomes ACTIVE after a successful health test. */
export async function saveKeyConnection(
  ctx: Ctx,
  provider: 'todo' | 'postiz' | 'meta' | 'tiktok',
  input: {
    label?: string;
    apiKey?: string;
    accessToken?: string;
    signingSecret?: string;
    config?: Record<string, unknown>;
  },
) {
  const [existing] = await ctx.db
    .select()
    .from(providerConnections)
    .where(and(eq(providerConnections.orgId, ctx.orgId), eq(providerConnections.provider, provider)));
  const prev = loadCredentials(ctx.env, existing);
  const creds: Credentials = {
    ...prev,
    ...(input.apiKey ? { apiKey: input.apiKey } : {}),
    ...(input.accessToken ? { accessToken: input.accessToken } : {}),
    ...(input.signingSecret ? { signingSecret: input.signingSecret } : {}),
  };
  const config = { ...(existing?.config ?? {}), ...(input.config ?? {}) } as Record<string, unknown>;
  delete config.signingSecret;
  if (provider === 'todo' && (input.signingSecret || config.mode === 'workspace-os' || prev.signingSecret)) {
    config.mode = 'workspace-os';
    if (typeof config.baseUrl === 'string' && config.baseUrl.trim()) {
      try {
        config.baseUrl = workspaceOrigin(config.baseUrl);
      } catch (e) {
        throw badRequest((e as Error).message);
      }
    }
  }
  const values = {
    label: input.label ?? existing?.label ?? provider,
    config,
    encryptedTokenRef: Object.keys(creds).length ? encryptJson(creds, ctx.env.encryptionKey) : null,
    state: 'NOT_CONFIGURED' as const,
    updatedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await ctx.db.update(providerConnections).set(values).where(eq(providerConnections.id, existing.id));
    id = existing.id;
  } else {
    const [c] = await ctx.db
      .insert(providerConnections)
      .values({ orgId: ctx.orgId, provider, ...values })
      .returning({ id: providerConnections.id });
    id = c!.id;
  }
  if (provider === 'todo') {
    const [ti] = await ctx.db.select().from(taskIntegrations).where(eq(taskIntegrations.orgId, ctx.orgId));
    const cfg = values.config as any;
    const row = {
      providerConnectionId: id,
      baseUrl: cfg.baseUrl ?? null,
      endpointMap: cfg.endpoints ?? {},
      fieldMap: cfg.fieldMap ?? {},
      updatedAt: new Date(),
    };
    if (ti) await ctx.db.update(taskIntegrations).set(row).where(eq(taskIntegrations.id, ti.id));
    else await ctx.db.insert(taskIntegrations).values({ orgId: ctx.orgId, ...row });
  }
  await audit(ctx, 'integration.configured', { type: 'provider_connection', id }, undefined, {
    provider,
    config: redactConfig(values.config),
  });
  return { connectionId: id };
}

export async function testConnection(
  ctx: Ctx,
  provider: Provider,
  overrides: Partial<ConnectorContext> = {},
  connectionId?: string,
) {
  const [conn] = await ctx.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.orgId, ctx.orgId),
        eq(providerConnections.provider, provider),
        connectionId ? eq(providerConnections.id, connectionId) : undefined,
      ),
    );
  if (!conn) throw notFound('Connection');
  if (provider === 'snapchat') {
    const cctx = connectorContext(ctx.db, ctx.env, conn, overrides);
    try {
      const access = await snapchatConnector.inspectAccess(cctx);
      const state = access.publicProfile ? 'ACTIVE' : 'PARTIAL_SYNC';
      await setState(ctx.db, conn, state, access.detail);
      await ctx.db
        .update(providerConnections)
        .set({
          config: {
            ...(conn.config as object),
            access: {
              publicProfile: access.publicProfile,
              stories: access.stories,
              publish: false,
              analytics: false,
            },
          },
        })
        .where(eq(providerConnections.id, conn.id));
      return {
        ok: access.publicProfile,
        state,
        detail: access.detail ?? undefined,
        checkedAt: new Date().toISOString(),
      };
    } catch (e) {
      const err = e as ConnectorError;
      const state = err.kind === 'AUTH_EXPIRED' ? 'AUTH_EXPIRED' : 'ERROR';
      await setState(ctx.db, conn, state, err.message);
      return { ok: false, state, detail: err.message, checkedAt: new Date().toISOString() };
    }
  }
  const connector = getConnector(provider);
  const h = await connector.health(connectorContext(ctx.db, ctx.env, conn, overrides));
  await setState(ctx.db, conn, h.state, h.ok ? null : (h.detail ?? 'health check failed'));
  if (provider === 'instagram' && h.ok)
    await ctx.db
      .update(providerConnections)
      .set({ config: { ...(conn.config as object), lastCheckAt: new Date().toISOString() } })
      .where(eq(providerConnections.id, conn.id));
  if (provider === 'todo' && h.ok)
    await ctx.db
      .update(taskIntegrations)
      .set({ enabled: true, lastError: null })
      .where(eq(taskIntegrations.orgId, ctx.orgId));
  return h;
}

export async function linkSocialAccountToConnection(
  ctx: Ctx,
  socialAccountId: string,
  connectionId: string | null,
) {
  if (connectionId === null) return unlinkAccount(ctx, socialAccountId);
  await confirmAccountLink(ctx, connectionId, socialAccountId); // same guards as the confirmation UI
  const [a] = await ctx.db.select().from(socialAccounts).where(eq(socialAccounts.id, socialAccountId));
  return a!;
}

// --------------------------------------------------------------------- sync

async function getCursor(db: Db, orgId: string, connectionId: string, scope: string) {
  const [c] = await db
    .select()
    .from(syncCursors)
    .where(and(eq(syncCursors.connectionId, connectionId), eq(syncCursors.scope, scope)));
  return c ?? null;
}
async function saveCursor(db: Db, orgId: string, connectionId: string, scope: string, cursor: string | null) {
  await db
    .insert(syncCursors)
    .values({ orgId, connectionId, scope, cursor, lastSuccessAt: new Date() })
    .onConflictDoUpdate({
      target: [syncCursors.connectionId, syncCursors.scope],
      set: { cursor, lastSuccessAt: new Date(), restartRequired: false, updatedAt: new Date() },
    });
}

export interface SyncSummary {
  provider: Provider;
  mode: 'full' | 'incremental';
  imported: number;
  duplicates?: number;
  created?: number;
  updated?: number;
  resynced?: boolean;
  skipped?: string;
}

/**
 * Runs one sync for a connection. Resumable (cursor saved only after items were stored), idempotent (message/post ids dedupe), and honest:
 * auth failures flip the connection to AUTH_EXPIRED and emit connector.sync.failed instead of silently doing nothing.
 */
export async function runSync(
  db: Db,
  env: ServiceEnv,
  connectionId: string,
  opts: { full?: boolean } = {},
  overrides: Partial<ConnectorContext> = {},
): Promise<SyncSummary> {
  const [conn] = await db.select().from(providerConnections).where(eq(providerConnections.id, connectionId));
  if (!conn) throw notFound('Connection');
  const provider = conn.provider as Provider;
  if (conn.state === 'PAUSED' || conn.state === 'DISABLED')
    return { provider, mode: 'incremental', imported: 0, skipped: `connection is ${conn.state}` };
  const sys = systemCtx({ db, env }, conn.orgId);
  const connector = getConnector(provider);
  const cctx = connectorContext(db, env, conn, overrides);
  try {
    if (provider === 'gmail') {
      const scope = 'gmail.history';
      const cur = opts.full ? null : ((await getCursor(db, conn.orgId, conn.id, scope))?.cursor ?? null);
      const res = cur ? await connector.syncIncremental(cctx, cur) : await connector.syncFull(cctx);
      let imported = 0;
      let duplicates = 0;
      const seen = new Map<string, boolean>();
      for (const m of res.items as NormalizedEmail[]) {
        const r = await ingestMessage(sys, {
          source: 'GMAIL',
          principal: conn.principalHint,
          providerThreadId: m.providerThreadId,
          providerMsgId: m.providerMsgId,
          direction: m.direction,
          receivedAt: m.receivedAt,
          fromEmail: m.fromEmail,
          fromName: m.fromName,
          toEmails: m.toEmails,
          subject: m.subject,
          body: m.bodyText ?? m.snippet,
          attachmentRefs: m.attachments,
          providerConnectionId: conn.id,
          externalLink: `https://mail.google.com/mail/u/${encodeURIComponent(conn.principalHint ?? '0')}/#all/${m.providerThreadId}`,
        });
        if (r.duplicate) duplicates += 1;
        else imported += 1;
        // Gmail's star lives on a message; a thread counts as starred if any message in it is. Sync only ever ADDS stars, so a
        // star you set inside Creator OS (which cannot be written back to Gmail) is never wiped by a later sync.
        const isStarred = m.labelIds.includes('STARRED');
        seen.set(r.threadId, (seen.get(r.threadId) ?? false) || isStarred);
      }
      for (const [threadId, starred] of seen)
        if (starred)
          await db
            .update(conversationThreads)
            .set({ starred })
            .where(
              and(eq(conversationThreads.id, threadId), sql`${conversationThreads.starred} <> ${starred}`),
            );
      // Stars and older/other-category invoice mail are not covered by the 90-day sync above. Never fail the sync over them.
      await syncGmailStars(sys, conn, overrides).catch(() => undefined);
      await syncGmailInvoices(sys, conn, {}, overrides).catch(() => undefined);
      // Spot invoices in what was just imported. Failure here must never fail the mail sync itself.
      await scanEmailInvoices(sys, {
        connectionId: conn.id,
        days: cur ? 14 : 365,
        limit: cur ? 500 : 3000,
      }).catch(() => undefined);
      await saveCursor(db, conn.orgId, conn.id, scope, res.nextCursor);
      await markOk(db, conn);
      return { provider, mode: cur ? 'incremental' : 'full', imported, duplicates, resynced: res.resynced };
    }

    if (
      provider === 'youtube' ||
      provider === 'meta' ||
      provider === 'instagram' ||
      provider === 'tiktok' ||
      provider === 'threads' ||
      provider === 'postiz'
    ) {
      const [acct] = await db
        .select()
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.orgId, conn.orgId),
            eq(socialAccounts.providerConnectionId, conn.id),
            sql`${socialAccounts.deletedAt} is null`,
          ),
        );
      if (!acct) {
        await setState(
          db,
          conn,
          'PARTIAL_SYNC',
          `Connected, but no social account is linked to this connection. Add the ${provider} account under Channels and link it here; nothing was imported.`,
        );
        return { provider, mode: 'full', imported: 0, skipped: 'no linked social account' };
      }
      const scope = `${provider}.posts`;
      const cur = opts.full ? null : ((await getCursor(db, conn.orgId, conn.id, scope))?.cursor ?? null);
      const res = cur ? await connector.syncIncremental(cctx, cur) : await connector.syncFull(cctx);
      const posts = (res.items as NormalizedPost[]).filter((p) => p.url && p.externalId);
      const r = await importPublications(
        sys,
        acct.id,
        provider === 'meta' || provider === 'instagram' ? 'instagram' : (provider as any),
        posts.map((p) => ({
          externalPostId: p.externalId,
          url: p.url!,
          title: p.title,
          caption: p.description,
          publishedAt: p.publishedAt,
          privacy: p.privacy,
          stats: (p.stats ?? undefined) as any,
          providerMeta: {
            thumbnailUrl: p.thumbnailUrl,
            durationMs: p.durationMs,
            ...(p.raw && typeof p.raw === 'object' ? (p.raw as Record<string, unknown>) : {}),
          },
        })),
      );
      await saveCursor(db, conn.orgId, conn.id, scope, res.nextCursor);
      await markOk(db, conn);
      return {
        provider,
        mode: cur ? 'incremental' : 'full',
        imported: posts.length,
        created: r.created,
        updated: r.updated,
      };
    }

    return { provider, mode: 'incremental', imported: 0, skipped: 'this provider has no pull sync' };
  } catch (e) {
    const err = e instanceof ConnectorError ? e : new ConnectorError('SERVER', (e as Error).message);
    const state: Conn['state'] =
      err.kind === 'AUTH_EXPIRED' || err.kind === 'AUTH_REVOKED'
        ? 'AUTH_EXPIRED'
        : err.kind === 'NOT_CONFIGURED'
          ? 'NOT_CONFIGURED'
          : err.kind === 'PERMISSION_DENIED' || err.kind === 'UNSUPPORTED'
            ? 'PARTIAL_SYNC'
            : err.retryable
              ? conn.state
              : 'ERROR';
    await setState(db, conn, state, err.message);
    if (err.kind === 'CURSOR_EXPIRED')
      await db
        .update(syncCursors)
        .set({ restartRequired: true })
        .where(eq(syncCursors.connectionId, conn.id));
    await emit(db, conn.orgId, 'connector.sync.failed', {
      provider,
      connectionId: conn.id,
      kind: err.kind,
      message: err.message,
    });
    throw err;
  }
}

async function markOk(db: Db, conn: Conn) {
  await db
    .update(providerConnections)
    .set({ lastSyncAt: new Date(), lastError: null, state: 'ACTIVE', updatedAt: new Date() })
    .where(eq(providerConnections.id, conn.id));
}

export async function listConnectionsForSync(db: Db) {
  return db
    .select({
      id: providerConnections.id,
      provider: providerConnections.provider,
      orgId: providerConnections.orgId,
    })
    .from(providerConnections)
    .where(
      sql`${providerConnections.state} in ('ACTIVE','PARTIAL_SYNC') and ${providerConnections.encryptedTokenRef} is not null and ${providerConnections.provider} in ('gmail','youtube','meta','instagram','facebook','tiktok','threads','postiz')`,
    );
}

void CONNECTORS;

export type ConnectorOverrides = Partial<ConnectorContext>;
