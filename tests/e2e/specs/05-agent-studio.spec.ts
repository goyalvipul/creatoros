import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn, watchProblems } from './helpers';

test('Agent Studio: all nine sections, separate diagnostics and disconnected draft creation', async ({
  page,
}) => {
  await signIn(page);
  const problems = watchProblems(page);
  await page.goto('/agents');
  const nav = page.getByRole('navigation', { name: 'Agent Studio sections' });
  await expect(page.getByRole('heading', { name: 'Agent Studio', exact: true, level: 1 })).toBeVisible();
  for (const section of [
    'Overview',
    'Agents',
    'Workflows',
    'Skills',
    'Memory',
    'Assets',
    'Runs',
    'Analytics',
    'Settings',
  ]) {
    await nav.getByRole('button', { name: section, exact: true }).click();
    await expect(nav.getByRole('button', { name: section, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
  await expect(page.getByRole('heading', { name: 'Execution provider', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ChatGPT agent tasks' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open diagnostics' }).click();
  await expect(page.getByRole('heading', { name: 'ChatGPT agent tasks' })).toBeVisible();
  await nav.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ChatGPT agent tasks' })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByRole('button', { name: 'Show legacy tools' }).click();
  await page.getByRole('button', { name: 'Create legacy agent', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('UX acceptance draft');
  const creator = page.getByLabel('Creator', { exact: true });
  // Setup fixtures or preceding channel tests provide a creator. Create one if absent.
  if ((await creator.locator('option').count()) <= 1) {
    await page.goto('/channels');
    await page.getByRole('button', { name: 'New brand' }).click();
    await page.getByLabel('Brand name').fill('Agent UX fixture');
    await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
    await page.getByRole('heading', { name: 'Agent UX fixture' }).first().waitFor();
    await page.goto('/agents');
    await nav.getByRole('button', { name: 'Workflows', exact: true }).click();
    await page.getByRole('button', { name: 'Show legacy tools' }).click();
    await page.getByRole('button', { name: 'Create legacy agent', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('UX acceptance draft');
  }
  await creator.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page
    .getByLabel('Instructions', { exact: true })
    .fill('Test a creator strategy without external execution.');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Workflow designer' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pinned shared skills' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Set agent limits to cover plan' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Save agent', exact: true }).click();
  const card = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'UX acceptance draft' }) })
    .first();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Run now' })).toBeDisabled();
  await card.getByRole('button', { name: 'Workflow', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Workflow designer' })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  for (const section of [
    'Overview',
    'Agents',
    'Workflows',
    'Skills',
    'Memory',
    'Assets',
    'Runs',
    'Analytics',
    'Settings',
  ]) {
    await nav.getByRole('button', { name: section, exact: true }).click();
    await expectNoHorizontalOverflow(page);
  }
  expect(problems).toEqual([]);
});

test('Agent Studio: independent interactive control is explicitly confirmed and does not change hosted mode', async ({
  page,
}) => {
  await signIn(page);
  let parallelControl = false;
  let changes = 0;
  await page.route('**/api/v1/integrations/ai-gateway/agent-studio', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, data: { ...body.data, exclusive: true, parallelReads: false, parallelControl } },
    });
  });
  await page.route('**/api/v1/integrations/ai-gateway/agent-studio/parallel-control', async (route) => {
    const body = route.request().postDataJSON() as { enabled: boolean };
    parallelControl = body.enabled;
    changes++;
    await route.fulfill({ json: { data: body, meta: {}, error: null } });
  });
  await page.goto('/agents');
  await page
    .getByRole('navigation', { name: 'Agent Studio sections' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await expect(
    page.getByText('Current mode: Exclusive autonomous execution.', { exact: false }),
  ).toBeVisible();
  const enable = page.getByRole('button', { name: 'Enable interactive control' });
  page.once('dialog', (dialog) => dialog.dismiss());
  await enable.click();
  expect(changes).toBe(0);
  page.once('dialog', (dialog) => dialog.accept());
  await enable.click();
  await expect(page.getByRole('button', { name: 'Disable interactive control' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enable parallel local reads' })).toBeDisabled();
  expect(changes).toBe(1);
  await expect(
    page.getByText('Current mode: Exclusive autonomous execution.', { exact: false }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Disable interactive control' }).click();
  await expect(enable).toBeVisible();
  expect(changes).toBe(2);
});
