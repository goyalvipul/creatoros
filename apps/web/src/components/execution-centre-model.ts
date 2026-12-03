import type { Board, Run } from './agent-studio-card';

export type StageRow = {
  key: string;
  nodeId: string;
  label: string;
  videoIndex: number;
  state: string;
  detail: string | null;
  legacy?: boolean;
};

export function runTone(state: string): 'ok' | 'bad' | 'warn' | undefined {
  if (['COMPLETED', 'SUCCEEDED', 'SKIPPED', 'PASS', 'READY'].includes(state)) return 'ok';
  if (['BLOCKED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'STOPPED', 'FAIL'].includes(state)) return 'bad';
  if (
    ['ACTIVE', 'RUNNING', 'WAITING', 'QUEUED', 'PAUSED', 'CLAIMED', 'DELIVERED', 'DISPATCHED'].includes(state)
  )
    return 'warn';
  return undefined;
}
export function runTrigger(run: Pick<Run, 'triggerRunId' | 'slot'>) {
  return run.triggerRunId ? 'Workflow event' : run.slot.includes(':') ? 'Manual' : 'Scheduled';
}
export function runMatches(run: Run, name: string, search: string, status: string) {
  const needle = search.trim().toLowerCase();
  if (!(run.id + ' ' + name + ' ' + run.slot).toLowerCase().includes(needle)) return false;
  if (status === 'All') return true;
  if (status === 'Stopped') return ['STOPPED', 'CANCELLED'].includes(run.state);
  return run.state === status.toUpperCase();
}
function taskAddress(key: string) {
  const video = /^video:(\d+):/.exec(key);
  return {
    videoIndex: video ? Number(video[1]) : 1,
    key: key.slice(video?.[0].length ?? 0).split(':retry:')[0]!,
  };
}
export function taskMatchesStage(stageKey: string, stage: StageRow) {
  const address = taskAddress(stageKey);
  if (address.videoIndex !== stage.videoIndex) return false;
  if (stage.legacy) return address.key === stage.nodeId;
  if (address.key.startsWith('DAG:')) return address.key === 'DAG:' + stage.nodeId;
  if (stage.nodeId !== stage.label) return false;
  if (address.key === stage.nodeId || address.key.startsWith(stage.nodeId + ':')) return true;
  return stage.nodeId === 'IMAGE_GENERATION' && /^(SCENE_IMAGE|SCENE_REVIEW):/.test(address.key);
}
export function stageRows(run: Run, nodes: Board['nodeRuns'], tasks: Board['tasks']): StageRow[] {
  const order = new Map((run.stageOrder ?? []).map((id, i) => [id, i]));
  const recorded = (nodes ?? []).filter((n) => n.runId === run.id);
  if (recorded.length) {
    return recorded
      .map((n) => ({
        key: n.videoIndex + ':' + n.nodeId,
        nodeId: n.nodeId,
        label: n.capability,
        videoIndex: n.videoIndex,
        state: n.state,
        detail: n.detail,
      }))
      .sort(
        (a, b) =>
          a.videoIndex - b.videoIndex ||
          (order.get(a.nodeId) ?? Number.MAX_SAFE_INTEGER) -
            (order.get(b.nodeId) ?? Number.MAX_SAFE_INTEGER) ||
          a.nodeId.localeCompare(b.nodeId),
      );
  }
  // Legacy runs show observed task records, not stages invented from the current workflow.
  const rows = new Map<string, StageRow>();
  for (const task of tasks.filter((t) => t.runId === run.id)) {
    const address = taskAddress(task.stageKey);
    const key = address.videoIndex + ':' + address.key;
    if (rows.has(key)) continue;
    rows.set(key, {
      key,
      nodeId: address.key,
      label: address.key,
      videoIndex: address.videoIndex,
      state: task.state,
      detail: task.progress ?? task.errorCode,
      legacy: true,
    });
  }
  return [...rows.values()].reverse().sort((a, b) => a.videoIndex - b.videoIndex);
}
