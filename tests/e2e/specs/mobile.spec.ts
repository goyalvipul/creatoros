import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, SECTIONS, signIn } from './helpers';

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('360px: no section scrolls horizontally and primary navigation is reachable', async ({ page }) => {
  for (const s of SECTIONS) {
    await page.goto(s.path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(s.heading);
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
  }
});

test('360px: bottom navigation and the More sheet', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: 'Production' }).click();
  await expect(page).toHaveURL(/\/production$/);
  await page.getByRole('button', { name: 'More sections' }).click();
  const sheet = page.getByRole('dialog', { name: 'All sections' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('link', { name: 'Collaborations' }).click();
  await expect(page).toHaveURL(/\/collaborations/);
});

test('360px: touch targets in primary navigation are at least 44px', async ({ page }) => {
  await page.goto('/');
  const boxes = await page
    .getByRole('navigation', { name: 'Primary' })
    .locator('a,button')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
  for (const b of boxes) {
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
  }
});

test('360px: dialogs fit the screen and forms are usable', async ({ page }) => {
  await page.goto('/today');
  await page.getByRole('button', { name: 'Add action' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  const box = await dlg.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(360);
  await page.getByLabel('What needs doing?').fill('Mobile test');
  await expectNoHorizontalOverflow(page);
});

test('360px: VoiceStudio cards and form controls stay inside the viewport in both modes', async ({
  page,
}) => {
  const long = 'VeryLongVoiceStudioFixture'.repeat(12);
  await page.route('**/api/v1/comfy/voicestudio/workers', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'worker-one',
            label: long,
            available: true,
            voiceDesign: true,
            ready: true,
            freeMiB: 10000,
            profiles: [{ id: 'profile-one', name: long, locked: true, revision: '1' }],
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/comfy/voicestudio/**/jobs', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'job-one',
            status: 'FAILED',
            error: long,
            projectTitle: long,
            text: long,
            profileName: long,
            profileId: 'profile-one',
            speed: 1,
            workerId: 'worker-one',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    }),
  );
  await page.goto('/comfy#voicestudio');
  const panel = page.getByTestId('voicestudio-panel');
  const mode = panel.getByLabel('Voice generation mode');
  await expect(panel.getByRole('heading', { name: 'VoiceStudio', exact: true })).toBeVisible();
  await expect(panel.getByRole('status').filter({ hasText: 'Connected' }).first()).toBeVisible();
  async function expectPanelFits() {
    await expectNoHorizontalOverflow(page);
    const bounds = await panel.evaluate((element) => {
      const outer = element.getBoundingClientRect();
      const controls = Array.from(
        element.querySelectorAll('section, select, textarea, input, button, audio'),
      ).filter((child) => child.getClientRects().length > 0);
      return {
        left: outer.left,
        right: outer.right,
        childrenFit: controls.every((child) => {
          const rect = child.getBoundingClientRect();
          return rect.left >= outer.left - 1 && rect.right <= outer.right + 1;
        }),
      };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(361);
    expect(bounds.childrenFit).toBe(true);
  }
  await expect(panel.getByLabel('Saved voice profile').locator('option').nth(1)).toBeAttached();
  await panel.getByLabel('Saved voice profile').selectOption('profile-one');
  await panel.getByLabel(/^Script/).fill('A mobile voice script.');
  await expectPanelFits();
  await mode.selectOption('design');
  await expect(panel.getByLabel(/^Describe the voice/)).toBeVisible();
  await panel.getByLabel(/^Describe the voice/).fill(long);
  await expect(panel.getByRole('heading', { name: 'Designed voice history' })).toBeVisible();
  await expect(panel.getByText(long, { exact: true }).first()).toBeVisible();
  await expectPanelFits();
  await expect(panel.getByRole('button', { name: 'Generate audio' })).toBeDisabled();
});

test('360px: project publishing covers scroll within the card, not the page', async ({ page }) => {
  const projectId = 'mobile-project-fixture';
  const variantId = 'mobile-variant-fixture';
  const itemId = 'mobile-video-fixture';
  const accounts = ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'snapchat'].map(
    (platform, index) => ({
      id: 'account-' + index,
      platform,
      handle: '@' + ('mobilecreator' + index).repeat(3),
      canPublish: true,
    }),
  );
  await page.route('**/api/v1/projects/' + projectId, (route) =>
    route.fulfill({
      json: {
        data: {
          id: projectId,
          title: 'Mobile publishing fixture',
          stage: 'READY',
          type: 'OTHER',
          progress: { total: 0, pct: 0 },
          checklist: [],
          scenes: [],
          variants: [{ id: variantId, titleMaster: 'Mobile cover test', fileName: 'fixture.mp4' }],
        },
      },
    }),
  );
  await page.route('**/api/v1/variants/' + variantId + '/publish', (route) =>
    route.fulfill({
      json: {
        data: {
          title: 'Mobile cover test',
          items: [
            {
              id: itemId,
              fileInstanceId: 'mobile-file-fixture',
              fileName: 'fixture.mp4',
              durationMs: 10000,
              deviceState: 'OFFLINE',
              deviceName: 'Fixture machine',
              hasCover: false,
            },
          ],
          accounts,
          drafts: [],
        },
      },
    }),
  );
  await page.route('**/api/v1/projects/' + projectId + '/social-covers/' + itemId + '/status', (route) =>
    route.fulfill({
      json: { data: { itemId, covers: accounts.map((a) => ({ accountId: a.id, saved: true })) } },
    }),
  );
  await page.route('**/api/v1/publish-items/' + itemId + '/social-covers/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"/>',
    }),
  );
  await page.goto('/production/' + projectId);
  await expect(page.getByRole('heading', { name: 'Mobile publishing fixture' })).toBeVisible();
  test.skip((await page.locator('html').getAttribute('data-ux')) !== 'v5', 'Requires the v5 PWA build');
  await page.getByRole('tab', { name: 'Publishing', exact: true }).click();
  const desk = page.getByTestId('project-publish-desk');
  const strip = desk.getByTestId('thumbnail-strip');
  await expect(strip.getByRole('button', { name: /^Show saved/ })).toHaveCount(accounts.length);
  await expectNoHorizontalOverflow(page);
  const bounds = await desk.evaluate((el) => {
    const strip = el.querySelector<HTMLElement>('[data-testid="thumbnail-strip"]')!;
    const rect = el.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      stripRight: strip.getBoundingClientRect().right,
      scrollable: strip.scrollWidth > strip.clientWidth,
    };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(361);
  expect(bounds.stripRight).toBeLessThanOrEqual(bounds.right + 1);
  expect(bounds.scrollable).toBe(true);
  await strip.getByRole('button', { name: /^Show saved snapchat/ }).click();
  await expect(strip.getByRole('button', { name: /^Show saved snapchat/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expectNoHorizontalOverflow(page);
});

test('360px: installed VoiceStudio prepares the WAV and shares it on a second tap', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: ShareData) => data.files?.[0]?.type === 'audio/wav',
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        const file = data.files?.[0];
        document.documentElement.dataset.sharedWav = file?.name + ':' + file?.size + ':' + file?.type;
      },
    });
  });
  const jobId = 'wav-fixture';
  await page.route('**/api/v1/comfy/voicestudio/**/jobs', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: jobId,
            status: 'SUCCEEDED',
            error: null,
            profileName: 'Test voice',
            projectTitle: 'Test project',
            text: 'Test speech',
            speed: 1,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    }),
  );
  const wav = Buffer.alloc(46);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(38, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(2, 40);
  await page.route('**/api/v1/comfy/jobs/' + jobId + '/audio', (route) =>
    route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }),
  );
  await page.goto('/comfy#voicestudio');
  await page.getByLabel('Voice generation mode').selectOption('design');
  await page.getByRole('button', { name: 'Download WAV', exact: true }).click();
  const save = page.getByRole('button', { name: 'Save / Share WAV', exact: true });
  await expect(save).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-shared-wav', /.+/);
  await save.click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-shared-wav',
    'voicestudio-' + jobId + '.wav:46:audio/wav',
  );
  await expect(page).toHaveURL(/\/comfy#voicestudio$/);
});
