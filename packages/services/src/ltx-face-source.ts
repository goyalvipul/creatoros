import { sql } from '@creatoros/db';
import { listGpuWorkers, openLtxVideo, selectLtxPlaybackOutput } from './comfy';
import type { SavedVideo } from './ltx-history';
import { badRequest, notFound, type Ctx } from './types';

type Machine = {
  id: string;
  label: string;
  deviceName?: string | null;
  enabled: boolean;
  reportedVramGb: number | null;
  expectedVramGb: number | null;
};

export function ltxFaceTarget<T extends Machine>(workers: T[]) {
  const eligible = workers.filter(
    (w) =>
      w.enabled &&
      /(?:^|\D)3090(?:\D|$)/.test(w.label + ' ' + (w.deviceName ?? '')) &&
      (w.reportedVramGb ?? w.expectedVramGb ?? 0) >= 24,
  );
  return eligible.length === 1 ? eligible[0]! : null;
}

export async function resolveLtxFaceSource(ctx: Ctx, id: string) {
  const result = await ctx.db
    .execute(sql`select j.id,j.status,j.project_id as "projectId",p.brand_id as "brandId",j.settings
    from generation_jobs j left join creative_projects p on p.id=j.project_id and p.org_id=j.org_id and p.deleted_at is null
    where j.id=${id} and j.org_id=${ctx.orgId} and j.provider='comfyui-ltx'`);
  const job = result.rows[0] as
    | {
        id: string;
        status: string;
        projectId: string | null;
        brandId: string | null;
        settings: { workerId?: string; workerLabel?: string; outputs?: SavedVideo[] };
      }
    | undefined;
  if (!job || job.status !== 'SUCCEEDED') throw notFound('Completed LTX video');
  const video = selectLtxPlaybackOutput(job.settings.outputs ?? []);
  if (!video || !job.settings.workerId) throw badRequest('This LTX job has no recorded final MP4.');
  return {
    id: job.id,
    brandId: job.brandId,
    sourceWorkerId: job.settings.workerId,
    sourceWorkerLabel: job.settings.workerLabel ?? 'Source PC',
    filename: video.filename,
    video,
  };
}

export async function ltxFaceSource(ctx: Ctx, id: string) {
  const source = await resolveLtxFaceSource(ctx, id);
  const worker = ltxFaceTarget(await listGpuWorkers(ctx));
  const result = await ctx.db.execute(
    sql`select id,status,error,settings from generation_jobs where org_id=${ctx.orgId} and provider='comfyui-h3' and settings->'faceRefine'->>'sourceLtxJobId'=${id} order by created_at desc limit 20`,
  );
  const jobs = (
    result.rows as {
      id: string;
      status: string;
      error: string | null;
      settings: { faceRefine: unknown; progress?: unknown };
    }[]
  ).map((j) => ({
    id: j.id,
    status: j.status,
    error: j.error,
    face: j.settings.faceRefine,
    progress: j.settings.progress,
  }));
  return {
    id: source.id,
    brandId: source.brandId,
    filename: source.filename,
    sourceWorkerLabel: source.sourceWorkerLabel,
    target: worker ? { id: worker.id, label: worker.label, lastOk: worker.lastOk } : null,
    jobs,
  };
}

export async function readLtxFaceSource(ctx: Ctx, id: string, limit: number) {
  const source = await resolveLtxFaceSource(ctx, id);
  const { upstream, filename, video, workerId } = await openLtxVideo(ctx.db, ctx.orgId, id);
  if (
    upstream.status !== 200 ||
    !upstream.body ||
    filename !== source.filename ||
    workerId !== source.sourceWorkerId ||
    video.subfolder !== source.video.subfolder ||
    video.node !== source.video.node ||
    video.type !== source.video.type
  ) {
    await upstream.body?.cancel().catch(() => undefined);
    throw badRequest('The completed LTX output is unavailable on its rendering PC.');
  }
  const declared = Number(upstream.headers.get('content-length') ?? 0);
  if (declared > limit) {
    await upstream.body.cancel();
    throw badRequest('LTX output exceeds the 250 MB refinement source limit.');
  }
  const chunks: Buffer[] = [];
  const reader = upstream.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw badRequest('LTX output exceeds the 250 MB refinement source limit.');
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!size || (declared > 0 && size !== declared)) throw badRequest('Incomplete LTX output transfer.');
  return { bytes: Buffer.concat(chunks, size), name: filename };
}
