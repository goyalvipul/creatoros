import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { sql } from '@creatoros/db';
import { AppError, type Ctx } from './types';
import { openLtxVideo } from './comfy';
import { openQwenAudio } from './qwen';
import { readAgentFileBytes } from './agent-file';
import type { SmartPlan, SmartReport } from '@creatoros/domain/ugc-model';
import {
  analyzeSmartParts,
  renderSmartParts,
  finalSmartReport,
  boundaryGaps,
  remapCue,
  validateSmartParts,
  type SmartPart,
} from './ugc-smart-edit';

const exec = promisify(execFile);
const uuid = z.uuid();
const gain = z.number().min(0).max(2);
const editMode = z.enum(['clip', 'narration', 'mix', 'mute']);
export const ugcAssemblyInput = z
  .object({
    projectId: uuid,
    clips: z
      .array(
        z
          .object({
            id: z.string().min(1).max(120),
            duration: z.number().min(1).max(10),
            jobId: uuid.optional(),
            photoId: uuid.optional(),
            mode: z.enum(['dialogue', 'vo', 'nat']),
            voiceJobId: uuid.optional(),
            editAudio: editMode.optional(),
            clipGain: gain.optional(),
            narrationGain: gain.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16),
    musicId: uuid.optional(),
    roomtoneId: uuid.optional(),
    sfxId: uuid.optional(),
    sfxAt: z.number().min(0).max(160),
    musicGain: gain.optional(),
    roomtoneGain: gain.optional(),
    sfxGain: gain.optional(),
    disclosure: z.string().min(1).max(180),
    productLabel: z.string().min(1).max(200),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.clips.reduce((n, s) => n + s.duration, 0) > 120)
      c.addIssue({ code: 'custom', message: 'Assembly limited to 120 seconds' });
    if (new Set(v.clips.map((s) => s.id)).size !== v.clips.length)
      c.addIssue({ code: 'custom', message: 'Duplicate clip IDs' });
    for (const s of v.clips) {
      const edit = s.editAudio ?? (s.mode === 'vo' ? 'narration' : s.photoId ? 'mute' : 'clip');
      if (
        !!s.jobId === !!s.photoId ||
        (!s.jobId && s.mode === 'dialogue') ||
        ['narration', 'mix'].includes(edit) !== !!s.voiceJobId ||
        (!!s.photoId && ['clip', 'mix'].includes(edit)) ||
        (s.mode === 'dialogue' && edit === 'mix')
      )
        c.addIssue({ code: 'custom', message: 'Invalid clip source or audio mode: ' + s.id });
    }
    if (v.sfxId && v.sfxAt >= v.clips.reduce((n, s) => n + s.duration, 0))
      c.addIssue({ code: 'custom', message: 'SFX outside timeline' });
  });
const busy = new Set<string>();
const fail = (message: string) => new AppError(400, 'UGC_ASSEMBLY', message);
async function ff(args: string[]) {
  await exec(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-y', '-filter_threads', '1', '-filter_complex_threads', '1', ...args],
    { timeout: 120000, maxBuffer: 256 * 1024 },
  );
}
async function probe(path: string) {
  const { stdout } = await exec(
    'ffprobe',
    ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_streams', '-show_format', '-of', 'json', path],
    { timeout: 15000, maxBuffer: 256 * 1024 },
  );
  return JSON.parse(stdout) as {
    streams: { codec_type: string; duration?: string }[];
    format: { duration?: string };
  };
}
// A stream alone is not evidence of speech; detect near-silent decoded signal.
export async function audioSignal(path: string) {
  const info = await probe(path);
  const stream = info.streams.some((s) => s.codec_type === 'audio');
  if (!stream) return { stream: false, peakDb: null, meanDb: null, durationSec: null, signal: false };
  const { stderr } = await exec(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'info',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      path,
      '-map',
      '0:a:0',
      '-af',
      'volumedetect',
      '-t',
      '120',
      '-f',
      'null',
      '-',
    ],
    { timeout: 30000, maxBuffer: 256 * 1024 },
  );
  const match = stderr.match(/max_volume:\s*(-?[\d.]+) dB/);
  const peakDb = match ? Number(match[1]) : null;
  const mean = stderr.match(/mean_volume:\s*(-?[\d.]+) dB/);
  const duration = Number(
    info.streams.find((s) => s.codec_type === 'audio')?.duration ?? info.format.duration,
  );
  return {
    stream: true,
    peakDb,
    meanDb: mean ? Number(mean[1]) : null,
    durationSec: Number.isFinite(duration) ? duration : null,
    signal: peakDb === null ? null : peakDb > -50,
  };
}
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
export type SmartAssemblyOptions = {
  mode: 'analyze' | 'apply' | 'report';
  fingerprint: string;
  protectedIds: string[];
  plan?: SmartPlan;
  onPlan?: (plan: SmartPlan) => void;
  onReport?: (report: SmartReport) => void;
};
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
    const project = await ctx.db.execute(
      sql`select id from creative_projects where id=${body.projectId} and org_id=${ctx.orgId} and deleted_at is null`,
    );
    if (!project.rows.length) throw fail('Production project not found.');
    const jobIds = [
      ...new Set(body.clips.flatMap((s) => [s.jobId, s.voiceJobId].filter((x): x is string => !!x))),
    ];
    for (const id of jobIds) {
      const row = await ctx.db.execute(
        sql`select id from generation_jobs where id=${id} and org_id=${ctx.orgId} and project_id=${body.projectId} and status='SUCCEEDED'`,
      );
      if (!row.rows.length) throw fail('Missing successful project job: ' + id);
    }
    dir = await mkdtemp(join(tmpdir(), 'kk-ugc-'));
    const root = dir;
    let duration = body.clips.reduce((n, s) => n + s.duration, 0);
    const textFile = join(root, 'disclosure.txt'),
      productFile = join(root, 'product.txt');
    await writeFile(textFile, body.disclosure, { mode: 0o600 });
    await writeFile(productFile, body.productLabel, { mode: 0o600 });
    const parts: string[] = [],
      smartParts: SmartPart[] = [];
    for (let i = 0; i < body.clips.length; i++) {
      const clip = body.clips[i]!,
        d = clip.duration,
        source = join(root, 'source-' + i),
        out = join(root, 'part-' + i + '.mp4');
      const edit = clip.editAudio ?? (clip.mode === 'vo' ? 'narration' : clip.photoId ? 'mute' : 'clip');
      let audio = false;
      if (clip.photoId) {
        const image = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, clip.photoId, 20 * 1024 * 1024);
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.mime))
          throw fail('Photo must be a supported original image.');
        await writeFile(source, image.bytes, { mode: 0o600 });
      } else {
        const { upstream } = await openLtxVideo(ctx.db, ctx.orgId, clip.jobId!);
        await writeFile(source, await responseBytes(upstream, 160 * 1024 * 1024), { mode: 0o600 });
        const info = await probe(source);
        if (!info.streams.some((s) => s.codec_type === 'video') || Number(info.format.duration) < d - 0.12)
          throw fail('Shot too short or missing video: ' + clip.id);
        audio = info.streams.some((s) => s.codec_type === 'audio');
        if (edit === 'clip' && clip.mode !== 'nat') {
          const check = await audioSignal(source);
          if (!check.stream || check.signal !== true)
            throw fail(
              'Required clip audio missing, silent or unverified: ' +
                clip.id +
                '. Inspect output audio and regenerate if necessary.',
            );
        }
      }
      const args = clip.photoId ? ['-loop', '1', '-framerate', '30', ...input(source)] : input(source);
      let audioIndex = 0;
      const clipGain = clip.clipGain ?? 1,
        voiceGain = clip.narrationGain ?? 1;
      let mix = false;
      if (edit === 'narration' || edit === 'mix') {
        const wav = await openQwenAudio(ctx.db, ctx.env.attachmentsDir, ctx.orgId, clip.voiceJobId!);
        if (wav.bytes.length > 30 * 1024 * 1024) throw fail('Narration exceeds size limit.');
        const voice = join(root, 'voice-' + i);
        await writeFile(voice, wav.bytes, { mode: 0o600 });
        const info = await probe(voice);
        const seconds = Number(info.format.duration);
        if ((await audioSignal(voice)).signal !== true)
          throw fail('Narration silent or unverified: ' + clip.id);
        if (!Number.isFinite(seconds) || seconds > d + 0.01 || seconds <= 0)
          throw fail('Narration does not fit: ' + clip.id);
        args.push(...input(voice));
        audioIndex = 1;
        mix = edit === 'mix' && audio;
      } else if (!audio || edit === 'mute') {
        args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
        audioIndex = 1;
      }
      let vf =
        'scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1,fps=30';
      // Zoom only the existing raster, not an AI redrawing of product packaging.
      if (clip.photoId)
        vf +=
          ",zoompan=z='1+0.06*min(on/" +
          Math.max(1, Math.round(d * 30) - 1) +
          ",1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1080x1920:fps=30";
      const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
      const caption = (file: string, until: number) =>
        ',drawtext=fontfile=' +
        font +
        ':textfile=' +
        file +
        ":expansion=none:fontcolor=white:fontsize=31:box=1:boxcolor=black@0.65:boxborderw=10:x=(w-tw)/2:y=170:enable='lt(t," +
        until +
        ")'";
      if (i === 0) vf += caption(textFile, Math.min(3, d));
      if (clip.photoId) vf += caption(productFile, d);
      const normalize = 'aresample=48000,aformat=channel_layouts=stereo,apad';
      const audioArgs = mix
        ? [
            '-filter_complex',
            '[0:a:0]' +
              normalize +
              ',volume=' +
              clipGain +
              '[ambient];[1:a:0]' +
              normalize +
              ',volume=' +
              voiceGain +
              '[voice];[ambient][voice]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.89[mixed]',
            '-map',
            '[mixed]',
          ]
        : [
            '-map',
            audioIndex + ':a:0',
            '-af',
            normalize +
              ',volume=' +
              (edit === 'mute' ? 0 : edit === 'narration' || edit === 'mix' ? voiceGain : clipGain),
          ];
      await ff([
        ...args,
        '-t',
        String(d),
        '-map',
        '0:v:0',
        ...audioArgs,
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-b:a',
        '192k',
        out,
      ]);
      parts.push(out);
      if (smart)
        smartParts.push({
          id: clip.id,
          path: out,
          frames: Math.round(d * 30),
          protect: smart.protectedIds.includes(clip.id),
          photo: !!clip.photoId,
          spoken: edit !== 'mute' && (clip.mode !== 'nat' || edit === 'narration' || edit === 'mix'),
          independentNarration: edit === 'narration' && clip.mode !== 'dialogue',
          normalizeSpeech: edit === 'narration' ? voiceGain === 1 : edit === 'clip' ? clipGain === 1 : false,
        });
    }
    const list = join(root, 'concat.txt'),
      base = join(root, 'base.mp4');
    await writeFile(list, parts.map((p) => "file '" + p + "'").join('\n'), { mode: 0o600 });
    let effectivePlan: SmartPlan | undefined;
    if (smart && smart.mode !== 'report') {
      const observed = await analyzeSmartParts(smartParts, root, smart.fingerprint);
      if (smart.mode === 'analyze') {
        smart.onPlan?.(observed);
        // Original preview uses the same frame-accurate base as the proposed edit, with full ranges.
        effectivePlan = {
          ...observed,
          normalize: false,
          fade: false,
          shots: observed.shots.map((s) => ({
            ...s,
            startFrame: 0,
            endFrame: s.frames,
            narrationOffsetFrames: 0,
          })),
        };
      } else {
        if (!smart.plan || smart.plan.fingerprint !== smart.fingerprint)
          throw fail('Smart edit plan is stale. Analyze the footage again.');
        // Trust actual re-decoded media evidence, not edited browser activity metadata.
        effectivePlan = {
          ...smart.plan,
          shots: smart.plan.shots.map((s, i) => ({
            ...s,
            activity: observed.shots[i]?.activity ?? [],
            black: observed.shots[i]?.black ?? [],
            freeze: observed.shots[i]?.freeze ?? [],
          })),
        };
        if (effectivePlan.shots[0]?.startFrame !== 0)
          throw fail('Keep the opening disclosure; first shot must start at frame zero.');
        validateSmartParts(smartParts, effectivePlan);
      }
    }
    if (effectivePlan) duration = await renderSmartParts(smartParts, effectivePlan, root, base);
    else
      await ff([
        '-f',
        'concat',
        '-safe',
        '0',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        list,
        '-c',
        'copy',
        base,
      ]);
    const args = input(base),
      filters: string[] = [],
      labels = ['[0:a]'];
    async function track(id: string, kind: string, gain: number, loop: boolean, delay = 0) {
      const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, id, 40 * 1024 * 1024);
      if (!media.mime.startsWith('audio/')) throw fail('Choose an audio file for ' + kind);
      const p = join(root, kind);
      await writeFile(p, media.bytes, { mode: 0o600 });
      const index = labels.length;
      if (loop) args.push('-stream_loop', '-1');
      args.push(...input(p));
      const label = 'a' + index;
      filters.push(
        '[' +
          index +
          ':a]aresample=48000,volume=' +
          gain +
          (delay ? ',adelay=' + Math.round(delay * 1000) + ':all=1' : '') +
          ',atrim=0:' +
          duration +
          ',apad=whole_dur=' +
          duration +
          (kind === 'music'
            ? ',afade=t=in:st=0:d=0.2,afade=t=out:st=' + Math.max(0, duration - 0.6) + ':d=0.6'
            : '') +
          '[' +
          label +
          ']',
      );
      labels.push('[' + label + ']');
    }
    if (body.musicId) await track(body.musicId, 'music', body.musicGain ?? 0.12, true);
    if (body.roomtoneId) await track(body.roomtoneId, 'roomtone', body.roomtoneGain ?? 0.05, true);
    if (body.sfxId)
      await track(
        body.sfxId,
        'sfx',
        body.sfxGain ?? 0.35,
        false,
        effectivePlan ? remapCue(effectivePlan, body.sfxAt) : body.sfxAt,
      );
    filters.push(
      labels.length === 1
        ? '[0:a]alimiter=limit=0.89[a]'
        : labels.join('') +
            'amix=inputs=' +
            labels.length +
            ':duration=first:normalize=0,alimiter=limit=0.89[a]',
    );
    const final = join(root, 'final.mp4');
    await ff([
      ...args,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '0:v:0',
      '-map',
      '[a]',
      '-t',
      String(duration),
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      final,
    ]);
    if (smart) {
      const report = await finalSmartReport(
        final,
        duration,
        body.clips.some((c) => !!c.photoId),
      );
      if (effectivePlan) report.boundaryGaps = boundaryGaps(effectivePlan);
      smart.onReport?.(report);
    }
    const result = await readFile(final);
    if (!result.length || result.length > 200 * 1024 * 1024)
      throw fail('Final export exceeds download limit.');
    return result;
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
