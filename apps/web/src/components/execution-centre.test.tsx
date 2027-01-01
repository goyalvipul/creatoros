import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board, Run } from './agent-studio-card';
import { ExecutionCentre } from './execution-centre';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
vi.mock('@/components/video-thumb', () => ({ ImageThumb: () => null, VideoThumb: () => null }));

const blocked: Run = {
  id: 'blocked-run',
  agentId: 'ananya',
  revision: 1,
  slot: '2026-12-02:req',
  state: 'BLOCKED',
  stage: 0,
  detail: 'Reference unavailable',
  projectId: null,
  jobId: null,
  fileId: null,
};
const active: Run = { ...blocked, id: 'active-run', state: 'ACTIVE', detail: 'Generating audio' };
const data = {
  agents: [{ id: 'ananya', name: 'Ananya workflow', config: { brandId: 'creator-a' } }],
  runs: [blocked, active],
  nodeRuns: [
    {
      runId: blocked.id,
      videoIndex: 1,
      nodeId: 'IMAGE_GENERATION',
      capability: 'IMAGE_GENERATION',
      state: 'BLOCKED',
      detail: 'Reference unavailable',
    },
  ],
  tasks: [
    {
      id: 'failed-task',
      runId: blocked.id,
      stageKey: 'SCENE_IMAGE:0:0',
      state: 'FAILED',
      progress: null,
      errorCode: 'NO_LISTEN_URL',
      result: null,
    },
  ],
  nativeRuns: [],
  runGpuJobs: [
    {
      id: 'audio-job',
      runId: active.id,
      provider: 'comfyui-voicestudio-tts',
      status: 'RUNNING',
      error: null,
    },
  ],
  events: [
    {
      id: 'event-a',
      runId: blocked.id,
      state: 'BLOCKED',
      stage: 0,
      detail: 'Original reference unavailable',
      createdAt: '2026-12-02T12:00:00Z',
    },
  ],
  reservations: [],
} as unknown as Board;

describe('Execution centre interactions', () => {
  let host: HTMLDivElement;
  let root: Root;
  const perform = vi.fn(async (_path: string, _body?: unknown) => true);
  function Harness({ board = data }: { board?: Board }) {
    const [agent, setAgent] = useState('');
    const [run, setRun] = useState(blocked.id);
    return (
      <ExecutionCentre
        data={board}
        selectedWorkflow={agent}
        setSelectedWorkflow={setAgent}
        selectedRun={run}
        setSelectedRun={setRun}
        busy={false}
        perform={perform}
        onAgents={() => {}}
        ScenePreview={() => null}
      />
    );
  }
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    perform.mockClear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(<Harness />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });
  function click(label: string) {
    const b = Array.from(host.querySelectorAll('button')).find((el) => el.textContent?.trim() === label);
    if (!b) throw Error('Missing button ' + label);
    act(() => b.click());
  }
  it('shows recorded source and masking details without automatically loading video', () => {
    const board: Board = {
      ...data,
      runs: [
        {
          ...blocked,
          sourceEvidence: {
            sourceFileId: 'source',
            duration: 17.2,
            frameCount: 516,
            motionFileId: 'masked',
            maskMode: 'EXPRESSION_PROXY',
            coveragePercent: 43.8,
            trackingGapCount: 114,
          },
        },
        active,
      ],
    };
    act(() => root.render(<Harness board={board} />));
    expect(host.textContent).toContain('Output video 1');
    expect(host.textContent).toContain('17.2 seconds');
    expect(host.textContent).toContain('Reported face detection coverage 43.8%');
    expect(host.textContent).toContain('Tracking gaps 114');
    expect(host.querySelector('video')).toBeNull();
    const sourceDetails = Array.from(host.querySelectorAll('summary')).find(
      (item) => item.textContent === 'View source video',
    )?.parentElement as HTMLDetailsElement;
    act(() => {
      sourceDetails.open = true;
      sourceDetails.dispatchEvent(new Event('toggle'));
    });
    expect(host.querySelector('video[src="/api/v1/files/source/stream"]')?.getAttribute('preload')).toBe(
      'none',
    );
    expect(host.querySelector('video[src="/api/v1/files/masked/stream"]')).toBeNull();
  });
  it('shows the current H3 segment in the selected run', () => {
    const board = {
      ...data,
      runGpuJobs: [
        {
          id: 'h3-job',
          runId: blocked.id,
          provider: 'comfyui-h3',
          status: 'RUNNING',
          error: null,
          segmentIndex: 1,
          segmentCount: 4,
        },
      ],
    } as Board;
    act(() => root.render(<Harness board={board} />));
    expect(host.textContent).toContain('Current segment 2 of 4');
    click('Details');
    expect(host.textContent?.match(/Current segment 2 of 4/g)?.length).toBe(2);
  });
  it('recovers the selected saved H3 shot only after owner confirmation', () => {
    const board = {
      ...data,
      runGpuJobs: [
        {
          id: 'saved-job',
          runId: blocked.id,
          provider: 'comfyui-h3',
          status: 'FAILED',
          error: 'Shot 1 has no MP4. Previously completed shots remain saved.',
        },
      ],
    } as Board;
    act(() => root.render(<Harness board={board} />));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Use saved images · Continue render');
    expect(perform).toHaveBeenCalledWith('/runs/blocked-run/recover-saved-h3-shot', { jobId: 'saved-job' });
  });
  it('shows a blocked Telegram request before any run exists', () => {
    const board: Board = {
      ...data,
      telegramRequests: [
        {
          id: 'telegram-request',
          command: 'create workout',
          mediaKind: 'VIDEO',
          state: 'BLOCKED',
          detail: 'Workflow admission: Exclusive execution is required.',
          runId: null,
          runState: null,
          runDetail: null,
          workflowName: 'Ananya workout',
          createdAt: '2026-12-23T12:00:00Z',
        },
      ],
    };
    act(() => root.render(<Harness board={board} />));
    const button = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ananya workout'),
    );
    if (!button) throw Error('Missing Telegram request');
    act(() => button.click());
    expect(host.textContent).toContain('Exclusive execution is required.');
    expect(host.textContent).toContain('No workflow run was created.');
    const runButton = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('blocked-run'.slice(0, 8)),
    );
    if (!runButton) throw Error('Missing run');
    act(() => runButton.click());
    expect(host.textContent).not.toContain('Exclusive execution is required.');
  });
  it('keeps blocked-run recovery and confirmation scoped to the selected task', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Retry or recover this step');
    expect(perform).toHaveBeenCalledWith('/runs/blocked-run/recover', { taskId: 'failed-task' });
    expect(host.textContent).not.toContain('audio-job');
  });
  it('switches to the active run and pauses only that run', () => {
    click('Active (1)');
    click('Pause');
    expect(perform).toHaveBeenCalledWith('/runs/active-run/control', { action: 'pause' });
    expect(host.textContent).toContain('comfyui-voicestudio-tts');
    expect(host.textContent).not.toContain('NO_LISTEN_URL');
  });
  it('does not stop a run if confirmation is declined', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    click('Stop');
    expect(perform).not.toHaveBeenCalled();
  });
});
