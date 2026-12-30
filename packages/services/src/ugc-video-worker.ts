/** Standalone, fixed-recipe media processor. No database, credentials, network, shell, or arbitrary commands. */
import { createHash } from 'node:crypto';
import { readdir, unlink } from 'node:fs/promises';
import { analyzeTelegramVideo } from './telegram-video-analysis';
import { assembleReferenceClip, referenceAssemblyBody } from './reference-clip-assembly';
import { createReadStream } from 'node:fs';
import { copyFile, readFile, writeFile, stat, rename, mkdir } from 'node:fs/promises';
import { join, dirname, resolve, isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { processUgcMedia, ugcAssemblyInput, type SmartAssemblyOptions } from './ugc-media-core';
import type { SmartPlan, SmartReport } from '@creatoros/domain/ugc-model';
import { personAnalysisSchema } from '@creatoros/domain';
import { creativeRecipeSchema, type CreativeComposition } from '@creatoros/domain/ugc-creative';
import { processCreativeMedia, processCaptionTranscript } from './ugc-creative-core';
import type { UgcEncoder } from './ugc-smart-edit';

const manifestSchema = z
  .object({
    version: z.literal(1),
    job: z.uuid(),
    body: z.union([ugcAssemblyInput, creativeRecipeSchema]),
    files: z.record(
      z.string().regex(/^(source-\d+|voice-\d+|music|roomtone|sfx)$/),
      z
        .object({
          sha: z.string().regex(/^[a-f0-9]{64}$/),
          size: z
            .number()
            .int()
            .positive()
            .max(160 * 1024 * 1024),
        })
        .strict(),
    ),
    smart: z
      .object({
        mode: z.enum(['analyze', 'apply', 'report']),
        fingerprint: z.string().max(600000),
        protectedIds: z.array(z.string().max(120)).max(16),
        plan: z.custom<SmartPlan>().optional(),
      })
      .strict(),
    encoder: z.enum(['auto', 'cpu', 'nvenc']),
  })
  .strict();
export type VideoManifest = z.infer<typeof manifestSchema>;

async function digest(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function encoderFor(requested: VideoManifest['encoder']): Promise<UgcEncoder> {
  if (requested === 'cpu') return 'cpu';
  try {
    await promisify(execFile)(
      process.env.UGC_FFMPEG || 'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=size=320x320:rate=30',
        '-frames:v',
        '1',
        '-c:v',
        'h264_nvenc',
        '-f',
        'null',
        '-',
      ],
      { timeout: 15000 },
    );
    return 'nvenc';
  } catch {
    if (requested === 'nvenc') throw Error('NVENC encoding is unavailable on this worker.');
    return 'cpu';
  }
}
async function main() {
  const jobDir = resolve(process.argv[2] ?? '');
  const raw = await readFile(join(jobDir, 'manifest.json'), 'utf8');
  const candidate = JSON.parse(raw) as {
    body?: {
      referenceOnly?: boolean;
      referenceAssembly?: boolean;
      personDetection?: boolean;
      sam2Mask?: { selectedTrackIds: string[] };
    };
    job?: string;
  };
  if (candidate.body?.referenceAssembly === true) {
    const manifest = z
      .object({
        version: z.literal(1),
        job: z.uuid(),
        body: referenceAssemblyBody,
        files: z
          .object({
            'source-0': z
              .object({
                sha: z.string().regex(/^[a-f0-9]{64}$/),
                size: z
                  .number()
                  .int()
                  .positive()
                  .max(160 * 1024 * 1024),
              })
              .strict(),
            'source-1': z
              .object({
                sha: z.string().regex(/^[a-f0-9]{64}$/),
                size: z
                  .number()
                  .int()
                  .positive()
                  .max(160 * 1024 * 1024),
              })
              .strict(),
          })
          .strict(),
      })
      .strict()
      .parse(candidate);
    if (manifest.job !== jobDir.split(/[\\/]/).at(-1)) throw Error('Job directory mismatch.');
    const cache = join(dirname(dirname(jobDir)), 'cache');
    const materialize = async (name: string, dest: string) => {
      const entry = manifest.files[name as keyof typeof manifest.files];
      if (!entry) throw Error('Unknown assembly input.');
      const source = join(cache, entry.sha);
      if ((await stat(source)).size !== entry.size || (await digest(source)) !== entry.sha)
        throw Error('Assembly input checksum mismatch.');
      await copyFile(source, dest);
      if ((await digest(dest)) !== entry.sha) throw Error('Assembly input changed.');
    };
    const status = (stage: string) => process.stdout.write(JSON.stringify({ stage }) + '\n');
    const output = await assembleReferenceClip(manifest.body, materialize, join(jobDir, 'work'), status);
    const result = {
      sha: await digest(output),
      size: (await stat(output)).size,
      encoder: 'cpu',
      referenceAssembly: true,
    };
    await rename(output, join(jobDir, 'result.mp4'));
    await writeFile(join(jobDir, 'result.json'), JSON.stringify(result), { mode: 0o600 });
    status('Reference revision assembled');
    return;
  }
  if (candidate.body?.referenceOnly === true) {
    const reference = z
      .object({
        version: z.literal(1),
        job: z.uuid(),
        body: z
          .object({
            referenceOnly: z.literal(true),
            personDetection: z.boolean().optional(),
            sam2Mask: z
              .object({
                selectedTrackIds: z
                  .array(z.string().regex(/^s[1-9]\d*-p[1-9]\d*$/))
                  .min(1)
                  .max(360),
              })
              .optional(),
          })
          .strict(),
        files: z
          .object({
            'source-0': z
              .object({
                sha: z.string().regex(/^[a-f0-9]{64}$/),
                size: z
                  .number()
                  .int()
                  .positive()
                  .max(20 * 1024 * 1024),
              })
              .strict(),
          })
          .strict(),
      })
      .strict()
      .parse(candidate);
    if (reference.job !== jobDir.split(/[\\/]/).at(-1)) throw Error('Job directory mismatch.');
    const entry = reference.files['source-0'];
    const bytes = await readFile(join(dirname(dirname(jobDir)), 'cache', entry.sha));
    if (bytes.length !== entry.size || createHash('sha256').update(bytes).digest('hex') !== entry.sha)
      throw Error('Reference checksum mismatch.');
    const directory = join(jobDir, 'analysis');
    const status = (stage: string) => process.stdout.write(JSON.stringify({ stage }) + '\n');
    status('Analyzing reference video');
    const python = process.env.KEMOKEM_TELEGRAM_POSE_PYTHON;
    const model = process.env.KEMOKEM_TELEGRAM_POSE_MODEL;
    const result = await analyzeTelegramVideo(
      bytes,
      directory,
      python && model ? { python, model } : undefined,
    );
    if (reference.body.personDetection) {
      const personPython = process.env.KEMOKEM_PERSON_PYTHON;
      const personModel = process.env.KEMOKEM_PERSON_MODEL;
      const personScript = process.env.KEMOKEM_PERSON_SCRIPT;
      if (
        !personPython ||
        !personModel ||
        !personScript ||
        ![personPython, personModel, personScript].every(
          (file) => file && file.length < 1024 && isAbsolute(file),
        )
      )
        throw Error('P1 person detector not configured on this worker.');
      const sourcePath = join(jobDir, 'person-source.mp4');
      await writeFile(sourcePath, bytes, { mode: 0o600 });
      try {
        status('RTX 3060: evaluating people in reference sections');
        const output = await promisify(execFile)(
          personPython,
          [personScript, sourcePath, personModel, entry.sha],
          { timeout: 20 * 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
        );
        const personAnalysis = personAnalysisSchema.parse(JSON.parse(output.stdout));
        if (
          personAnalysis.sourceSha256 !== entry.sha ||
          Math.abs(personAnalysis.duration - result.duration) > 0.5
        )
          throw Error('Person detector source or duration mismatch.');
        result.personAnalysis = personAnalysis;
        if (reference.body.sam2Mask) {
          const samPython = process.env.KEMOKEM_SAM2_PYTHON;
          const samModel = process.env.KEMOKEM_SAM2_MODEL;
          const samScript = process.env.KEMOKEM_SAM2_SCRIPT;
          if (
            !samPython ||
            !samModel ||
            !samScript ||
            ![samPython, samModel, samScript].every((file) => file.length < 1024 && isAbsolute(file))
          )
            throw Error('SAM2 selective mask is not configured on this worker.');
          const analysisPath = join(jobDir, 'person-analysis.json');
          const maskPath = join(jobDir, 'sam2-mask.mp4');
          await writeFile(analysisPath, JSON.stringify(personAnalysis), { mode: 0o600 });
          status('SAM2: generating approved-subject mask');
          const samOutput = await promisify(execFile)(
            samPython,
            [
              samScript,
              sourcePath,
              analysisPath,
              reference.body.sam2Mask.selectedTrackIds.join(','),
              samModel,
              maskPath,
            ],
            { timeout: 30 * 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
          );
          const lines = samOutput.stdout.trim().split(/\r?\n/).filter(Boolean);
          const receipt = JSON.parse(lines.at(-1) ?? '{}');
          await rename(maskPath, join(directory, 'sam2-mask.mp4'));
          (result as typeof result & { sam2Mask?: unknown }).sam2Mask = receipt;
        }
      } finally {
        await unlink(sourcePath).catch(() => {});
      }
    }
    const artifacts: NonNullable<typeof result.artifacts> = {};
    for (const name of await readdir(directory)) {
      const data = await readFile(join(directory, name));
      artifacts[name] = { sha: createHash('sha256').update(data).digest('hex'), size: data.length };
    }
    result.artifacts = artifacts;
    await writeFile(join(jobDir, 'result.json'), JSON.stringify({ referenceOnly: true, manifest: result }), {
      mode: 0o600,
    });
    status('Reference analysis ready');
    return;
  }
  const manifest = manifestSchema.parse(JSON.parse(raw));
  if (manifest.job !== jobDir.split(/[\\/]/).at(-1)) throw Error('Job directory mismatch.');
  const cache = join(dirname(dirname(jobDir)), 'cache');
  const work = join(jobDir, 'work');
  await mkdir(work, { recursive: true });
  const status = (stage: string) => process.stdout.write(JSON.stringify({ stage }) + '\n');
  status('Checking encoder capabilities');
  const transcriptOnly = 'composition' in manifest.body && manifest.body.transcriptOnly === true;
  const matteOnly = 'composition' in manifest.body && manifest.body.depthPreviewOnly === true;
  let encoder: UgcEncoder = transcriptOnly || matteOnly ? 'cpu' : await encoderFor(manifest.encoder);
  let plan: SmartPlan | undefined, report: SmartReport | undefined;
  const smart: SmartAssemblyOptions = {
    ...manifest.smart,
    onPlan: (p) => {
      plan = p;
    },
    onReport: (r) => {
      report = r;
    },
  };
  const materialize = async (name: string, dest: string) => {
    const entry = manifest.files[name];
    if (!entry) throw Error('Missing input: ' + name);
    const source = join(cache, entry.sha);
    if ((await stat(source)).size !== entry.size || (await digest(source)) !== entry.sha)
      throw Error('Cached input failed integrity check: ' + name);
    await copyFile(source, dest);
    if ((await digest(dest)) !== entry.sha) throw Error('Input changed during copy.');
  };
  if ('composition' in manifest.body && manifest.body.transcriptOnly) {
    const creative = await processCaptionTranscript(work, manifest.body, materialize, status);
    await writeFile(
      join(jobDir, 'result.json'),
      JSON.stringify({ transcriptOnly: true, creative, encoder: 'cpu' }),
      { mode: 0o600 },
    );
    status('Transcript validated; no video encoded');
    return;
  }
  let final: string, creative: CreativeComposition | undefined;
  if ('composition' in manifest.body) {
    const output = await processCreativeMedia(
      work,
      manifest.body,
      materialize,
      status,
      encoder,
      manifest.encoder === 'auto',
    );
    encoder = output.encoder;
    final = output.final;
    creative = output.spec;
    report = output.report;
  } else {
    final = await processUgcMedia(work, manifest.body, materialize, smart, encoder, status);
  }
  const result = {
    ...(matteOnly ? { depthPreviewOnly: true } : {}),
    encoder,
    plan,
    report,
    creative,
    sha: await digest(final),
    size: (await stat(final)).size,
  };
  await rename(final, join(jobDir, 'result.mp4'));
  await writeFile(join(jobDir, 'result.json'), JSON.stringify(result), { mode: 0o600 });
  status('Output validated');
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'Video processing failed');
  process.exitCode = 1;
});
