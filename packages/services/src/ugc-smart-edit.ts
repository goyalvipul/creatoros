import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { SmartPlan, SmartRange, SmartReport, SmartShot } from '@creatoros/domain/ugc-model';

const exec = promisify(execFile);
const FPS = 30;
export type UgcEncoder = 'cpu' | 'nvenc';
export function ugcEncoderArgs(encoder: UgcEncoder): string[] {
  return encoder === 'nvenc'
    ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'constqp', '-qp', '21', '-bf', '0']
    : ['-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2'];
}
const f = (n: number) => String(n / FPS);
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const input = (path: string) => ['-protocol_whitelist', 'file,pipe', '-i', path];
async function ff(args: string[]) {
  await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
    ['-nostdin', '-v', 'error', '-y', '-filter_threads', '1', '-filter_complex_threads', '1', ...args],
    { timeout: 120000, maxBuffer: 512 * 1024 },
  );
}
async function log(path: string, filters: string[], audio = true) {
  const { stderr } = await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
    [
      '-nostdin',
      '-v',
      'info',
      ...input(path),
      ...(audio ? ['-vn', '-af', filters.join(',')] : ['-an', '-vf', filters.join(',')]),
      '-f',
      'null',
      '-',
    ],
    { timeout: 90000, maxBuffer: 2 * 1024 * 1024 },
  );
  return stderr;
}
export function silenceRanges(stderr: string, frames: number): SmartRange[] {
  const out: SmartRange[] = [];
  let start: number | null = null;
  for (const m of stderr.matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) {
    const t = Number(m[2]);
    if (!Number.isFinite(t)) continue;
    if (m[1] === 'start') start = clamp(Math.ceil(t * FPS), 0, frames);
    else if (start !== null) {
      const end = clamp(Math.floor(t * FPS), 0, frames);
      if (end > start) out.push({ startFrame: start, endFrame: end });
      start = null;
    }
  }
  if (start !== null && start < frames) out.push({ startFrame: start, endFrame: frames });
  return out;
}
export function activityRanges(silence: SmartRange[], frames: number): SmartRange[] {
  const out: SmartRange[] = [];
  let at = 0;
  for (const s of silence) {
    if (s.startFrame > at) out.push({ startFrame: at, endFrame: s.startFrame });
    at = Math.max(at, s.endFrame);
  }
  if (at < frames) out.push({ startFrame: at, endFrame: frames });
  return out;
}
function blackRanges(stderr: string, frames: number): SmartRange[] {
  return [...stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)].map((m) => ({
    startFrame: clamp(Math.floor(Number(m[1]) * FPS), 0, frames),
    endFrame: clamp(Math.ceil(Number(m[2]) * FPS), 0, frames),
  }));
}
function freezeRanges(stderr: string, frames: number): SmartRange[] {
  const out: SmartRange[] = [];
  let start: number | null = null;
  for (const m of stderr.matchAll(/freeze_(start|end):\s*([\d.]+)/g)) {
    const t = clamp(Math.round(Number(m[2]) * FPS), 0, frames);
    if (m[1] === 'start') start = t;
    else if (start !== null) {
      if (t > start) out.push({ startFrame: start, endFrame: t });
      start = null;
    }
  }
  if (start !== null && frames > start) out.push({ startFrame: start, endFrame: frames });
  return out;
}
async function loudness(path: string) {
  const stderr = await log(path, ['loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json']);
  const raw = stderr.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0];
  if (!raw) return { integratedLufs: null, truePeakDb: null };
  const parsed = JSON.parse(raw) as Record<string, string>;
  const number = (k: string) => {
    const n = Number(parsed[k]);
    return Number.isFinite(n) ? n : null;
  };
  return { integratedLufs: number('input_i'), truePeakDb: number('input_tp') };
}
async function motion(path: string) {
  const { stdout } = await exec(
    process.env.UGC_FFMPEG || 'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      ...input(path),
      '-an',
      '-vf',
      'fps=4,scale=48:64,format=gray',
      '-threads',
      '1',
      '-f',
      'rawvideo',
      '-',
    ],
    { encoding: 'buffer', timeout: 30000, maxBuffer: 512 * 1024 },
  );
  const buf = Buffer.from(stdout),
    size = 48 * 64,
    n = Math.floor(buf.length / size),
    samples: number[] = [];
  for (let i = 1; i < n; i++) {
    let diff = 0;
    for (let j = 0; j < size; j++) diff += Math.abs(buf[i * size + j]! - buf[(i - 1) * size + j]!);
    samples.push(diff / size / 255);
  }
  return samples;
}
export function proposeTrim(
  frames: number,
  activity: SmartRange[],
  motionSamples: number[],
  protect: boolean,
  photo: boolean,
) {
  if (protect || !activity.length)
    return {
      startFrame: 0,
      endFrame: frames,
      reason: protect
        ? 'Protected action — full shot retained.'
        : 'No reliable audio boundary — full shot retained.',
    };
  // Speech activity proxy is conservative: keep all interior pauses, 250ms before/after activity.
  let start = Math.max(0, activity[0]!.startFrame - 8),
    end = Math.min(frames, activity.at(-1)!.endFrame + 8);
  // Motion veto: any movement near the cut prevents removing that edge. Motion is not semantic understanding.
  if (!photo) {
    if (!motionSamples.length)
      return { startFrame: 0, endFrame: frames, reason: 'Motion analysis unavailable; full shot retained.' };
    const lead = motionSamples.slice(0, Math.ceil(start / 7.5) + 1);
    const tail = motionSamples.slice(Math.max(0, Math.floor(end / 7.5) - 2));
    if (lead.some((v) => v > 0.018)) start = 0;
    if (tail.some((v) => v > 0.018)) end = frames;
  }
  if (start < 6) start = 0;
  if (frames - end < 6) end = frames;
  if (end - start < 15)
    return { startFrame: 0, endFrame: frames, reason: 'Proposed cut too short; full shot retained.' };
  return {
    startFrame: start,
    endFrame: end,
    reason:
      start || end < frames
        ? 'Quiet edge trimmed with activity padding; motion veto applied.'
        : 'No safely removable quiet edge detected.',
  };
}
async function detectSpeech(
  path: string,
  root: string,
  i: number,
  frames: number,
): Promise<{ ranges: SmartRange[]; detector: 'webrtc-vad' | 'energy-fallback' }> {
  const pcm = join(root, 'vad-' + i + '.pcm');
  try {
    await ff([...input(path), '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', pcm]);
    const script =
      'import sys,json,webrtcvad\nraw=open(sys.argv[1],"rb").read()\nv=webrtcvad.Vad(1)\nsize=960\nresult=[]\nstart=None\nfor i in range(len(raw)//size):\n  active=v.is_speech(raw[i*size:(i+1)*size],16000)\n  if active and start is None: start=i\n  if not active and start is not None: result.append([start*0.03,i*0.03]); start=None\nif start is not None: result.append([start*0.03,len(raw)//size*0.03])\nprint(json.dumps(result))';
    const { stdout } = await exec(
      process.env.UGC_VAD_PYTHON ?? '/opt/ugc-vad/bin/python',
      ['-c', script, pcm],
      { timeout: 15000, maxBuffer: 65536 },
    );
    const values = JSON.parse(stdout) as [number, number][];
    return {
      ranges: values
        .map(([a, b]) => ({
          startFrame: clamp(Math.floor(a * FPS), 0, frames),
          endFrame: clamp(Math.ceil(b * FPS), 0, frames),
        }))
        .filter((r) => r.endFrame > r.startFrame),
      detector: 'webrtc-vad',
    };
  } catch {
    return { ranges: [], detector: 'energy-fallback' };
  }
}
export function mergeActivity(ranges: SmartRange[]): SmartRange[] {
  const out: SmartRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.startFrame - b.startFrame)) {
    const last = out.at(-1);
    if (last && r.startFrame <= last.endFrame) last.endFrame = Math.max(last.endFrame, r.endFrame);
    else out.push({ ...r });
  }
  return out;
}
export type SmartPart = {
  id: string;
  path: string;
  frames: number;
  protect: boolean;
  photo: boolean;
  spoken: boolean;
  independentNarration: boolean;
  normalizeSpeech?: boolean;
};
export async function analyzeSmartParts(
  parts: SmartPart[],
  root: string,
  fingerprint: string,
): Promise<SmartPlan> {
  const shots: SmartShot[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!,
      silence = silenceRanges(await log(p.path, ['silencedetect=n=-42dB:d=0.18']), p.frames);
    const speech = p.spoken
      ? await detectSpeech(p.path, root, i, p.frames)
      : { ranges: [], detector: 'energy-fallback' as const };
    // Union VAD and energy to protect soft consonants, sound effects and uncertain audio.
    const activity = mergeActivity([...activityRanges(silence, p.frames), ...speech.ranges]);
    const visual = await log(p.path, ['blackdetect=d=0.12:pix_th=0.10', 'freezedetect=n=-50dB:d=0.6'], false);
    const samples = p.photo ? [] : await motion(p.path);
    const protect = p.protect || !p.spoken;
    const trim = proposeTrim(p.frames, activity, samples, protect, p.photo);
    // Preserve opening disclosure for at least the first 3 seconds where possible.
    if (i === 0) {
      trim.startFrame = 0;
      trim.endFrame = Math.max(trim.endFrame, Math.min(90, p.frames));
    }
    const sheet = join(root, 'contact-' + i + '.jpg');
    await ff([
      ...input(p.path),
      '-an',
      '-vf',
      'fps=' +
        String(8 / (p.frames / FPS)) +
        ',scale=120:214:force_original_aspect_ratio=decrease,pad=120:214:(ow-iw)/2:(oh-ih)/2,tile=4x2:padding=2:margin=2',
      '-frames:v',
      '1',
      '-q:v',
      '5',
      sheet,
    ]);
    const bytes = await readFile(sheet);
    shots.push({
      id: p.id,
      frames: p.frames,
      ...trim,
      protected: protect,
      activity,
      speechActivity: speech.ranges,
      speechDetector: p.spoken ? speech.detector : 'not-speech',
      black: blackRanges(visual, p.frames),
      freeze: p.photo ? [] : freezeRanges(visual, p.frames),
      contactSheet: bytes.length <= 100000 ? 'data:image/jpeg;base64,' + bytes.toString('base64') : undefined,
      narrationOffsetFrames: 0,
      meanMotion: samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0,
    });
  }
  return { version: 1, fps: 30, fingerprint, shots, normalize: true, fade: true };
}
export function validateSmartParts(parts: SmartPart[], plan: SmartPlan) {
  if (plan.fps !== 30 || plan.version !== 1 || plan.shots.length !== parts.length)
    throw Error('Invalid smart edit plan.');
  const active: { start: number; end: number; id: string; shifted: boolean }[] = [];
  let at = 0;
  const total = plan.shots.reduce((n, s) => n + s.endFrame - s.startFrame, 0);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!,
      s = plan.shots[i]!;
    if (
      s.id !== p.id ||
      s.frames !== p.frames ||
      ![s.startFrame, s.endFrame, s.narrationOffsetFrames].every(Number.isInteger) ||
      s.startFrame < 0 ||
      s.endFrame > p.frames ||
      s.endFrame - s.startFrame < 15
    )
      throw Error(p.id + ': invalid trim.');
    if (i === 0 && (s.startFrame !== 0 || s.endFrame < Math.min(90, p.frames)))
      throw Error('Keep opening disclosure.');
    if (s.protected && (s.startFrame !== 0 || s.endFrame !== p.frames))
      throw Error(p.id + ': protected shot cannot be trimmed.');
    if (s.narrationOffsetFrames && (!p.independentNarration || Math.abs(s.narrationOffsetFrames) > 15))
      throw Error(p.id + ': only independent narration can be shifted by up to 15 frames.');
    for (const a of s.activity) {
      if (a.startFrame < s.startFrame || a.endFrame > s.endFrame)
        throw Error(p.id + ': trim would remove detected activity.');
      const start = at + a.startFrame - s.startFrame + s.narrationOffsetFrames,
        end = at + a.endFrame - s.startFrame + s.narrationOffsetFrames;
      if (start < 0 || end > total)
        throw Error(p.id + ': narration shift would clip audio at campaign edge.');
      if (p.spoken) active.push({ start, end, id: p.id, shifted: !!s.narrationOffsetFrames });
    }
    at += s.endFrame - s.startFrame;
  }
  for (let i = 0; i < active.length; i++)
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]!,
        b = active[j]!;
      if (a.id !== b.id && (a.shifted || b.shifted) && a.start < b.end && b.start < a.end)
        throw Error(a.id + '/' + b.id + ': shifted narration overlaps another speech activity.');
    }
}
/** Trim the normalized 30fps clips; video cuts and audio trims use the same frame units. */
export async function renderSmartParts(
  parts: SmartPart[],
  plan: SmartPlan,
  root: string,
  base: string,
  encoder: UgcEncoder = 'cpu',
) {
  validateSmartParts(parts, plan);
  const videos: string[] = [],
    audios: string[] = [];
  let cursor = 0;
  const total = plan.shots.reduce((n, s) => n + s.endFrame - s.startFrame, 0);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!,
      s = plan.shots[i]!,
      duration = s.endFrame - s.startFrame;
    const video = join(root, 'smart-v-' + i + '.mp4'),
      audio = join(root, 'smart-a-' + i + '.wav');
    if (encoder === 'cpu' && s.startFrame === 0 && s.endFrame === p.frames)
      await ff([...input(p.path), '-an', '-c:v', 'copy', video]);
    else
      await ff([
        ...input(p.path),
        '-an',
        '-vf',
        'trim=start_frame=' + s.startFrame + ':end_frame=' + s.endFrame + ',setpts=PTS-STARTPTS',
        '-frames:v',
        String(duration),
        ...ugcEncoderArgs(encoder),
        '-pix_fmt',
        'yuv420p',
        video,
      ]);
    let gain = 0;
    if (plan.normalize && p.spoken && p.normalizeSpeech !== false) {
      const l = await loudness(p.path);
      if (l.integratedLufs !== null) gain = clamp(-16 - l.integratedLufs, -12, 12);
    }
    const filters = [
      'atrim=start=' + f(s.startFrame) + ':end=' + f(s.endFrame),
      'asetpts=PTS-STARTPTS',
      'aresample=48000',
      'aformat=channel_layouts=stereo',
      'volume=' + gain + 'dB',
      'alimiter=limit=0.84:latency=1',
    ];
    if (plan.fade)
      filters.push(
        'afade=t=in:st=0:d=0.025',
        'afade=t=out:st=' + Math.max(0, duration / FPS - 0.025) + ':d=0.025',
      );
    const position = cursor + s.narrationOffsetFrames;
    if (position < 0) filters.push('atrim=start=' + f(-position), 'asetpts=PTS-STARTPTS');
    else if (position) filters.push('adelay=' + Math.round((position / FPS) * 1000) + ':all=1');
    filters.push('apad', 'atrim=duration=' + f(total));
    await ff([...input(p.path), '-vn', '-af', filters.join(','), '-c:a', 'pcm_s16le', audio]);
    videos.push(video);
    audios.push(audio);
    cursor += duration;
  }
  const manifest = join(root, 'smart-concat.txt'),
    video = join(root, 'smart-video.mp4');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(manifest, videos.map((p) => "file '" + basename(p) + "'").join('\n'), { mode: 0o600 });
  await ff([
    '-f',
    'concat',
    '-safe',
    '0',
    '-protocol_whitelist',
    'file,pipe',
    '-i',
    manifest,
    '-c:v',
    'copy',
    '-an',
    video,
  ]);
  const args = [...input(video), ...audios.flatMap(input)];
  const labels = audios.map((_, i) => '[' + (i + 1) + ':a:0]').join('');
  const filter =
    audios.length === 1
      ? labels + 'alimiter=limit=0.89:latency=1[a]'
      : labels +
        'amix=inputs=' +
        audios.length +
        ':duration=longest:normalize=0,alimiter=limit=0.89:latency=1[a]';
  await ff([
    ...args,
    '-filter_complex',
    filter,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-t',
    f(total),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    base,
  ]);
  return total / FPS;
}
export function remapCue(plan: SmartPlan, seconds: number) {
  let before = 0,
    after = 0;
  const frame = Math.round(seconds * FPS);
  for (const s of plan.shots) {
    if (frame < before + s.frames) {
      const local = frame - before;
      if (local < s.startFrame || local >= s.endFrame)
        throw Error('Sound effect cue falls inside a removed range. Move cue or preserve the shot.');
      return (after + local - s.startFrame) / FPS;
    }
    before += s.frames;
    after += s.endFrame - s.startFrame;
  }
  throw Error('Sound effect cue outside edit plan.');
}
/** Report speech gaps before background music masks them; protected visual beats remain reviewable. */
export function boundaryGaps(plan: SmartPlan) {
  let cursor = 0;
  const spans = plan.shots.map((s) => {
    const first = s.activity[0],
      last = s.activity.at(-1);
    const out = {
      id: s.id,
      protected: s.protected,
      start: first ? cursor + first.startFrame - s.startFrame + s.narrationOffsetFrames : null,
      end: last ? cursor + last.endFrame - s.startFrame + s.narrationOffsetFrames : null,
    };
    cursor += s.endFrame - s.startFrame;
    return out;
  });
  return spans.slice(1).flatMap((next, i) => {
    const prev = spans[i]!;
    return prev.end !== null && next.start !== null && next.start - prev.end > 12
      ? [
          {
            afterShot: prev.id,
            beforeShot: next.id,
            seconds: (next.start - prev.end) / 30,
            protectedAction: prev.protected || next.protected,
          },
        ]
      : [];
  });
}
export async function finalSmartReport(
  path: string,
  duration: number,
  hasExpectedPhoto: boolean,
): Promise<SmartReport> {
  const frames = Math.round(duration * FPS);
  const visual = await log(path, ['blackdetect=d=0.12:pix_th=0.10', 'freezedetect=n=-50dB:d=0.6'], false);
  const quiet = silenceRanges(await log(path, ['silencedetect=n=-42dB:d=0.35']), frames);
  const black = blackRanges(visual, frames),
    freeze = freezeRanges(visual, frames),
    l = await loudness(path);
  const warnings: string[] = [];
  if (black.length) warnings.push('Black frames detected.');
  if (freeze.length)
    warnings.push(
      hasExpectedPhoto
        ? 'Frozen intervals detected; compare against intentional photo inserts.'
        : 'Frozen intervals detected.',
    );
  if (quiet.length) warnings.push('Quiet intervals detected in final mix; review whether intentional.');
  if (l.integratedLufs === null) warnings.push('Integrated loudness unavailable or silent.');
  else if (l.integratedLufs < -23 || l.integratedLufs > -12)
    warnings.push('Final loudness outside suggested review band (-23 to -12 LUFS).');
  if (l.truePeakDb !== null && l.truePeakDb > -1) warnings.push('True peak above -1 dBTP.');
  warnings.push(
    'Visual semantics, speech identity, lip sync and product handling require playback review. Audio activity is not word-level speech recognition.',
  );
  const { stdout } = await exec(
    process.env.UGC_FFPROBE || 'ffprobe',
    ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', path],
    { timeout: 15000, maxBuffer: 256 * 1024 },
  );
  const meta = JSON.parse(stdout) as {
    format: { duration?: string };
    streams: { codec_type: string; width?: number; height?: number; avg_frame_rate?: string }[];
  };
  const actual = Number(meta.format.duration),
    video = meta.streams.find((s) => s.codec_type === 'video');
  if (!Number.isFinite(actual) || Math.abs(actual - duration) > 0.15)
    warnings.push('Export duration differs from edit plan.');
  if (!video || video.width !== 1080 || video.height !== 1920) warnings.push('Unexpected video geometry.');
  if (!meta.streams.some((s) => s.codec_type === 'audio')) warnings.push('Final audio stream missing.');
  return { durationSec: Number.isFinite(actual) ? actual : duration, black, freeze, quiet, ...l, warnings };
}
