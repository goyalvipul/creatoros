import { checkUgcSurfaces } from './ugc-surface-check';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import { smartFingerprint, type Campaign } from '../../../packages/domain/src/ugc-model';
test('Final Edit shows preview-first layout, live readiness, editable mixer, protected cuts and exports', async ({
  page,
}) => {
  await signIn(page);
  const asset = '11111111-1111-4111-8111-111111111111',
    project = '22222222-2222-4222-8222-222222222222',
    job = '33333333-3333-4333-8333-333333333333',
    original = '44444444-4444-4444-8444-444444444444';
  let c: Campaign = {
    id: 'final-edit-fixture',
    brand: 'Fixture',
    product: 'Cream',
    creator: 'Mehak',
    duration: 10,
    projectId: project,
    assets: [{ id: 'P', kind: 'original_product_photo', path: 'p.png', fileId: asset }],
    source: {},
    shots: [
      {
        id: 'S01',
        type: 'h3',
        mode: 'nat',
        startSec: 0,
        endSec: 5,
        durationSec: 5,
        prompt: 'Demo',
        script: '',
        references: [],
        firstFrame: 'P',
        job,
      },
      {
        id: 'S02',
        type: 'photo',
        mode: 'nat',
        startSec: 5,
        endSec: 10,
        durationSec: 5,
        prompt: '',
        script: '',
        references: [],
        photo: 'P',
      },
    ],
  };
  let rev = 1,
    submitted: unknown;
  let exports: unknown[] = [];
  const reply = () => ({
    revision: rev,
    campaignsJson: JSON.stringify([c]),
    run: null,
    exports,
    animationJobs: [],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (r) => {
    if (r.request().method() === 'PUT') {
      c = JSON.parse(r.request().postDataJSON().campaignsJson)[0];
      rev++;
    }
    await r.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/start', async (r) => {
    submitted = r.request().postDataJSON();
    await r.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs', (r) =>
    r.fulfill({ json: { data: { jobs: [], headroom: { images: 10, tasks: 20 } } } }),
  );
  await page.route('**/api/v1/comfy/ugc/projects/*/jobs', (r) =>
    r.fulfill({
      json: {
        data: { jobs: [{ id: job, status: 'FAILED', provider: 'comfyui-h3', error: 'Worker failed' }] },
      },
    }),
  );
  await page.route('**/api/v1/comfy/video-processing/settings', (r) =>
    r.fulfill({ json: { data: { settings: { worker: 'ubuntu', rootId: null }, roots: [] } } }),
  );
  await page.route('**/api/v1/comfy/ugc/templates/*', (r) =>
    r.fulfill({ json: { data: { builtin: [], saved: [] } } }),
  );
  await page.goto('/comfy#ugc');
  const nav = page.getByRole('navigation', { name: 'UGC workspace' });
  await nav.getByRole('button', { name: /Final Edit/ }).click();
  const root = page.getByTestId('ugc-final-edit'),
    preview = root.getByRole('region', { name: 'Final video preview' }),
    smart = root.getByRole('region', { name: 'Smart Edit and cut protection' });
  await expect(preview.getByText('Reference frame only · not rendered footage.')).toBeVisible();
  await expect(smart.getByText('Render failed', { exact: true })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Assemble original preview' })).toBeDisabled();
  await checkUgcSurfaces(page, 'final-edit', [
    preview,
    smart,
    root.locator('[data-ugc-surface="subtle"]').first(),
  ]);
  await expect(smart.getByRole('button', { name: 'Analyze footage' })).toBeDisabled();
  await preview.getByRole('button', { name: 'Optimized', exact: true }).click();
  await expect(preview.getByText(/Apply smart edit to produce/)).toBeVisible();
  await preview.getByRole('button', { name: 'Original', exact: true }).click();
  await root.getByLabel('S02 final audio').selectOption('narration');
  await expect(root.getByText(/Narration missing or not ready/)).toBeVisible();
  await root.getByLabel('S02 final audio').selectOption('mute');
  await root.getByRole('button', { name: 'Mute', exact: true }).first().click();
  await expect.poll(() => c.shots[0]?.clipGain).toBe(0);
  await root.getByText('Campaign music, room tone & SFX', { exact: true }).click();
  await expect(root.getByRole('button', { name: 'Choose audio', exact: true })).toHaveCount(3);
  await root.getByRole('button', { name: /Exports \(0\)/ }).click();
  await expect(root.getByText('No saved exports yet.')).toBeVisible();
  await root.getByRole('button', { name: 'Quality Report', exact: true }).click();
  await expect(root.getByText(/Analyze footage or assemble an export to see quality checks/)).toBeVisible();
  await root.getByRole('button', { name: 'Audio Mixer', exact: true }).click();
  for (const width of [1600, 1200, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => root.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await nav.getByRole('button', { name: /Captions/ }).click();
  await expect(page.getByRole('heading', { name: 'Create a source video first' })).toBeVisible();
  await page.getByRole('button', { name: 'Open Final Edit', exact: true }).click();
  await expect(root).toBeVisible();
  // An existing valid photo-only cut plan and export, independent of the failed fixture.
  c = { ...c, shots: [{ ...c.shots[1]!, id: 'S01', startSec: 0, endSec: 5 }], duration: 5 };
  c.smartPlan = {
    version: 1,
    fps: 30,
    fingerprint: smartFingerprint(c),
    analysisExportId: original,
    normalize: false,
    fade: false,
    shots: [
      {
        id: 'S01',
        frames: 150,
        startFrame: 0,
        endFrame: 150,
        protected: true,
        reason: 'Preserve action',
        activity: [],
        black: [],
        freeze: [],
        narrationOffsetFrames: 0,
        meanMotion: 0,
      },
    ],
  };
  exports = [
    {
      id: original,
      campaignId: c.id,
      createdAt: '2026-12-17T00:00:00Z',
      byteSize: 1000000,
      sourceRevision: rev,
      editKind: 'original',
      report: {
        durationSec: 5,
        black: [],
        freeze: [],
        quiet: [],
        integratedLufs: -16,
        truePeakDb: -1,
        warnings: [],
      },
    },
  ];
  await page.reload();
  await nav.getByRole('button', { name: /Final Edit/ }).click();
  await expect(preview.getByLabel('Original version')).toBeVisible();
  await expect(smart.getByRole('button', { name: 'Apply smart edit' })).toBeEnabled();
  await root.getByRole('button', { name: 'Frames & trims' }).click();
  await expect(root.getByRole('slider', { name: 'S01 trim start' })).toBeDisabled();
  await root.getByRole('button', { name: 'Quality Report', exact: true }).click();
  await expect(root.getByText('-16 LUFS')).toBeVisible();
  await root.getByRole('button', { name: 'Exports (1)', exact: true }).click();
  await expect(root.getByRole('link', { name: 'Download', exact: true })).toHaveAttribute(
    'href',
    '/api/v1/comfy/ugc/exports/' + original,
  );
  await preview.getByRole('button', { name: 'Assemble original preview' }).click();
  await expect.poll(() => submitted).toMatchObject({ mode: 'assemble', campaignId: c.id });
});
