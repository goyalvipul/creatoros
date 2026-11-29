import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn } from './helpers';

test('queue reuses machine monitor cards and displays editable allocation policies', async ({ page }) => {
  await signIn(page);
  const sample = () => ({
    machines: ['primary', 'secondary'].map((role, i) => ({
      id: 'test-worker-' + i,
      label: i === 0 ? 'Test RTX 3090' : 'Test RTX 3060',
      role,
      expectedVramGb: i === 0 ? 24 : 12,
      state: 'available',
      counts: { running: 0, pending: 0 },
      vram: { usedBytes: 4 * 1024 ** 3, totalBytes: 24 * 1024 ** 3 },
      ram: null,
      checkedAt: new Date().toISOString(),
      hardware: { sampledAt: new Date().toISOString(), cpuPct: 10, gpuPct: 20, gpuTempC: 42 },
      agent: { name: 'Existing Windows agent', online: true, seenAt: new Date().toISOString(), cpuPct: 10 },
      jobs: [],
      jobCount: 0,
      restart: null,
    })),
    storageAgents: [],
    unassignedJobCount: 0,
    sampledAt: new Date().toISOString(),
  });
  const workers = ['primary', 'secondary'].map((role, i) => ({
    id: 'test-worker-' + i,
    name: i === 0 ? 'Test RTX 3090' : 'Test RTX 3060',
    role,
    enabled: true,
    online: true,
    busy: false,
    queued: 0,
    configured: false,
    priority: i + 1,
    h3MaxSeconds: null as number | null,
    ltxEnabled: false,
    maxConcurrentGpuJobs: 1,
  }));
  await page.route('**/api/v1/integrations/ai-gateway/agent-studio/queue', async (route) => {
    await route.fulfill({
      json: {
        data: {
          workers,
          monitor: sample(),
          settings: { mcpConcurrency: 2, nativeConcurrency: 2, paused: false },
          nodes: [],
          gpuJobs: [],
          hosted: [],
          native: [],
        },
        meta: {},
        error: null,
      },
    });
  });
  await page.route(
    '**/api/v1/integrations/ai-gateway/agent-studio/queue/workers/test-worker-0',
    async (route) => {
      const policy = route.request().postDataJSON();
      expect(policy).toEqual({ priority: 1, h3MaxSeconds: 30, ltxEnabled: true });
      Object.assign(workers[0]!, policy, { configured: true });
      await route.fulfill({ json: { data: policy, meta: {}, error: null } });
    },
  );
  await page.goto('/agents');
  await page
    .getByRole('navigation', { name: 'Agent Studio sections' })
    .getByRole('button', { name: 'Queue', exact: true })
    .click();
  await expect(page.getByLabel('Default Minimax segment duration')).toHaveValue('8');
  const primary = page.getByRole('region', { name: 'Test RTX 3090 allocation policy' });
  const secondary = page.getByRole('region', { name: 'Test RTX 3060 allocation policy' });
  await expect(primary.getByLabel('Maximum concurrent GPU jobs')).toHaveValue('1');
  await expect(primary.getByLabel('Maximum concurrent GPU jobs')).not.toBeEditable();
  await expect(primary.getByLabel('Maximum Minimax duration')).toHaveValue('30');
  await expect(secondary.getByLabel('Maximum Minimax duration')).toHaveValue('5');
  await expect(page.getByText('ComfyUI: connected', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Existing Windows agent · Windows agent online', { exact: false })).toHaveCount(
    2,
  );
  await primary.getByLabel('Compatible with LTX generation').check();
  await primary.getByRole('button', { name: 'Save worker policy' }).click();
  await expect(primary.getByText('CONFIGURED', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
