import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import { animationPresets } from '../../../packages/domain/src/animation';
import type { Campaign } from '../../../packages/domain/src/ugc-model';

test('storyboard uses live shot state, accessible inspector tabs and responsive layout', async ({ page }) => {
  await signIn(page);
  const projectId = '11111111-1111-4111-8111-111111111111',
    assetId = '22222222-2222-4222-8222-222222222222',
    jobId = '33333333-3333-4333-8333-333333333333',
    voiceId = '44444444-4444-4444-8444-444444444444',
    workerId = '55555555-5555-4555-8555-555555555555';
  let revision = 1,
    submitted: unknown;
  type Request = { id: string; campaignId: string; mode: string; status: string; shotId?: string };
  let active: (Request & { detail: string; queue?: Request[] }) | null = null;
  let lastDraftBase: unknown;
  const campaign: Campaign = {
    id: 'storyboard-fixture',
    brand: 'Fixture',
    product: 'Cream',
    creator: 'Mehak',
    duration: 30,
    projectId,
    videoWorker: workerId,
    source: {},
    assets: [{ id: 'START', kind: 'generated_scene', path: 'start.png', fileId: assetId }],
    shots: [
      {
        id: 'S01',
        startSec: 0,
        endSec: 6,
        durationSec: 6,
        type: 'h3',
        mode: 'dialogue',
        script: 'A natural recommendation.',
        prompt: 'Keep the product label exact.',
        firstFrame: 'START',
        references: [{ asset_id: 'START', role: 'Opening frame', target: 'start_frame', order: 1 }],
        job: jobId,
        voiceJob: voiceId,
        audioSource: 'voice',
        audioLock: true,
      },
      {
        id: 'S02',
        startSec: 6,
        endSec: 12,
        durationSec: 6,
        type: 'photo',
        mode: 'nat',
        script: '',
        prompt: '',
        photo: 'START',
        references: [],
      },
      {
        id: 'S03',
        type: 'h3',
        mode: 'dialogue',
        startSec: 12,
        endSec: 18,
        durationSec: 6,
        script: 'Next line',
        prompt: 'Next shot',
        firstFrame: 'START',
        references: [{ asset_id: 'START', role: 'Opening frame', target: 'start_frame', order: 1 }],
        voiceJob: voiceId,
        audioSource: 'voice',
        audioLock: true,
      },
      {
        id: 'S04',
        type: 'h3',
        mode: 'vo',
        startSec: 18,
        endSec: 24,
        durationSec: 6,
        script: 'B-roll narration',
        prompt: 'Product detail',
        firstFrame: 'START',
        references: [{ asset_id: 'START', role: 'Opening frame', target: 'start_frame', order: 1 }],
        voiceJob: voiceId,
        audioSource: 'voice',
        audioLock: true,
      },
      {
        id: 'S05',
        type: 'remotion',
        mode: 'nat',
        startSec: 24,
        endSec: 30,
        durationSec: 6,
        script: '',
        prompt: '',
        references: [],
        animation: {
          id: 'animation',
          startFrame: 720,
          endFrame: 900,
          mode: 'replace',
          config: structuredClone(animationPresets[0]!.config),
          assets: ['START'],
        },
      },
    ],
  };
  const jobs = [
    {
      id: jobId,
      status: 'FAILED',
      provider: 'comfyui-h3',
      error:
        'DLL load failed while importing cuda_utils: An Application Control policy has blocked this file.',
    },
    { id: voiceId, status: 'SUCCEEDED', provider: 'voicestudio', durationMs: 4480 },
  ];
  const reply = () => ({
    revision,
    campaignsJson: JSON.stringify([campaign]),
    run: active,
    exports: [],
    animationJobs: [],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      lastDraftBase = route.request().postDataJSON().draftBaseJson;
      Object.assign(campaign, JSON.parse(route.request().postDataJSON().campaignsJson)[0]);
      revision++;
    }
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/start', async (route) => {
    submitted = route.request().postDataJSON();
    const request = route.request().postDataJSON() as Omit<Request, 'id' | 'status'>;
    if (active && request.mode === 'shot') {
      active.queue = [...(active.queue ?? []), { ...request, id: 'waiting-shot', status: 'QUEUED' }];
      revision++;
    }
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs', (route) =>
    route.fulfill({ json: { data: { jobs: [], headroom: { images: 10, tasks: 20 } } } }),
  );
  await page.route('**/api/v1/comfy/ugc/projects/*/jobs', (route) =>
    route.fulfill({ json: { data: { jobs } } }),
  );
  await page.route('**/api/v1/comfy/h3', (route) =>
    route.fulfill({
      json: {
        data: {
          ready: true,
          defaults: { prompt: 'Fixture' },
          draft: null,
          blockReason: null,
          workers: [{ id: workerId, label: 'RTX 3090', enabled: true, role: 'primary' }],
          jobs: [],
        },
      },
    }),
  );
  await page.route('**/api/v1/comfy/voicestudio/creators/*/jobs', (route) =>
    route.fulfill({ json: { data: [jobs[1]] } }),
  );
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
    'base64',
  );
  await page.route('**/api/v1/files/*/image-preview', (route) =>
    route.fulfill({ contentType: 'image/png', body: pixel }),
  );
  await page.goto('/comfy#ugc');
  await expect(page.getByRole('navigation', { name: 'UGC workspace' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Storyboard/ })
    .click();
  const root = page.getByTestId('ugc-storyboard'),
    preview = root.getByRole('region', { name: 'Shot preview' }),
    inspector = root.getByRole('region', { name: 'Shot inspector' });
  await expect(preview.getByText('S01 · Render blocked by Windows security policy')).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Inspect audio' })).toHaveCount(0);
  await expect(inspector.getByText('A natural recommendation.')).toBeVisible();

  // Check the actual production shell palette in both themes, even when CI builds legacy UI.
  const originalTheme = await page.evaluate(() => ({
    ux: document.documentElement.dataset.ux,
    theme: document.documentElement.dataset.theme,
  }));
  const background = (locator: ReturnType<typeof page.locator>) =>
    locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const shotList = root.getByRole('region', { name: 'Shots list' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((mode) => {
      document.documentElement.dataset.ux = 'v5';
      document.documentElement.dataset.theme = mode;
    }, theme);
    const columnColors = await Promise.all([shotList, preview, inspector].map(background));
    expect(new Set(columnColors).size).toBe(3);
    const workflow = page.getByRole('region', { name: 'Production workflow' });
    const navigation = workflow.getByRole('navigation', { name: 'UGC workspace' });
    const workflowColors = await Promise.all([
      background(workflow),
      background(navigation),
      background(navigation.locator('[aria-current="step"]')),
    ]);
    expect(new Set([...columnColors, ...workflowColors]).size).toBe(6);
    expect(workflowColors).not.toContain('rgba(0, 0, 0, 0)');
    const cardColors = await Promise.all(
      ['dialogue', 'photo', 'broll', 'remotion'].map((kind) =>
        background(shotList.locator('[data-shot-kind="' + kind + '"][aria-pressed="false"]').first()),
      ),
    );
    expect(new Set(cardColors).size).toBe(4);
    const audioCards = await Promise.all(
      ['Script line', 'Voice recording', 'H3 audio input'].map((name) =>
        background(inspector.getByRole('region', { name, exact: true })),
      ),
    );
    expect(new Set(audioCards).size).toBe(3);
    expect(await background(shotList.locator('[aria-pressed="true"]'))).not.toBe(cardColors[0]);
    await page.screenshot({ path: '/tmp/ugc-storyboard-shading-' + theme + '.png', fullPage: true });
  }
  await page.evaluate((original) => {
    for (const key of ['ux', 'theme'] as const) {
      if (original[key] === undefined) delete document.documentElement.dataset[key];
      else document.documentElement.dataset[key] = original[key];
    }
  }, originalTheme);

  await preview.getByText('View technical log').click();
  await expect(preview.getByText(/cuda_utils/)).toBeVisible();
  await inspector.getByRole('tab', { name: /Refs & prompt/ }).click();
  await expect(inspector.getByLabel('H3 prompt')).toHaveValue('Keep the product label exact.');
  await inspector.getByRole('tab', { name: /Refs & prompt/ }).press('ArrowRight');
  await expect(inspector.getByRole('tab', { name: 'Diagnostics' })).toHaveAttribute('aria-selected', 'true');
  await expect(
    inspector.getByText('Rendered audio checks become available after a successful video render.'),
  ).toBeVisible();
  await inspector.getByRole('tab', { name: 'Audio' }).click();
  for (const width of [1600, 1200, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => root.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
    await expect
      .poll(() =>
        page
          .getByRole('region', { name: 'Production workflow' })
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(2);
    await expect
      .poll(() => inspector.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.screenshot({ path: '/tmp/ugc-storyboard-desktop.png', fullPage: true });
  await root
    .getByRole('region', { name: 'Shots list' })
    .getByRole('button', { name: /S02 · Photo/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'S02 · Inspector' })).toBeVisible();
  await expect(preview.getByText('Original photo', { exact: true })).toBeVisible();
  await root
    .getByRole('region', { name: 'Shots list' })
    .getByRole('button', { name: /S01 · Dialogue/ })
    .click();
  active = {
    id: 'running',
    campaignId: campaign.id,
    mode: 'videos',
    status: 'RUNNING',
    detail: 'Waiting for S01 video',
  };
  revision++;
  await expect(page.getByText(/Generation is running in the background/)).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Retry S01' })).toBeEnabled();
  await inspector.getByRole('tab', { name: 'Audio' }).click();
  await expect(inspector.getByLabel('Voice for this shot’s next recording')).toBeEnabled();
  await inspector.getByRole('tab', { name: /Refs & prompt/ }).click();
  await expect(inspector.getByLabel('H3 prompt')).toBeEnabled();
  await root
    .getByRole('region', { name: 'Shots list' })
    .getByRole('button', { name: /S03 · Dialogue/ })
    .click();
  await inspector.getByRole('tab', { name: /Refs & prompt/ }).click();
  await expect(inspector.getByLabel('H3 prompt')).toBeEnabled();
  await inspector.getByLabel('H3 prompt').fill('Updated future shot');
  await expect.poll(() => typeof lastDraftBase).toBe('string');
  await expect.poll(() => campaign.shots[2]?.prompt).toBe('Updated future shot');
  await expect(preview.getByRole('button', { name: 'Queue generation' })).toBeEnabled();
  await preview.getByRole('button', { name: 'Queue generation' }).click();
  await expect.poll(() => submitted).toMatchObject({ mode: 'shot', shotId: 'S03', campaignId: campaign.id });
  await expect(preview.getByRole('status')).toContainText('Waiting in production queue at position #1.');
  await expect(preview.getByRole('button', { name: 'Queued · #1' })).toBeDisabled();
  await expect(shotList.getByRole('button', { name: /S03 · Dialogue/ })).toContainText('Queued · #1');
  await expect(inspector.getByText('Queued · #1', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Render Queue/ })
    .click();
  await expect(page.getByTestId('queue-shot-S03').getByText('Queued · #1', { exact: true })).toHaveCount(2);
  await expect(
    page.getByTestId('queue-shot-S03').getByRole('button', { name: 'Queued · #1' }),
  ).toBeDisabled();
  await expect(page.getByTestId('queue-shot-S01').getByRole('button', { name: 'Open shot' })).toBeEnabled();
  await page.getByTestId('queue-shot-S01').getByRole('button', { name: 'Open shot' }).click();
  await expect(inspector.getByRole('heading', { name: 'S01 · Inspector' })).toBeVisible();
  active = null;
  revision++;
  await expect(page.getByText(/Generation is running in the background/)).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Retry S01' })).toBeEnabled();
  await preview.getByRole('button', { name: 'Retry S01' }).click();
  await expect.poll(() => submitted).toMatchObject({ mode: 'shot', shotId: 'S01', campaignId: campaign.id });
});
