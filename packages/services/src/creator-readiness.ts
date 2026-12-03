import { sql } from '@creatoros/db';
import { effectiveCreatorProduction } from './creator-identity';
import { creatorAssetKind } from './creator-production-defaults';
import { workflowUploadScanner } from './agent-studio';
import { imageFingerprint } from './agent-p0';
import { voiceStudioWorkers } from './voicestudio';
import { listWorkflowWorkers } from './workflow-resource-manager';
import type { Ctx } from './types';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;

export async function creatorReadiness(ctx: Ctx, brandId: string) {
  const identity = await effectiveCreatorProduction(ctx, brandId);
  const defaults = identity.productionDefaults;
  const checks: { label: string; status: 'PASS' | 'WARNING' | 'BLOCKED'; detail: string }[] = [];
  const add = (label: string, status: 'PASS' | 'WARNING' | 'BLOCKED', detail: string) =>
    checks.push({ label, status, detail });

  add(
    'Creator profile',
    identity.profileConfigured ? 'PASS' : 'WARNING',
    identity.profileConfigured ? 'Profile saved.' : 'Save the creator profile first.',
  );
  let valid = 0;
  for (const id of identity.referenceFileIds) {
    try {
      await imageFingerprint(ctx.db, ctx.orgId, id);
      valid++;
    } catch {
      // Do not expose scanner paths or raw provider errors.
    }
  }
  add(
    'Canonical identity index',
    !identity.referenceFileIds.length
      ? 'WARNING'
      : valid === identity.referenceFileIds.length
        ? 'PASS'
        : 'BLOCKED',
    valid +
      '/' +
      identity.referenceFileIds.length +
      ' canonical references indexed. Identity source: ' +
      identity.sourceName +
      (!identity.referenceFileIds.length
        ? '. Required only for identity-preserving workflows.'
        : '. Use Verify source or workflow preflight to check original bytes.'),
  );
  const assets = defaults.assets;
  let available = 0;
  for (const asset of assets) {
    const [file] = rows<{ id: string }>(
      await ctx.db.execute(sql`
      select id from file_instances where org_id=${ctx.orgId} and id=${asset.fileId}
        and archived_at is null and availability='AVAILABLE' and file_type::text=${creatorAssetKind(asset.role)}
    `),
    );
    if (file) available++;
  }
  add(
    'Reusable assets',
    available === assets.length ? 'PASS' : 'WARNING',
    available +
      '/' +
      assets.length +
      ' indexed assets available. Optional assets do not prevent new scene generation.',
  );
  const [connection] = rows<{ ready: boolean }>(
    await ctx.db.execute(sql`
    select exists(
      select 1 from mcp_agent_subscriptions s join ai_gateway_connections g on g.org_id=s.org_id
      where s.org_id=${ctx.orgId} and s.owner_id=${ctx.userId} and s.revoked_at is null
        and s.expires_at>now() and s.callback_enc is not null and g.enabled
        and g.agent_exclusive and g.mode='hosted' and g.hosted_owner=s.owner_id and g.hosted_hash=s.credential_hash
    ) as ready
  `),
  );
  add(
    'Agent execution connection',
    connection?.ready ? 'PASS' : 'WARNING',
    connection?.ready
      ? 'An authorized exclusive production subscription is present.'
      : 'Connect an active exclusive production subscription before starting agent workflows.',
  );
  const scanner = await workflowUploadScanner(ctx);
  add(
    'ChatGPT image transfer',
    scanner === 'READY' ? 'PASS' : 'WARNING',
    scanner === 'READY'
      ? 'Dedicated image upload scanner is online.'
      : scanner === 'OFFLINE'
        ? 'Dedicated scanner is offline.'
        : 'Configure the dedicated image upload root.',
  );
  const voice = defaults.voiceStudio;
  const voices = await voiceStudioWorkers(ctx);
  const matching = voice
    ? voices.filter(
        (w) =>
          w.available &&
          (voice.workerMode === 'AUTO' || voice.workerId === w.id) &&
          w.profiles.some(
            (p) => p.locked && p.id === voice.profileId && p.revision === voice.profileRevision,
          ),
      )
    : [];
  add(
    'VoiceStudio',
    matching.length ? 'PASS' : 'WARNING',
    !voice
      ? 'No default narration voice; not required for silent videos.'
      : matching.length
        ? 'Exact locked voice revision available on ' + matching.length + ' worker(s).'
        : 'Approved locked voice is offline, removed or changed.',
  );
  const workers = (await listWorkflowWorkers(ctx)).filter((w) => w.enabled);
  const compatible = workers.filter(
    (w) =>
      w.configured &&
      (defaults.preferredEngine === 'LTX_SHORT'
        ? w.ltxEnabled
        : defaults.preferredEngine === 'H3_SHORT'
          ? w.h3MaxSeconds !== null
          : w.ltxEnabled || w.h3MaxSeconds !== null),
  );
  add(
    'GPU configuration',
    compatible.length ? 'PASS' : 'WARNING',
    compatible.length +
      ' worker(s) configured for the preferred or supported engine. Live reachability and LoRA compatibility are checked by workflow preflight.',
  );
  const [completed] = rows<{ total: number }>(
    await ctx.db.execute(sql`
    select count(*)::int as total from agent_runs
    where org_id=${ctx.orgId} and brand_id=${brandId} and state='COMPLETED'
  `),
  );
  add(
    'Previous production runs',
    completed?.total ? 'PASS' : 'WARNING',
    (completed?.total ?? 0) +
      ' completed runs. This does not certify the current configuration or visual quality.',
  );
  return { checks, checkedAt: new Date().toISOString(), identitySourceName: identity.sourceName };
}
