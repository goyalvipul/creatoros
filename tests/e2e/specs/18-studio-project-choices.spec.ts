import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('LTX and MiniMax studio project pickers omit finished projects', async ({ page }) => {
  await signIn(page);
  const projects = [
    { id: 'draft', title: 'Fixture Draft', stage: 'DRAFT' },
    { id: 'progress', title: 'Fixture In Progress', stage: 'IN_PROGRESS' },
    { id: 'ready', title: 'Fixture Ready', stage: 'READY' },
    { id: 'published', title: 'Fixture Published', stage: 'PUBLISHED' },
    { id: 'archived', title: 'Fixture Archived', stage: 'ARCHIVED' },
  ];
  await page.route('**/api/v1/projects?*', (route) => route.fulfill({ json: { data: projects } }));
  for (const tab of ['ltx', 'h3']) {
    await page.goto('/comfy#' + tab);
    const picker = page.getByLabel('Project', { exact: true }).first();
    await expect(picker.locator('option', { hasText: 'Fixture Draft' })).toHaveCount(1);
    await expect(picker.locator('option', { hasText: 'Fixture In Progress' })).toHaveCount(1);
    for (const title of ['Fixture Ready', 'Fixture Published', 'Fixture Archived']) {
      await expect(picker.locator('option', { hasText: title })).toHaveCount(0);
    }
  }
});
