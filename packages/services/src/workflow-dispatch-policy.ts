import { sql, type Executor } from '@creatoros/db';

/** Recheck owner policies under the existing GPU row lock, immediately before claiming
 * a queued native render. Running jobs are never modified. Manual jobs retain their
 * separate explicit execution contract. */
export async function nativeRenderPolicyAllows(
  db: Executor, orgId: string, jobId: string, workerId: string, kind: 'H3' | 'LTX',
) {
  const result = await db.execute(sql`
    select exists(
      select 1 from generation_jobs j
      join agent_runs a on a.production_run_id::text=j.settings->>'productionRunId' and a.org_id=j.org_id
      left join workflow_gpu_policies p on p.worker_id=${workerId} and p.org_id=j.org_id
      where j.id=${jobId} and j.org_id=${orgId}
        and (p.worker_id is not null or a.snapshot->'config'->>'workerMode'='AUTO')
        and case when ${kind}='LTX' then not coalesce(p.ltx_enabled,false)
          else p.h3_max_seconds is null
            or jsonb_typeof(j.settings->'segments') is distinct from 'array'
            or exists(select 1 from jsonb_array_elements(
                case when jsonb_typeof(j.settings->'segments')='array' then j.settings->'segments' else '[]'::jsonb end
              ) as segment
              where case when jsonb_typeof(segment->'durationSec')='number'
                then (segment->>'durationSec')::numeric>p.h3_max_seconds
                else true end)
          end
    ) as blocked
  `);
  return !(result as {rows:{blocked:boolean}[]}).rows[0]?.blocked;
}
