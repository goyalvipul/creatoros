import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { sql } from '@creatoros/db';
import { AppError, type Ctx } from './types';
import { openLtxVideo } from './comfy';
import { openQwenAudio } from './qwen';
import { readAgentFileBytes } from './agent-file';
import {
  ugcAssemblyInput,
  processUgcMedia,
  audioSignal,
  probe,
  type SmartAssemblyOptions,
  type UgcAssembly,
} from './ugc-media-core';
export { ugcAssemblyInput, audioSignal, type SmartAssemblyOptions } from './ugc-media-core';

const exec = promisify(execFile);
const uuid = z.uuid();
const busy = new Set<string>();
const fail = (message: string) => new AppError(400, 'UGC_ASSEMBLY', message);
/** Compare decoded waveforms, not speaker identity. Allow gain differences and a small timing offset. */
export function comparePcm(source: Buffer, output: Buffer, rate = 4000) {
  const n = Math.floor(source.length / 2),
    m = Math.floor(output.length / 2);
  if (n < rate / 4 || m < rate / 4) return null;
  function score(lag: number, stride: number) {
    const lo = Math.max(0, -lag),
      hi = Math.min(n, m - lag);
    if (hi - lo < n * 0.9) return -1;
    let xy = 0,
      xx = 0,
      yy = 0,
      xsum = 0,
      ysum = 0,
      count = 0;
    for (let i = lo; i < hi; i += stride) {
      const x = source.readInt16LE(i * 2),
        y = output.readInt16LE((i + lag) * 2);
      xy += x * y;
      xx += x * x;
      yy += y * y;
      xsum += x;
      ysum += y;
      count++;
    }
    const denom = Math.sqrt(
      Math.max(0, xx - (xsum * xsum) / count) * Math.max(0, yy - (ysum * ysum) / count),
    );
    return denom > 0 ? (xy - (xsum * ysum) / count) / denom : -1;
  }
  let best = -1,
    lag = 0;
  for (let l = -rate / 2; l <= rate / 2; l += 4) {
    const v = score(l, 8);
    if (v > best) {
      best = v;
      lag = l;
    }
  }
  const center = lag;
  best = -1;
  for (let l = center - 8; l <= center + 8; l++) {
    const v = score(l, 1);
    if (v > best) {
      best = v;
      lag = l;
    }
  }
  if (best < 0) return null;
  return {
    correlation: Math.round(best * 1000) / 1000,
    offsetMs: Math.round((lag / rate) * 1000),
    sourceDurationSec: n / rate,
    outputDurationSec: m / rate,
  };
}
async function compareAudio(source: string, output: string) {
  async function pcm(path: string) {
    const { stdout } = await exec(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        path,
        '-map',
        '0:a:0',
        '-t',
        '12',
        '-ac',
        '1',
        '-ar',
        '4000',
        '-f',
        's16le',
        '-',
      ],
      { encoding: 'buffer', timeout: 30000, maxBuffer: 512 * 1024 },
    );
    return Buffer.from(stdout);
  }
  return comparePcm(await pcm(source), await pcm(output));
}
const input = (path: string) => ['-protocol_whitelist', 'file,pipe', '-i', path];
async function responseBytes(response: Response, limit: number) {
  if (!response.ok || !response.body) throw fail('Cannot read generated video.');
  const reader = response.body.getReader(),
    chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw fail('Generated video exceeds assembly size limit.');
      chunks.push(Buffer.from(part.value));
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function validateUgcMedia(ctx: Ctx, body: UgcAssembly) {
  const project = await ctx.db.execute(
    sql`select id from creative_projects where id=${body.projectId} and org_id=${ctx.orgId} and deleted_at is null`,
  );
  if (!project.rows.length) throw fail('Production project not found.');
  const jobIds = [
    ...new Set(body.clips.flatMap((s) => [s.jobId, s.voiceJobId].filter((x): x is string => !!x))),
  ];
  for (const clip of body.clips.filter((s) => s.animationId)) {
    const r = await ctx.db.execute(
      sql`select id from animation_jobs where id=${clip.animationId} and org_id=${ctx.orgId} and project_id=${body.projectId} and status='READY' and recipe->>'standaloneAspect'='9:16' and (recipe->'composition'->>'durationFrames')::int=${Math.round(clip.duration * 30)}`,
    );
    if (!r.rows.length) throw fail('Missing successful project animation: ' + clip.id);
  }
  for (const id of jobIds) {
    const row = await ctx.db.execute(
      sql`select id from generation_jobs where id=${id} and org_id=${ctx.orgId} and project_id=${body.projectId} and status='SUCCEEDED'`,
    );
    if (!row.rows.length) throw fail('Missing successful project job: ' + id);
  }
}
export function ugcMediaNames(body: UgcAssembly) {
  return [
    ...body.clips.flatMap((s, i) => ['source-' + i, ...(s.voiceJobId ? ['voice-' + i] : [])]),
    ...(body.musicId ? ['music'] : []),
    ...(body.roomtoneId ? ['roomtone'] : []),
    ...(body.sfxId ? ['sfx'] : []),
  ];
}
export async function readUgcMedia(ctx: Ctx, body: UgcAssembly, name: string) {
  const m = /^(source|voice)-(\d+)$/.exec(name);
  const clip = m ? body.clips[Number(m[2])] : undefined;
  if (clip && m?.[1] === 'source') {
    if (clip.photoId) {
      const image = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, clip.photoId, 20 * 1024 * 1024);
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.mime))
        throw fail('Photo must be a supported original image.');
      return image.bytes;
    }
    if (clip.animationId) {
      const path = join(
        ctx.env.attachmentsDir,
        'animation-exports',
        uuid.parse(ctx.orgId),
        uuid.parse(clip.animationId) + '.mp4',
      );
      const size = (await stat(path)).size;
      if (!size || size > 160 * 1024 * 1024) throw fail('Animation source exceeds staging limit');
      return readFile(path);
    }
    const { upstream } = await openLtxVideo(ctx.db, ctx.orgId, clip.jobId!);
    return responseBytes(upstream, 160 * 1024 * 1024);
  }
  if (clip?.voiceJobId && m?.[1] === 'voice') {
    const wav = await openQwenAudio(ctx.db, ctx.env.attachmentsDir, ctx.orgId, clip.voiceJobId);
    if (wav.bytes.length > 30 * 1024 * 1024) throw fail('Narration exceeds size limit.');
    return wav.bytes;
  }
  const id =
    name === 'music'
      ? body.musicId
      : name === 'roomtone'
        ? body.roomtoneId
        : name === 'sfx'
          ? body.sfxId
          : undefined;
  if (!id) throw fail('Unknown media input.');
  const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, id, 40 * 1024 * 1024);
  if (!media.mime.startsWith('audio/')) throw fail('Choose an audio file for ' + name);
  return media.bytes;
}
export async function assembleUgc(
  ctx: Ctx,
  body: z.infer<typeof ugcAssemblyInput>,
  smart?: SmartAssemblyOptions,
) {
  if (busy.has(ctx.orgId))
    throw new AppError(409, 'UGC_BUSY', 'An assembly is already running for this organization.');
  busy.add(ctx.orgId);
  let dir: string | undefined;
  try {
    await validateUgcMedia(ctx, body);
    dir = await mkdtemp(join(tmpdir(), 'kk-ugc-'));
    const final = await processUgcMedia(
      dir,
      body,
      async (name, dest) => {
        await writeFile(dest, await readUgcMedia(ctx, body, name), { mode: 0o600 });
      },
      smart,
    );
    return await readFile(final);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    busy.delete(ctx.orgId);
  }
}

export const ugcDiagnosticInput = z
  .object({ projectId: uuid, jobId: uuid, voiceJobId: uuid.optional() })
  .strict();
/** Interpret only the explicit server-authored routing suffix, including the legacy browser form. */
export function savedAudioPurpose(prompt: string): 'dialogue' | 'narration' | 'music' | 'reference' | null {
  const markers = [
    'AUDIO ROUTING OVERRIDE (supersedes earlier audio directions only): ',
    'AUDIO ROUTING OVERRIDE: ',
  ];
  const marker = markers
    .map((value) => ({ value, index: prompt.lastIndexOf(value) }))
    .sort((a, b) => b.index - a.index)[0];
  if (!marker || marker.index < 0) return null;
  const suffix = prompt.slice(marker.index + marker.value.length).trim();
  if (
    suffix.endsWith('On-camera spoken dialogue, synchronized naturally to the speech.') ||
    suffix.endsWith('Natural synchronized dialogue.')
  )
    return 'dialogue';
  if (
    [
      'Speech is off-screen narration; no visible person speaks.',
      'Narration is added separately in editing.',
      'Natural non-speech sounds only; narration added separately.',
      'Off-screen narration; no visible speech.',
    ].some((x) => suffix.endsWith(x))
  )
    return 'narration';
  if (
    suffix.endsWith('Use the audio as music, not spoken dialogue.') ||
    suffix.endsWith('Music, not dialogue.')
  )
    return 'music';
  if (
    suffix.endsWith(
      'Use sound appropriate to the visual action; no invented speech unless explicitly scripted.',
    ) ||
    suffix.endsWith('Natural sound; no invented speech.')
  )
    return 'reference';
  return null;
}

export async function inspectUgcAudio(ctx: Ctx, body: z.infer<typeof ugcDiagnosticInput>) {
  if (busy.has(ctx.orgId)) throw new AppError(409, 'UGC_BUSY', 'Another UGC media check is running.');
  busy.add(ctx.orgId);
  let dir: string | undefined;
  try {
    const result = await ctx.db.execute(
      sql`select status,error,settings from generation_jobs where id=${body.jobId} and org_id=${ctx.orgId} and project_id=${body.projectId} and provider='comfyui-h3'`,
    );
    const job = result.rows[0] as
      | {
          status: string;
          error?: string;
          settings?: {
            workerId?: string;
            h3AudioDispatch?: {
              promptId?: string;
              segments?: {
                expectedName: string | null;
                expectedLock: boolean;
                inputs: { name: string | null; locked: boolean; startFrame: number; endFrame: number }[];
                matches: boolean;
              }[];
            };
            segments?: {
              audioUploadName?: string;
              audioUploadWorkerId?: string;
              audioFileId?: string;
              audioLocked?: boolean;
              prompt?: string;
            }[];
          };
        }
      | undefined;
    if (!job) throw fail('H3 job not found in this project.');
    const segment = job.settings?.segments?.[0];
    const prompt = segment?.prompt ?? '';
    const savedPurpose = savedAudioPurpose(prompt);
    const receipt = {
      savedPurpose,
      status: job.status,
      error: job.error ?? null,
      workerId: job.settings?.workerId ?? null,
      audioName: segment?.audioUploadName ?? null,
      audioFileId: segment?.audioFileId ?? null,
      uploadWorkerId: segment?.audioUploadWorkerId ?? null,
      lockRequested: segment?.audioLocked ?? null,
      attached: !!(segment?.audioUploadName || segment?.audioFileId),
      dispatch: job.settings?.h3AudioDispatch?.segments?.[0] ?? null,
      dispatchPromptId: job.settings?.h3AudioDispatch?.promptId ?? null,
    };
    if (job.status !== 'SUCCEEDED') return { ...receipt, output: null, source: null };
    dir = await mkdtemp(join(tmpdir(), 'kk-ugc-check-'));
    const { upstream } = await openLtxVideo(ctx.db, ctx.orgId, body.jobId);
    const file = join(dir, 'video.mp4');
    await writeFile(file, await responseBytes(upstream, 160 * 1024 * 1024), { mode: 0o600 });
    const output = await audioSignal(file);
    let source: null | Awaited<ReturnType<typeof audioSignal>> = null;
    let sourcePath: string | undefined;
    // The staged file includes the speech job ID; do not compare against a newer selected take.
    const attachedVoiceJobId =
      segment?.audioUploadName?.match(
        /ugc-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.wav$/i,
      )?.[1] ?? null;
    const sourceJobId = attachedVoiceJobId ?? body.voiceJobId;
    const sourceIdentity = segment?.audioFileId
      ? 'library'
      : attachedVoiceJobId
        ? 'attached-filename'
        : sourceJobId
          ? 'requested-unverified'
          : 'unknown';
    let sourceError: string | null = null;
    try {
      if (segment?.audioFileId) {
        const asset = await readAgentFileBytes(
          ctx.db,
          ctx.env,
          ctx.orgId,
          segment.audioFileId,
          40 * 1024 * 1024,
        );
        if (!asset.mime.startsWith('audio/')) throw fail('Saved H3 input is not an audio file.');
        const inputFile = join(dir, 'library-audio');
        await writeFile(inputFile, asset.bytes, { mode: 0o600 });
        source = await audioSignal(inputFile);
        sourcePath = inputFile;
      } else if (sourceJobId && segment?.audioUploadName) {
        const valid = await ctx.db.execute(
          sql`select id from generation_jobs where id=${sourceJobId} and org_id=${ctx.orgId} and project_id=${body.projectId} and status='SUCCEEDED' and provider='comfyui-voicestudio-tts'`,
        );
        if (!valid.rows.length) throw fail('Speech job not found in this project.');
        const wav = await openQwenAudio(ctx.db, ctx.env.attachmentsDir, ctx.orgId, sourceJobId);
        if (wav.bytes.length > 30 * 1024 * 1024) throw fail('Speech exceeds diagnostic size limit.');
        const voice = join(dir, 'speech');
        await writeFile(voice, wav.bytes, { mode: 0o600 });
        source = await audioSignal(voice);
        sourcePath = voice;
      }
    } catch (e) {
      sourceError = e instanceof Error ? e.message : 'Source recording could not be inspected.';
    }
    let comparison: Awaited<ReturnType<typeof compareAudio>> = null;
    if (sourcePath && source?.signal && output.signal) {
      try {
        comparison = await compareAudio(sourcePath, file);
      } catch (e) {
        sourceError = e instanceof Error ? e.message : 'Waveform comparison failed.';
      }
    }
    return {
      ...receipt,
      output,
      source,
      attachedVoiceJobId,
      sourceIdentity,
      comparison,
      sourceError,
      inspectedAt: new Date().toISOString(),
    };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    busy.delete(ctx.orgId);
  }
}

export async function ugcProjectJobs(ctx: Ctx, projectId: string) {
  const result = await ctx.db
    .execute(sql`select id,status,error,provider,settings->'audioDurationMs' as "durationMs",
    case when provider='comfyui-voicestudio-tts' then settings->>'workerId' end as "workerId",
    case when provider='comfyui-voicestudio-tts' then settings->'voiceStudio'->>'profileName' end as "profileName",
    case when provider='comfyui-voicestudio-tts' then settings->'voiceStudio'->>'profileId' end as "profileId",
    case when provider='comfyui-voicestudio-tts' then settings->'voiceStudio'->>'profileRevision' end as "profileRevision",
    case when provider='comfyui-voicestudio-tts' then settings->'voiceStudio'->'speed' end as speed
    from generation_jobs where org_id=${ctx.orgId} and project_id=${projectId}
    and provider in ('comfyui-h3','comfyui-voicestudio-tts') order by created_at desc limit 300`);
  return { jobs: result.rows };
}
