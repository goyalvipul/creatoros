import { test, expect } from '@playwright/test';
import { signIn, expectNoHorizontalOverflow } from './helpers';

test('Telegram integration exposes honest disconnected state and command configuration', async ({ page }) => {
  await signIn(page);
  await page.goto('/integrations');
  const card = page.locator('#integration-telegram');
  await expect(card.getByRole('heading', { name: 'Telegram workflows' })).toBeVisible();
  await expect(card.getByText('Server configuration required')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Enable exact trigger' })).toBeDisabled();
  await expect(card.getByLabel('Exact Telegram message or caption')).toBeVisible();
  await card.getByLabel('Analyze only. Do not start a creative workflow.').check();
  await expect(card.getByText('Storage setup required')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
