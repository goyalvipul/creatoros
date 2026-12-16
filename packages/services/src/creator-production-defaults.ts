import { z } from 'zod';

export const creatorAssetRoles = [
  'AVATAR',
  'WARDROBE',
  'LOCATION',
  'PROP',
  'BRANDING',
  'VOICE_REFERENCE',
  'MUSIC',
  'INTRO',
  'OUTRO',
  'SOUND_EFFECT',
] as const;

export const creatorVoiceSchema = z
  .object({
    provider: z.literal('VOICESTUDIO'),
    workerId: z.string().uuid(),
    workerMode: z.enum(['AUTO', 'PINNED']),
    profileId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
    profileRevision: z.string().regex(/^[a-f0-9]{64}$/),
    speed: z.number().min(0.75).max(1.25),
    rightsConfirmed: z.literal(true),
  })
  .strict();

export const creatorProductionDefaultsSchema = z
  .object({
    sharedIdentity: z
      .object({
        sourceBrandId: z.string().uuid(),
        shareVoice: z.boolean().default(false),
      })
      .strict()
      .nullable()
      .optional(),
    // Cast entries refer to independent creator profiles; they never join the primary identity list.
    castBrandIds: z.array(z.string().uuid()).max(16).optional(),
    assetNames: z
      .array(
        z
          .object({
            fileId: z.string().uuid(),
            role: z.enum(creatorAssetRoles),
            name: z.string().trim().min(1).max(120),
          })
          .strict(),
      )
      .max(80)
      .optional(),
    assets: z
      .array(
        z
          .object({
            fileId: z.string().uuid(),
            role: z.enum(creatorAssetRoles),
            instructions: z.string().max(1000).default(''),
          })
          .strict(),
      )
      .max(80)
      .default([]),
    voiceStudio: creatorVoiceSchema.nullable().default(null),
    preferredEngine: z.enum(['H3_SHORT', 'LTX_SHORT']).nullable().default(null),
    assetMode: z.enum(['AUTO', 'GENERATE_NEW', 'LIBRARY_ONLY']).default('AUTO'),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (new Set(v.assets.map((a) => a.role + ':' + a.fileId)).size !== v.assets.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate reference in the same category.' });
    if (v.castBrandIds && new Set(v.castBrandIds).size !== v.castBrandIds.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate character in cast.' });
    if (
      v.assetNames &&
      new Set(v.assetNames.map((a) => a.role + ':' + a.fileId)).size !== v.assetNames.length
    )
      ctx.addIssue({ code: 'custom', message: 'Duplicate asset display name entry.' });
    if (v.assets.filter((a) => a.role === 'AVATAR').length > 1)
      ctx.addIssue({ code: 'custom', message: 'Select only one profile avatar.' });
  });
export type CreatorProductionDefaults = z.infer<typeof creatorProductionDefaultsSchema>;
export function creatorAssetKind(role: (typeof creatorAssetRoles)[number]) {
  return ['VOICE_REFERENCE', 'MUSIC', 'INTRO', 'OUTRO', 'SOUND_EFFECT'].includes(role) ? 'AUDIO' : 'IMAGE';
}
