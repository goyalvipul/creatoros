import { sql } from '@creatoros/db';
import {
  creatorProductionDefaultsSchema,
  type CreatorProductionDefaults,
} from './creator-production-defaults';
import { badRequest, conflict, notFound, type Ctx } from './types';
import { agentConfigSchema, type AgentConfig } from './agent-studio-contract';

const rows = <T>(v: unknown) => (v as { rows: T[] }).rows;

type IdentityRow = {
  brandName: string;
  referenceFileIds: string[] | null;
  characterName: string | null;
  characterNotes: string | null;
  productionDefaults: unknown;
  profileConfigured: boolean;
};

async function identityRow(ctx: Ctx, brandId: string) {
  const [row] = rows<IdentityRow>(
    await ctx.db.execute(sql`
      select b.name as "brandName",p.reference_file_ids as "referenceFileIds",
        p.character_name as "characterName",p.character_notes as "characterNotes",
        p.production_defaults as "productionDefaults",p.id is not null as "profileConfigured"
      from brands b left join ai_profiles p on p.org_id=b.org_id and p.brand_id=b.id
      where b.org_id=${ctx.orgId} and b.id=${brandId} and b.active and b.deleted_at is null
    `),
  );
  if (!row) throw notFound('Active creator');
  return row;
}

// One level only: an owner can share the same character between workspaces
// without recursively inheriting publishing context or other creative assets.
export function validateIdentitySource(
  brandId: string,
  sourceBrandId: string,
  sourceDefaults: CreatorProductionDefaults,
  sourceRefs: string[],
) {
  if (brandId === sourceBrandId) throw badRequest('A creator cannot inherit its own identity.');
  if (sourceDefaults.sharedIdentity)
    throw badRequest('Choose the original identity creator, not another linked creator.');
  if (!sourceRefs.length) throw badRequest('The source creator needs approved canonical images.');
}

export async function validateIdentityLink(ctx: Ctx, brandId: string, defaults: CreatorProductionDefaults) {
  for (const castId of defaults.castBrandIds ?? []) {
    if (castId === brandId) throw badRequest('The primary creator is already part of the cast.');
    await identityRow(ctx, castId);
  }
  const link = defaults.sharedIdentity;
  if (!link) return;
  const source = await identityRow(ctx, link.sourceBrandId);
  const sourceDefaults = creatorProductionDefaultsSchema.parse(source.productionDefaults ?? {});
  validateIdentitySource(brandId, link.sourceBrandId, sourceDefaults, source.referenceFileIds ?? []);
  if (link.shareVoice && !sourceDefaults.voiceStudio)
    throw badRequest('The source creator does not have an approved VoiceStudio voice.');
  const dependents = rows(
    await ctx.db.execute(sql`select id from ai_profiles where org_id=${ctx.orgId}
      and production_defaults->'sharedIdentity'->>'sourceBrandId'=${brandId} limit 1`),
  );
  if (dependents.length)
    throw badRequest(
      'Other creators use this identity. Unlink them before linking this creator to another source.',
    );
}

export async function effectiveCreatorProduction(ctx: Ctx, brandId: string) {
  const own = await identityRow(ctx, brandId);
  const defaults = creatorProductionDefaultsSchema.parse(own.productionDefaults ?? {});
  const link = defaults.sharedIdentity;
  const local = {
    sourceBrandId: brandId,
    sourceName: own.brandName,
    referenceFileIds: own.referenceFileIds ?? [],
    characterName: own.characterName ?? '',
    characterNotes: own.characterNotes ?? '',
    productionDefaults: defaults,
    profileConfigured: own.profileConfigured,
  };
  if (!link) return local;
  const source = await identityRow(ctx, link.sourceBrandId);
  const sourceDefaults = creatorProductionDefaultsSchema.parse(source.productionDefaults ?? {});
  validateIdentitySource(brandId, link.sourceBrandId, sourceDefaults, source.referenceFileIds ?? []);
  if (link.shareVoice && !sourceDefaults.voiceStudio)
    throw badRequest('The shared identity voice is no longer configured.');
  return {
    ...local,
    sourceBrandId: link.sourceBrandId,
    sourceName: source.brandName,
    referenceFileIds: source.referenceFileIds ?? [],
    characterName: source.characterName ?? '',
    characterNotes: source.characterNotes ?? '',
    productionDefaults: {
      ...defaults,
      voiceStudio: link.shareVoice ? sourceDefaults.voiceStudio : defaults.voiceStudio,
    },
  };
}

/** Same effective configuration for workflow admission and Playground previews. */
export async function resolveCreatorProduction(ctx: Ctx, config: AgentConfig) {
  const identity = await effectiveCreatorProduction(ctx, config.brandId);
  const defaults = identity.productionDefaults;
  const voice = config.inheritCreatorVoice ? defaults.voiceStudio : null;
  if (config.inheritCreatorVoice && !voice)
    throw conflict('Configure the approved VoiceStudio default in Creator profiles.');
  const styleReferences = (config.creatorStyleFileIds ?? []).map((id) => {
    const asset = defaults.assets.find(
      (a) => a.fileId === id && ['WARDROBE', 'LOCATION', 'PROP'].includes(a.role),
    );
    if (!asset) throw conflict('A selected style reference is no longer approved in Creator profiles.');
    return asset;
  });
  const resolved = agentConfigSchema.parse({
    ...config,
    assetMode: config.assetMode ?? (config.assetQuality ? defaults.assetMode : 'AUTO'),
    ...(voice ? { ttsAudio: { ...voice, creatorId: config.brandId } } : {}),
  });
  return { config: resolved, styleReferences, identity };
}

/** Owner dashboard directories must show the same effective canonical references as task admission. */
export async function creatorIdentityDirectory(ctx: Ctx) {
  const creators = rows<{ id: string; name: string }>(
    await ctx.db.execute(sql`
    select id,name from brands where org_id=${ctx.orgId} and active and deleted_at is null order by name
  `),
  );
  return Promise.all(
    creators.map(async (creator) => {
      try {
        const identity = await effectiveCreatorProduction(ctx, creator.id);
        const available = rows<{ id: string }>(
          await ctx.db.execute(sql`
        select id from file_instances where org_id=${ctx.orgId} and archived_at is null
          and file_type='IMAGE' and availability='AVAILABLE'
          and id::text in (select jsonb_array_elements_text(${JSON.stringify(identity.referenceFileIds)}::jsonb))
      `),
        );
        const availableIds = new Set(available.map((file) => file.id));
        const referenceFileIds = identity.referenceFileIds.filter((id) => availableIds.has(id));
        return { ...creator, referenceFileIds, referenceFileId: referenceFileIds[0] ?? null };
      } catch {
        // One invalid identity link must not break the whole owner dashboard.
        return { ...creator, referenceFileIds: [], referenceFileId: null };
      }
    }),
  );
}
