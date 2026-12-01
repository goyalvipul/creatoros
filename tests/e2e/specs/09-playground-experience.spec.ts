import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn } from './helpers';

test('playground previews actual role instructions and preserves live execution authorization', async ({
  page,
}, testInfo) => {
  await signIn(page);
  const suffix = testInfo.project.name + ' ' + Date.now();
  await page.goto('/channels');
  await page.getByRole('button', { name: 'New brand' }).click();
  await page.getByLabel('Brand name').fill('Playground creator ' + suffix);
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page
    .getByRole('heading', { name: 'Playground creator ' + suffix })
    .first()
    .waitFor();
  await page.goto('/agents');
  const nav = page.getByRole('navigation', { name: 'Agent Studio sections' });
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('button', { name: 'New reusable agent' }).click();
  const name = 'Playground strategy ' + suffix;
  await page.getByLabel('Reusable agent name').fill(name);
  await page.getByLabel('Default role instructions').fill('Use this actual role revision.');
  await page.getByRole('button', { name: 'Save reusable agent' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open in Playground' }).click();
  await expect(page.getByLabel('Agent revision').locator('option:checked')).toHaveText(name + ' · v1');
  await page.getByLabel('Creator', { exact: true }).selectOption({ label: 'Playground creator ' + suffix });
  await page.getByText('Actual agent instructions', { exact: true }).click();
  await expect(page.getByText('Use this actual role revision.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Test-specific brief')).toHaveValue(/Propose three original/);
  await expect(page.getByLabel('Typed input fixture')).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview resolved input' }).click();
  await expect(page.getByText(/Validated reservation: 1 MCP task/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run live test' })).toBeDisabled();
  await page.getByRole('button', { name: 'Advanced typed input JSON' }).click();
  await expect(page.getByLabel('Typed input fixture')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await expectNoHorizontalOverflow(page);
});
