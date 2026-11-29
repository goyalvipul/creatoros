import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn } from './helpers';

test('reuse a role in an independently saved workflow', async ({ page }, testInfo) => {
  await signIn(page);
  const suffix = testInfo.project.name + ' ' + Date.now();
  await page.goto('/channels');
  await page.getByRole('button', { name: 'New brand' }).click();
  await page.getByLabel('Brand name').fill('Workflow creator ' + suffix);
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page
    .getByRole('heading', { name: 'Workflow creator ' + suffix })
    .first()
    .waitFor();
  await page.goto('/agents');
  const nav = page.getByRole('navigation', { name: 'Agent Studio sections' });
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('button', { name: 'New reusable agent' }).click();
  const name = 'Reusable strategy ' + suffix;
  await page.getByLabel('Reusable agent name').fill(name);
  await page.getByLabel('Default role instructions').fill('Use original content.');
  await page.getByRole('button', { name: 'Save reusable agent' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await nav.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByRole('button', { name: 'New workflow', exact: true }).click();
  const workflowName = 'Independent workflow ' + suffix;
  await page.getByLabel('Workflow name').fill(workflowName);
  await page.getByLabel('Creator', { exact: true }).selectOption({ label: 'Workflow creator ' + suffix });
  await page.getByLabel('Production type').selectOption('STRATEGY');
  await page.getByLabel('Workflow instructions').fill('Use the selected reusable role.');
  await expect(page.getByLabel('Reserved tasks')).toBeVisible();
  await page.getByLabel('Reserved tasks').fill('3');
  await expect(page.getByLabel('Aspect ratio')).toBeVisible();
  await page
    .getByLabel('Selected reusable agent revision', { exact: true })
    .selectOption({ label: name + ' · v1' });
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click();
  const card = page.locator('article').filter({ has: page.getByRole('heading', { name: workflowName }) });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Run workflow' })).toBeDisabled();
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Export workflow JSON' }).click();
  expect((await download).suggestedFilename()).toBe('kemokem-workflow.json');
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.getByRole('heading', { name: workflowName, exact: true })).toHaveCount(0);
  await page.getByLabel('Search reusable agents').fill(name);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Test role', exact: true }).click();
  await expect(page.getByLabel('Agent test fixture')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
