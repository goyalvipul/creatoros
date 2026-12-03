import { z } from 'zod';
import { sql } from '@creatoros/db';
import { getAiProfile, saveAiProfile } from './ai';
import { updateBrand } from './catalog';
import { creatorAssetKind, creatorProductionDefaultsSchema } from './creator-production-defaults';
import { validateIdentityLink } from './creator-identity';
import { badRequest, type Ctx } from './types';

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
    else if (defaults.assets.length || defaults.voiceStudio || defaults.sharedIdentity)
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

/** Existing profile and brand text are saved together, or neither is changed. */
export async function saveCreatorProfileBundle(ctx: Ctx, raw: unknown) {
  const bundle = creatorProfileBundleSchema.strip().parse(raw);
  const { schemaVersion: _version, brandDetails, ...profile } = bundle;
  void _version;
  if (brandDetails && !profile.brandId) throw badRequest('Brand details require a specific creator.');
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    const saved = await saveAiProfile(scoped, profile);
    if (brandDetails && profile.brandId) await updateBrand(scoped, profile.brandId, brandDetails);
    return saved;
  });
}
