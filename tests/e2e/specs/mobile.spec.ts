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
