import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '@creatoros/db';
import {
  AGENT_EXECUTE,
  AGENT_SUBSCRIBE,
  type AgentAuth,
  assertAgentClaim,
  badRequest,
  claimAgentTask,
  conflict,
  failAgentTask,
  finishAgentTask,
  forbidden,
  getAgentTask,
  imageFingerprint,
  importBinaryMedia,
  notFound,
  progressAgentTask,
  readBacklogStyle,
  readSeoEvidence,
  telegramReferenceSheets,
  withAgentTask,
  agentTaskClaim,
  agentTaskComplete,
  agentTaskFail,
  agentTaskProgress,
  capabilityEvidence,
} from '@creatoros/services';
import type { AppDeps } from '../http';
import { operations } from './ai-gateway-operations';
import { prepareBinaryUpload } from './ai-gateway-binary';
import { isDedicatedUploadRoot } from './ai-gateway-production-policy';

const rows = <T>(result: unknown) => (result as { rows: T[] }).rows;
const digest = (value: string) => createHash('sha256').update(value).digest();
const prefix = '/ai-gateway/agy-fallback';

/**
 * Task types eligible for local `agy -p` subscription fallback.
 * RESEARCH is intentionally excluded because it requires reserved vidIQ credits.
 */
export const AGY_FALLBACK_ALLOWED_TASKS = [
  'CONTENT_STRATEGY',
  'SCRIPT_GENERATION',
  'IMAGE_GENERATION',
  'PRODUCTION_PLANNING',
  'VIDEO_REVIEW',
  'SEO_GENERATION',
  'ASSET_PLANNING',
  'IMAGE_REVIEW',
  'ANALYTICS_REVIEW',
] as const;

export type AgyFallbackConfig = {
  enabled: boolean;
  token: string;
  orgId: string;
  afterSec: number;
};

export function readAgyFallbackConfig(env: Record<string, string | undefined>): AgyFallbackConfig | null {
  const token = env.KEMOKEM_AGY_FALLBACK_TOKEN?.trim() ?? '';
  const orgId = env.KEMOKEM_AGY_FALLBACK_ORG_ID?.trim() ?? '';
  if (!/^[a-f0-9]{64}$/.test(token) || !z.uuid().safeParse(orgId).success) return null;
  const rawAfter = env.KEMOKEM_AGY_FALLBACK_AFTER_SEC?.trim();
  const parsedAfter = rawAfter && /^\d+$/.test(rawAfter) ? Number(rawAfter) : 180;
  const afterSec = Math.min(1800, Math.max(30, parsedAfter));
  return { enabled: true, token, orgId, afterSec };
}

export function verifyAgyFallbackBearer(header: unknown, expectedToken: string): boolean {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const candidate = header.slice('Bearer '.length).trim();
  if (!/^[a-f0-9]{64}$/.test(candidate)) return false;
  return timingSafeEqual(digest(candidate), digest(expectedToken));
}

const uploadImageBody = z
  .object({
    claimToken: z.string().regex(/^[a-f0-9]{64}$/),
    fileName: z.string().min(1).max(120),
    mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    base64: z
      .string()
      .min(16)
      .max(Math.ceil((15 * 1024 * 1024 * 4) / 3) + 16),
  })
  .strict();

const MAX_AGY_UPLOAD_BYTES = 15 * 1024 * 1024;
const rateLimit = { max: 60, timeWindow: '1 minute' };

export function registerAgyFallback(
  app: FastifyInstance,
  deps: AppDeps,
  envelope: (request: FastifyRequest, data: unknown) => unknown,
) {
  function requireConfig(req: FastifyRequest): AgyFallbackConfig {
    const config = readAgyFallbackConfig(deps.config.env.processEnv ?? {});
    if (!config) throw notFound('Gemini (agy) fallback API');
    if (!verifyAgyFallbackBearer(req.headers.authorization, config.token))
      throw forbidden('Valid fallback bearer token is required.');
    return config;
  }

  /**
   * Build a scoped internal AgentAuth matching the task's own hosted connection so
   * existing task validation, claim, evidence, and upload helpers run unchanged.
   */
  async function taskAuth(
    config: AgyFallbackConfig,
    requestId: string,
    req: FastifyRequest,
  ): Promise<{ auth: AgentAuth; principal: string }> {
    const [row] = rows<{
      org_id: string;
      owner_id: string;
      credential_hash: string;
      principal: string;
      hosted_scopes: string[];
    }>(
      await deps.db.execute(sql`
        select t.org_id, t.owner_id, t.credential_hash, t.principal, g.hosted_scopes
        from agent_tasks t
        join mcp_agent_subscriptions s on s.id = t.subscription_id
        join ai_gateway_connections g on g.org_id = t.org_id
        join organization_memberships m on m.org_id = g.org_id and m.user_id = g.hosted_owner
        join users u on u.id = m.user_id
        where t.id = ${requestId}
          and t.org_id = ${config.orgId}
          and s.revoked_at is null
          and g.enabled and g.mode = 'hosted'
          and g.hosted_owner = t.owner_id
          and g.hosted_hash = t.credential_hash
          and ${AGENT_SUBSCRIBE} = any(g.hosted_scopes)
          and ${AGENT_EXECUTE} = any(g.hosted_scopes)
          and m.role = 'OWNER' and m.status = 'ACTIVE' and u.status = 'ACTIVE'
      `),
    );
    if (!row) throw notFound('Eligible fallback agent task');
    const auth: AgentAuth = {
      ctx: {
        db: deps.db,
        env: deps.config.env,
        orgId: row.org_id,
        userId: row.owner_id,
        actor: { type: 'user', id: row.owner_id },
        now: deps.now ?? (() => new Date()),
        correlationId: req.correlationId,
        ip: req.ip,
      },
      hash: row.credential_hash,
      mode: 'hosted',
      scopes: row.hosted_scopes,
    };
    return { auth, principal: row.principal };
  }

  app.get(prefix + '/status', { config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const [modeRow] = rows<{ agyPrimary: boolean; agyFallback: boolean }>(
      await deps.db.execute(sql`
        select agy_primary as "agyPrimary", agy_fallback as "agyFallback"
        from ai_gateway_connections where org_id = ${config.orgId}
      `),
    );
    return envelope(req, {
      enabled: true,
      orgId: config.orgId,
      fallbackAfterSec: config.afterSec,
      agyPrimary: modeRow?.agyPrimary === true,
      agyFallback: modeRow?.agyFallback === true,
      allowedTaskTypes: AGY_FALLBACK_ALLOWED_TASKS,
    });
  });

  app.get(prefix + '/pending', { config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const query = z
      .object({
        taskId: z.uuid().optional(),
        afterSec: z.coerce.number().int().min(30).max(1800).optional(),
      })
      .strict()
      .parse(req.query ?? {});
    const afterSec = query.afterSec ?? config.afterSec;
    const [modeRow] = rows<{ agyPrimary: boolean; agyFallback: boolean }>(
      await deps.db.execute(sql`
        select agy_primary as "agyPrimary", agy_fallback as "agyFallback"
        from ai_gateway_connections where org_id = ${config.orgId}
      `),
    );
    const agyPrimary = modeRow?.agyPrimary === true;
    const agyFallback = modeRow?.agyFallback === true;
    if (!query.taskId && !agyPrimary && !agyFallback) {
      return envelope(req, {
        task: null,
        mode: 'chatgpt_only',
        agyPrimary,
        agyFallback,
        fallbackAfterSec: afterSec,
      });
    }
    const mode = agyPrimary ? 'gemini_primary' : agyFallback ? 'gemini_fallback' : 'manual';
    const allowedSql = sql.join(
      AGY_FALLBACK_ALLOWED_TASKS.map((t) => sql`${t}`),
      sql`, `,
    );
    const [task] = rows<{
      id: string;
      taskType: string;
      state: string;
      projectId: string | null;
      brandId: string;
      deadlineAt: string;
      dispatchedAt: string | null;
      deliveredAt: string | null;
      createdAt: string;
      ageSec: number;
    }>(
      await deps.db.execute(sql`
        select t.id, t.task_type as "taskType", t.state, t.project_id as "projectId",
          t.brand_id as "brandId", t.deadline_at as "deadlineAt",
          t.dispatched_at as "dispatchedAt", t.delivered_at as "deliveredAt",
          t.created_at as "createdAt",
          greatest(0, floor(extract(epoch from (now() - coalesce(t.delivered_at, t.dispatched_at, t.created_at)))))::int as "ageSec"
        from agent_tasks t
        join mcp_agent_subscriptions s on s.id = t.subscription_id
        join ai_gateway_connections g on g.org_id = t.org_id
        join organization_memberships m on m.org_id = g.org_id and m.user_id = g.hosted_owner
        join users u on u.id = m.user_id
        where t.org_id = ${config.orgId}
          and t.task_type in (${allowedSql})
          and ${
            agyPrimary
              ? sql`t.state in ('QUEUED', 'DISPATCHED', 'DELIVERED')`
              : sql`t.state in ('DISPATCHED', 'DELIVERED')`
          }
          and t.claim_hash is null
          and t.deadline_at > now() + interval '30 seconds'
          and s.revoked_at is null
          and g.enabled and g.mode = 'hosted'
          and g.hosted_owner = t.owner_id
          and g.hosted_hash = t.credential_hash
          and ${AGENT_SUBSCRIBE} = any(g.hosted_scopes)
          and ${AGENT_EXECUTE} = any(g.hosted_scopes)
          and m.role = 'OWNER' and m.status = 'ACTIVE' and u.status = 'ACTIVE'
          and (t.agent_run_id is null or exists(
            select 1 from agent_runs r where r.id = t.agent_run_id and r.state = 'ACTIVE'
          ))
          ${
            query.taskId
              ? sql`and t.id = ${query.taskId}`
              : agyPrimary
                ? sql``
                : sql`and coalesce(t.delivered_at, t.dispatched_at, t.created_at) <= now() - make_interval(secs => ${afterSec})`
          }
        order by coalesce(t.delivered_at, t.dispatched_at, t.created_at) asc, t.id asc
        limit 1
      `),
    );
    return envelope(req, { task: task ?? null, mode, agyPrimary, agyFallback, fallbackAfterSec: afterSec });
  });

  app.post(prefix + '/tasks/:id/claim', { bodyLimit: 4096, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskClaim.omit({ requestId: true }).strict().parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    // In Gemini-primary mode, tasks stay QUEUED (skipping ChatGPT webhook dispatch).
    // Promote QUEUED -> DISPATCHED atomically here before calling claimAgentTask.
    await deps.db.execute(sql`
      update agent_tasks t
      set state = 'DISPATCHED', dispatched_at = coalesce(dispatched_at, now())
      from ai_gateway_connections g
      where t.id = ${id}
        and t.org_id = ${config.orgId}
        and g.org_id = t.org_id
        and g.agy_primary = true
        and t.state = 'QUEUED'
        and t.claim_hash is null
        and t.deadline_at > now()
    `);
    const claimed = await claimAgentTask(auth, principal, id, body.claimToken);
    if (claimed.claimed) {
      await progressAgentTask(auth, principal, id, body.claimToken, 'Gemini (agy) claimed task').catch(
        () => undefined,
      );
    }
    return envelope(req, claimed);
  });

  app.post(prefix + '/tasks/:id/get', { bodyLimit: 4096, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskClaim.omit({ requestId: true }).strict().parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    return envelope(req, await getAgentTask(auth, principal, id, body.claimToken));
  });

  app.post(prefix + '/tasks/:id/progress', { bodyLimit: 8192, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskProgress.omit({ requestId: true }).strict().parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    return envelope(req, await progressAgentTask(auth, principal, id, body.claimToken, body.detail));
  });

  app.post(prefix + '/tasks/:id/reference', { bodyLimit: 4096, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskClaim
      .omit({ requestId: true })
      .extend({ fileId: z.uuid() })
      .strict()
      .parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    if (!auth.scopes.includes('references.read')) throw forbidden('Reference permission required.');
    const style = await withAgentTask(auth, principal, id, async (db, t) => {
      assertAgentClaim(t, body.claimToken);
      if (t.input.taskType !== 'PRODUCTION_PLANNING' || t.input.styleReferenceId !== body.fileId) return null;
      const row = await readBacklogStyle({ ...auth.ctx, db }, body.fileId, t.brand_id);
      await db.execute(
        sql`update agent_tasks set retrieved_image_ids=${JSON.stringify([...new Set([...t.retrieved_image_ids, body.fileId])])}::jsonb where id=${t.id}`,
      );
      return { mime: row.mime, base64: row.base64 };
    });
    if (style) return envelope(req, style);
    const initial = await withAgentTask(auth, principal, id, async (db, t) => {
      assertAgentClaim(t, body.claimToken);
      const input = t.input;
      const allowed =
        input.taskType === 'IMAGE_GENERATION' || input.taskType === 'VIDEO_REVIEW'
          ? input.referenceFileIds
          : input.taskType === 'IMAGE_REVIEW'
            ? [...input.referenceFileIds, input.fileId]
            : [];
      if (!allowed.includes(body.fileId)) throw forbidden('Reference is not assigned to this task.');
      return imageFingerprint(db, auth.ctx.orgId, body.fileId);
    });
    const op = operations['references.image']!;
    const result = await op.run(auth.ctx, { id: body.fileId }, 'read-only');
    await withAgentTask(auth, principal, id, async (db, t) => {
      assertAgentClaim(t, body.claimToken);
      if (initial !== (await imageFingerprint(db, auth.ctx.orgId, body.fileId)))
        throw conflict('Reference changed while being read.');
      const candidate = t.input.taskType === 'IMAGE_REVIEW' && t.input.fileId === body.fileId;
      await db.execute(sql`
        update agent_tasks set retrieved_image_ids=${JSON.stringify([...new Set([...t.retrieved_image_ids, body.fileId])])}::jsonb,
          reviewed_image_fingerprint=case when ${candidate} then ${initial} else reviewed_image_fingerprint end
        where id=${t.id}`);
      await capabilityEvidence(db, t.id, 'REFERENCE_IMAGES', 'VERIFIED');
    });
    return envelope(req, result);
  });

  app.post(prefix + '/tasks/:id/frames', { bodyLimit: 4096, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskClaim
      .omit({ requestId: true })
      .extend({ compact: z.boolean().optional() })
      .strict()
      .parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    if (!auth.scopes.includes('frames.read')) throw forbidden('Frame permission required.');
    const { input, seoEvidence } = await withAgentTask(auth, principal, id, async (_db, t) => {
      assertAgentClaim(t, body.claimToken);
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
        ? await readSeoEvidence(auth.ctx, id, input.fileId, seoEvidence)
        : input.taskType === 'PRODUCTION_PLANNING' && input.referenceInputId
          ? await telegramReferenceSheets(auth.ctx, input.referenceInputId, body.compact)
          : input.taskType === 'IMAGE_GENERATION' && input.videoEvidence
            ? await op.run(
                auth.ctx,
                { id: input.videoEvidence.fileId, seconds: input.videoEvidence.frameSeconds },
                'read-only',
              )
            : input.taskType === 'VIDEO_REVIEW' || (input.taskType === 'SEO_GENERATION' && input.frameSeconds)
              ? await op.run(auth.ctx, { id: input.fileId, seconds: input.frameSeconds }, 'read-only')
              : (() => {
                  throw forbidden('Frame review is not assigned.');
                })();
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw conflict('Frame evidence response unavailable.');
    await withAgentTask(auth, principal, id, async (db, t) => {
      assertAgentClaim(t, body.claimToken);
      await db.execute(sql`update agent_tasks set frames_retrieved=true where id=${t.id}`);
    });
    return envelope(req, {
      ...result,
      evidenceNote:
        'Frame second identifies the assigned slot. actualSecond, when present, is the extracted timestamp after EOF adjustment. Cite actualSecond in evidence; never claim unobserved motion. Keep assigned frameSeconds in the task result.',
    });
  });

  app.post(
    prefix + '/tasks/:id/upload-image',
    { bodyLimit: 24 * 1024 * 1024, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } },
    async (req) => {
      const config = requireConfig(req);
      const { id } = z.object({ id: z.uuid() }).parse(req.params);
      const body = uploadImageBody.parse(req.body);
      const { auth, principal } = await taskAuth(config, id, req);
      if (!auth.scopes.includes('media.upload.image')) throw forbidden('Image upload permission required.');
      const task = await withAgentTask(auth, principal, id, async (_db, t) => {
        assertAgentClaim(t, body.claimToken);
        if (t.task_type !== 'IMAGE_GENERATION' || !t.upload_request_id || !t.upload_root_id || !t.project_id)
          throw forbidden('Image upload is not assigned to this task.');
        return t;
      });
      if (!(await isDedicatedUploadRoot(auth.ctx, task.upload_root_id!)))
        throw forbidden('Dedicated upload root is offline or not configured.');
      const bytes = Buffer.from(body.base64, 'base64');
      if (!bytes.length || bytes.length > MAX_AGY_UPLOAD_BYTES)
        throw badRequest('Uploaded image must be between 1 byte and 15 MiB.');
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const uploadId = task.upload_request_id!;
      const imageInput = {
        rootId: task.upload_root_id!,
        brandId: task.brand_id,
        projectId: task.project_id!,
        fileName: body.fileName,
        mime: body.mime,
        size: bytes.length,
        sha256,
      };
      const [existing] = rows<{ status: string; result: Record<string, unknown> | null }>(
        await auth.ctx.db.execute(
          sql`select status, result from ai_gateway_requests where id = ${uploadId} and org_id = ${auth.ctx.orgId}`,
        ),
      );
      if (existing?.status === 'COMPLETED' && existing.result?.uploadState === 'COMPLETE') {
        const output = existing.result.output as { fileId?: string } | undefined;
        return envelope(req, { uploadRequestId: uploadId, fileId: output?.fileId, output });
      }
      const prepared = await prepareBinaryUpload(auth.ctx, imageInput, uploadId, 'IMAGE');
      await auth.ctx.db.execute(sql`
        insert into ai_gateway_requests(id, org_id, mode, credential_hash, operation, scope, input, status, policy_authorized, result)
        values(${uploadId}, ${auth.ctx.orgId}, 'hosted', ${auth.hash}, 'media.prepareImageUpload', 'media.upload.image',
          ${JSON.stringify(imageInput)}::jsonb, 'COMPLETED', true,
          ${JSON.stringify({ ...prepared, uploadState: 'RECEIVING' })}::jsonb)
        on conflict (id) do nothing
      `);
      try {
        const output = await importBinaryMedia(auth.ctx, imageInput, uploadId, 'IMAGE', bytes);
        await auth.ctx.db.execute(sql`
          update ai_gateway_requests
          set input = ${JSON.stringify(imageInput)}::jsonb,
              result = ${JSON.stringify({ ...prepared, uploadState: 'COMPLETE', output })}::jsonb,
              finished_at = now()
          where id = ${uploadId} and org_id = ${auth.ctx.orgId} and mode = 'hosted' and credential_hash = ${auth.hash}
        `);
        return envelope(req, { uploadRequestId: uploadId, fileId: output.fileId, output });
      } catch (error) {
        await auth.ctx.db
          .execute(
            sql`
            update ai_gateway_requests
            set result = result || ${JSON.stringify({ uploadState: 'UNCERTAIN', message: 'Fallback image upload failed; inspect library before retrying.' })}::jsonb
            where id = ${uploadId} and org_id = ${auth.ctx.orgId}
          `,
          )
          .catch(() => undefined);
        throw error;
      }
    },
  );

  app.post(prefix + '/tasks/:id/complete', { bodyLimit: 256 * 1024, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const parsed = agentTaskComplete.omit({ requestId: true }).strict().safeParse(req.body);
    if (!parsed.success)
      throw badRequest(
        'Result submission has invalid fields.',
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        'VALIDATION_ERROR',
      );
    const { auth, principal } = await taskAuth(config, id, req);
    return envelope(
      req,
      await finishAgentTask(auth, principal, id, parsed.data.claimToken, parsed.data.result),
    );
  });

  app.post(prefix + '/tasks/:id/fail', { bodyLimit: 16 * 1024, config: { rateLimit } }, async (req) => {
    const config = requireConfig(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = agentTaskFail.omit({ requestId: true }).strict().parse(req.body);
    const { auth, principal } = await taskAuth(config, id, req);
    return envelope(
      req,
      await failAgentTask(auth, principal, id, body.claimToken, body.code, body.detail, body.previewFileId),
    );
  });
}
