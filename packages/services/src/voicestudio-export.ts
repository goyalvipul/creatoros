import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sql, type Db } from '@creatoros/db';
import { readAgentFileBytes } from './agent-file';
import { importBinaryMedia } from './gateway-media';
import { systemCtx, type ServiceEnv } from './types';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const OUTPUT_ROOT = String.raw`D:\VoiceStudio\sounds`;
const PROVIDER = 'comfyui-voicestudio-tts';
const MAX_WAV = 16 * 1024 * 1024;

type Root = { id: string; displayPath: string; state: string; deviceState: string };
type ExportJob = {
  id: string;
  orgId: string;
  projectId: string;
  brandId: string | null;
  projectTitle: string;
  audioSha256: string;
};

const normalized = (value: string) =>
  value.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();

export function voiceStudioOutputRoot(roots: Root[]) {
  const matches = roots.filter((root) => normalized(root.displayPath) === normalized(OUTPUT_ROOT));
  if (matches.length !== 1)
    return { root: null, reason: 'Index exactly one D:\\VoiceStudio\\sounds folder on the intended RTX 3060 machine.' };
  const root = matches[0]!;
  if (root.state !== 'ACTIVE' || root.deviceState !== 'ONLINE')
    return { root: null, reason: 'VoiceStudio output machine or folder is offline. Waiting for reconnection.' };
  return { root, reason: null };
}

export function voiceStudioExportName(projectTitle: string) {
  const safe = projectTitle.replace(/[^a-zA-Z0-9 _-]/g, '_').trim().slice(0, 70).trim();
  return 'voice-' + (safe || 'project') + '.wav';
}

async function setState(db: Db, job: ExportJob, state: 'WAITING' | 'NEEDS_REVIEW', error: string) {
  const allowed = state === 'WAITING' ? sql`('PENDING','WAITING')` : sql`('EXPORTING')`;
  await db.execute(sql`update generation_jobs set
    settings=settings||${JSON.stringify({ voiceLibraryState: state, voiceLibraryError: error })}::jsonb,
    updated_at=now() where id=${job.id} and org_id=${job.orgId} and provider=${PROVIDER}
    and settings->>'voiceLibraryState' in ${allowed}`);
}

/** Durable post-completion export. Never holds a GPU reservation or deletes the source. */
export async function exportPendingVoiceStudioAudio(db: Db, env: ServiceEnv) {
  // A crashed worker may have written the file already. Do not automatically repeat uncertain writes.
  await db.execute(sql`update generation_jobs set
    settings=settings||${JSON.stringify({
      voiceLibraryState: 'NEEDS_REVIEW',
      voiceLibraryError: 'An export was interrupted. Inspect the destination before attempting another copy.',
    })}::jsonb,updated_at=now()
    where provider=${PROVIDER} and settings->>'voiceLibraryState'='EXPORTING'
      and (settings->>'voiceLibraryStartedAt')::timestamptz < now()-interval '15 minutes'`);
  const jobs = rows<ExportJob>(await db.execute(sql`
    select j.id,j.org_id as "orgId",j.project_id as "projectId",p.brand_id as "brandId",
      p.title as "projectTitle",j.settings->>'audioSha256' as "audioSha256"
    from generation_jobs j join creative_projects p on p.id=j.project_id and p.org_id=j.org_id
    where j.provider=${PROVIDER} and j.status='SUCCEEDED' and p.deleted_at is null
      and j.settings->>'voiceLibraryState' in ('PENDING','WAITING')
    order by j.updated_at limit 5`));
  let saved = 0;
  for (const job of jobs) {
    if (!job.brandId) {
      await setState(db, job, 'WAITING', 'Assign a creator to this production project first.');
      continue;
    }
    const roots = rows<Root>(await db.execute(sql`
      select r.id,r.display_path as "displayPath",r.state,d.state as "deviceState"
      from storage_roots r join devices d on d.id=r.device_id and d.org_id=r.org_id
      where r.org_id=${job.orgId} and r.retired_at is null and r.path_os='windows'`));
    const target = voiceStudioOutputRoot(roots);
    if (!target.root) {
      await setState(db, job, 'WAITING', target.reason ?? 'Output folder is unavailable.');
      continue;
    }
    const claimed = rows<{ id: string }>(await db.execute(sql`update generation_jobs set
      settings=settings||${JSON.stringify({
        voiceLibraryState: 'EXPORTING',
        voiceLibraryError: null,
        voiceLibraryStartedAt: new Date().toISOString(),
        voiceLibraryRootId: target.root.id,
      })}::jsonb,updated_at=now()
      where id=${job.id} and org_id=${job.orgId} and provider=${PROVIDER} and status='SUCCEEDED'
        and settings->>'voiceLibraryState' in ('PENDING','WAITING') returning id`));
    if (!claimed.length) continue;
    try {
      const bytes = await readFile(resolve(env.attachmentsDir, 'voices', job.orgId, job.id + '.denoise-v1.wav'));
      if (!bytes.length || bytes.length > MAX_WAV || createHash('sha256').update(bytes).digest('hex') !== job.audioSha256)
        throw new Error('The stored WAV did not pass checksum validation.');
      const imported = await importBinaryMedia(
        systemCtx({ db, env }, job.orgId),
        {
          rootId: target.root.id,
          brandId: job.brandId,
          projectId: job.projectId,
          fileName: voiceStudioExportName(job.projectTitle),
          mime: 'audio/wav',
          voiceProjectFolder: true,
        },
        job.id,
        'AUDIO',
        bytes,
      );
      const verified = await readAgentFileBytes(db, env, job.orgId, imported.fileId, MAX_WAV);
      if (createHash('sha256').update(verified.bytes).digest('hex') !== job.audioSha256)
        throw new Error('The exported WAV did not pass read-back checksum validation.');
      await db.execute(sql`update generation_jobs set
        settings=settings||${JSON.stringify({
          voiceLibraryState: 'SAVED',
          voiceLibraryError: null,
          voiceLibraryFileId: imported.fileId,
          voiceLibraryAssetId: imported.assetId,
        })}::jsonb,updated_at=now() where id=${job.id} and org_id=${job.orgId}
          and settings->>'voiceLibraryState'='EXPORTING'`);
      saved++;
    } catch {
      await setState(db, job, 'NEEDS_REVIEW', 'Export could not be verified. The server WAV is safe; inspect the scanner folder and Library before retrying.');
    }
  }
  return { checked: jobs.length, saved };
}
