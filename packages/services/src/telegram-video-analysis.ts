import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { z } from 'zod';
import { badRequest, conflict } from './types';
import { TELEGRAM_MAX_BYTES } from './telegram-reference';
import { personAnalysisSchema } from '@creatoros/domain';

const exec = promisify(execFile);
// Operational resource budget for analysis. Telegram's download limit still applies.
export const ANALYSIS_MAX_SECONDS = 1800;
const PAGE_SECONDS = 5;
const angle = z.number().min(0).max(180).nullable();
const posePoint = z.object({
  second: z.number().nonnegative(),
  leftKnee: angle,
  rightKnee: angle,
  leftElbow: angle,
  rightElbow: angle,
  leftHip: angle,
  rightHip: angle,
});
export const analysisManifestSchema = z.object({
  version: z.literal(2),
  duration: z.number().positive().max(ANALYSIS_MAX_SECONDS),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  frameCount: z.number().int().positive(),
  seconds: z
    .array(z.object({ second: z.number().nonnegative(), change: z.number().nonnegative() }))
    .max(1801),
  candidateCuts: z.array(z.number().nonnegative()).max(10000),
  pages: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().positive(),
        fps: z.union([z.literal(4), z.literal(8)]),
        sheets: z.number().int().min(1).max(2),
      }),
    )
    .min(1)
    .max(360),
  storageRootId: z.uuid().optional(),
  artifacts: z
    .record(
      z.string().regex(/^(?:page-\d{3}-(?:[12]|detail)\.jpg|sam2-mask\.mp4)$/),
      z.object({
        sha: z.string().regex(/^[a-f0-9]{64}$/),
        size: z
          .number()
          .int()
          .positive()
          .max(250 * 1024 * 1024),
      }),
    )
    .optional(),
  sam2Mask: z
    .object({
      version: z.literal(1),
      backend: z.string().max(80),
      selectedTrackIds: z.array(z.string().regex(/^s[1-9]\d*-p[1-9]\d*$/)).max(360),
      frames: z.number().int().positive(),
      sourceFrames: z.number().int().positive(),
      coveredFrames: z.number().int().nonnegative(),
      coveragePercent: z.number().min(0).max(100),
      checkpoint: z.string().max(200),
    })
    .strict()
    .optional(),
  poseStatus: z.enum(['NOT_CONFIGURED', 'AVAILABLE', 'UNAVAILABLE']),
  pose: z.array(posePoint).max(7200).optional(),
  personAnalysis: personAnalysisSchema.optional(),
  subjectApproval: z
    .object({
      status: z.literal('APPROVED'),
      mode: z.enum(['MOTION_ONLY', 'SELECTED_PERSONS']),
      selectedTrackIds: z.array(z.string().regex(/^s[1-9]\d*-p[1-9]\d*$/)).max(360),
      sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
      approvedAt: z.string().datetime(),
    })
    .strict()
    .optional(),
});
export type AnalysisManifest = z.infer<typeof analysisManifestSchema>;

export function analysisPages(duration: number, seconds: { second: number; change: number }[]) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > ANALYSIS_MAX_SECONDS)
    throw badRequest('Reference exceeds the analysis resource budget.');
  return Array.from({ length: Math.ceil(duration / PAGE_SECONDS) }, (_, i) => {
    const start = i * PAGE_SECONDS,
      end = Math.min(duration, start + PAGE_SECONDS);
    // Relative luminance change is a sampling heuristic; camera motion can also raise it.
    const values = seconds.filter((s) => s.second >= start && s.second < end).map((s) => s.change);
    const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
    const fps = mean >= 8 ? (8 as const) : (4 as const);
    return { start, end, fps, sheets: Math.max(1, Math.ceil(((end - start) * fps) / 20)) };
  });
}

async function motionSummary(input: string, duration: number) {
  const child = spawn(
    process.env.UGC_FFMPEG || 'ffmpeg',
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
      'scale=96:96,signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=-',
      '-f',
      'null',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '',
    timestamp: number | undefined,
    frameCount = 0,
    previous = 0;
  const bins = new Map<number, { sum: number; count: number }>();
  const cuts: number[] = [];
  child.stderr.on('data', (b: Buffer) => {
    stderr = (stderr + b.toString()).slice(-2048);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(conflict('Video decoding failed.'))));
  });
  // Observe early process failures while stdout is being drained.
  void done.catch(() => {});
  const timer = setTimeout(() => child.kill(), 10 * 60_000);
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const stamp = /pts_time:([\d.+e-]+)/i.exec(line);
      if (stamp) timestamp = Number(stamp[1]);
      const diff = /^lavfi\.signalstats\.YDIF=([\d.+e-]+)/i.exec(line);
      if (!diff || timestamp === undefined) continue;
      const t = timestamp,
        change = Number(diff[1]);
      timestamp = undefined;
      if (!Number.isFinite(t) || !Number.isFinite(change) || t < 0 || t > duration + 0.5) continue;
      frameCount++;
      if (frameCount > 216000) throw conflict('Video exceeds the decoded-frame resource budget.');
      const second = Math.floor(t),
        bin = bins.get(second) ?? { sum: 0, count: 0 };
      bin.sum += change;
      bin.count++;
      bins.set(second, bin);
      // Advisory abrupt changes, including flashes and rapid camera movement.
      if (t > 0.1 && change >= 18 && change > previous * 2.5 && cuts.length < 10000)
        cuts.push(Number(t.toFixed(3)));
      previous = change;
    }
    await done;
  } catch (e) {
    child.kill();
    await done.catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!frameCount) throw conflict('No decodable video frames.');
  const seconds = [...bins.entries()]
    .sort(([a], [b]) => a - b)
    .map(([second, b]) => ({ second, change: Number((b.sum / b.count).toFixed(3)) }));
  return { seconds, cuts, frameCount };
}

/** Analysis only. The caller retains the original using the existing indexed media importer. */
export async function analyzeTelegramVideo(
  bytes: Buffer,
  directory: string,
  poseConfig?: { python: string; model: string },
): Promise<AnalysisManifest> {
  if (!bytes.length || bytes.length > TELEGRAM_MAX_BYTES || bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw badRequest('Send a supported MP4 no larger than 20 MB.');
  const temp = await mkdtemp(join(tmpdir(), 'kk-analysis-'));
  try {
    const input = join(temp, 'input.mp4');
    await writeFile(input, bytes, { mode: 0o600 });
    const { stdout } = await exec(
      process.env.UGC_FFPROBE || 'ffprobe',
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
      duration > ANALYSIS_MAX_SECONDS ||
      video.width < 1 ||
      video.height < 1 ||
      video.width > 4096 ||
      video.height > 4096 ||
      video.width * video.height > 3840 * 2160
    )
      throw badRequest('Analysis requires a decodable MP4 up to 4K within the 30-minute resource budget.');
    const motion = await motionSummary(input, duration);
    const pages = analysisPages(duration, motion.seconds);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    for (const [i, page] of pages.entries()) {
      const prefix = 'page-' + String(i).padStart(3, '0') + '-';
      await exec(
        process.env.UGC_FFMPEG || 'ffmpeg',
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
          '-ss',
          String(page.start),
          '-i',
          input,
          '-t',
          String(page.end - page.start),
          '-map',
          '0:v:0',
          '-an',
          '-vf',
          `fps=${page.fps}:start_time=0,scale=240:180:force_original_aspect_ratio=decrease,pad=240:180:(ow-iw)/2:(oh-ih)/2,tile=5x4`,
          '-frames:v',
          String(page.sheets),
          '-q:v',
          '5',
          join(directory, prefix + '%d.jpg'),
        ],
        { timeout: 60000, maxBuffer: 65536 },
      );
      await exec(
        process.env.UGC_FFMPEG || 'ffmpeg',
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
          '-ss',
          String(page.start + (page.end - page.start) / 2),
          '-i',
          input,
          '-map',
          '0:v:0',
          '-frames:v',
          '1',
          '-vf',
          'scale=960:960:force_original_aspect_ratio=decrease',
          '-q:v',
          '4',
          join(directory, prefix + 'detail.jpg'),
        ],
        { timeout: 60000, maxBuffer: 65536 },
      );
    }
    let poseStatus: AnalysisManifest['poseStatus'] = 'NOT_CONFIGURED';
    let pose: AnalysisManifest['pose'];
    if (poseConfig) {
      poseStatus = 'UNAVAILABLE';
      try {
        const result = await exec(
          poseConfig.python,
          [
            process.env.KEMOKEM_REFERENCE_POSE_SCRIPT ||
              join(process.cwd(), 'infra/scripts/telegram-pose.py'),
            input,
            poseConfig.model,
            String(ANALYSIS_MAX_SECONDS),
          ],
          { timeout: 30 * 60_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, OMP_NUM_THREADS: '1' } },
        );
        const parsed = z.array(posePoint).max(7200).parse(JSON.parse(result.stdout));
        if (parsed.length) {
          pose = parsed;
          poseStatus = 'AVAILABLE';
        }
      } catch {
        /* No fabricated pose evidence. */
      }
    }
    return analysisManifestSchema.parse({
      version: 2,
      duration,
      width: video.width,
      height: video.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      frameCount: motion.frameCount,
      seconds: motion.seconds,
      candidateCuts: motion.cuts,
      pages,
      poseStatus,
      pose,
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function readAnalysisPage(directory: string, manifest: AnalysisManifest, index: number) {
  const page = manifest.pages[index];
  if (!Number.isInteger(index) || index < 0 || !page) throw badRequest('Unknown analysis page.');
  const sheets = [];
  for (let i = 1; i <= page.sheets; i++) {
    const name = 'page-' + String(index).padStart(3, '0') + '-' + i + '.jpg';
    const bytes = await readFile(join(directory, name));
    if (bytes.length > 500000) throw conflict('Analysis sheet exceeds response budget.');
    sheets.push(bytes.toString('base64'));
  }
  const detail = await readFile(join(directory, 'page-' + String(index).padStart(3, '0') + '-detail.jpg'));
  if (detail.length > 500000) throw conflict('Analysis detail exceeds response budget.');
  return {
    ...page,
    sheets,
    detail: detail.toString('base64'),
    pose: manifest.pose?.filter((p) => p.second >= page.start && p.second < page.end),
  };
}
