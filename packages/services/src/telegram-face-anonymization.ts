/** Local, opt-in, fail-closed face anonymization for H3 source-motion conditioning. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { conflict } from './types';
import { TELEGRAM_MAX_BYTES } from './telegram-reference';

const exec = promisify(execFile);
export const expressionSampleSchema = z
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
  .strict();
const reportSchema = z
  .object({
    mode: z.enum(['EXPRESSION_PROXY', 'MOTION_ONLY']),
    trackedFrames: z.number().int().positive(),
    detectedFrames: z.number().int().nonnegative(),
    coveragePercent: z.number().min(0).max(100),
    expressionTimeline: z.array(expressionSampleSchema).max(360),
    sections: z
      .array(
        z
          .object({ start: z.number().nonnegative(), end: z.number().positive(), faceDetected: z.boolean() })
          .strict(),
      )
      .max(32),
    trackingGaps: z
      .array(z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict())
      .max(1000),
    motionOnlySpans: z
      .array(z.object({ start: z.number().nonnegative(), end: z.number().positive() }).strict())
      .max(1000),
  })
  .strict();
export type ExpressionSample = z.infer<typeof expressionSampleSchema>;
export type AnonymizedMotionReport = z.infer<typeof reportSchema>;

/** Never replace a protected H3 reference with the raw video after processing fails. */
export function h3TelegramMotionId(source: {
  sourceFileId: string;
  anonymizedMotion?: { motionFileId: string };
}) {
  return source.anonymizedMotion?.motionFileId ?? source.sourceFileId;
}

const labels: Record<ExpressionSample['labels'][number], string> = {
  BLINK: 'blink',
  SMILE: 'smile',
  MOUTH_OPEN: 'open mouth / exertion',
  BROW_RAISE: 'raised eyebrows',
  BROW_FURROW: 'concentrated / furrowed brows',
  EYES_WIDE: 'widened eyes',
  PUCKER: 'pursed lips',
  SQUINT: 'squint',
};

/** Include expression change moments relative to the segment start, never source face geometry. */
export function h3ExpressionTiming(samples: ExpressionSample[], start: number, end: number) {
  // A smile or furrow can begin before a segment cut: carry its state forward.
  // Neutral state transitions matter too (e.g. smile ending).
  const previous = samples.filter((sample) => sample.second < start).at(-1);
  const relevant = [
    ...(previous?.labels.length ? [{ ...previous, second: start }] : []),
    ...samples.filter((sample) => sample.second >= start && sample.second < end),
  ];
  if (!relevant.some((sample) => sample.labels.length))
    return 'EXPRESSION TRACK: No distinct facial change was detected in this segment. Keep natural breathing, blinking and exertion as appropriate; do not freeze the face.';
  const changes = relevant.filter(
    (sample, index) => index === 0 || sample.labels.join('|') !== relevant[index - 1]?.labels.join('|'),
  );
  const selected = changes.slice(0, 16);
  return (
    'EXPRESSION TRACK (measured from original video BEFORE anonymization; timing relative to THIS segment): ' +
    selected
      .map(
        (sample) =>
          `${Math.max(0, sample.second - start).toFixed(2)}s: ${sample.labels.length ? sample.labels.map((label) => labels[label]).join(', ') : 'return to neutral expression'}`,
      )
      .join('; ') +
    '. Transfer the timing and emotion to the canonical creator, NEVER the source facial shape. ' +
    'The reference video FULL HEAD AND HAIR are deliberately replaced by an expression proxy; do not render that proxy or use source hairstyle.'
  );
}

const REASON_PREFIX = 'Creator head anonymization: ';
const SAFE_REASON_PATTERN = /^[\w\s.,:;()'%-]+$/;

/**
 * Extract only the script's intentional, path-free error line from stderr.
 * Never expose raw tracebacks, temp paths, or MediaPipe/ffmpeg internals.
 */
export function extractSafeAnonymizationReason(stderr: unknown): string | null {
  if (typeof stderr !== 'string' || !stderr.trim()) return null;
  const line = stderr
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .reverse()
    .find((entry) => entry.startsWith(REASON_PREFIX));
  if (!line) return null;
  const raw = line.slice(REASON_PREFIX.length).trim();
  if (!raw || raw.length > 180) return null;
  if (/(\/|\\|[A-Za-z]:\\|tmp|var\/|home\/|app\/)/.test(raw)) return null;
  if (!SAFE_REASON_PATTERN.test(raw)) return null;
  return raw;
}

export async function anonymizeTelegramH3Video(bytes: Buffer): Promise<{
  video: Buffer;
  report: AnonymizedMotionReport;
}> {
  if (!bytes.length || bytes.length > TELEGRAM_MAX_BYTES)
    throw conflict('Reference video exceeds protected processing input budget.');
  const python = process.env.KEMOKEM_FACE_PYTHON || '/opt/ugc-face/bin/python';
  const model = process.env.KEMOKEM_FACE_MODEL || '/opt/kemokem-models/face_landmarker.task';
  const temp = await mkdtemp(join(tmpdir(), 'kk-anonymized-face-'));
  try {
    const input = join(temp, 'source.mp4');
    const output = join(temp, 'protected.mp4');
    await writeFile(input, bytes, { mode: 0o600 });
    let stdout: string;
    try {
      ({ stdout } = await exec(
        python,
        [join(process.cwd(), 'infra/scripts/ananya-face-anonymize.py'), input, output, model],
        { timeout: 240_000, maxBuffer: 1024 * 1024, env: { ...process.env, OMP_NUM_THREADS: '1' } },
      ));
    } catch (error) {
      // Surface only the sanitized reason line; never log source paths, media contents, or pass raw video to H3.
      const reason = extractSafeAnonymizationReason((error as { stderr?: unknown } | null)?.stderr);
      throw conflict(
        reason
          ? `Face anonymization failed: ${reason} H3 was NOT given the original performer video.`
          : 'Face anonymization failed or tracking was incomplete. H3 was NOT given the original performer video. Inspect reference face visibility and worker tools.',
      );
    }
    const report = reportSchema.parse(JSON.parse(stdout));
    // A high proportion of detected frames is not required if the short tracked gaps
    // were filled, but every output frame must have an anonymization box.
    if (
      report.detectedFrames > report.trackedFrames ||
      (report.mode === 'EXPRESSION_PROXY' && report.coveragePercent <= 0) ||
      (report.mode === 'MOTION_ONLY' && (report.detectedFrames !== 0 || !report.motionOnlySpans.length))
    )
      throw conflict('Invalid face-anonymization coverage receipt.');
    const video = await readFile(output);
    if (video.length < 512 || video.length > 50 * 1024 * 1024 || video.toString('ascii', 4, 8) !== 'ftyp')
      throw conflict('Face-anonymized output is missing or invalid.');
    // H3 segment trims refer to the original timestamps. Never accept an output
    // that would drift enough to change expression or exercise timing.
    const seconds = await Promise.all(
      [input, output].map(async (path) => {
        const { stdout: duration } = await exec(
          process.env.UGC_FFPROBE || 'ffprobe',
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'default=noprint_wrappers=1:nokey=1',
            path,
          ],
          { timeout: 10_000, maxBuffer: 2048 },
        );
        return Number(duration.trim());
      }),
    );
    if (
      seconds.some((second) => !Number.isFinite(second) || second <= 0) ||
      Math.abs(seconds[0]! - seconds[1]!) > 0.15
    )
      throw conflict('Face-anonymized video duration drifted from the motion reference.');
    return { video, report };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
