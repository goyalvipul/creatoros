import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const exec = promisify(execFile);
export const referenceAssemblyBody = z
  .object({
    referenceAssembly: z.literal(true),
    durations: z.array(z.number().int().min(1).max(9)).min(1).max(8),
    index: z.number().int().min(0).max(7),
  })
  .strict()
  .refine(
    (v) => v.index < v.durations.length && v.durations.reduce((a, b) => a + b, 0) <= 30,
    'Invalid segment selection',
  );

type Assembly = z.infer<typeof referenceAssemblyBody>;
type Probe = {
  streams: { codec_type: string; width?: number; height?: number; duration?: string }[];
  format: { duration?: string };
};

async function probe(path: string): Promise<Probe> {
  const { stdout } = await exec(
    process.env.UGC_FFPROBE || 'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
    { timeout: 30000, maxBuffer: 1024 * 1024 },
  );
  return JSON.parse(stdout) as Probe;
}

export function referenceAssemblyFilter(body: Assembly, width: number, height: number) {
  referenceAssemblyBody.parse(body);
  if (![width, height].every((v) => Number.isInteger(v) && v >= 2 && v <= 4096 && v % 2 === 0))
    throw Error('Unsupported output dimensions.');
  let start = 0;
  const filters: string[] = [];
  for (const [index, duration] of body.durations.entries()) {
    const source = index === body.index ? 1 : 0;
    const from = source === 1 ? 0 : start;
    filters.push(
      `[${source}:v]trim=start=${from}:duration=${duration},setpts=PTS-STARTPTS,fps=24,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${index}]`,
    );
    start += duration;
  }
  filters.push(
    body.durations.map((_, i) => `[v${i}]`).join('') + `concat=n=${body.durations.length}:v=1:a=0[out]`,
  );
  return filters.join(';');
}

/** Replace one timed segment of an indexed original. The original soundtrack is preserved when present. */
export async function assembleReferenceClip(
  body: Assembly,
  materialize: (name: string, path: string) => Promise<void>,
  work: string,
  status: (stage: string) => void = () => {},
) {
  referenceAssemblyBody.parse(body);
  await mkdir(work, { recursive: true });
  const original = join(work, 'original.mp4'),
    replacement = join(work, 'replacement.mp4'),
    output = join(work, 'assembled.mp4');
  await materialize('source-0', original);
  await materialize('source-1', replacement);
  const [source, clip] = await Promise.all([probe(original), probe(replacement)]);
  const video = source.streams.find((s) => s.codec_type === 'video');
  const replacementVideo = clip.streams.find((s) => s.codec_type === 'video');
  const duration = body.durations.reduce((a, b) => a + b, 0);
  const seconds = (v: Probe, stream: Probe['streams'][number] | undefined) =>
    Number(stream?.duration ?? v.format.duration);
  if (
    !video?.width ||
    !video.height ||
    !replacementVideo ||
    !Number.isFinite(seconds(source, video)) ||
    seconds(source, video) < duration - 0.05 ||
    !Number.isFinite(seconds(clip, replacementVideo)) ||
    seconds(clip, replacementVideo) < body.durations[body.index]! - 0.05
  )
    throw Error('Source or replacement is shorter than its planned duration.');
  const filter = referenceAssemblyFilter(body, video.width, video.height);
  status('Assembling selected clip with original footage');
  await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-i',
      original,
      '-i',
      replacement,
      '-filter_complex_threads',
      '1',
      '-filter_complex',
      filter,
      '-map',
      '[out]',
      '-map',
      '0:a:0?',
      '-t',
      String(duration),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-threads',
      '2',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      output,
    ],
    { timeout: 25 * 60_000, maxBuffer: 1024 * 1024 },
  );
  const result = await probe(output);
  const outVideo = result.streams.find((s) => s.codec_type === 'video');
  if (!outVideo || Math.abs(seconds(result, outVideo) - duration) > 0.15)
    throw Error('Assembled video duration does not match the plan.');
  return output;
}
