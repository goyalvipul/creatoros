import { checkUgcSurfaces } from './ugc-surface-check';
import { expect, test } from '@playwright/test';
import type { Campaign, Asset, ImagePlan } from '../../../packages/domain/src/ugc-model';
import { signIn } from './helpers';

test('asset registry presents actual states and preserves image selection history', async ({ page }) => {
  await signIn(page);
  const ids = Array.from(
    { length: 12 },
    (_, i) => String(i + 1).padStart(8, '0') + '-1111-4111-8111-111111111111',
  );
  const plan = (prompt: string, references: string[] = []): ImagePlan => ({
    action: 'generate',
    prompt,
    references,
    sources: [],
    aspect: '9:16',
    role: 'scene',
  });
  const a = (id: string, fileId?: string, imagePlan?: ImagePlan): Asset => ({
    id,
    kind: 'generated_scene',
    path: id.toLowerCase() + '.png',
    fileId,
    imagePlan,
    approved: !!fileId,
  });
  let campaign: Campaign = {
    id: 'asset-registry-fixture',
    brand: 'CeraVe',
    product: 'Moisturizing Cream',
    creator: 'Mehak',
    duration: 6,
    rightsConfirmed: false,
    source: {},
    assets: [
      {
        id: 'MEHAK',
        kind: 'creator_reference',
        path: 'mehak.png',
        fileId: ids[0],
        versions: [ids[1]],
        approved: true,
      },
      {
        id: 'P_FRONT',
        kind: 'original_product_photo',
        path: 'front.jpg',
        fileId: ids[2],
        approved: true,
        imagePlan: {
          ...plan('Exact genuine product photo'),
          action: 'original',
          role: 'product',
          aspect: '1:1',
        },
      },
      {
        id: 'P_DETAIL',
        kind: 'original_product_photo',
        path: 'detail.jpg',
        imagePlan: { ...plan('Exact detail photo'), action: 'original', role: 'product', aspect: '1:1' },
      },
      a('ENV', undefined, plan('Bathroom background')),
      a('S01_START', ids[3], plan('Hold exact jar at chest height', ['P_FRONT'])),
      a('S02_START', undefined, plan('Different angle', ['P_DETAIL'])),
      a('S03_START', undefined, plan('Close-up')),
      a('S04_START', undefined, plan('Room detail')),
      a('S05_START', ids[4], plan('Previous take')),
      a('S06_START', undefined, plan('A new take')),
      a('S07_START', undefined, plan('New composition')),
      a('UNPLANNED'),
    ],
    shots: [
      {
        id: 'S01',
        type: 'photo',
        mode: 'nat',
        startSec: 0,
        endSec: 6,
        durationSec: 6,
        script: '',
        prompt: '',
        references: [],
        photo: 'P_FRONT',
      },
    ],
  };
  let revision = 1,
    requested: Record<string, unknown> | undefined;
  let jobs = [
    { id: 'wait', assetId: 'S02_START', state: 'WAITING', detail: 'Waiting for P_DETAIL' },
    { id: 'gen', assetId: 'S03_START', state: 'GENERATING', detail: 'ChatGPT task RUNNING' },
    { id: 'review', assetId: 'S04_START', state: 'REVIEWING', detail: 'Checking product accuracy' },
    {
      id: 'reject',
      assetId: 'S05_START',
      state: 'REJECTED',
      detail: 'Product label incorrect',
      fileId: ids[5],
      review: { correction: 'Keep original label' },
    },
    { id: 'failed', assetId: 'S06_START', state: 'FAILED', detail: 'Image task failed' },
    { id: 'stale', assetId: 'S07_START', state: 'STALE', detail: 'References changed' },
  ].map((j) => ({ ...j, campaignId: campaign.id }));
  const reply = () => ({
    revision,
    campaignsJson: JSON.stringify([campaign]),
    run: null,
    exports: [],
    animationJobs: [],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      campaign = JSON.parse(route.request().postDataJSON().campaignsJson)[0];
      revision++;
    }
    await route.fulfill({ json: { data: reply() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs', async (route) => {
    if (route.request().method() === 'POST') requested = route.request().postDataJSON();
    await route.fulfill({
      json: { data: { jobs, headroom: { images: 15, tasks: 30, renders: 10, credits: 0 } } },
    });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs/control', async (route) => {
    const body = route.request().postDataJSON();
    jobs = jobs.map((j) =>
      j.id === body.jobId ? { ...j, state: 'CANCELLED', detail: 'Cancelled by owner' } : j,
    );
    await route.fulfill({ json: { data: { ok: true } } });
  });
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
    'base64',
  );
  await page.route('**/api/v1/files/*/image-preview', (route) =>
    route.fulfill({ contentType: 'image/png', body: pixel }),
  );
  await page.route('**/api/v1/library?*', (route) =>
    route.fulfill({
      json: {
        data: {
          items: [{ id: ids[6], fileName: 'replacement.jpg', fileType: 'IMAGE', rootLabel: 'Fixture' }],
          nextCursor: null,
        },
      },
    }),
  );
  await page.goto('/comfy#ugc');
  const registry = page.getByTestId('ugc-assets-registry'),
    card = (id: string) => registry.getByTestId('ugc-asset-' + id);
  await expect(registry).toBeVisible();
  await checkUgcSurfaces(page, 'assets', [card('MEHAK'), card('P_FRONT'), card('S01_START')]);
  await expect(card('MEHAK').getByText('Selection history (2)')).toBeVisible();
  await expect(
    card('P_FRONT').getByRole('button', { name: /Generate with ChatGPT|Regenerate with ChatGPT/ }),
  ).toHaveCount(0);
  await expect(card('P_DETAIL').getByRole('button', { name: 'Upload original' })).toBeVisible();
  await expect(card('S02_START').getByText('Waiting for P_DETAIL')).toBeVisible();
  await expect(card('S03_START').getByText('Generating image…')).toBeVisible();
  await expect(card('S04_START').getByText('Checking image quality')).toBeVisible();
  await expect(card('S05_START').getByText('Product label incorrect')).toBeVisible();
  await expect(card('S05_START').getByText('Your previous image is still selected.')).toBeVisible();
  await expect(card('S06_START').getByText('Generation failed')).toBeVisible();
  await expect(card('S07_START').getByText('References changed', { exact: true }).first()).toBeVisible();
  await expect(card('UNPLANNED').getByRole('button', { name: 'Add image prompt' })).toBeVisible();
  await expect(registry.getByRole('checkbox')).toHaveCount(0);
  await card('MEHAK').getByRole('button', { name: 'Restore previous image 1' }).click();
  await expect.poll(() => campaign.assets[0]?.fileId).toBe(ids[1]);
  await expect.poll(() => campaign.assets[0]?.versions).toContain(ids[0]);
  await card('P_FRONT').getByRole('button', { name: 'Library', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose image · P_FRONT' });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: 'Add reference', exact: true }).click();
  await expect.poll(() => campaign.assets[1]?.fileId).toBe(ids[6]);
  await expect(picker).toHaveCount(0);
  await card('S01_START').getByRole('button', { name: 'Edit prompt / references' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit prompt · S01_START' });
  await expect(editor.getByLabel('Image prompt')).toHaveValue('Hold exact jar at chest height');
  await editor.getByLabel('Image prompt').fill('Keep product exact; adjust angle');
  await editor.getByRole('button', { name: 'Save prompt' }).click();
  await expect
    .poll(() => campaign.assets.find((a) => a.id === 'S01_START')?.imagePlan?.prompt)
    .toBe('Keep product exact; adjust angle');
  await card('S05_START').getByRole('button', { name: 'Regenerate image' }).click();
  await expect.poll(() => requested?.assetId).toBe('S05_START');
  await card('S02_START').getByRole('button', { name: 'Cancel request' }).click();
  await expect(card('S02_START').getByText('Request cancelled')).toBeVisible();
  await registry.getByRole('button', { name: /Needs attention/ }).click();
  await expect(card('P_FRONT')).toHaveCount(0);
  await registry.getByRole('button', { name: /^All \(/ }).click();
  for (const width of [1600, 1200, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() => registry.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(2);
    await expect
      .poll(() => card('S05_START').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.screenshot({ path: '/tmp/ugc-assets-redesign-desktop.png', fullPage: true });
});
