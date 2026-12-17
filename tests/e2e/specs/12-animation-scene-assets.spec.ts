import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import { animationPresets } from '../../../packages/domain/src/animation';
import type { Campaign } from '../../../packages/domain/src/ugc-model';

test('UGC scene animation editor fits its container and adds an independent background asset', async ({
  page,
}) => {
  await signIn(page);
  const product = '11111111-1111-4111-8111-111111111111';
  const background = '22222222-2222-4222-8222-222222222222';
  let revision = 1;
  let campaign: Campaign = {
    id: 'animation-layout-regression',
    brand: 'Fixture',
    product: 'Perfume',
    creator: 'Creator',
    duration: 5,
    rightsConfirmed: false,
    source: {},
    assets: [
      {
        id: 'product',
        kind: 'original_product_photo',
        path: 'product.png',
        fileId: product,
        approved: false,
        imagePlan: {
          action: 'original',
          prompt: 'Genuine product photo',
          references: [],
          sources: [],
          aspect: '1:1',
          role: 'product',
        },
      },
    ],
    shots: [
      {
        id: 'S02',
        type: 'remotion',
        startSec: 0,
        endSec: 5,
        durationSec: 5,
        mode: 'nat',
        script: '',
        prompt: '',
        references: [],
        animation: {
          id: 'animation',
          startFrame: 0,
          endFrame: 150,
          mode: 'replace',
          config: structuredClone(animationPresets[0]!.config),
          assets: ['product'],
        },
      },
    ],
  };
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
    'base64',
  );
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      campaign = JSON.parse(route.request().postDataJSON().campaignsJson)[0];
      revision++;
    }
    await route.fulfill({
      json: {
        data: {
          revision,
          campaignsJson: JSON.stringify([campaign]),
          run: null,
          exports: [],
          animationJobs: [],
        },
      },
    });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/creative-photo/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: pixel }),
  );
  await page.route('**/api/v1/comfy/ugc/templates/*', (route) =>
    route.fulfill({ json: { data: { builtin: [], saved: [] } } }),
  );
  await page.route('**/api/v1/library?*', (route) =>
    route.fulfill({
      json: {
        data: {
          items: [{ id: background, fileName: 'matching-room.png', fileType: 'IMAGE', rootLabel: 'Fixture' }],
          nextCursor: null,
        },
      },
    }),
  );
  await page.goto('/comfy#ugc');
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Assets/ })
    .click();
  const card = page.getByTestId('asset-actions-product');
  await expect(card).toBeVisible();
  await expect(page.getByText('Approve reference', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Confirm genuine photo and usage rights', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Confirm usage rights for this campaign', { exact: true })).toHaveCount(0);
  await expect(card.locator('..').getByText('Ready', { exact: true })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Storyboard/ })
    .click();
  const scene = page.getByTestId('ugc-scene-animation');
  await scene.getByRole('button', { name: 'Preview / edit animation' }).click();
  const editor = scene.getByTestId('animation-editor');
  await expect(editor).toBeVisible();
  for (const width of [1440, 900, 580, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => editor.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await scene.getByRole('button', { name: 'Select additional images from Library' }).click();
  await scene.getByRole('button', { name: 'Add reference', exact: true }).click();
  await expect(scene.getByRole('button', { name: 'Approve image', exact: true })).toHaveCount(0);
  await scene.getByRole('button', { name: 'Close Library' }).click();
  await editor.getByLabel('Background', { exact: true }).selectOption('image');
  const slot = editor.getByRole('slider', { name: 'Background image slot' });
  await slot.focus();
  await slot.press('Home');
  await slot.press('ArrowRight');
  await scene.getByLabel('Assign matching-room.png to image slot').selectOption('1');
  await scene.getByRole('button', { name: 'Save scene animation' }).click();
  await expect.poll(() => campaign.assets.find((a) => a.fileId === background)?.approved).toBe(true);
  await expect
    .poll(() => campaign.shots[0]?.animation?.assets[1])
    .toBe(campaign.assets.find((a) => a.fileId === background)?.id);
  expect(campaign.shots[0]?.animation?.config.background.slot).toBe(1);
  expect(campaign.assets[0]?.fileId).toBe(product);
});
