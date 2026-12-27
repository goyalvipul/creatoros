import { createHash, randomUUID } from 'node:crypto';
import { sql, type Executor } from '@creatoros/db';
import { mkdir, mkdtemp, readFile, writeFile, rm, rename, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openAgentFile } from './agent-file';
import { type Ctx, type Db, type ServiceEnv, systemCtx, conflict, notFound } from './types';
const exec = promisify(execFile);
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const formats = 'mov,matroska,avi,mpegts,mpeg,flv';
const io = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', formats];
export function seoSampleTimes(duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) throw Error('Invalid video duration.');
  return Array.from({ length: 16 }, (_, i) => Math.min(duration * 0.99, (duration * (i + 0.5)) / 16));
}
export async function seoFileFingerprint(db: Executor, orgId: string, fileId: string) {
  const [f] = rows<{ fingerprint: string }>(
    await db.execute(sql`select md5(concat_ws('|',size::text,mtime::text,full_hash,media_object_id::text)) as fingerprint
    from file_instances where org_id=${orgId} and id=${fileId} and archived_at is null and availability='AVAILABLE' and file_type='VIDEO' and size>0`),
  );
  if (!f) throw notFound('Available SEO video');
  return f.fingerprint;
}
function evidencePath(env: ServiceEnv, orgId: string, requestId: string) {
  return join(env.attachmentsDir, 'seo-evidence', orgId, requestId + '.json');
}
type EvidenceTiming = { transferMs: number; visualMs: number; audioMs: number; totalMs: number };
type Evidence = {
  timing: EvidenceTiming;
  fingerprint: string;
  duration: number;
  sampleSeconds: number[];
  audio: string;
  transcript: unknown;
  frames: { second: number; mime: string; base64: string }[];
};
export async function prepareSeoEvidence(
  ctx: Ctx,
  fileId: string,
  onProgress?: (message: string) => Promise<void>,
): Promise<Evidence> {
  const started = Date.now();
  const fingerprint = await seoFileFingerprint(ctx.db, ctx.orgId, fileId);
  const dir = await mkdtemp(join(tmpdir(), 'kk-seo-'));
  const ffmpeg = ctx.env.processEnv.UGC_FFMPEG || 'ffmpeg';
  try {
    const input = join(dir, 'input');
    await onProgress?.('Reading original video from project storage');
    const signal = AbortSignal.timeout(10 * 60_000);
    const src = await openAgentFile(ctx.db, ctx.env, ctx.orgId, fileId, (url, init) =>
      fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }),
    );
    await pipeline(
      Readable.fromWeb(src.body as import('node:stream/web').ReadableStream<Uint8Array>),
      createWriteStream(input, { mode: 0o600 }),
      { signal },
    );
    if ((await stat(input)).size !== src.size) throw Error('Incomplete original video.');
    const transferMs = Date.now() - started;
    const visualStarted = Date.now();
    const probe = JSON.parse(
      (
        await exec(
          'ffprobe',
          ['-v', 'error', ...io, '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', input],
          { timeout: 30_000, maxBuffer: 64 * 1024 },
        )
      ).stdout,
    ) as { format?: { duration?: string }; streams?: { codec_type: string }[] };
    if (!probe.streams?.some((s) => s.codec_type === 'video')) throw Error('No video stream.');
    const duration = Number(probe.format?.duration);
    const sampleSeconds = seoSampleTimes(duration);
    await onProgress?.('Extracting visual evidence and analyzing audio in parallel');
    const visual = async () => {
      for (const [i, sec] of sampleSeconds.entries()) {
        const dest = join(dir, 'cell-' + String(i).padStart(2, '0') + '.jpg');
        const extract = (at: number) =>
          exec(
            ffmpeg,
            [
              '-nostdin',
              '-v',
              'error',
              '-y',
              '-threads',
              '1',
              ...io,
              '-ss',
              String(at),
              '-i',
              input,
              '-frames:v',
              '1',
              '-vf',
              'scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2',
              '-q:v',
              '4',
              dest,
            ],
            { timeout: 30_000, maxBuffer: 64 * 1024 },
          );
        await extract(sec);
        if (!(await stat(dest).catch(() => null))?.size) {
          const earlier = i === 0 ? 0 : sampleSeconds[i - 1]!;
          await extract(earlier);
          sampleSeconds[i] = earlier;
        }
      }
      await exec(
        ffmpeg,
        [
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-framerate',
          '1',
          '-start_number',
          '0',
          '-i',
          join(dir, 'cell-%02d.jpg'),
          '-vf',
          'tile=2x2',
          '-frames:v',
          '4',
          '-q:v',
          '5',
          join(dir, 'sheet-%02d.jpg'),
        ],
        { timeout: 30_000, maxBuffer: 64 * 1024 },
      );
      const frames = [];
      for (let i = 0; i < 4; i++) {
        const bytes = await readFile(join(dir, 'sheet-' + String(i + 1).padStart(2, '0') + '.jpg'));
        frames.push({ second: sampleSeconds[i * 4]!, mime: 'image/jpeg', base64: bytes.toString('base64') });
      }
      return { frames, visualMs: Date.now() - visualStarted };
    };
    const transcribe = async () => {
      const audioStarted = Date.now();
      let audio = 'NO_AUDIO',
        transcript: unknown = null;
      if (probe.streams?.some((s) => s.codec_type === 'audio')) {
        const env = ctx.env.processEnv;
        audio = 'TRANSCRIPTION_NOT_CONFIGURED';
        if (env.UGC_WHISPER_PYTHON && env.UGC_WHISPER_MODEL && env.UGC_CREATIVE_RENDERER) {
          try {
            const wav = join(dir, 'speech.wav'),
              out = join(dir, 'words.json');
            await exec(
              ffmpeg,
              [
                '-nostdin',
                '-v',
                'error',
                '-y',
                ...io,
                '-i',
                input,
                '-vn',
                '-ac',
                '1',
                '-ar',
                '16000',
                '-c:a',
                'pcm_s16le',
                wav,
              ],
              { timeout: 120_000, maxBuffer: 64 * 1024 },
            );
            await exec(
              env.UGC_WHISPER_PYTHON,
              [
                join(dirname(env.UGC_CREATIVE_RENDERER), 'transcribe.py'),
                wav,
                out,
                String(Math.ceil(duration * 30)),
                'auto',
              ],
              {
                timeout: 5 * 60_000,
                maxBuffer: 64 * 1024,
                env: {
                  ...process.env,
                  UGC_WHISPER_MODEL: env.UGC_WHISPER_MODEL,
                  HF_HUB_OFFLINE: '1',
                  TRANSFORMERS_OFFLINE: '1',
                },
              },
            );
            transcript = JSON.parse(await readFile(out, 'utf8'));
            audio = 'TRANSCRIBED_LOCAL_WHISPER';
          } catch {
            audio = 'TRANSCRIPTION_FAILED';
          }
        }
      }
      return { audio, transcript, audioMs: Date.now() - audioStarted };
    };
    const [v, a] = await Promise.allSettled([visual(), transcribe()]);
    if (v.status === 'rejected') throw v.reason;
    if (a.status === 'rejected') throw a.reason;
    const { frames, visualMs } = v.value;
    const { audio, transcript, audioMs } = a.value;
    if (fingerprint !== (await seoFileFingerprint(ctx.db, ctx.orgId, fileId)))
      throw conflict('Video changed while preparing evidence.');
    return {
      fingerprint,
      duration,
      sampleSeconds,
      audio,
      transcript,
      frames,
      timing: { transferMs, visualMs, audioMs, totalMs: Date.now() - started },
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
// Claim one queued task atomically. A stale attempt may be recovered after its lease,
// but results are attached only by the current preparation token.
export async function prepareQueuedSeoEvidence(db: Db, env: ServiceEnv) {
  const [task] = rows<{
    id: string;
    org_id: string;
    file_id: string;
    token: string;
    owner_id: string;
    project_id: string;
    brand_id: string;
  }>(
    await db.execute(sql`
    with candidate as (
      select t.id from agent_tasks t
      join mcp_agent_subscriptions s on s.id=t.subscription_id and s.org_id=t.org_id
      join ai_gateway_connections g on g.org_id=t.org_id
      where s.revoked_at is null and s.expires_at>now() and g.enabled and g.hosted_hash=t.credential_hash
      and g.hosted_owner=t.owner_id and g.mode='hosted' and 'frames.read'=any(g.hosted_scopes)
      and t.state='QUEUED' and t.task_type='SEO_GENERATION'
      and t.input->>'preparedEvidence'='true' and not (t.creator_context ? 'seoEvidence')
      and (t.deadline_at>now() or (t.attempts=0 and t.input->>'projectSeo'='true')) and (not (t.creator_context ? 'seoPreparingAt') or
        (t.creator_context->>'seoPreparingAt')::timestamptz<now()-interval '20 minutes')
      and not exists(select 1 from workflow_resource_settings q where q.org_id=t.org_id and q.paused)
      and (t.agent_run_id is null or exists(select 1 from agent_runs r where r.id=t.agent_run_id and r.state='ACTIVE'))
      order by t.created_at limit 1 for update of t skip locked
    ) update agent_tasks t set creator_context=t.creator_context||jsonb_build_object('seoPreparingAt',now()::text,'seoPreparationStartedAt',now()),
      progress='Preparing local video frames and audio' from candidate where t.id=candidate.id
      returning t.id,t.org_id,t.owner_id,t.project_id,t.brand_id,t.input->>'fileId' as file_id,t.creator_context->>'seoPreparingAt' as token`),
  );
  if (!task) return { prepared: false };
  const ctx = systemCtx({ db, env }, task.org_id);
  const receipt = randomUUID();
  const path = evidencePath(env, task.org_id, receipt);
  const preparationStarted = Date.now();
  try {
    const fingerprint = await seoFileFingerprint(db, task.org_id, task.file_id);
    const audioConfig = createHash('sha256')
      .update(
        JSON.stringify([
          env.processEnv.UGC_WHISPER_PYTHON ?? null,
          env.processEnv.UGC_WHISPER_MODEL ?? null,
          env.processEnv.UGC_CREATIVE_RENDERER ?? null,
        ]),
      )
      .digest('hex');
    const [cached] = rows<{ metadata: Record<string, unknown> }>(
      await db.execute(sql`
      select creator_context->'seoEvidence' as metadata from agent_tasks
      where org_id=${task.org_id} and owner_id=${task.owner_id} and project_id=${task.project_id}
        and brand_id=${task.brand_id} and id<>${task.id} and input->>'fileId'=${task.file_id}
        and creator_context->'seoEvidence'->>'fingerprint'=${fingerprint}
        and creator_context->'seoEvidence'->>'cacheVersion'='1'
        and creator_context->'seoEvidence'->>'audioConfig'=${audioConfig}
        and creator_context->'seoEvidence'->>'audio'<>'TRANSCRIPTION_FAILED'
      order by created_at desc limit 1
    `),
    );
    if (cached) {
      const valid = await readSeoEvidence(ctx, task.id, task.file_id, cached.metadata)
        .then((value) => value.frames.length === 4 && value.frames.every((f) => !!f.base64))
        .catch(() => false);
      if (valid) {
        await db.execute(sql`update agent_tasks set creator_context=(creator_context-'seoPreparingAt')||
          jsonb_build_object('seoEvidence',${JSON.stringify(cached.metadata)}::jsonb,
            'seoPreparedAt',now(),'seoTiming',${JSON.stringify({ cacheHit: true, totalMs: Date.now() - preparationStarted })}::jsonb),
          progress='Reused verified video evidence; waiting for ChatGPT'
          where id=${task.id} and state='QUEUED' and creator_context->>'seoPreparingAt'=${task.token}`);
        return { prepared: true, cacheHit: true };
      }
    }
    const evidence = await prepareSeoEvidence(ctx, task.file_id, async (progress) => {
      await db.execute(
        sql`update agent_tasks set progress=${progress} where id=${task.id} and state='QUEUED' and creator_context->>'seoPreparingAt'=${task.token}`,
      );
    });
    const { frames, timing, ...metadata } = evidence;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + '.' + Date.now() + '.tmp';
    await writeFile(temporary, JSON.stringify({ frames }), { mode: 0o600 });
    await rename(temporary, path);
    await db.execute(sql`update agent_tasks set creator_context=(creator_context-'seoPreparingAt')||${JSON.stringify({ seoEvidence: { ...metadata, receipt, cacheVersion: '1', audioConfig }, seoTiming: { ...timing, cacheHit: false }, seoPreparedAt: new Date().toISOString() })}::jsonb,
      progress='Video evidence prepared; waiting for ChatGPT' where id=${task.id} and state='QUEUED' and creator_context->>'seoPreparingAt'=${task.token}`);
    return { prepared: true };
  } catch {
    await db.execute(sql`update agent_tasks set creator_context=creator_context||jsonb_build_object('seoTiming',jsonb_build_object('totalMs',${Date.now() - preparationStarted})),state='FAILED',error_code='SEO_EVIDENCE_FAILED',progress='Could not read or decode the original video. Check source storage and retry.',terminal_at=now()
      where id=${task.id} and state='QUEUED' and creator_context->>'seoPreparingAt'=${task.token}`);
    return { prepared: false, failed: true };
  }
}
export async function readSeoEvidence(ctx: Ctx, requestId: string, fileId: string, metadata: unknown) {
  const m = metadata as { fingerprint?: string; receipt?: string } | undefined;
  if (
    !m?.receipt ||
    !/^[0-9a-f-]{36}$/.test(m.receipt) ||
    !m.fingerprint ||
    m.fingerprint !== (await seoFileFingerprint(ctx.db, ctx.orgId, fileId))
  )
    throw conflict('SEO video changed or evidence is unavailable.');
  return JSON.parse(await readFile(evidencePath(ctx.env, ctx.orgId, m.receipt ?? requestId), 'utf8')) as {
    frames: Evidence['frames'];
  };
}
