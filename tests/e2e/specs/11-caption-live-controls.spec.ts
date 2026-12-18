import { checkUgcSurfaces } from './ugc-surface-check';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('caption preview pins beside scrolling controls and stacks on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  // Do not initialize media in this layout-only fixture.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const id = '11111111-1111-4111-8111-111111111111';
  const campaign = {
    id: 'caption-layout-fixture',
    brand: 'Fixture',
    product: 'Perfume',
    creator: 'Creator',
    duration: 2,
    assets: [],
    source: {},
    rightsConfirmed: true,
    shots: [
      {
        id: 'S01',
        type: 'h3',
        mode: 'nat',
        startSec: 0,
        endSec: 2,
        durationSec: 2,
        script: '',
        prompt: 'Fixture',
        references: [],
      },
    ],
  };
  await page.route('**/api/v1/comfy/ugc/workspaces/*', (route) =>
    route.fulfill({
      json: {
        data: {
          revision: 1,
          campaignsJson: JSON.stringify([campaign]),
          run: null,
          exports: [
            {
              id,
              campaignId: campaign.id,
              createdAt: '2026-01-01T00:00:00Z',
              byteSize: 1000000,
              sourceRevision: 1,
              editKind: 'original',
              report: { durationSec: 2 },
            },
          ],
        },
      },
    }),
  );
  await page.route('**/api/v1/comfy/ugc/templates/*', (route) =>
    route.fulfill({ json: { data: { builtin: [], saved: [] } } }),
  );
  await page.route('**/api/v1/comfy/ugc/exports/*/depth/*/status', (route) =>
    route.fulfill({ json: { data: { ready: true, revision: 'fixture' } } }),
  );
  await page.goto('/comfy#ugc');
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Captions/ })
    .click();
  const controls = page.getByRole('group', { name: 'Caption editing controls' });
  const gallery = page.getByRole('group', { name: 'Caption template gallery' });
  const video = page.locator('[data-preview-frame]');
  await expect(controls).toBeVisible();
  await expect(gallery).toBeVisible();
  await expect(gallery.getByRole('button', { name: /^Animate / })).toHaveCount(17);
  const pinned = page.getByTestId('caption-preview-panel');
  await checkUgcSurfaces(page, 'captions', [pinned, controls, page.getByTestId('ugc-captions')]);
  // Exercise the production v5 Studio wrapper even when CI builds the legacy shell.
  await pinned.evaluate((panel) => {
    if (!panel.closest('.studio-wrap')) {
      const card = panel.parentElement?.parentElement;
      if (!card?.parentElement) throw Error('Caption Studio card missing');
      // Decorate existing ancestors without reparenting React-managed nodes.
      const studio = card.parentElement;
      if (!studio.parentElement) throw Error('Caption Studio wrapper missing');
      studio.parentElement.dataset.ux = 'v5';
      studio.classList.add('studio-wrap', 'studio-page', 'studio-ugc');
    }
  });
  const studio = page.locator('.studio-wrap.studio-ugc');
  await expect(studio).toHaveCSS('overflow', 'clip');
  const pin = pinned.getByRole('button', { name: 'Unpin preview' });
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pinned).toHaveCSS('position', 'sticky');
  const a = await video.boundingBox();
  const b = await controls.boundingBox();
  expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width);
  await pinned.evaluate((el) => {
    window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 88 + 20);
  });
  await expect.poll(async () => Math.round((await pinned.boundingBox())!.y)).toBe(88);
  const first = await pinned.boundingBox();
  await page.evaluate(() => window.scrollBy(0, 150));
  await expect.poll(async () => Math.round((await pinned.boundingBox())!.y)).toBe(Math.round(first!.y));
  await expect(video).toBeInViewport();
  await controls.getByLabel('Animation speed').scrollIntoViewIfNeeded();
  await expect(video).toBeInViewport();
  await pin.click();
  await expect(pinned).toHaveCSS('position', 'static');
  await pinned.getByRole('button', { name: 'Pin preview' }).click();
  await expect(pinned).toHaveCSS('position', 'sticky');
  await controls.getByRole('button', { name: 'Language', exact: true }).click();
  await expect(controls.getByRole('heading', { name: 'Vocabulary & pronunciation hints' })).toBeVisible();
  await expect(gallery).toHaveCount(0);
  await controls.getByRole('button', { name: 'Advanced', exact: true }).click();
  await controls.getByLabel('Enable', { exact: true }).check();
  await expect(controls.getByRole('button', { name: 'Cached depth preview ready' })).toBeDisabled();
  await controls.getByLabel('Depth quality').selectOption('refined');
  await expect(controls.getByRole('button', { name: 'Cached depth preview ready' })).toBeDisabled();
  await controls.getByLabel('Show mask').check();
  await controls.getByLabel('Show mask').uncheck();
  await controls.getByRole('button', { name: 'Templates', exact: true }).click();
  await controls.getByLabel('Motion blur mode').selectOption('temporal');
  await expect(controls.getByLabel('Motion blur mode')).toHaveValue('temporal');
  await page.setViewportSize({ width: 360, height: 740 });
  await controls.getByRole('button', { name: 'Templates', exact: true }).click();
  await expect(controls.getByRole('group', { name: 'Caption template gallery' })).toBeVisible();
  await expect(gallery).toHaveCount(1);
  await expect(gallery.getByRole('button', { name: /^Animate / })).toHaveCount(17);
  await expect(pinned).toHaveCSS('position', 'static');
  const narrowVideo = await video.boundingBox();
  const narrowControls = await controls.boundingBox();
  expect(narrowControls!.y).toBeGreaterThanOrEqual(narrowVideo!.y + narrowVideo!.height);
  await expect(video.getByRole('button', { name: 'Load preview' })).toBeVisible();
});

test('caption workflow saves source-specific transcript and submits real operation requests', async ({
  page,
}) => {
  await signIn(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const id = '11111111-1111-4111-8111-111111111112';
  let campaign: Record<string, unknown> = {
    id: 'caption-workflow-fixture',
    brand: 'Fixture',
    product: 'Cream',
    creator: 'Mehak',
    duration: 5,
    assets: [],
    source: {},
    shots: [
      {
        id: 'S01',
        type: 'photo',
        mode: 'nat',
        startSec: 0,
        endSec: 5,
        durationSec: 5,
        script: '',
        prompt: '',
        references: [],
      },
    ],
  };
  let revision = 1;
  const requests: Record<string, unknown>[] = [];
  const response = () => ({
    revision,
    campaignsJson: JSON.stringify([campaign]),
    run: null,
    exports: [
      {
        id,
        campaignId: campaign.id,
        createdAt: '2026-12-17T00:00:00Z',
        byteSize: 1000000,
        sourceRevision: 1,
        editKind: 'original',
        report: { durationSec: 5 },
      },
    ],
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*', async (route) => {
    if (route.request().method() === 'PUT') {
      campaign = JSON.parse(route.request().postDataJSON().campaignsJson)[0];
      revision++;
    }
    await route.fulfill({ json: { data: response() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/start', async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ json: { data: response() } });
  });
  await page.route('**/api/v1/comfy/ugc/workspaces/*/asset-jobs', (route) =>
    route.fulfill({ json: { data: { jobs: [], headroom: { images: 10, tasks: 20 } } } }),
  );
  await page.route('**/api/v1/comfy/ugc/templates/*', (route) =>
    route.fulfill({ json: { data: { builtin: [], saved: [] } } }),
  );
  await page.goto('/comfy#ugc');
  await page
    .getByRole('navigation', { name: 'UGC workspace' })
    .getByRole('button', { name: /Captions/ })
    .click();
  const root = page.getByTestId('ugc-captions');
  await expect(root.getByText('Not transcribed', { exact: true })).toBeVisible();
  await expect(root.getByRole('button', { name: 'Render captioned video', exact: true })).toBeDisabled();
  await root.getByRole('button', { name: 'Generate captions', exact: true }).click();
  await expect
    .poll(() => requests.at(-1))
    .toMatchObject({ mode: 'caption-transcribe', campaignId: campaign.id });
  await root.getByRole('button', { name: 'Open transcript', exact: true }).click();
  await root.locator('input[type=file][accept*=".srt"]').setInputFiles({
    name: 'test.srt',
    mimeType: 'text/plain',
    buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHello world\n\n'),
  });
  await expect(root.getByText('2 timed words', { exact: true })).toBeVisible();
  await root.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect.poll(() => campaign.captionSourceId).toBe(id);
  await expect.poll(() => JSON.stringify(campaign.captionDrafts)).toContain('Hello');
  await root.getByRole('button', { name: 'Render captioned video', exact: true }).click();
  await expect.poll(() => requests.at(-1)).toMatchObject({ mode: 'caption-render', campaignId: campaign.id });
});
