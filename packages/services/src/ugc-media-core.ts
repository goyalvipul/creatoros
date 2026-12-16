import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, stat, copyFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { SmartPlan, SmartReport } from '@creatoros/domain/ugc-model';
import {
  analyzeSmartParts,
  renderSmartParts,
  finalSmartReport,
  boundaryGaps,
  remapCue,
  validateSmartParts,
  type SmartPart,
  ugcEncoderArgs,
  type UgcEncoder,
} from './ugc-smart-edit';
const exec = promisify(execFile);
const fail = (message: string) => new Error(message);
const input = (path: string) => ['-protocol_whitelist', 'file,pipe', '-i', path];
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
            animationId: uuid.optional(),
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
    disclosure: z.string().max(180).optional(),
    productLabel: z.string().min(1).max(200),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.clips.reduce((n, s) => n + s.duration, 0) > 120)
      c.addIssue({ code: 'custom', message: 'Assembly limited to 120 seconds' });
    if (new Set(v.clips.map((s) => s.id)).size !== v.clips.length)
      c.addIssue({ code: 'custom', message: 'Duplicate clip IDs' });
    for (const s of v.clips) {
      const edit =
        s.editAudio ?? (s.mode === 'vo' ? 'narration' : s.photoId || s.animationId ? 'mute' : 'clip');
      if (
        [s.jobId, s.photoId, s.animationId].filter(Boolean).length !== 1 ||
        (!s.jobId && s.mode === 'dialogue') ||
        ['narration', 'mix'].includes(edit) !== !!s.voiceJobId ||
        ((!!s.photoId || !!s.animationId) && ['clip', 'mix'].includes(edit)) ||
        (s.mode === 'dialogue' && edit === 'mix')
      )
        c.addIssue({ code: 'custom', message: 'Invalid clip source or audio mode: ' + s.id });
    }
    if (v.sfxId && v.sfxAt >= v.clips.reduce((n, s) => n + s.duration, 0))
      c.addIssue({ code: 'custom', message: 'SFX outside timeline' });
  });
async function ff(args: string[], cwd?: string) {
  await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
    ['-nostdin', '-v', 'error', '-y', '-filter_threads', '1', '-filter_complex_threads', '1', ...args],
    { timeout: 120000, maxBuffer: 256 * 1024, cwd },
  );
}
export async function probe(path: string) {
  const { stdout } = await exec(
    process.env.UGC_FFPROBE || 'ffprobe',
    ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_streams', '-show_format', '-of', 'json', path],
    { timeout: 15000, maxBuffer: 256 * 1024 },
  );
  return JSON.parse(stdout) as {
    streams: {
      codec_type: string;
      duration?: string;
      codec_name?: string;
      width?: number;
      height?: number;
    }[];
    format: { duration?: string };
  };
}
// A stream alone is not evidence of speech; detect near-silent decoded signal.
export async function audioSignal(path: string) {
  const info = await probe(path);
  const stream = info.streams.some((s) => s.codec_type === 'audio');
  if (!stream) return { stream: false, peakDb: null, meanDb: null, durationSec: null, signal: false };
  const { stderr } = await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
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
export type SmartAssemblyOptions = {
  mode: 'analyze' | 'apply' | 'report';
  fingerprint: string;
  protectedIds: string[];
  plan?: SmartPlan;
  onPlan?: (plan: SmartPlan) => void;
  onReport?: (report: SmartReport) => void;
};

export type UgcAssembly = z.infer<typeof ugcAssemblyInput>;
export async function processUgcMedia(
  root: string,
  body: UgcAssembly,
  materialize: (name: string, dest: string) => Promise<void>,
  smart?: SmartAssemblyOptions,
  encoder: UgcEncoder = 'cpu',
  progress?: (stage: string) => void,
  fontFile = process.platform === 'win32'
    ? 'C:/Windows/Fonts/arialbd.ttf'
    : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
) {
  let duration = body.clips.reduce((n, s) => n + s.duration, 0);
  const textFile = join(root, 'disclosure.txt'),
    productFile = join(root, 'product.txt');
  await copyFile(fontFile, join(root, 'disclosure-font.ttf'));
  if (body.disclosure?.trim()) await writeFile(textFile, body.disclosure, { mode: 0o600 });
  await writeFile(productFile, body.productLabel, { mode: 0o600 });
  const parts: string[] = [],
    smartParts: SmartPart[] = [];
  for (let i = 0; i < body.clips.length; i++) {
    const clip = body.clips[i]!,
      d = clip.duration,
      source = join(root, 'source-' + i),
      out = join(root, 'part-' + i + '.mp4');
    const edit =
      clip.editAudio ??
      (clip.mode === 'vo' ? 'narration' : clip.photoId || clip.animationId ? 'mute' : 'clip');
    let audio = false;
    progress?.('Preparing shot ' + (i + 1) + '/' + body.clips.length);
    await materialize('source-' + i, source);
    if (!clip.photoId) {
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
      const voice = join(root, 'voice-' + i);
      await materialize('voice-' + i, voice);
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
    const font = 'disclosure-font.ttf';
    const caption = (file: string, until: number) =>
      ',drawtext=fontfile=' +
      font +
      ':textfile=' +
      basename(file) +
      ":expansion=none:fontcolor=white:fontsize=31:box=1:boxcolor=black@0.65:boxborderw=10:x=(w-tw)/2:y=170:enable='lt(t," +
      until +
      ")'";
    if (i === 0 && body.disclosure?.trim()) vf += caption(textFile, Math.min(3, d));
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
    await ff(
      [
        ...args,
        '-t',
        String(d),
        '-map',
        '0:v:0',
        ...audioArgs,
        '-vf',
        vf,
        ...ugcEncoderArgs(encoder),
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
      ],
      root,
    );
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
  await writeFile(list, parts.map((p) => "file '" + basename(p) + "'").join('\n'), { mode: 0o600 });
  let effectivePlan: SmartPlan | undefined;
  if (smart && smart.mode !== 'report') {
    progress?.('Analyzing speech, motion and cut boundaries');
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
      validateSmartParts(smartParts, effectivePlan);
    }
  }
  progress?.('Applying cuts and assembling video');
  if (effectivePlan) duration = await renderSmartParts(smartParts, effectivePlan, root, base, encoder);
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
  async function track(_id: string, kind: string, gain: number, loop: boolean, delay = 0) {
    const p = join(root, kind);
    await materialize(kind, p);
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
  progress?.('Mixing and mastering audio');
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
  progress?.('Validating final MP4');
  if (smart) {
    const report = await finalSmartReport(
      final,
      duration,
      body.clips.some((c) => !!c.photoId),
    );
    if (effectivePlan) report.boundaryGaps = boundaryGaps(effectivePlan);
    smart.onReport?.(report);
  }
  const info = await probe(final);
  const size = (await stat(final)).size;
  if (
    !size ||
    size > 200 * 1024 * 1024 ||
    !info.streams.some(
      (s) => s.codec_type === 'video' && s.codec_name === 'h264' && s.width === 1080 && s.height === 1920,
    ) ||
    !info.streams.some((s) => s.codec_type === 'audio' && s.codec_name === 'aac') ||
    Math.abs(Number(info.format.duration) - duration) > 0.15
  )
    throw fail('Final export failed size, duration or stream validation.');
  return final;
}
