/** Evidence-ranked boundaries; this is not a semantic dance recognizer.
 * Always have the planner review source frames before classifying movements.
 * Missing modalities score zero rather than inventing evidence. */
export type CutInput = {
  duration: number;
  motion: { second: number; change: number }[];
  pose?: {
    second: number;
    leftKnee: number | null;
    rightKnee: number | null;
    leftElbow: number | null;
    rightElbow: number | null;
    leftHip: number | null;
    rightHip: number | null;
  }[];
  sceneCuts: number[];
  audioOnsets: number[];
  visibility?: { start: number; end: number; faceDetected: boolean }[];
};
export function rankedShotCuts(input: CutInput) {
  const motion = input.motion
    .filter((m) => Number.isFinite(m.change))
    .map((m) => m.change)
    .sort((a, b) => a - b);
  const median = motion[Math.floor(motion.length / 2)] ?? 1;
  const near = (times: number[], at: number, span: number) =>
    times.some((time) => Math.abs(time - at) <= span);
  const jointNames = ['leftKnee', 'rightKnee', 'leftElbow', 'rightElbow', 'leftHip', 'rightHip'] as const;
  const candidates = [];
  const frames = new Set<number>();
  for (let second = 2; second < input.duration - 1; second += 0.25) frames.add(Math.round(second * 24) / 24);
  for (const second of [...input.sceneCuts, ...input.audioOnsets])
    if (second >= 1 && second < input.duration - 1) frames.add(Math.round(second * 24) / 24);
  for (const second of [...frames].sort((x, y) => x - y)) {
    const samples = input.motion.filter((m) => Math.abs(m.second - second) <= 0.16);
    const average = samples.length ? samples.reduce((sum, m) => sum + m.change, 0) / samples.length : median;
    const stillness = samples.length ? Math.max(0, Math.min(1, 1 - average / Math.max(1, median * 2))) : 0;
    const before = input.pose?.find((p) => Math.abs(p.second - (second - 0.15)) < 0.18);
    const after = input.pose?.find((p) => Math.abs(p.second - (second + 0.15)) < 0.18);
    const joints =
      before && after
        ? jointNames.flatMap((name) =>
            before[name] === null || after[name] === null ? [] : [Math.abs(before[name]! - after[name]!)],
          )
        : [];
    const poseStable = joints.length
      ? Math.max(0, 1 - joints.reduce((sum, n) => sum + n, 0) / joints.length / 35)
      : 0;
    const movement = Math.max(stillness, poseStable);
    const scene = near(input.sceneCuts, second, 0.4) ? 1 : 0;
    const audio = near(input.audioOnsets, second, 0.17) ? 1 : 0;
    const visibility = input.visibility?.some(
      (v) => Math.abs(v.start - second) < 0.4 || Math.abs(v.end - second) < 0.4,
    )
      ? 1
      : 0;
    const score = Math.round(100 * (0.4 * movement + 0.28 * scene + 0.2 * audio + 0.12 * visibility));
    candidates.push({ second, score, movement: Number(movement.toFixed(3)), scene, audio, visibility });
  }
  const selected: typeof candidates = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.second - b.second)) {
    if (selected.every((other) => Math.abs(other.second - candidate.second) >= 0.55))
      selected.push(candidate);
    if (selected.length === 32) break;
  }
  return selected;
}
