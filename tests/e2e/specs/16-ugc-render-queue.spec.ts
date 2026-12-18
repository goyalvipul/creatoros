import { checkUgcSurfaces } from './ugc-surface-check';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import { animationPresets } from '../../../packages/domain/src/animation';
import type { Campaign, Shot } from '../../../packages/domain/src/ugc-model';
test('render queue shows real states and adds narration to a silent Remotion scene', async ({ page }) => {
  await signIn(page);
  const ids = Array.from(
    { length: 10 },
    (_, i) => String(i + 1).padStart(8, '0') + '-3333-4333-8333-333333333333',
  );
  const worker = ids[0]!,
    voiceWorker = ids[1]!,
    profile = ids[2]!,
    revision = 'fa5658dc00000001';
  const shot = (id: string, i: number, p: Partial<Shot> = {}): Shot => ({
    id,
    type: 'h3',
    mode: 'dialogue',
    startSec: i * 5,
    endSec: (i + 1) * 5,
    durationSec: 5,
    script: 'Line for ' + id,
    prompt: 'Natural product demo',
    firstFrame: 'P',
    references: [{ asset_id: 'P', role: 'Opening frame', target: 'start_frame', order: 1 }],
    audioSource: 'voice',
    audioLock: true,
    voiceJob: ids[4],
    ...p,
  });
  let campaign: Campaign = {
    id: 'queue-fixture',
    brand: 'CeraVe',
    product: 'Cream',
    creator: 'Mehak',
    duration: 20,
    projectId: ids[3],
    videoWorker: worker,
    voiceWorker,
    voiceId: profile,
    voiceRevision: revision,
    source: {},
    assets: [{ id: 'P', kind: 'original_product_photo', path: 'p.png', fileId: ids[5] }],
    shots: [
      shot('S01', 0, { job: ids[6] }),
      {
        id: 'S02',
        type: 'remotion',
        mode: 'nat',
        startSec: 5,
        endSec: 10,
        durationSec: 5,
        script: '',
        prompt: '',
        references: [],
        animation: {
          id: 'animation',
          startFrame: 150,
          endFrame: 300,
          mode: 'replace',
          config: structuredClone(animationPresets[0]!.config),
          assets: ['P'],
        },
      },
      shot('S03', 2),
      shot('S04', 3, { job: ids[7] }),
    ],
  };
  const jobs = [
    {
      id: ids[4],
      status: 'SUCCEEDED',
      provider: 'comfyui-voicestudio-tts',
      durationMs: 2000,
      profileId: profile,
      profileRevision: revision,
      profileName: 'mehak-sound',
      workerId: voiceWorker,
      speed: 1,
    },
    {
      id: ids[6],
      status: 'FAILED',
      provider: 'comfyui-h3',
      error: 'An Application Control policy has blocked this file: cuda_utils',
    },
    { id: ids[7], status: 'RUNNING', provider: 'comfyui-h3' },
  ];
  let rev = 1,
    submitted: unknown;
  const reply = () => ({
    revision: rev,
    campaignsJson: JSON.stringify([campaign]),
    run: null,
    exports: [],
    animationJobs: [],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      campaign = JSON.parse(route.request().postDataJSON().campaignsJson)[0];
      rev++;
    }
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/start', async (route) => {
    submitted = route.request().postDataJSON();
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
          workers: [{ id: worker, label: 'RTX 3090', enabled: true, role: 'primary' }],
          jobs: [],
        },
      },
    }),
  );
  await page.route('**/api/v1/comfy/voicestudio/creators/*/jobs', (route) =>
    route.fulfill({ json: { data: [jobs[0]] } }),
  );
  await page.route('**/api/v1/comfy/voicestudio/workers', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: voiceWorker,
            label: 'RTX 3060',
            available: true,
            profiles: [{ id: profile, name: 'mehak-sound', revision }],
          },
        ],
      },
    }),
  );
  await page.goto('/comfy#ugc');
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Render Queue/ })
    .click();
  const root = page.getByTestId('ugc-render-queue'),
    card = (id: string) => root.getByTestId('queue-shot-' + id);
  await expect(root).toBeVisible();
  await checkUgcSurfaces(page, 'queue', [
    card('S02'),
    card('S03'),
    card('S02').locator('[data-ugc-surface="controls"]').first(),
  ]);
  await expect(card('S01').getByText('Render blocked by Windows security policy')).toBeVisible();
  await expect(card('S01').getByRole('button', { name: 'Inspect audio' })).toHaveCount(0);
  await expect(card('S03').getByText('Not submitted', { exact: true })).toBeVisible();
  await expect(card('S04').getByText('Rendering', { exact: true })).toBeVisible();
  await expect(card('S04').getByRole('button', { name: /Submit|Regenerate|Retry/ })).toHaveCount(0);
  await expect(card('S02').getByText('No narration', { exact: true })).toBeVisible();
  await expect(card('S02').getByText('Line for S01')).toBeVisible();
  await expect(card('S02').getByText('Line for S03')).toBeVisible();
  await root.getByRole('button', { name: 'Failed (1)', exact: true }).click();
  await expect(card('S03')).toHaveCount(0);
  await expect(card('S01')).toBeVisible();
  await root.getByRole('button', { name: 'All H3 jobs (3)', exact: true }).click();
  await card('S02').getByRole('combobox', { name: 'Audio in final video' }).selectOption('narration');
  await card('S02').getByLabel('Narration script for S02').fill('Here is the next product benefit.');
  await expect.poll(() => campaign.shots[1]?.script).toBe('Here is the next product benefit.');
  await expect(campaign.shots[1]?.mode).toBe('vo');
  await expect(campaign.shots[1]?.editAudio).toBe('narration');
  await card('S02').getByRole('button', { name: 'Generate audio', exact: true }).click();
  await expect
    .poll(() => submitted)
    .toMatchObject({ mode: 'retake', shotId: 'S02', campaignId: campaign.id });
  await expect(root).toBeVisible();
  for (const width of [1600, 1200, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => root.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
    await expect
      .poll(() => card('S02').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.screenshot({ path: '/tmp/ugc-render-queue-desktop.png', fullPage: true });
});
