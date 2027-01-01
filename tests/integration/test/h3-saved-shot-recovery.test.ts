import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { sql } from '@creatoros/db';
import { freshDb, makeOrg, testEnv } from '../src/helpers';

const inspection = vi.hoisted(() => ({ result: vi.fn() }));
vi.mock('../../../packages/services/src/h3', async (original) => ({
  ...(await original<typeof import('../../../packages/services/src/h3')>()),
  inspectSavedH3ShotForRecovery: inspection.result,
}));
import {
  agentConfigSchema,
  createBrand,
  recoverAgentSavedH3Shot,
  runDueAgentStudio,
  workflowStages,
} from '@creatoros/services';

it('recovers a verified prior shot atomically and does not regenerate images or submit a duplicate', async () => {
  const fresh = await freshDb();
  try {
    const { ctx } = await makeOrg(fresh.handle, testEnv(), 'H3 recovery');
    const brand = await createBrand(ctx, { name: 'Test creator' });
    const ids = Object.fromEntries(
      [
        'device',
        'root',
        'file',
        'project',
        'agent',
        'run',
        'production',
        'plan',
        'job',
        'prompt',
        'worker',
      ].map((k) => [k, randomUUID()]),
    ) as Record<string, string>;
    const hash = 'b'.repeat(64),
      subscription = 'a'.repeat(64),
      owner = ctx.userId!,
      org = ctx.orgId,
      db = ctx.db;
    await db.execute(sql`insert into ai_gateway_connections(org_id,enabled,mode,hosted_hash,hosted_owner,hosted_scopes,agent_exclusive)
      values(${org},true,'hosted',${subscription},${owner},ARRAY['agents.subscribe','agents.execute'],true)
      on conflict(org_id) do update set enabled=true,mode='hosted',hosted_hash=${subscription},hosted_owner=${owner},hosted_scopes=ARRAY['agents.subscribe','agents.execute'],agent_exclusive=true`);
    await db.execute(sql`insert into mcp_agent_subscriptions(id,org_id,owner_id,credential_hash,principal,callback_hash,callback_enc,verified_at,expires_at)
      values(${subscription},${org},${owner},${subscription},'test','callback','encrypted',now(),now()+interval '1 hour')`);
    await db.execute(
      sql`insert into devices(id,org_id,device_uuid,display_name) values(${ids.device},${org},${randomUUID()},'Test')`,
    );
    await db.execute(
      sql`insert into storage_roots(id,org_id,device_id,label,display_path,canonical_path) values(${ids.root},${org},${ids.device},'Test','D:/Test','D:/Test')`,
    );
    await db.execute(sql`insert into file_instances(id,org_id,root_id,device_id,canonical_path,display_path,file_name,file_type,size,availability,hash_alg,full_hash)
      values(${ids.file},${org},${ids.root},${ids.device},'D:/Test/image.png','D:/Test/image.png','image.png','IMAGE',16,'AVAILABLE','sha256',${hash})`);
    await db.execute(
      sql`insert into creative_projects(id,org_id,brand_id,title) values(${ids.project},${org},${brand.id},'Reference')`,
    );
    const base = agentConfigSchema.parse({
      name: 'Recovery',
      brandId: brand.id,
      subscriptionId: subscription,
      workflow: 'H3_SHORT',
      workerId: ids.worker,
      schedule: { kind: 'MANUAL', time: '00:00' },
      instructions: 'Reference video',
      skills: [],
      memory: [],
      projectId: null,
      aspect: '9:16',
      durationSec: 12,
      research: 'NONE',
      dailyTasks: 5,
      dailyImages: 2,
      vidiqCredits: 0,
    });
    const stages = workflowStages(base);
    const graph = stages.map((stage, index) => ({ stage, dependsOn: index ? [stages[index - 1]] : [] }));
    const config = agentConfigSchema.parse({ ...base, graph });
    const stage = workflowStages(config).indexOf('RENDER');
    expect(stage).toBeGreaterThanOrEqual(0);
    await db.execute(
      sql`insert into agent_definitions(id,org_id,owner_id,brand_id,name,config) values(${ids.agent},${org},${owner},${brand.id},'Recovery',${JSON.stringify(config)}::jsonb)`,
    );
    await db.execute(
      sql`insert into agent_definition_versions(agent_id,revision,config) values(${ids.agent},1,${JSON.stringify(config)}::jsonb)`,
    );
    await db.execute(
      sql`insert into production_runs(id,org_id,brand_id,local_day,target,state) values(${ids.production},${org},${brand.id},current_date,1,'PAUSED')`,
    );
    const settings = {
      segmentDispatch: true,
      segmentExecution: { index: 0, completed: [], built: [{}, {}] },
    };
    await db.execute(sql`insert into generation_jobs(id,org_id,project_id,provider,status,prompt_id,settings,error)
      values(${ids.job},${org},${ids.project},'comfyui-h3','FAILED',${ids.prompt},${JSON.stringify(settings)}::jsonb,'Shot 1 has no MP4. Previously completed shots remain saved.')`);
    await db.execute(sql`insert into production_plans(id,org_id,run_id,project_id,brand_id,payload,state,attempt,job_id)
      values(${ids.plan},${org},${ids.production},${ids.project},${brand.id},'{"reviewStage":"WAIT_VIDEO","assetIds":[]}'::jsonb,'REVIEW',1,${ids.job})`);
    const snapshot = { config, referenceFileIds: [] };
    await db.execute(sql`insert into agent_runs(id,agent_id,org_id,owner_id,brand_id,slot,revision,snapshot,state,stage,detail,project_id,production_run_id,plan_id)
      values(${ids.run},${ids.agent},${org},${owner},${brand.id},'test',1,${JSON.stringify(snapshot)}::jsonb,'BLOCKED',${stage},'Reviewed image changed. Do not render.',${ids.project},${ids.production},${ids.plan})`);
    const proof = {
      jobId: ids.job,
      promptId: ids.prompt,
      settings,
      index: 0,
      output: { node: '25', filename: 'finished.mp4', subfolder: 'out', type: 'output' },
      images: [{ fileId: ids.file, sha256: hash }],
    };
    inspection.result.mockResolvedValueOnce({
      ...proof,
      images: [{ fileId: ids.file, sha256: 'c'.repeat(64) }],
    });
    await expect(recoverAgentSavedH3Shot(ctx, ids.run!, ids.job!)).rejects.toThrow('indexed image changed');
    const before = await db.execute(sql`select state from agent_runs where id=${ids.run}`);
    expect(before.rows[0]?.state).toBe('BLOCKED');
    inspection.result.mockResolvedValue(proof);
    expect(await recoverAgentSavedH3Shot(ctx, ids.run!, ids.job!)).toMatchObject({
      state: 'ACTIVE',
      recoveredShot: 1,
    });
    const observed =
      await db.execute(sql`select r.state as run_state,r.snapshot->>'h3RecoveredJobId' as recovered,p.state as plan_state,
      j.status as job_state,j.prompt_id,pr.state as production_state from agent_runs r join production_plans p on p.id=r.plan_id
      join generation_jobs j on j.id=p.job_id join production_runs pr on pr.id=p.run_id where r.id=${ids.run}`);
    expect(observed.rows[0]).toMatchObject({
      run_state: 'ACTIVE',
      recovered: ids.job,
      plan_state: 'WAIT_VIDEO',
      job_state: 'RUNNING',
      prompt_id: ids.prompt,
      production_state: 'ACTIVE',
    });
    await expect(recoverAgentSavedH3Shot(ctx, ids.run!, ids.job!)).rejects.toThrow();
    await runDueAgentStudio(db, ctx.env);
    const after = await db.execute(sql`select state,detail from agent_runs where id=${ids.run}`);
    expect(after.rows[0]).toMatchObject({ state: 'ACTIVE', detail: 'Waiting for indexed H3 output.' });
    const counts =
      await db.execute(sql`select (select count(*)::int from generation_jobs where project_id=${ids.project}) as jobs,
      (select count(*)::int from agent_tasks where agent_run_id=${ids.run}) as tasks`);
    expect(counts.rows[0]).toMatchObject({ jobs: 1, tasks: 0 });
  } finally {
    await fresh.drop();
  }
}, 180000);
