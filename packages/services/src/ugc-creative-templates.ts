import { sql } from '@creatoros/db';
import {
  builtinCreativeTemplates,
  creativeTemplateSchema,
  type CreativeTemplate,
} from '@creatoros/domain/ugc-creative';
import { badRequest, notFound, type Ctx } from './types';

async function checkBrand(ctx: Ctx, brandId: string) {
  const r = await ctx.db.execute(
    sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} and active and deleted_at is null`,
  );
  if (!r.rows.length) throw notFound('Creator');
}
export async function getCreativeTemplates(ctx: Ctx, brandId: string) {
  await checkBrand(ctx, brandId);
  const r = await ctx.db.execute(
    sql`select id,template from ugc_creative_templates where org_id=${ctx.orgId} and brand_id=${brandId} order by name limit 100`,
  );
  return {
    builtin: builtinCreativeTemplates,
    saved: r.rows.map((r) => ({ id: r.id, template: creativeTemplateSchema.parse(r.template) })),
  };
}
export async function saveCreativeTemplate(ctx: Ctx, brandId: string, template: CreativeTemplate) {
  await checkBrand(ctx, brandId);
  if (template.tracks.some((t) => t.kind === 'photo'))
    throw badRequest('Templates must not contain campaign-specific photo IDs. Add photos after applying.');
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} for update`);
    const r = await tx.execute(
      sql`select count(*)::int as count from ugc_creative_templates where org_id=${ctx.orgId} and brand_id=${brandId} and name<>${template.name}`,
    );
    if (Number(r.rows[0]?.count) >= 100)
      throw badRequest('Template library is limited to 100 saved templates per creator.');
    await tx.execute(
      sql`insert into ugc_creative_templates(org_id,brand_id,name,template) values(${ctx.orgId},${brandId},${template.name},${JSON.stringify(template)}::jsonb) on conflict(org_id,brand_id,name) do update set template=excluded.template,updated_at=now()`,
    );
  });
  return getCreativeTemplates(ctx, brandId);
}
export async function deleteCreativeTemplate(ctx: Ctx, brandId: string, id: string) {
  await checkBrand(ctx, brandId);
  await ctx.db.execute(
    sql`delete from ugc_creative_templates where org_id=${ctx.orgId} and brand_id=${brandId} and id=${id}`,
  );
  return getCreativeTemplates(ctx, brandId);
}
