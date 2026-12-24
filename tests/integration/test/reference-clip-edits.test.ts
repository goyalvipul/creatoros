import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from '@creatoros/db';
import { createBrand, runDueReferenceClipEdits, listReferenceClipPlans } from '@creatoros/services';
import { freshDb, makeOrg, testEnv } from '../src/helpers';

it('claims a failed clip once across workers and retains the original', async () => {
  const fresh = await freshDb(),
    env = testEnv();
  try {
    const { ctx } = await makeOrg(fresh.handle, env, 'Clip edits');
    const brand = await createBrand(ctx, { name: 'Ananya' });
    const ids = Object.fromEntries(
      ['device', 'root', 'file', 'project', 'agent', 'run', 'production', 'plan', 'job', 'edit'].map((k) => [
        k,
        randomUUID(),
      ]),
    ) as Record<string, string>;
    const db = ctx.db,
      org = ctx.orgId,
      owner = ctx.userId!;
    await db.execute(
      sql`insert into devices(id,org_id,device_uuid,display_name) values(${ids.device},${org},${randomUUID()},'Test')`,
    );
    await db.execute(sql`insert into storage_roots(id,org_id,device_id,label,display_path,canonical_path)
    values(${ids.root},${org},${ids.device},'Test','D:/KemokemProcessing','D:/KemokemProcessing')`);
    await db.execute(sql`insert into file_instances(id,org_id,root_id,device_id,canonical_path,display_path,file_name,file_type)
    values(${ids.file},${org},${ids.root},${ids.device},'D:/original.mp4','D:/original.mp4','original.mp4','VIDEO')`);
    await db.execute(
      sql`insert into creative_projects(id,org_id,brand_id,title) values(${ids.project},${org},${brand.id},'Reference')`,
    );
    await db.execute(sql`insert into agent_definitions(id,org_id,owner_id,brand_id,name,config)
    values(${ids.agent},${org},${owner},${brand.id},'Test','{}')`);
    await db.execute(
      sql`insert into agent_definition_versions(agent_id,revision,config) values(${ids.agent},1,'{}')`,
    );
    await db.execute(sql`insert into agent_runs(id,agent_id,org_id,owner_id,brand_id,slot,revision,snapshot,state,project_id)
    values(${ids.run},${ids.agent},${org},${owner},${brand.id},'test',1,jsonb_build_object('telegramInputId','test'),'BLOCKED',${ids.project})`);
    await db.execute(
      sql`insert into production_runs(id,org_id,brand_id,local_day,target) values(${ids.production},${org},${brand.id},current_date,1)`,
    );
    await db.execute(sql`insert into production_plans(id,org_id,run_id,project_id,brand_id,payload)
    values(${ids.plan},${org},${ids.production},${ids.project},${brand.id},'{"assetIds":[],"assets":[],"form":{"segments":[{"prompt":"original","images":[],"durationSec":2}]}}')`);
    await db.execute(sql`insert into generation_jobs(id,org_id,project_id,provider,status)
    values(${ids.job},${org},${ids.project},'comfyui-h3','FAILED')`);
    const originalJob = randomUUID();
    await db.execute(sql`insert into generation_jobs(id,org_id,project_id,provider,status)
    values(${originalJob},${org},${ids.project},'comfyui-h3','SUCCEEDED')`);
    await db.execute(sql`update production_plans set job_id=${originalJob} where id=${ids.plan}`);
    await db.execute(sql`update agent_runs set plan_id=${ids.plan} where id=${ids.run}`);
    await db.execute(sql`insert into generation_outputs(org_id,job_id,file_instance_id,output_role)
    values(${org},${originalJob},${ids.file},'final')`);
    const plans = await listReferenceClipPlans(ctx);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.segments[0]?.prompt).toBe('original');
    expect(await listReferenceClipPlans({ ...ctx, userId: randomUUID() })).toHaveLength(0);
    await db.execute(sql`insert into reference_clip_edits(id,org_id,owner_id,run_id,plan_id,project_id,brand_id,segment_index,
    original_file_id,clip_job_id,root_id,durations,assembly,state)
    values(${ids.edit},${org},${owner},${ids.run},${ids.plan},${ids.project},${brand.id},0,
    ${ids.file},${ids.job},${ids.root},'[2]'::jsonb,'{}'::jsonb,'WAIT_CLIP')`);
    const workers = await Promise.all([runDueReferenceClipEdits(db, env), runDueReferenceClipEdits(db, env)]);
    expect(workers.reduce((n, v) => n + v.processed, 0)).toBe(1);
    const result = (await db.execute(
      sql`select state,lease,original_file_id as "original" from reference_clip_edits where id=${ids.edit}`,
    )) as unknown as { rows: { state: string; lease: string | null; original: string }[] };
    expect(result.rows[0]).toEqual({ state: 'FAILED', lease: null, original: ids.file });
  } finally {
    await fresh.drop();
  }
}, 180000);
