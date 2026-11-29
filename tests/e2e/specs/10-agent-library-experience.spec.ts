import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn } from './helpers';

test('agent library filters, inspects immutable revisions, exports and preserves legacy access', async ({
  page,
}, testInfo) => {
  await signIn(page);
  await page.goto('/agents');
  const nav = page.getByRole('navigation', { name: 'Agent Studio sections' });
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reusable agent library' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show legacy tools' })).toHaveCount(0);
  const name = 'Inspector role ' + testInfo.project.name + ' ' + Date.now();
  await page.getByRole('button', { name: 'New reusable agent' }).click();
  await page.getByLabel('Reusable agent name').fill(name);
  await page.getByLabel('Default role instructions').fill('Original instructions for revision one.');
  await page.getByRole('button', { name: 'Save reusable agent' }).click();
  const inspector = page.getByRole('region', { name: 'Agent inspector' });
  await expect(inspector.getByRole('heading', { name, exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'New revision' }).click();
  await inspector.getByLabel('Default role instructions').fill('Updated instructions for revision two.');
  await inspector.getByRole('button', { name: 'Save reusable agent' }).click();
  await expect(inspector.getByText('Updated instructions for revision two.', { exact: true })).toBeVisible();
  await inspector.getByLabel('Inspect revision').selectOption('1');
  await expect(inspector.getByText('Original instructions for revision one.', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Revisions', exact: true }).click();
  await expect(inspector.getByRole('button', { name: /v2 · Latest/ })).toBeVisible();
  await inspector.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(inspector.getByText(/No saved workflow uses this revision/)).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await inspector.getByRole('button', { name: 'Export role JSON' }).click();
  expect((await downloaded).suggestedFilename()).toBe('kemokem-reusable-agent.json');
  await page.getByLabel('Search reusable agents').fill('not-a-real-role-' + name);
  await expect(page.getByText('No matching agents. Adjust the filters.')).toBeVisible();
  await page.getByLabel('Search reusable agents').fill(name);
  await page.getByLabel('Category', { exact: true }).selectOption('Native operations');
  await expect(page.getByText('No matching agents. Adjust the filters.')).toBeVisible();
  await page.getByLabel('Category', { exact: true }).selectOption('ALL');
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await expectNoHorizontalOverflow(page);
  await nav.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByRole('button', { name: 'Show legacy tools' }).click();
  await expect(page.getByRole('button', { name: 'Import legacy JSON' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide legacy tools' }).click();
  await expect(page.getByRole('button', { name: 'Import legacy JSON' })).toHaveCount(0);
});
