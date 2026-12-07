import { sql } from '@creatoros/db';
import { effectiveCreatorProduction } from './creator-identity';
import { badRequest, type Ctx } from './types';

export type FaceIdentityReference = {
  fileId: string;
  fileName: string | null;
  available: boolean;
};

export async function faceIdentityProfile(ctx: Ctx, creatorId: string) {
  const profile = await effectiveCreatorProduction(ctx, creatorId);
  const ids = [...new Set(profile.referenceFileIds)];
  const result = await ctx.db.execute(sql`
    select f.id, f.file_name as "fileName",
      (f.file_type='IMAGE' and f.availability='AVAILABLE' and f.archived_at is null
        and s.state='ACTIVE' and s.retired_at is null and d.state='ONLINE'
        and f.size between 1 and 20971520
        and lower(f.ext) in ('png','jpg','jpeg','webp')) as available
    from file_instances f
    join storage_roots s on s.id=f.root_id and s.org_id=f.org_id
    join devices d on d.id=f.device_id and d.org_id=f.org_id and d.id=s.device_id
    where f.org_id=${ctx.orgId}
      and f.id::text in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
  `);
  const files = new Map(
    (result.rows as { id: string; fileName: string; available: boolean }[]).map((file) => [file.id, file]),
  );
  return {
    creatorId,
    sourceBrandId: profile.sourceBrandId,
    sourceName: profile.sourceName,
    references: ids.map((fileId): FaceIdentityReference => {
      const file = files.get(fileId);
      return { fileId, fileName: file?.fileName ?? null, available: file?.available === true };
    }),
  };
}

/** Preserve the approved ordering. Never silently substitute a different identity on a stale selection. */
export function selectFaceIdentity(references: FaceIdentityReference[], selected?: string) {
  if (!references.length)
    throw badRequest('This creator has no canonical identity image. Configure Creator Profiles first.');
  const reference = selected ? references.find((item) => item.fileId === selected) : references[0];
  if (!reference)
    throw badRequest('Selected identity is no longer approved for this creator. Reload Creator Profiles.');
  if (!reference.available)
    throw badRequest(
      'Selected canonical image is unavailable. Reconnect its storage or choose another approved image.',
    );
  return reference.fileId;
}
