import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from './agent-studio-card';
import { WorkflowConfigurationFields } from './workflow-configuration-fields';

const catalog = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  worker: {
    id: 'worker-3060',
    label: 'RTX 3060',
    available: true,
    profiles: [{ id: 'voice-ananya', name: 'AnanyaEmotional', revision: 'a'.repeat(64), locked: true }],
  },
  mutate: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  post: vi.fn(),
  useApi: (path: string | null) =>
    path === '/comfy/voicestudio/workers'
      ? { data: catalog.error ? undefined : [catalog.worker], error: catalog.error, mutate: catalog.mutate }
      : { data: undefined, mutate: vi.fn() },
}));
vi.mock('./library-image', () => ({ LibraryImage: () => null }));
vi.mock('@/components/agent-audio-picker', () => ({ AgentAudioPicker: () => null }));
vi.mock('@/components/agent-knowledge', () => ({ AgentContextFields: () => null }));
vi.mock('@/app/(app)/settings/creator-production-assets', () => ({
  readDefaults: () => ({ assets: [], voiceStudio: null }),
}));

const original: Config = {
  name: 'Ananya test',
  brandId: 'ananya',
  subscriptionId: '',
  workflow: 'H3_SHORT',
  schedule: { kind: 'MANUAL', time: '07:00' },
  instructions: '',
  skills: [],
  memory: [],
  projectId: null,
  workerId: 'video-worker',
  aspect: '9:16',
  durationSec: 16,
  research: 'BACKLOG',
  dailyTasks: 10,
  dailyImages: 2,
  vidiqCredits: 0,
  ttsAudio: { voice: 'MehakNatural.wav', rightsConfirmed: true },
  dag: [
    {
      id: 'AUDIO_PREPARATION',
      stage: 'AUDIO_PREPARATION',
      join: 'ALL_SETTLED',
      dependsOn: [],
      agentId: 'pinned-audio-role',
      revision: 3,
      position: { x: 100, y: 100 },
    },
  ],
};
const approved: NonNullable<Config['ttsAudio']> = {
  provider: 'VOICESTUDIO',
  workerId: catalog.worker.id,
  workerMode: 'AUTO',
  profileId: catalog.worker.profiles[0]!.id,
  profileRevision: catalog.worker.profiles[0]!.revision,
  creatorId: original.brandId,
  speed: 1,
  rightsConfirmed: true,
};

function Harness({ initial }: { initial: Config }) {
  const [config, setConfig] = useState(initial);
  const [pending, setPending] = useState(false);
  return (
    <>
      <WorkflowConfigurationFields
        config={config}
        update={(patch) => setConfig((old) => ({ ...old, ...patch }))}
        skills={[]}
        projects={[]}
        sourceAgents={[]}
        section="audio"
        audioPending={pending}
        onAudioPendingChange={setPending}
      />
      <output data-testid="config">{JSON.stringify(config)}</output>
      <output data-testid="pending">{String(pending)}</output>
    </>
  );
}

describe('Workflow narration draft persistence', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    catalog.error = undefined;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const findField = (host: HTMLElement, label: string) =>
    Array.from(host.querySelectorAll('label')).find((element) =>
      element.textContent?.trim().startsWith(label),
    );
  function choose(label: string, value: string) {
    const select = findField(host, label)?.querySelector('select');
    if (!select) throw new Error('Missing field: ' + label);
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  const saved = () => JSON.parse(host.querySelector('[data-testid="config"]')!.textContent!) as Config;
  const pending = () => host.querySelector('[data-testid="pending"]')!.textContent;
  function show(config: Config, key = 'initial') {
    act(() => root.render(<Harness key={key} initial={config} />));
  }

  it('keeps the previous approved audio and pinned node during provider/profile changes', () => {
    show(original);
    choose('Speech provider', 'VOICESTUDIO');
    choose('Saved creator voice', approved.provider === 'VOICESTUDIO' ? approved.profileId : '');
    expect(saved().ttsAudio).toEqual(original.ttsAudio);
    expect(saved().dag).toEqual(original.dag);
    expect(pending()).toBe('true');
    const approval = findField(host, 'I approve this voice')?.querySelector('input');
    expect(approval?.disabled).toBe(false);
    act(() => approval!.click());
    expect(saved().ttsAudio).toEqual(approved);
    expect(saved().dag).toEqual(original.dag);
    expect(saved().durationMode).toBe('FIXED');
    expect(pending()).toBe('false');
  });

  it('initializes the voice fields from replacement JSON when the editor revision changes', () => {
    show(original);
    expect(findField(host, 'Speech provider')?.querySelector('select')?.value).toBe('QWEN');
    show({ ...original, ttsAudio: approved }, 'applied-json');
    expect(findField(host, 'Speech provider')?.querySelector('select')?.value).toBe('VOICESTUDIO');
    expect(findField(host, 'Saved creator voice')?.querySelector('select')?.value).toBe('voice-ananya');
    expect(saved().ttsAudio).toEqual(approved);
  });

  it('does not erase an approved VoiceStudio profile when discovery returns 502', () => {
    catalog.error = new Error('Request failed (502)');
    show({ ...original, ttsAudio: approved });
    expect(saved().ttsAudio).toEqual(approved);
    expect(pending()).toBe('false');
    expect(host.textContent).toContain('Your approved configuration is retained');
    expect(host.textContent).toContain('Retry catalogue');
  });
});
