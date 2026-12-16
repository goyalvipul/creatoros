import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
// The original subject is restored over the captioned frame using the soft matte.
// The captioned audio is stream-copied; output dimensions/frame rate are unchanged.
export async function compositeDepth({
  ff = 'ffmpeg',
  source,
  captioned,
  mask,
  output,
  frames,
  encoder = 'cpu',
}) {
  if (!Number.isInteger(frames) || frames < 1 || frames > 3600) throw Error('Invalid depth frame count');
  const filter =
    '[0:v]fps=30,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[original];[2:v]fps=30,scale=1080:1920:flags=bilinear,format=gray[matte];[original][matte]alphamerge[subject];[1:v]fps=30,setsar=1[captioned];[captioned][subject]overlay=shortest=1:format=yuv420[out]';
  await exec(
    ff,
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-threads',
      '1',
      '-i',
      source,
      '-i',
      captioned,
      '-i',
      mask,
      '-filter_complex_threads',
      '1',
      '-filter_complex',
      filter,
      '-map',
      '[out]',
      '-map',
      '1:a:0',
      '-frames:v',
      String(frames),
      '-c:v',
      encoder === 'nvenc' ? 'h264_nvenc' : 'libx264',
      ...(encoder === 'nvenc'
        ? ['-preset', 'p5', '-cq', '19', '-b:v', '0']
        : ['-preset', 'fast', '-crf', '18', '-threads', '2']),
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      output,
    ],
    { timeout: 5 * 60000, maxBuffer: 256 * 1024 },
  );
}
