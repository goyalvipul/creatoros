import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from '@creatoros/db';
import {
  creatorIdentityDirectory,
  AGENT_EVENT,
  AGENT_SUBSCRIBE,
  AGENT_EXECUTE,
  AGENT_SCHEMA_VERSION,
  agentTaskTypes,
  agentTaskInput,
  agentTaskClaim,
  agentTaskProgress,
  agentTaskComplete,
  agentTaskFail,
  checkAgentConnection,
  createAgentTask,
  claimAgentTask,
  getAgentTask,
  progressAgentTask,
  finishAgentTask,
  failAgentTask,
  withAgentTask,
  assertAgentClaim,
  imageFingerprint,
  readBacklogStyle,
  capabilityEvidence,
  telegramReferenceSheets,
  readSeoEvidence,
  type AgentAuth,
  badRequest,
  conflict,
  forbidden,
  notFound,
  encrypt,
  decrypt,
  verifyMcpCallback,
  callbackUrl,
  webhookKey,
} from '@creatoros/services';
import { z } from 'zod';
import { makeRouter, type AppDeps } from '../http';
import { operations } from './ai-gateway-operations';
import { binaryUploadSchema } from './ai-gateway-binary';
import { isDedicatedUploadRoot } from './ai-gateway-production-policy';

const rows = <T>(result: unknown) => (result as { rows: T[] }).rows;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const principal = z.string().trim().min(1).max(256);
const subId = z.string().regex(/^[a-f0-9]{64}$/);
const subscription = z.object({ principal, url: z.string().max(2048), secret: z.string().max(120) }).strict();
const bound = agentTaskClaim.extend({ principal });
const prefix = '/ai-gateway/agent-events/';
const admin = '/integrations/ai-gateway/agent-tasks';
type Authorize = (request: FastifyRequest, action: string, scopes: readonly string[]) => Promise<AgentAuth>;
export type AgentInvoke = (
  auth: AgentAuth,
  body: { operation: string; input: unknown; requestId?: string },
  binding?: { taskId: string; claimToken: string },
) => Promise<unknown>;

export function registerAgentEvents(
  app: FastifyInstance,
  deps: AppDeps,
  authorize: Authorize,
  envelope: (request: FastifyRequest, data: unknown) => unknown,
  invoke: AgentInvoke,
) {
  const route = makeRouter(app, deps);
  const auth = (req: FastifyRequest, action: string) =>
    authorize(req, 'agent.' + action, [AGENT_SUBSCRIBE, AGENT_EXECUTE]);
  function validatedUrl(raw: string) {
    try {
      return callbackUrl(raw).href;
    } catch {
      throw badRequest('Invalid callback URL.');
    }
  }
  app.post(
    prefix + 'subscribe',
    { bodyLimit: 8192, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const a = await auth(req, 'subscribe');
      const input = subscription.parse(req.body);
      const url = validatedUrl(input.url);
      try {
        webhookKey(input.secret);
      } catch {
        throw badRequest('Invalid callback signing key.');
      }
      const { ctx, hash } = a;
      const id = digest(JSON.stringify([ctx.orgId, ctx.userId, hash, input.principal, AGENT_EVENT, url]));
      const [existing] = rows<{ secret_enc: string }>(
        await ctx.db.execute(sql`
      select secret_enc from mcp_agent_subscriptions where id=${id} and revoked_at is null
      and expires_at>now() and verified_at>now()-interval '24 hours'
    `),
      );
      const key = ctx.env.encryptionKey;
      const cached = existing && decrypt(existing.secret_enc, key) === input.secret;
      if (!cached) {
        try {
          await verifyMcpCallback(url, id, input.secret);
        } catch {
          throw badRequest('Callback verification failed.', undefined, 'MCP_CALLBACK_UNVERIFIED');
        }
      }
      const [saved] = await ctx.db.transaction(async (tx) => {
        await checkAgentConnection(tx, a);
        const [other] = rows<{ id: string }>(
          await tx.execute(sql`
            select id from mcp_agent_subscriptions
            where org_id=${ctx.orgId} and owner_id=${ctx.userId} and credential_hash=${hash}
              and id<>${id} and revoked_at is null and expires_at>now()
              and callback_enc is not null and secret_enc is not null
            limit 1
          `),
        );
        if (other) throw conflict('An active production subscription already exists for this workspace.');
        if (cached)
          return rows<{ expires_at: Date }>(
            await tx.execute(sql`
        update mcp_agent_subscriptions set expires_at=now()+interval '1 hour' where id=${id} and revoked_at is null
        and secret_enc=${existing.secret_enc} returning expires_at
      `),
          );
        return rows<{ expires_at: Date }>(
          await tx.execute(sql`
        insert into mcp_agent_subscriptions(id,org_id,owner_id,credential_hash,principal,callback_hash,callback_enc,secret_enc,verified_at,expires_at)
        values(${id},${ctx.orgId},${ctx.userId},${hash},${input.principal},${digest(url)},${encrypt(url, key)},${encrypt(input.secret, key)},now(),now()+interval '1 hour')
        on conflict(id) do update set callback_enc=excluded.callback_enc,secret_enc=excluded.secret_enc,
          verified_at=excluded.verified_at,expires_at=excluded.expires_at,revoked_at=null returning expires_at
      `),
        );
      });
      if (!saved) throw conflict('Subscription changed during refresh.');
      return envelope(req, {
        id,
        refreshBefore: new Date(saved.expires_at).toISOString(),
        cursor: null,
        truncated: false,
      });
    },
  );
  app.post(prefix + 'unsubscribe', { bodyLimit: 8192 }, async (req) => {
    const a = await auth(req, 'unsubscribe');
    const input = subscription.omit({ secret: true }).parse(req.body);
    await a.ctx.db.transaction(async (tx) => {
      await checkAgentConnection(tx, a);
      await tx.execute(sql`update mcp_agent_subscriptions set revoked_at=now(),callback_enc=null,secret_enc=null
        where org_id=${a.ctx.orgId} and owner_id=${a.ctx.userId} and credential_hash=${a.hash}
        and principal=${input.principal} and callback_hash=${digest(validatedUrl(input.url))} and revoked_at is null`);
      await tx.execute(sql`delete from agent_capability_evidence e using mcp_agent_subscriptions s
        where s.id=e.subscription_id and s.org_id=${a.ctx.orgId} and s.owner_id=${a.ctx.userId}
        and s.credential_hash=${a.hash} and s.revoked_at is not null`);
      await tx.execute(sql`update agent_tasks t set state='BLOCKED',terminal_at=now(),error_code='subscription_revoked',lease_until=null
        from mcp_agent_subscriptions s where s.id=t.subscription_id and s.org_id=${a.ctx.orgId}
        and s.owner_id=${a.ctx.userId} and s.credential_hash=${a.hash} and s.revoked_at is not null
        and t.state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING')`);
    });
    return envelope(req, {});
  });
  const options = { bodyLimit: 256 * 1024, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  app.post(prefix + 'capabilities', options, async (req) => {
    const a = await auth(req, 'capabilities');
    const p = z.object({ principal }).strict().parse(req.body);
    const evidence = rows<{ subscriptionId: string; capability: string; status: string; observedAt: string }>(
      await a.ctx.db.execute(sql`
      select s.id as "subscriptionId",e.capability,e.status,e.observed_at as "observedAt" from agent_capability_evidence e
      join mcp_agent_subscriptions s on s.id=e.subscription_id where s.org_id=${a.ctx.orgId}
      and s.owner_id=${a.ctx.userId} and s.credential_hash=${a.hash} and s.principal=${p.principal}
      and s.revoked_at is null and s.expires_at>now() and e.observed_at>=now()-interval '7 days'
      order by e.capability`),
    );
    return envelope(req, {
      schemaVersion: AGENT_SCHEMA_VERSION,
      supportedSchemaVersions: [1, 2, 3, 4, 5],
      taskTypes: agentTaskTypes,
      imageTransferConfigured:
        a.scopes.includes('media.upload.image') &&
        a.scopes.includes('references.read') &&
        (await isDedicatedUploadRoot(a.ctx, a.ctx.env.processEnv?.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID)),
      hostCapabilitiesVerified: [...new Set(evidence.map((e) => e.subscriptionId))].some((id) =>
        [...agentTaskTypes, 'REFERENCE_IMAGES'].every((cap) =>
          evidence.some((e) => e.subscriptionId === id && e.capability === cap && e.status === 'VERIFIED'),
        ),
      ),
      capabilityEvidence: evidence,
      publishingAllowed: false,
    });
  });
  app.post(prefix + 'claim', options, async (req) => {
    const a = await auth(req, 'claim');
    const p = bound.strict().parse(req.body);
    return envelope(req, await claimAgentTask(a, p.principal, p.requestId, p.claimToken));
  });
  app.post(prefix + 'get', options, async (req) => {
    const a = await auth(req, 'get');
    const p = bound.strict().parse(req.body);
    return envelope(req, await getAgentTask(a, p.principal, p.requestId, p.claimToken));
  });
  app.post(prefix + 'progress', options, async (req) => {
    const a = await auth(req, 'progress');
    const p = agentTaskProgress.extend({ principal }).strict().parse(req.body);
    return envelope(req, await progressAgentTask(a, p.principal, p.requestId, p.claimToken, p.detail));
  });
  app.post(prefix + 'heartbeat', options, async (req) => {
    const a = await auth(req, 'heartbeat');
    const p = bound.strict().parse(req.body);
    return envelope(req, await progressAgentTask(a, p.principal, p.requestId, p.claimToken));
  });
  app.post(prefix + 'complete', options, async (req) => {
    const a = await auth(req, 'complete');
    const parsed = agentTaskComplete.extend({ principal }).strict().safeParse(req.body);
    if (!parsed.success)
      throw badRequest(
        'Result submission has invalid fields.',
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        'VALIDATION_ERROR',
      );
    const p = parsed.data;
    return envelope(req, await finishAgentTask(a, p.principal, p.requestId, p.claimToken, p.result));
  });
  app.post(prefix + 'fail', options, async (req) => {
    const a = await auth(req, 'fail');
    const p = agentTaskFail.extend({ principal }).strict().parse(req.body);
    return envelope(
      req,
      await failAgentTask(a, p.principal, p.requestId, p.claimToken, p.code, p.detail, p.previewFileId),
    );
  });
  app.post(prefix + 'status', options, async (req) => {
    const a = await auth(req, 'status');
    const p = z.object({ principal, requestId: z.uuid() }).strict().parse(req.body);
    const result = await withAgentTask(a, p.principal, p.requestId, async (_db, t) => ({
      requestId: t.id,
      state: t.state,
      result: t.result,
    }));
    return envelope(req, result);
  });
  app.post(prefix + 'reference', options, async (req) => {
    const a = await auth(req, 'reference');
    const p = bound.extend({ fileId: z.uuid() }).strict().parse(req.body);
    if (!a.scopes.includes('references.read')) throw forbidden('Reference permission required.');
    const style = await withAgentTask(a, p.principal, p.requestId, async (db, t) => {
      assertAgentClaim(t, p.claimToken);
      if (t.input.taskType !== 'PRODUCTION_PLANNING' || t.input.styleReferenceId !== p.fileId) return null;
      const row = await readBacklogStyle({ ...a.ctx, db }, p.fileId, t.brand_id);
      await db.execute(
        sql`update agent_tasks set retrieved_image_ids=${JSON.stringify([...new Set([...t.retrieved_image_ids, p.fileId])])}::jsonb where id=${t.id}`,
      );
      return { mime: row.mime, base64: row.base64 };
    });
    if (style) return envelope(req, style);
    const initial = await withAgentTask(a, p.principal, p.requestId, async (db, t) => {
      assertAgentClaim(t, p.claimToken);
      const input = t.input;
      const allowed =
        input.taskType === 'IMAGE_GENERATION' || input.taskType === 'VIDEO_REVIEW'
          ? input.referenceFileIds
          : input.taskType === 'IMAGE_REVIEW'
            ? [...input.referenceFileIds, input.fileId]
            : [];
      if (!allowed.includes(p.fileId)) throw forbidden('Reference is not assigned to this task.');
      return imageFingerprint(db, a.ctx.orgId, p.fileId);
    });
    const op = operations['references.image']!;
    const result = await op.run(a.ctx, { id: p.fileId }, 'read-only');
    await withAgentTask(a, p.principal, p.requestId, async (db, t) => {
      assertAgentClaim(t, p.claimToken);
      if (initial !== (await imageFingerprint(db, a.ctx.orgId, p.fileId)))
        throw conflict('Reference changed while being read.');
      const candidate = t.input.taskType === 'IMAGE_REVIEW' && t.input.fileId === p.fileId;
      await db.execute(sql`
        update agent_tasks set retrieved_image_ids=${JSON.stringify([...new Set([...t.retrieved_image_ids, p.fileId])])}::jsonb,
          reviewed_image_fingerprint=case when ${candidate} then ${initial} else reviewed_image_fingerprint end
        where id=${t.id}`);
      await capabilityEvidence(db, t.id, 'REFERENCE_IMAGES', 'VERIFIED');
    });
    return envelope(req, result);
  });
  app.post(prefix + 'frames', options, async (req) => {
    const a = await auth(req, 'frames');
    const p = bound.extend({ compact: z.boolean().optional() }).strict().parse(req.body);
    if (!a.scopes.includes('frames.read')) throw forbidden('Frame permission required.');
    const { input, seoEvidence } = await withAgentTask(a, p.principal, p.requestId, async (_db, t) => {
      assertAgentClaim(t, p.claimToken);
      if (t.input.taskType === 'PRODUCTION_PLANNING' && t.input.referenceInputId)
        return { input: t.input, seoEvidence: null };
      if (
        t.input.taskType !== 'VIDEO_REVIEW' &&
        !(t.input.taskType === 'SEO_GENERATION' && t.input.frameSeconds?.length) &&
        !(t.input.taskType === 'IMAGE_GENERATION' && t.input.videoEvidence)
      )
        throw forbidden('Frame review is not assigned.');
      return { input: t.input, seoEvidence: t.creator_context.seoEvidence };
    });
    const op = operations['media.keyframes'];
    if (!op) throw notFound('Frame extraction capability');
    const result =
      input.taskType === 'SEO_GENERATION' && input.preparedEvidence
        ? await readSeoEvidence(a.ctx, p.requestId, input.fileId, seoEvidence)
        : input.taskType === 'PRODUCTION_PLANNING' && input.referenceInputId
          ? await telegramReferenceSheets(a.ctx, input.referenceInputId, p.compact)
          : input.taskType === 'IMAGE_GENERATION' && input.videoEvidence
            ? await op.run(
                a.ctx,
                { id: input.videoEvidence.fileId, seconds: input.videoEvidence.frameSeconds },
                'read-only',
              )
            : input.taskType === 'VIDEO_REVIEW' || (input.taskType === 'SEO_GENERATION' && input.frameSeconds)
              ? await op.run(a.ctx, { id: input.fileId, seconds: input.frameSeconds }, 'read-only')
              : (() => {
                  throw forbidden('Frame review is not assigned.');
                })();
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw conflict('Frame evidence response unavailable.');
    await withAgentTask(a, p.principal, p.requestId, async (db, t) => {
      assertAgentClaim(t, p.claimToken);
      await db.execute(sql`update agent_tasks set frames_retrieved=true where id=${t.id}`);
    });
    return envelope(req, {
      ...result,
      evidenceNote:
        'Frame second identifies the assigned slot. actualSecond, when present, is the extracted timestamp after EOF adjustment. Cite actualSecond in evidence; never claim unobserved motion. Keep assigned frameSeconds in the task result.',
    });
  });
  // Native binary media remains on the existing importer. Only the task's reserved ID,
  // project, creator and dedicated root may be used here. No arbitrary tool invocation.
  app.post(prefix + 'prepare-image', options, async (req) => {
    const a = await auth(req, 'prepare-image');
    const p = bound.extend({ image: binaryUploadSchema }).strict().parse(req.body);
    const task = await withAgentTask(a, p.principal, p.requestId, async (_db, t) => {
      assertAgentClaim(t, p.claimToken);
      if (
        t.task_type !== 'IMAGE_GENERATION' ||
        !t.upload_request_id ||
        p.image.brandId !== t.brand_id ||
        p.image.projectId !== t.project_id ||
        p.image.rootId !== t.upload_root_id
      )
        throw forbidden('Image target is not assigned to this task.');
      return t;
    });
    if (!(await isDedicatedUploadRoot(a.ctx, p.image.rootId)))
      throw forbidden('Use the dedicated image root.');
    return envelope(
      req,
      await invoke(
        a,
        { operation: 'media.prepareImageUpload', input: p.image, requestId: task.upload_request_id! },
        { taskId: task.id, claimToken: p.claimToken },
      ),
    );
  });
  route(
    { method: 'GET', url: admin, tag: 'AI Gateway', summary: 'Agent task history', role: 'OWNER' },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return {
        subscriptions: rows(
          await ctx.db.execute(sql`
        select s.id,s.verified_at as "verifiedAt",s.expires_at as "expiresAt",s.revoked_at as "revokedAt"
        from mcp_agent_subscriptions s where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} order by s.expires_at desc limit 30`),
        ),
        tasks: rows(
          await ctx.db.execute(sql`
        select id,task_type as "taskType",state,brand_id as "brandId",project_id as "projectId",created_at as "createdAt",
          dispatched_at as "dispatchedAt",delivered_at as "deliveredAt",claimed_at as "claimedAt",
          completed_at as "completedAt",terminal_at as "terminalAt",attempts,progress,error_code as "errorCode",result
        from agent_tasks where org_id=${ctx.orgId} and owner_id=${ctx.userId} order by created_at desc limit 50`),
        ),
        brands: await creatorIdentityDirectory(ctx),
        projects: rows(
          await ctx.db.execute(sql`
        select id,title,brand_id as "brandId" from creative_projects where org_id=${ctx.orgId}
        and deleted_at is null and stage in ('DRAFT','IN_PROGRESS') order by created_at desc limit 100`),
        ),
      };
    },
  );
  route(
    {
      method: 'POST',
      url: admin,
      tag: 'AI Gateway',
      summary: 'Queue one owner-authorized agent task',
      role: 'OWNER',
      body: z.object({ subscriptionId: subId, requestId: z.uuid(), input: agentTaskInput }).strict(),
      rateLimit: { max: 10, timeWindow: '1 minute' },
    },
    async ({ ctx, body }) => {
      if (
        body.input.taskType === 'IMAGE_GENERATION' &&
        !(await isDedicatedUploadRoot(ctx, ctx.env.processEnv?.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID))
      )
        throw badRequest('Dedicated image root is offline or not configured.');
      return createAgentTask(ctx, body.subscriptionId, body.requestId, body.input);
    },
  );
  route(
    {
      method: 'POST',
      url: admin + '/:id/cancel',
      tag: 'AI Gateway',
      summary: 'Cancel a nonterminal agent task',
      role: 'OWNER',
      params: z.object({ id: z.uuid() }),
    },
    async ({ ctx, params }) => {
      const [saved] = rows(
        await ctx.db.execute(sql`
      update agent_tasks set state='CANCELLED',terminal_at=now(),error_code='owner_cancelled',lease_until=null
      where id=${params.id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}
        and state in ('QUEUED','DISPATCHED','DELIVERED','CLAIMED','RUNNING') returning id,state`),
      );
      if (!saved) throw notFound('Active task');
      return saved;
    },
  );
}
