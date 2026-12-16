import { z } from 'zod';
import { sql } from '@creatoros/db';
import { getAiProfile, saveAiProfile } from './ai';
import { updateBrand } from './catalog';
import { creatorAssetKind, creatorProductionDefaultsSchema } from './creator-production-defaults';
import { validateIdentityLink } from './creator-identity';
import { badRequest, type Ctx } from './types';
import { audit } from './audit';

export const creatorProfileBundleSchema = z
  .object({
    schemaVersion: z.literal(1).optional(),
    brandId: z.string().uuid().nullable().optional(),
    name: z.string().max(120).optional(),
    niche: z.string().max(1000).optional(),
    languages: z.string().max(200).optional(),
    tone: z.string().max(1000).optional(),
    voice: z.string().max(1000).optional(),
    themes: z.string().max(1000).optional(),
    visualNotes: z.string().max(1000).optional(),
    avoid: z.string().max(1000).optional(),
    hashtags: z.string().max(1000).optional(),
    links: z.string().max(1000).optional(),
    disclosure: z.string().max(1000).optional(),
    characterName: z.string().max(120).optional(),
    characterNotes: z.string().max(1000).optional(),
    referenceFileIds: z
      .array(z.string().uuid())
      .max(8)
      .refine((ids) => new Set(ids).size === ids.length, 'Reference IDs must be unique.')
      .optional(),
    productionDefaults: creatorProductionDefaultsSchema.optional(),
    brandDetails: z
      .object({
        description: z.string().max(2000).nullable().optional(),
        contentPillars: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CreatorProfileBundle = z.infer<typeof creatorProfileBundleSchema>;

/** Read-only preview: validate shape and ownership without provider calls or writes. */
export async function previewCreatorProfileBundle(ctx: Ctx, raw: unknown) {
  const bundle = creatorProfileBundleSchema.parse(raw);
  const brandId = bundle.brandId ?? null;
  await getAiProfile(ctx, brandId);
  if (bundle.brandDetails && !brandId) throw badRequest('Brand details require a specific creator.');
  const defaults = bundle.productionDefaults;
  if (defaults) {
    if (brandId) await validateIdentityLink(ctx, brandId, defaults);
    else if (
      defaults.assets.length ||
      defaults.voiceStudio ||
      defaults.sharedIdentity ||
      defaults.castBrandIds?.length ||
      defaults.assetNames?.length
    )
      throw badRequest('Select a creator before assigning production assets or a voice.');
  }
  const refs = [
    ...(bundle.referenceFileIds ?? []).map((id) => ({ id, kind: 'IMAGE' })),
    ...(defaults?.assets ?? []).map((asset) => ({ id: asset.fileId, kind: creatorAssetKind(asset.role) })),
  ];
  for (const ref of refs) {
    const { rows } = (await ctx.db.execute(sql`select id from file_instances
      where org_id=${ctx.orgId} and id=${ref.id} and archived_at is null and file_type::text=${ref.kind}`)) as unknown as {
      rows: unknown[];
    };
    if (!rows.length)
      throw badRequest(
        'An imported reference is not an indexed ' + ref.kind.toLowerCase() + ' in this workspace: ' + ref.id,
      );
  }
  return bundle;
}

async function profileHistorySnapshot(ctx: Ctx, brandId: string | null) {
  const saved = await getAiProfile(ctx, brandId);
  const brand = brandId
    ? (
        (await ctx.db.execute(sql`
        select description, content_pillars as "contentPillars"
        from brands where org_id=${ctx.orgId} and id=${brandId} and deleted_at is null
      `)) as unknown as { rows: { description: string | null; contentPillars: string[] }[] }
      ).rows[0]
    : undefined;
  return {
    schemaVersion: 1 as const,
    brandId,
    ...(saved
      ? {
          name: saved.name,
          niche: saved.niche,
          languages: saved.languages,
          tone: saved.tone,
          voice: saved.voice,
          themes: saved.themes,
          visualNotes: saved.visualNotes,
          avoid: saved.avoid,
          hashtags: saved.hashtags,
          links: saved.links,
          disclosure: saved.disclosure,
          characterName: saved.characterName,
          characterNotes: saved.characterNotes,
          referenceFileIds: saved.referenceFileIds,
          productionDefaults: saved.productionDefaults,
        }
      : {}),
    ...(brand ? { brandDetails: brand } : {}),
  };
}

/** Owner-only route exposes redacted, immutable saved-state audit snapshots, never credentials. */
export async function listCreatorProfileHistory(ctx: Ctx, brandId: string | null) {
  await getAiProfile(ctx, brandId);
  const result = await ctx.db.execute(sql`
    select id, at, "before", "after"
    from audit_events
    where org_id=${ctx.orgId} and action='creator.profile.save'
      and object_type='creator_profile' and object_id is not distinct from ${brandId}::text
    order by at desc, id desc limit 50
  `);
  return (result as unknown as { rows: { id: string; at: string; before: unknown; after: unknown }[] }).rows;
}

/** Existing profile and brand text are saved together, or neither is changed. */
export async function saveCreatorProfileBundle(ctx: Ctx, raw: unknown) {
  const bundle = creatorProfileBundleSchema.strip().parse(raw);
  const { schemaVersion: _version, brandDetails, ...profile } = bundle;
  void _version;
  if (brandDetails && !profile.brandId) throw badRequest('Brand details require a specific creator.');
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    const before = await profileHistorySnapshot(scoped, profile.brandId ?? null);
    const saved = await saveAiProfile(scoped, profile);
    if (brandDetails && profile.brandId) await updateBrand(scoped, profile.brandId, brandDetails);
    const after = await profileHistorySnapshot(scoped, profile.brandId ?? null);
    await audit(
      scoped,
      'creator.profile.save',
      { type: 'creator_profile', id: profile.brandId ?? null },
      before,
      after,
    );
    return saved;
  });
}
