import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { badRequest, conflict } from './types';
import { rankedShotCuts } from './h3-cut-scoring';

const exec = promisify(execFile);
export const TELEGRAM_MAX_BYTES = 20 * 1024 * 1024;
const poseFrame = z
  .object({
    second: z.number().min(0).max(60),
    leftKnee: z.number().min(0).max(180).nullable(),
    rightKnee: z.number().min(0).max(180).nullable(),
    leftElbow: z.number().min(0).max(180).nullable(),
    rightElbow: z.number().min(0).max(180).nullable(),
    leftHip: z.number().min(0).max(180).nullable(),
    rightHip: z.number().min(0).max(180).nullable(),
  })
  .strict();
export const sourceManifestSchema = z
  .object({
    duration: z.number().positive().max(60),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    frameCount: z.number().int().positive().max(7200),
    // Low-resolution luminance difference is motion evidence, not semantic exercise recognition.
    motion: z.array(z.object({ second: z.number(), change: z.number() })).max(7200),
    candidateCuts: z.array(z.number()).max(16),
    cutEvidence: z
      .array(
        z
          .object({
            second: z.number(),
            score: z.number(),
            movement: z.number(),
            scene: z.number(),
            audio: z.number(),
            visibility: z.number(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    frameSeconds: z.array(z.number()).min(1).max(4),
    faceAnchorSecond: z.number().min(0).nullable().optional(),
    faceAnchorStatus: z.enum(['SELECTED', 'FALLBACK', 'UNAVAILABLE']).optional(),
    // Original soundtrack extracted and indexed separately for H3's locked audio
    // track. Absent if source is silent; no artificial soundtrack is uploaded.
    sourceAudioFileId: z.uuid().optional(),
    // Video used by H3 in place of the original performer. The original file remains analysis-only.
    anonymizedMotion: z
      .object({
        creator: z.enum(['ANANYA', 'MEHAK']).optional(),
        motionFileId: z.uuid(),
        mode: z.enum(['EXPRESSION_PROXY', 'MOTION_ONLY']),
        coveragePercent: z.number().min(0).max(100),
        expressionTimeline: z
          .array(
            z
              .object({
                second: z.number().nonnegative().max(31),
                labels: z
                  .array(
                    z.enum([
                      'BLINK',
                      'SMILE',
                      'MOUTH_OPEN',
                      'BROW_RAISE',
                      'BROW_FURROW',
                      'EYES_WIDE',
                      'PUCKER',
                      'SQUINT',
                    ]),
                  )
                  .max(8),
              })
              .strict(),
          )
          .max(360),
        sections: z
          .array(
            z
              .object({
                start: z.number().nonnegative(),
                end: z.number().positive(),
                faceDetected: z.boolean(),
              })
              .strict(),
          )
          .max(32)
          .optional(),
        trackingGaps: z
          .array(z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict())
          .max(1000)
          .optional(),
        motionOnlySpans: z
          .array(z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict())
          .max(1000)
          .optional(),
      })
      .strict()
      .optional(),
    poseStatus: z.enum(['NOT_CONFIGURED', 'AVAILABLE', 'UNAVAILABLE']),
    pose: z.array(poseFrame).max(240).optional(),
  })
  .strict();
export type SourceManifest = z.infer<typeof sourceManifestSchema>;

async function selectFaceAnchor(
  python: string | undefined,
  input: string,
  duration: number,
): Promise<{ second: number | null; status: 'SELECTED' | 'FALLBACK' | 'UNAVAILABLE' }> {
  const midpoint = Number(Math.max(0, Math.min(duration - 0.05, duration / 2)).toFixed(3));
  if (!python) return { second: midpoint, status: 'FALLBACK' };
  try {
    const result = await exec(
      python,
      [join(process.cwd(), 'infra/scripts/telegram-face.py'), input, String(duration)],
      { timeout: 90_000, maxBuffer: 131072, env: { ...process.env, OMP_NUM_THREADS: '1' } },
    );
    const parsed = JSON.parse(result.stdout) as { second?: unknown };
    const second = Number(parsed.second);
    if (Number.isFinite(second) && second >= 0 && second <= duration)
      return { second: Number(second.toFixed(3)), status: 'SELECTED' };
  } catch {
    // The detector is optional. Keep the workflow usable with a deterministic
    // non-opening-frame fallback when its local runtime is unavailable.
  }
  return { second: midpoint, status: 'UNAVAILABLE' };
}

// The raw source stays in memory; only the caller's explicitly approved indexed import retains it.
export async function prepareTelegramVideo(
  bytes: Buffer,
  sheetDir?: string,
  poseConfig?: { python: string; model: string },
): Promise<SourceManifest> {
  if (!bytes.length || bytes.length > TELEGRAM_MAX_BYTES || bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw badRequest('Send a supported MP4 no larger than 20 MB.');
  const dir = await mkdtemp(join(tmpdir(), 'kk-telegram-'));
  try {
    const input = join(dir, 'input.mp4');
    await writeFile(input, bytes, { mode: 0o600 });
    const { stdout } = await exec(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'mov',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height:format=duration',
        '-of',
        'json',
        input,
      ],
      { timeout: 10000, maxBuffer: 65536 },
    );
    const probe = JSON.parse(stdout) as {
      streams?: { width: number; height: number }[];
      format?: { duration?: string };
    };
    const video = probe.streams?.[0],
      duration = Number(probe.format?.duration);
    if (
      !video ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > 60 ||
      video.width < 1 ||
      video.height < 1 ||
      video.width * video.height > 3840 * 2160
    )
      throw badRequest('Reference must be a decodable MP4 up to 60 seconds and 4K.');
    const metadata = join(dir, 'motion.txt');
    await exec(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'mov',
        '-i',
        input,
        '-map',
        '0:v:0',
        '-an',
        '-t',
        '60',
        '-frames:v',
        '7201',
        '-vf',
        'scale=96:96,signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=' + metadata,
        '-f',
        'null',
        '-',
      ],
      { timeout: 60000, maxBuffer: 65536 },
    );
    const motion = parseMotion(await readFile(metadata, 'utf8'));
    if (!motion.length || motion.length > 7200)
      throw badRequest('Reference has too many frames or cannot be decoded.');
    // Ordered, bounded previews for human or vision-model review. Retain raw per-frame motion in manifest.
    const frameSeconds = Array.from({ length: Math.min(4, Math.max(1, Math.ceil(duration / 3))) }, (_, i) =>
      Number(((duration * i) / Math.min(4, Math.max(1, Math.ceil(duration / 3)))).toFixed(3)),
    );
    const anchor = await selectFaceAnchor(poseConfig?.python, input, duration);
    if (sheetDir) {
      await mkdir(sheetDir, { recursive: true, mode: 0o700 });
      await exec(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-threads',
          '1',
          '-filter_threads',
          '1',
          '-protocol_whitelist',
          'file,pipe',
          '-f',
          'mov',
          '-i',
          input,
          '-map',
          '0:v:0',
          '-an',
          '-vf',
          'fps=4,scale=240:180:force_original_aspect_ratio=decrease,pad=240:180:(ow-iw)/2:(oh-ih)/2,tile=6x10',
          '-frames:v',
          '4',
          '-q:v',
          '5',
          join(sheetDir, 'sheet-%02d.jpg'),
        ],
        { timeout: 60000, maxBuffer: 65536 },
      );
      await exec(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-threads',
          '1',
          '-filter_threads',
          '1',
          '-protocol_whitelist',
          'file,pipe',
          '-f',
          'mov',
          '-i',
          input,
          '-map',
          '0:v:0',
          '-ss',
          String(anchor.second ?? duration / 2),
          '-frames:v',
          '1',
          '-vf',
          'scale=960:960:force_original_aspect_ratio=decrease',
          '-q:v',
          '3',
          join(sheetDir, 'style.jpg'),
        ],
        { timeout: 15000, maxBuffer: 65536 },
      );
      if (!(await readdir(sheetDir)).some((f) => /^sheet-\d\d\.jpg$/.test(f)))
        throw conflict('No frame contact sheet extracted.');
    }
    let poseStatus: SourceManifest['poseStatus'] = 'NOT_CONFIGURED';
    let pose: SourceManifest['pose'];
    if (poseConfig) {
      poseStatus = 'UNAVAILABLE';
      try {
        const output = await exec(
          poseConfig.python,
          [join(process.cwd(), 'infra/scripts/telegram-pose.py'), input, poseConfig.model],
          { timeout: 90000, maxBuffer: 131072, env: { ...process.env, OMP_NUM_THREADS: '1' } },
        );
        pose = z.array(poseFrame).max(240).parse(JSON.parse(output.stdout));
        if (pose.length) poseStatus = 'AVAILABLE';
      } catch {
        /* Explicitly unavailable; motion metrics still useful. */
      }
    }
    const [sceneCuts, audioOnsets] = await Promise.all([
      sourceSceneCuts(input).catch(() => [] as number[]),
      sourceAudioOnsets(input).catch(() => [] as number[]),
    ]);
    const cutEvidence = rankedShotCuts({ duration, motion, pose, sceneCuts, audioOnsets });
    return sourceManifestSchema.parse({
      duration,
      width: video.width,
      height: video.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      frameCount: motion.length,
      motion,
      candidateCuts: cutEvidence
        .slice(0, 16)
        .map((cut) => cut.second)
        .sort((a, b) => a - b),
      cutEvidence,
      frameSeconds,
      faceAnchorSecond: anchor.second,
      faceAnchorStatus: anchor.status,
      poseStatus,
      pose,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function parseMotion(raw: string) {
  const result: { second: number; change: number }[] = [];
  let ts: number | undefined;
  for (const line of raw.split('\n')) {
    const frame = /pts_time:([\d.+e-]+)/i.exec(line);
    if (frame) ts = Number(frame[1]);
    const diff = /^lavfi\.signalstats\.YDIF=([\d.+e-]+)/i.exec(line);
    if (diff && ts !== undefined && Number.isFinite(ts) && Number.isFinite(Number(diff[1]))) {
      result.push({ second: Math.max(0, ts), change: Number(diff[1]) });
      ts = undefined;
    }
  }
  return result;
}

/** Optional CPU-only camera and beat evidence. Missing audio is not a failure. */
async function sourceSceneCuts(input: string) {
  const { stderr } = await exec(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-v',
      'info',
      '-i',
      input,
      '-map',
      '0:v:0',
      '-vf',
      'select=gt(scene\\,0.35),showinfo',
      '-an',
      '-f',
      'null',
      '-',
    ],
    { timeout: 45_000, maxBuffer: 1024 * 1024 },
  );
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((item) => Number(item[1])).filter(Number.isFinite);
}
async function sourceAudioOnsets(input: string) {
  const metadata = input + '.rms.txt';
  await exec(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-i',
      input,
      '-map',
      '0:a:0',
      '-af',
      'aresample=8000,asetnsamples=n=800:p=1,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=' +
        metadata,
      '-f',
      'null',
      '-',
    ],
    { timeout: 45_000, maxBuffer: 1024 * 1024 },
  );
  const raw = await readFile(metadata, 'utf8');
  const onsets: number[] = [];
  let second = 0,
    previous = -90,
    last = -1;
  for (const line of raw.split('\n')) {
    const time = /pts_time:([\d.]+)/.exec(line);
    if (time) second = Number(time[1]);
    const rms = /^lavfi\.astats\.Overall\.RMS_level=([-\d.]+)/.exec(line);
    if (!rms) continue;
    const level = Number(rms[1]);
    if (Number.isFinite(level) && level - previous > 7 && level > -38 && second - last > 0.25) {
      onsets.push(Number(second.toFixed(3)));
      last = second;
    }
    if (Number.isFinite(level)) previous = level;
  }
  return onsets;
}

/** Provisional boundaries around low-motion points; never claims exercise semantics. */
export function candidateCuts(duration: number, motion: { second: number; change: number }[]) {
  const cuts = [];
  let start = 0;
  while (duration - start > 9) {
    const target = start + 8;
    const candidates = motion.filter(
      (f) => f.second >= start + 6 && f.second <= start + 9 && duration - f.second >= 2,
    );
    const cut =
      candidates.sort(
        (a, b) => a.change - b.change || Math.abs(a.second - target) - Math.abs(b.second - target),
      )[0]?.second ?? target;
    cuts.push(Number(cut.toFixed(3)));
    start = cut;
  }
  return cuts;
}

// Match the MCP media.keyframes envelope, including its four-image limit.
// The saved 6 x 10 grid is immutable. Each row represents 1.5 seconds.
export async function planningSheets(paths: string[], duration: number, compact = false) {
  const frames: { second: number; mime: string; base64: string }[] = [];
  const limit = compact ? 180000 : 290000;
  if (!paths.length || paths.length > 4) throw conflict('Expected one to four reference sheets.');
  for (const [i, path] of paths.entries()) {
    const start = i * 15;
    const original = await readFile(path);
    const { stdout } = await exec(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        path,
      ],
      { timeout: 5000 },
    );
    if (stdout.trim() !== '1440,1800') throw conflict('Unexpected reference grid dimensions.');
    if (original.length <= limit) {
      frames.push({ second: start, mime: 'image/jpeg', base64: original.toString('base64') });
      continue;
    }
    const split = frames.length + paths.length - i < 4 && duration > start + 7.5;
    for (const offset of split ? [0, 7.5] : [0]) {
      const height = split ? 900 : 1800;
      let encoded: Buffer | undefined;
      for (const [width, q] of [
        [1440, 6],
        [1440, 10],
        [1152, 14],
        [864, 20],
        [576, 28],
      ] as const) {
        const result = await exec(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-i',
            path,
            '-vf',
            'crop=1440:' + height + ':0:' + (offset ? 900 : 0) + ',scale=' + width + ':-2',
            '-frames:v',
            '1',
            '-q:v',
            String(q),
            '-c:v',
            'mjpeg',
            '-f',
            'image2pipe',
            'pipe:1',
          ],
          { encoding: 'buffer', timeout: 10000, maxBuffer: 8000000 },
        );
        if (result.stdout.length > 0 && result.stdout.length <= limit) {
          encoded = result.stdout;
          break;
        }
      }
      if (!encoded) throw conflict('Cannot fit reference grid within MCP image budget.');
      frames.push({ second: start + offset, mime: 'image/jpeg', base64: encoded.toString('base64') });
    }
  }
  return frames;
}
