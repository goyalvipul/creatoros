import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Readable } from 'node:stream';
import { attachmentHeaders } from '../attachment';
import { sendUgcVideo } from '../ugc-export-media';
import { z } from 'zod';
import { sql, type Executor } from '@creatoros/db';
import {
  audit,
  notify,
  DIAGNOSTIC_RESULT,
  DIAGNOSTIC_SUBSCRIBE,
  AGENT_SUBSCRIBE,
  AGENT_EXECUTE,
  AppError,
  MAX_SOCIAL_COVER_JSON_BYTES,
  forbidden,
  unauthorized,
  notFound,
  conflict,
  badRequest,
  type Ctx,
  openAgentFile,
  openQwenAudio,
  openLtxVideo,
  openUgcExport,
  openAnimationExport,
  openFaceVideo,
  resourceHeadroom,
} from '@creatoros/services';
import { makeRouter, type AppDeps } from '../http';
import { operations, permissionGroups, scopes, validateForm } from './ai-gateway-operations';
import { decodeMedia, MAX_GATEWAY_MEDIA_JSON_BYTES, MAX_GATEWAY_INVOKE_BODY_BYTES } from './ai-gateway-media';
import { h3Form } from './ai-gateway-forms';
import { registerGatewayEvents } from './ai-gateway-events';
import { registerAgentStudio } from './agent-studio';
import { registerTelegramWorkflows } from './telegram-workflows';
import { registerBinaryUploadRoutes } from './ai-gateway-binary';
import {
  productionPolicySchema,
  productionOperations,
  authorizeProduction,
  validatePolicy,
  creativeOperations,
  generationOperations,
  canExecuteCreative,
  authorizeCreative,
  authorizeDedicatedImageUpload,
  authorizeInteractiveUgcAssetSave,
  isDedicatedImageOperation,
} from './ai-gateway-production-policy';

const mode = z.enum(['local', 'hosted']);
const scope = z.string().refine((s) => (scopes as readonly string[]).includes(s), 'Unknown permission');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
type Mode = z.infer<typeof mode>;
type State = {
  enabled: boolean;
  mode: Mode;
  scopes: string[];
  local_scopes: string[];
  hosted_scopes: string[];
  local_configured: boolean;
  hosted_configured: boolean;
  local_seen: string | null;
  hosted_seen: string | null;
  production_policy: unknown;
};
type GatewayAuth = {
  ctx: Ctx;
  mode: Mode;
  hash: string;
  scopes: string[];
  exclusive?: boolean;
  readOnly?: boolean;
  parallelControl?: boolean;
};
type RequestRow = {
  id: string;
  mode: Mode;
  operation: string;
  scope: string;
  input: unknown;
  status: string;
  result: unknown;
  created_at: string;
  expires_at: string;
  finished_at: string | null;
};
function reqFailure(error: unknown, operation?: string): never {
  if (
    operation === 'generation.h3' &&
    error instanceof AppError &&
    /^(Choose a resolution from the list\.|Choose the PC first\.|Choose 0\.5, 1, or 1\.5 megapixels\.|Add a segment\.|Add a picture on segment \d+\.|Write the prompt for segment \d+\.|Choose available library media of the requested type\.|Use library media IDs\.)$/.test(
      error.message,
    )
  )
    throw badRequest(error.message, undefined, 'H3_INPUT_INVALID');
  if (error instanceof z.ZodError) throw badRequest('Approved operation has invalid input.');
  throw badRequest('Operation failed. Review the corresponding Kemokem page before retrying.');
}
const defaults = ['projects.read', 'media.read'];
async function state(ctx: { orgId: string; db: Executor }) {
  const [r] = rows<State>(
    await ctx.db.execute(
      sql`select enabled,mode,case when mode='local' then local_scopes else hosted_scopes end as scopes,local_scopes,hosted_scopes,local_hash is not null as local_configured,hosted_hash is not null as hosted_configured,local_seen,hosted_seen,production_policy from ai_gateway_connections where org_id=${ctx.orgId}`,
    ),
  );
  return {
    ...(r ?? {
      enabled: false,
      mode: 'hosted',
      scopes: defaults,
      local_scopes: defaults,
      hosted_scopes: defaults,
      local_configured: false,
      hosted_configured: false,
      local_seen: null,
      hosted_seen: null,
      production_policy: null,
    }),
    permissionGroups,
  };
}
function lookup(name: string) {
  if (!Object.hasOwn(operations, name)) throw notFound('Gateway operation');
  return operations[name]!;
}
const invokeBody = z
  .object({ operation: z.string().max(80), input: z.unknown().default({}), requestId: z.uuid().optional() })
  .strict();

export function aiGatewayRoutes(app: FastifyInstance, deps: AppDeps) {
  const route = makeRouter(app, deps);
  route(
    {
      method: 'GET',
      url: '/integrations/ai-gateway',
      tag: 'AI Gateway',
      summary: 'Gateway settings',
      role: 'OWNER',
    },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return state(ctx);
    },
  );
  route(
    {
      method: 'POST',
      url: '/integrations/ai-gateway/settings',
      tag: 'AI Gateway',
      summary: 'Update gateway settings',
      role: 'OWNER',
      body: z
        .object({
          enabled: z.boolean(),
          mode,
          scopes: z.array(scope).max(scopes.length).optional(),
          localScopes: z.array(scope).max(scopes.length).optional(),
          hostedScopes: z.array(scope).max(scopes.length).optional(),
        })
        .strict(),
    },
    async ({ ctx, body }) => {
      await ctx.db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into ai_gateway_connections(org_id) values(${ctx.orgId}) on conflict do nothing`,
        );
        await tx.execute(sql`select org_id from ai_gateway_connections where org_id=${ctx.orgId} for update`);
        const current = await state({ ...ctx, db: tx });
        const local =
          body.localScopes ?? (body.mode === 'local' ? body.scopes : undefined) ?? current.local_scopes;
        const hosted =
          body.hostedScopes ?? (body.mode === 'hosted' ? body.scopes : undefined) ?? current.hosted_scopes;
        await tx.execute(
          sql`update ai_gateway_connections set enabled=${body.enabled},mode=${body.mode},agent_parallel_reads=false,agent_parallel_control=false,local_scopes=ARRAY[${sql.join(
            [...new Set(local)].map((s) => sql`${s}`),
            sql`,`,
          )}]::text[],hosted_scopes=ARRAY[${sql.join(
            [...new Set(hosted)].map((s) => sql`${s}`),
            sql`,`,
          )}]::text[] where org_id=${ctx.orgId}`,
        );
        await tx.execute(sql`
          update ai_gateway_requests set status='REJECTED',finished_at=now()
          where org_id=${ctx.orgId} and mode='local' and status='PENDING'
            and ${body.mode}='hosted'
        `);
        if (
          !body.enabled ||
          body.mode !== 'hosted' ||
          !hosted.includes(DIAGNOSTIC_SUBSCRIBE) ||
          !hosted.includes(DIAGNOSTIC_RESULT)
        ) {
          await tx.execute(
            sql`update mcp_diagnostic_subscriptions set revoked_at=now(), callback_enc=null, secret_enc=null where org_id=${ctx.orgId} and revoked_at is null`,
          );
        }
        if (
          !body.enabled ||
          body.mode !== 'hosted' ||
          !hosted.includes(AGENT_SUBSCRIBE) ||
          !hosted.includes(AGENT_EXECUTE)
        ) {
          await tx.execute(
            sql`update mcp_agent_subscriptions set revoked_at=now(),callback_enc=null,secret_enc=null where org_id=${ctx.orgId} and revoked_at is null`,
          );
        }
        await audit(
          { ...ctx, db: tx },
          'ai_gateway.settings',
          { type: 'organization', id: ctx.orgId },
          undefined,
          { enabled: body.enabled, mode: body.mode, localScopes: local, hostedScopes: hosted },
        );
      });
      return state(ctx);
    },
  );
  route(
    {
      method: 'GET',
      url: '/integrations/ai-gateway/production-options',
      tag: 'AI Gateway',
      summary: 'Trusted production choices',
      role: 'OWNER',
    },
    async ({ ctx }) => ({
      brands: rows(
        await ctx.db.execute(
          sql`select id,name from brands where org_id=${ctx.orgId} and active and deleted_at is null order by name`,
        ),
      ),
      roots: rows(
        await ctx.db.execute(
          sql`select id,display_path as name from storage_roots where org_id=${ctx.orgId} and state='ACTIVE' and retired_at is null order by display_path`,
        ),
      ),
      workers: rows(
        await ctx.db.execute(
          sql`select id,label as name from gpu_workers where org_id=${ctx.orgId} and enabled order by label`,
        ),
      ),
    }),
  );
  route(
    {
      method: 'POST',
      url: '/integrations/ai-gateway/production-policy',
      tag: 'AI Gateway',
      summary: 'Set or disable hosted trusted production',
      role: 'OWNER',
      body: z.object({ policy: productionPolicySchema.nullable() }).strict(),
    },
    async ({ ctx, body }) => {
      await ctx.db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into ai_gateway_connections(org_id) values(${ctx.orgId}) on conflict do nothing`,
        );
        await tx.execute(sql`select org_id from ai_gateway_connections where org_id=${ctx.orgId} for update`);
        if (body.policy) await validatePolicy({ ...ctx, db: tx }, body.policy);
        await tx.execute(
          sql`update ai_gateway_connections set production_policy=${JSON.stringify(body.policy)}::jsonb where org_id=${ctx.orgId}`,
        );
        await audit(
          { ...ctx, db: tx },
          'ai_gateway.production_policy',
          { type: 'organization', id: ctx.orgId },
          undefined,
          { policy: body.policy },
        );
      });
      return state(ctx);
    },
  );
  route(
    {
      method: 'POST',
      url: '/integrations/ai-gateway/credential',
      tag: 'AI Gateway',
      summary: 'Rotate or revoke credential',
      role: 'OWNER',
      body: z.object({ mode, action: z.enum(['rotate', 'revoke']) }).strict(),
    },
    async ({ ctx, body, req, reply }) => {
      if (req.headers['idempotency-key'])
        throw forbidden('Credential operations do not accept idempotency keys.');
      reply.header('cache-control', 'no-store');
      const token =
        body.action === 'rotate' ? 'kk_' + body.mode + '_' + randomBytes(32).toString('hex') : null;
      const hash = token ? digest(token) : null;
      await ctx.db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into ai_gateway_connections(org_id) values(${ctx.orgId}) on conflict do nothing`,
        );
        if (body.mode === 'local')
          await tx.execute(
            sql`update ai_gateway_connections set agent_parallel_reads=false,agent_parallel_control=false,local_hash=${hash},local_owner=${token ? ctx.userId : null},local_seen=null where org_id=${ctx.orgId}`,
          );
        else
          await tx.execute(
            sql`update ai_gateway_connections set agent_parallel_reads=false,agent_parallel_control=false,hosted_hash=${hash},hosted_owner=${token ? ctx.userId : null},hosted_seen=null,production_policy=null where org_id=${ctx.orgId}`,
          );
        if (body.mode === 'hosted') {
          await tx.execute(
            sql`update mcp_agent_subscriptions set revoked_at=now(),callback_enc=null,secret_enc=null where org_id=${ctx.orgId} and revoked_at is null`,
          );
          await tx.execute(
            sql`update mcp_diagnostic_subscriptions set revoked_at=now(), callback_enc=null, secret_enc=null where org_id=${ctx.orgId} and revoked_at is null`,
          );
        }
        await tx.execute(
          sql`update ai_gateway_requests set status='REJECTED',finished_at=now() where org_id=${ctx.orgId} and mode=${body.mode} and status='PENDING'`,
        );
        await audit(
          { ...ctx, db: tx },
          'ai_gateway.' + body.action,
          { type: 'organization', id: ctx.orgId },
          undefined,
          { mode: body.mode },
        );
      });
      return { token, settings: await state(ctx) };
    },
  );
  async function authenticate(req: FastifyRequest, required?: string): Promise<GatewayAuth> {
    const match = /^Bearer (kk_(local|hosted)_[a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    if (!match) throw unauthorized();
    const hash = digest(match[1]!);
    const selected = mode.parse(match[2]);
    const local = selected === 'local';
    const [r] = rows<{
      org_id: string;
      user_id: string;
      scopes: string[];
      agent_exclusive: boolean;
      parallel_read: boolean;
      parallel_control: boolean;
    }>(
      await deps.db.execute(
        sql`select g.org_id,m.user_id,g.agent_exclusive,(${local} and g.mode='hosted' and not g.agent_parallel_control) as parallel_read,(${local} and g.mode='hosted' and g.agent_parallel_control) as parallel_control,case when ${local} then g.local_scopes else g.hosted_scopes end as scopes from ai_gateway_connections g join organization_memberships m on m.org_id=g.org_id and m.user_id=case when ${local} then g.local_owner else g.hosted_owner end join users u on u.id=m.user_id where g.enabled and (g.mode=${selected} or (${local} and g.mode='hosted' and (g.agent_parallel_reads or g.agent_parallel_control) and g.local_owner=g.hosted_owner)) and (case when ${local} then g.local_hash else g.hosted_hash end)=${hash} and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'`,
      ),
    );
    if (!r) throw unauthorized();
    const ctx: Ctx = {
      db: deps.db,
      env: deps.config.env,
      orgId: r.org_id,
      userId: r.user_id,
      actor: { type: 'user', id: r.user_id },
      now: deps.now ?? (() => new Date()),
      correlationId: req.correlationId,
      ip: req.ip,
    };
    if (local)
      await deps.db.execute(
        sql`update ai_gateway_connections set local_seen=now() where org_id=${r.org_id} and local_hash=${hash}`,
      );
    else
      await deps.db.execute(
        sql`update ai_gateway_connections set hosted_seen=now() where org_id=${r.org_id} and hosted_hash=${hash}`,
      );
    await audit(ctx, 'ai_gateway.request', { type: 'organization', id: r.org_id }, undefined, {
      mode: selected,
      method: req.method,
      path: req.url.split('?')[0],
    });
    const readScopes = new Set<string>(
      Object.values(operations)
        .filter((op) => !op.write)
        .map((op) => op.scope),
    );
    const allowed = r.parallel_read ? r.scopes.filter((scope) => readScopes.has(scope)) : r.scopes;
    if (required && !allowed.includes(required)) throw forbidden('Gateway permission not enabled.');
    return {
      ctx,
      mode: selected,
      hash,
      scopes: allowed,
      exclusive: !local && r.agent_exclusive,
      readOnly: r.parallel_read,
      parallelControl: r.parallel_control,
    };
  }
  const envelope = (req: FastifyRequest, data: unknown) => ({
    data,
    meta: { requestId: req.correlationId },
    error: null,
  });
  async function invoke(
    auth: GatewayAuth,
    body: z.output<typeof invokeBody>,
    binding?: { taskId: string; claimToken: string },
  ) {
    if (auth.exclusive && !binding)
      throw forbidden('Interactive gateway operations are disabled during exclusive agent execution.');
    const operation = lookup(body.operation);
    if (auth.readOnly && operation.write) throw forbidden('Parallel local access is read-only.');
    if (!auth.scopes.includes(operation.scope)) throw forbidden('Gateway permission not enabled.');
    const input = operation.schema.parse(body.input);
    if (!operation.write) return operation.run(auth.ctx, input, 'read-only');
    if (body.operation === 'media.uploadImage' || body.operation === 'media.uploadAudio')
      decodeMedia(
        input as { fileName: string; mime: string; base64: string },
        body.operation === 'media.uploadImage' ? 'IMAGE' : 'AUDIO',
      );
    if (!body.requestId) throw badRequest('A unique UUID requestId is required for writes.');
    if (
      ['audio.voicestudio', 'audio.qwenPreset'].includes(body.operation) &&
      (input as { requestId?: string }).requestId !== body.requestId
    )
      throw badRequest('Audio requestId must match the gateway requestId.');

    const json = JSON.stringify(input);
    const mediaUpload = body.operation === 'media.uploadImage' || body.operation === 'media.uploadAudio';
    if (
      Buffer.byteLength(json, 'utf8') >
      (mediaUpload
        ? MAX_GATEWAY_MEDIA_JSON_BYTES
        : body.operation === 'publishing.thumbnail'
          ? MAX_SOCIAL_COVER_JSON_BYTES
          : body.operation === 'ugc.save'
            ? 12 * 1024 * 1024
            : 3000000)
    )
      throw badRequest('Request too large.');
    const claimed = await auth.ctx.db.transaction(async (tx) => {
      // Match Agent Studio lock order so a concurrent interactive request cannot consume its reservation.
      await tx.execute(sql`select id from organizations where id=${auth.ctx.orgId} for update`);
      const [connection] = rows<{
        production_policy: unknown;
        active_scopes: string[];
        agent_exclusive: boolean;
        parallel_control: boolean;
      }>(
        await tx.execute(
          sql`select g.production_policy,g.agent_exclusive,(${auth.mode}='local' and g.mode='hosted' and g.agent_parallel_control) as parallel_control,case when ${auth.mode}='hosted' then g.hosted_scopes else g.local_scopes end as active_scopes from ai_gateway_connections g join organization_memberships m on m.org_id=g.org_id and m.user_id=case when ${auth.mode}='hosted' then g.hosted_owner else g.local_owner end join users u on u.id=m.user_id where g.org_id=${auth.ctx.orgId} and g.enabled and (g.mode=${auth.mode} or (${auth.mode}='local' and g.mode='hosted' and g.agent_parallel_control and g.local_owner=g.hosted_owner)) and (case when ${auth.mode}='hosted' then g.hosted_hash else g.local_hash end)=${auth.hash} and ${operation.scope}=any(case when ${auth.mode}='hosted' then g.hosted_scopes else g.local_scopes end) and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE' for update of g`,
        ),
      );
      if (!connection) throw forbidden('Connector authorization changed.');
      if (auth.mode === 'hosted' && connection.agent_exclusive && !binding)
        throw forbidden('Exclusive agent execution is active.');
      const [bound] = rows<{
        id: string;
        state: string;
        claim_hash: string;
        brand_id: string;
        project_id: string;
        upload_root_id: string;
        active: boolean;
        credential_hash: string;
        owner_id: string;
        org_id: string;
      }>(
        await tx.execute(sql`
        select t.id,t.state,t.claim_hash,t.brand_id,t.project_id,t.upload_root_id,t.credential_hash,t.owner_id,t.org_id,
          (t.lease_until>now() and t.deadline_at>now() and s.revoked_at is null and (t.agent_run_id is null or exists(select 1 from agent_runs r where r.id=t.agent_run_id and r.state in ('ACTIVE','PAUSED')))) as active
        from agent_tasks t join mcp_agent_subscriptions s on s.id=t.subscription_id
        where t.upload_request_id=${body.requestId} for update of t
      `),
      );
      if (bound || binding) {
        const image = input as Record<string, unknown>;
        if (
          !bound ||
          !binding ||
          bound.id !== binding.taskId ||
          bound.org_id !== auth.ctx.orgId ||
          bound.owner_id !== auth.ctx.userId ||
          bound.credential_hash !== auth.hash ||
          bound.claim_hash !== digest(binding.claimToken) ||
          !bound.active ||
          !['CLAIMED', 'RUNNING'].includes(bound.state) ||
          auth.mode !== 'hosted' ||
          !connection.active_scopes.includes(AGENT_SUBSCRIBE) ||
          !connection.active_scopes.includes(AGENT_EXECUTE) ||
          body.operation !== 'media.prepareImageUpload' ||
          image.brandId !== bound.brand_id ||
          image.projectId !== bound.project_id ||
          image.rootId !== bound.upload_root_id
        )
          throw forbidden('Task-bound upload authorization required.');
      }
      const [existing] = rows<{ id: string; status: string; result: unknown }>(
        await tx.execute(
          sql`select id,status,result from ai_gateway_requests where id=${body.requestId} and org_id=${auth.ctx.orgId} and mode=${auth.mode} and credential_hash=${auth.hash} and operation=${body.operation} and input=${json}::jsonb`,
        ),
      );
      if (existing) return { row: existing, execute: false };
      if (
        connection.parallel_control &&
        (generationOperations as readonly string[]).includes(body.operation)
      ) {
        const headroom = await resourceHeadroom({ ...auth.ctx, db: tx });
        if (headroom.renders < 1)
          throw conflict(
            'No render capacity remains after scheduled agent reservations.',
            undefined,
            'production_quota_reached',
          );
      }

      if (body.operation === 'generation.h3')
        await validateForm({ ...auth.ctx, db: tx }, h3Form.parse(input));
      const policy =
        auth.mode === 'hosted' ? productionPolicySchema.safeParse(connection.production_policy) : null;
      const direct = canExecuteCreative(connection.active_scopes, body.operation);
      const interactiveTrusted =
        auth.mode === 'local' && connection.active_scopes.includes('production.execute');
      const dedicated =
        (auth.mode === 'hosted' || interactiveTrusted) &&
        (await authorizeDedicatedImageUpload({ ...auth.ctx, db: tx }, body.operation, input));
      const assetSave =
        interactiveTrusted &&
        body.operation === 'ugc.save' &&
        (await authorizeInteractiveUgcAssetSave({ ...auth.ctx, db: tx }, input));
      const trusted =
        dedicated ||
        assetSave ||
        (direct
          ? await authorizeCreative({ ...auth.ctx, db: tx }, body.operation, input)
          : policy?.success === true &&
            (await authorizeProduction({ ...auth.ctx, db: tx }, policy.data, body.operation, input)));
      const [created] = rows<{ id: string; status: string; result: unknown }>(
        await tx.execute(
          sql`insert into ai_gateway_requests(id,org_id,mode,credential_hash,operation,scope,input,status,policy_authorized) values(${body.requestId},${auth.ctx.orgId},${auth.mode},${auth.hash},${body.operation},${operation.scope},${json}::jsonb,${trusted ? 'RUNNING' : 'PENDING'},${trusted}) on conflict do nothing returning id,status,result`,
        ),
      );
      if (!created) throw conflict('Request ID already used.');
      await audit(
        { ...auth.ctx, db: tx },
        trusted ? 'ai_gateway.policy_authorized' : 'ai_gateway.proposed',
        { type: 'ai_gateway_request', id: created.id },
        undefined,
        { operation: body.operation, mode: auth.mode },
      );
      if (!trusted)
        await notify(tx, {
          orgId: auth.ctx.orgId,
          userId: auth.ctx.userId,
          type: 'gateway.approval',
          dedupeKey: 'gateway.approval:' + created.id,
          title: 'ChatGPT approval required',
          body: 'A connector request needs your review within 30 minutes.',
          severity: 'CRITICAL',
          deepLink: '/integrations?approval=' + created.id,
          sourceType: 'ai_gateway_request',
          sourceId: created.id,
        });
      return { row: created, execute: trusted };
    });
    if (!claimed.execute) return { ...claimed.row, approvalRequired: claimed.row.status === 'PENDING' };
    try {
      const result = await operation.run(auth.ctx, input, claimed.row.id, true);
      await auth.ctx.db.execute(
        sql`update ai_gateway_requests set status='COMPLETED',result=${JSON.stringify(result ?? null)}::jsonb,finished_at=now() where id=${claimed.row.id} and org_id=${auth.ctx.orgId}`,
      );
      return { id: claimed.row.id, status: 'COMPLETED', approvalRequired: false, result };
    } catch (e) {
      await auth.ctx.db.execute(
        sql`update ai_gateway_requests set status='FAILED',result='{"message":"Trusted production operation failed. Inspect Kemokem before retrying."}'::jsonb,finished_at=now() where id=${claimed.row.id} and org_id=${auth.ctx.orgId}`,
      );
      await audit(
        auth.ctx,
        'ai_gateway.failed',
        { type: 'ai_gateway_request', id: claimed.row.id },
        undefined,
        { operation: body.operation },
      );
      reqFailure(e, body.operation);
    }
  }
  route(
    {
      method: 'GET',
      url: '/integrations/ai-gateway/requests',
      tag: 'AI Gateway',
      summary: 'Review requested operations',
      role: 'OWNER',
    },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      // Avoid transmitting base64 thumbnails in the review list; the immutable input stays on the server.
      return rows(
        await ctx.db.execute(
          sql`select id,mode,operation,scope,input-'base64' as input,case when status='PENDING' and expires_at<=now() then 'EXPIRED' else status end as status,result,created_at,expires_at,finished_at from ai_gateway_requests where org_id=${ctx.orgId} order by (status='PENDING' and expires_at>now()) desc,created_at desc limit 200`,
        ),
      );
    },
  );
  route(
    {
      method: 'POST',
      url: '/integrations/ai-gateway/requests/:id/review',
      tag: 'AI Gateway',
      summary: 'Owner approves or rejects one immutable request',
      role: 'OWNER',
      params: z.object({ id: z.uuid() }),
      body: z.object({ decision: z.enum(['approve', 'reject']) }).strict(),
    },
    async ({ ctx, params, body, reply }) => {
      reply.header('cache-control', 'no-store');
      if (body.decision === 'reject') {
        const [r] = rows(
          await ctx.db.execute(
            sql`update ai_gateway_requests set status='REJECTED',finished_at=now() where org_id=${ctx.orgId} and id=${params.id} and status='PENDING' returning id,status`,
          ),
        );
        if (!r) throw conflict('Request is no longer pending.');
        await ctx.db.execute(
          sql`update notifications set read_at=coalesce(read_at,now()),archived_at=now() where org_id=${ctx.orgId} and source_type='ai_gateway_request' and source_id=${params.id}`,
        );
        await audit(ctx, 'ai_gateway.rejected', { type: 'ai_gateway_request', id: params.id });
        return r;
      }
      // Claim once; the approved payload, active credential, scope and original owner must still match.
      const [r] = rows<RequestRow>(
        await ctx.db.execute(
          sql`update ai_gateway_requests q set status='RUNNING' from ai_gateway_connections g, organization_memberships m, users u where q.id=${params.id} and q.org_id=${ctx.orgId} and q.status='PENDING' and q.expires_at>now() and g.org_id=q.org_id and g.enabled and (g.mode=q.mode or (q.mode='local' and g.mode='hosted' and g.agent_parallel_control and g.local_owner=g.hosted_owner)) and q.credential_hash=case when q.mode='local' then g.local_hash else g.hosted_hash end and q.scope=any(case when q.mode='local' then g.local_scopes else g.hosted_scopes end) and m.org_id=q.org_id and m.user_id=case when q.mode='local' then g.local_owner else g.hosted_owner end and m.role='OWNER' and m.status='ACTIVE' and u.id=m.user_id and u.status='ACTIVE' returning q.id,q.mode,q.operation,q.scope,q.input,q.status,q.result,q.created_at,q.expires_at,q.finished_at`,
        ),
      );
      if (!r) throw conflict('Request expired, already reviewed, or connector authorization changed.');
      await ctx.db.execute(
        sql`update notifications set read_at=coalesce(read_at,now()),archived_at=now() where org_id=${ctx.orgId} and source_type='ai_gateway_request' and source_id=${r.id}`,
      );
      try {
        const op = lookup(r.operation);
        if (!op.write || op.scope !== r.scope) throw forbidden('Operation changed.');
        await audit(ctx, 'ai_gateway.approved', { type: 'ai_gateway_request', id: r.id }, undefined, {
          operation: r.operation,
        });
        const result = await op.run(ctx, r.input, r.id);
        await ctx.db.execute(
          sql`update ai_gateway_requests set status='COMPLETED',result=${JSON.stringify(result ?? null)}::jsonb,finished_at=now() where id=${r.id} and org_id=${ctx.orgId}`,
        );
        return { id: r.id, status: 'COMPLETED' };
      } catch (e) {
        // Never echo upstream secrets. Running/failed operations are not automatically retried.
        await ctx.db.execute(
          sql`update ai_gateway_requests set status='FAILED',result='{"message":"Operation failed. Check Kemokem before retrying."}'::jsonb,finished_at=now() where id=${r.id} and org_id=${ctx.orgId}`,
        );
        await audit(ctx, 'ai_gateway.failed', { type: 'ai_gateway_request', id: r.id }, undefined, {
          operation: r.operation,
        });
        reqFailure(e, r.operation);
      }
    },
  );
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.split('?')[0]!.startsWith('/api/v1/ai-gateway/')) reply.header('cache-control', 'no-store');
    return payload;
  });
  app.get('/ai-gateway/status', async (req) => {
    const a = await authenticate(req);
    return envelope(req, {
      mode: a.mode,
      scopes: a.scopes,
      exclusive: a.exclusive,
      readOnly: a.readOnly === true,
      parallelControl: a.parallelControl === true,
    });
  });
  app.get('/ai-gateway/tools', async (req) => {
    const a = await authenticate(req);
    return envelope(
      req,
      Object.entries(operations)
        .filter(([, op]) => !a.exclusive && (!a.readOnly || !op.write) && a.scopes.includes(op.scope))
        .map(([name, op]) => ({
          name,
          scope: op.scope,
          approvalRequired: op.write,
          conditionalProductionAuthorization:
            op.write &&
            (productionOperations.includes(name) ||
              creativeOperations.includes(name) ||
              isDedicatedImageOperation(name) ||
              name === 'ugc.save'),
          inputSchema: z.toJSONSchema(op.schema, { io: 'input', unrepresentable: 'any' }),
        })),
    );
  });
  app.post(
    '/ai-gateway/invoke',
    {
      bodyLimit: Math.max(
        12 * 1024 * 1024,
        MAX_GATEWAY_INVOKE_BODY_BYTES,
        MAX_SOCIAL_COVER_JSON_BYTES + 4096,
      ),
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const a = await authenticate(req);
      return envelope(req, await invoke(a, invokeBody.parse(req.body)));
    },
  );
  app.get('/ai-gateway/requests/:id', async (req) => {
    const a = await authenticate(req);
    if (a.exclusive || a.readOnly) throw forbidden('Use task-scoped status in exclusive mode.');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const [r] = rows<RequestRow>(
      await a.ctx.db.execute(
        sql`select id,operation,scope,status,result,expires_at,finished_at from ai_gateway_requests where id=${id} and org_id=${a.ctx.orgId} and mode=${a.mode} and credential_hash=${a.hash}`,
      ),
    );
    if (!r || !a.scopes.includes(r.scope)) throw notFound('Request');
    return envelope(req, r);
  });
  // Real bytes, not base64 or a public signed URL; every download re-authenticates the credential.
  app.get(
    '/ai-gateway/download/:kind/:id',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const a = await authenticate(req, 'media.download');
      if (a.exclusive)
        throw forbidden('Interactive downloads are disabled during exclusive agent execution.');
      const { kind, id } = z
        .object({ kind: z.enum(['library', 'audio', 'video', 'ugc', 'animation', 'face']), id: z.uuid() })
        .parse(req.params);
      const attach = (name: string) => {
        for (const [key, value] of Object.entries(attachmentHeaders(name))) reply.header(key, value);
      };
      if (kind === 'library') {
        const [row] = rows<{ id: string }>(
          await a.ctx.db.execute(
            sql`select id from file_instances where id=${id} and org_id=${a.ctx.orgId} and archived_at is null and availability='AVAILABLE' and file_type in ('IMAGE','AUDIO','VIDEO')`,
          ),
        );
        if (!row) throw notFound('Media');
        const file = await openAgentFile(a.ctx.db, a.ctx.env, a.ctx.orgId, id);
        // Original media is streamed and never copied into request logs or application memory.
        if (file.size > 512 * 1024 * 1024) {
          await file.body.cancel().catch(() => {});
          throw badRequest('File exceeds gateway download limit (512 MiB).');
        }
        attach(file.name);
        reply.header('content-length', String(file.size));
        return reply.send(Readable.fromWeb(file.body as import('stream/web').ReadableStream));
      }
      if (kind === 'ugc' || kind === 'animation') {
        const file = kind === 'ugc' ? await openUgcExport(a.ctx, id) : await openAnimationExport(a.ctx, id);
        attach(kind + '-' + id + '.mp4');
        return sendUgcVideo(reply, req.headers.range, file);
      }
      const [job] = rows<{ id: string }>(
        await a.ctx.db.execute(
          sql`select id from generation_jobs where id=${id} and org_id=${a.ctx.orgId} and status='SUCCEEDED'`,
        ),
      );
      if (!job) throw notFound('Completed generation');
      if (kind === 'audio') {
        const { bytes, filename } = await openQwenAudio(a.ctx.db, a.ctx.env.attachmentsDir, a.ctx.orgId, id);
        if (bytes.length > 100 * 1024 * 1024)
          throw badRequest('Audio exceeds gateway download limit (100 MiB).');
        attach(filename);
        return reply.header('content-length', String(bytes.length)).send(bytes);
      }
      if (kind === 'face') {
        const file = await openFaceVideo(a.ctx, id, false, req.headers.range);
        attach(file.name);
        reply.header('accept-ranges', 'bytes').header('content-length', String(file.end - file.start + 1));
        if (file.partial)
          reply.code(206).header('content-range', 'bytes ' + file.start + '-' + file.end + '/' + file.size);
        return reply.send(file.stream);
      }
      const { upstream, filename } = await openLtxVideo(a.ctx.db, a.ctx.orgId, id, req.headers.range);
      if (![200, 206, 416].includes(upstream.status)) {
        await upstream.body?.cancel().catch(() => {});
        throw new AppError(502, 'COMFY_VIDEO', 'The completed video is not available on its worker.');
      }
      attach(filename);
      for (const header of ['content-length', 'content-range', 'accept-ranges']) {
        const value = upstream.headers.get(header);
        if (value) reply.header(header, value);
      }
      reply.code(upstream.status);
      return reply.send(
        upstream.body ? Readable.fromWeb(upstream.body as import('stream/web').ReadableStream) : undefined,
      );
    },
  );
  registerBinaryUploadRoutes(app, authenticate, envelope);
  registerGatewayEvents(app, deps, authenticate, envelope, invoke);
  registerAgentStudio(app, deps);
  registerTelegramWorkflows(app, deps);
  // Keep legacy endpoints on the same permission, execution and request-id path.
  app.get('/ai-gateway/projects', async (req) =>
    envelope(req, await invoke(await authenticate(req), { operation: 'projects.list', input: {} })),
  );
  app.get('/ai-gateway/videos', async (req) =>
    envelope(
      req,
      await invoke(await authenticate(req), { operation: 'media.list', input: { kind: 'VIDEO' } }),
    ),
  );
  app.get('/ai-gateway/videos/:id/analysis', async (req) =>
    envelope(req, await invoke(await authenticate(req), { operation: 'media.analysis', input: req.params })),
  );
  app.post('/ai-gateway/projects', async (req) => {
    const p = z
      .object({ title: z.string(), brief: z.string().optional(), requestId: z.uuid() })
      .strict()
      .parse(req.body);
    return envelope(
      req,
      await invoke(await authenticate(req), {
        operation: 'projects.create',
        input: { title: p.title, brief: p.brief },
        requestId: p.requestId,
      }),
    );
  });
}
