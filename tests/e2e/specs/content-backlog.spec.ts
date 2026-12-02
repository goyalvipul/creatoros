import { expect, test } from '@playwright/test';
import { signIn, expectNoHorizontalOverflow, watchProblems } from './helpers';

test('Content tabs preserve the wall and capture/edit separate backlog ideas', async ({ page }) => {
  const problems = watchProblems(page);
  await signIn(page);
  await page.goto('/content');
  await expect(page.getByRole('button', { name: 'My Wall', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Backlog', exact: true }).click();
  const creator = page.getByLabel('Backlog creator');
  await expect(creator.locator('option').nth(1)).toBeAttached();
  const value = await creator.locator('option').nth(1).getAttribute('value');
  await creator.selectOption(value!);
  const search = page.getByLabel('Search backlog');
  const status = page.getByLabel('Backlog status');
  await expectNoHorizontalOverflow(page);
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    const [searchBox, statusBox, creatorBox] = await Promise.all([
      search.boundingBox(),
      status.boundingBox(),
      creator.boundingBox(),
    ]);
    expect(searchBox).not.toBeNull();
    expect(statusBox).not.toBeNull();
    expect(creatorBox).not.toBeNull();
    expect(Math.abs(searchBox!.y - statusBox!.y)).toBeLessThan(2);
    expect(Math.abs(statusBox!.y - creatorBox!.y)).toBeLessThan(2);
    expect(statusBox!.width).toBeLessThanOrEqual(176);
    expect(creatorBox!.width).toBeLessThanOrEqual(224);
    expect(statusBox!.x).toBeGreaterThanOrEqual(searchBox!.x + searchBox!.width);
    expect(creatorBox!.x).toBeGreaterThanOrEqual(statusBox!.x + statusBox!.width);
  }
  const concept = 'Backlog test ' + Date.now();
  await page.getByRole('button', { name: 'Add idea', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add backlog idea' });
  await dialog.getByLabel('Concept', { exact: true }).fill(concept);
  await dialog.getByLabel('Details', { exact: true }).fill('Compassionate motivational story');
  await dialog.getByLabel('Image details', { exact: true }).fill('Blazer and microphone');
  await dialog.getByLabel('Attach style reference').setInputFiles({
    name: 'reference.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await expect(dialog.getByAltText('Attached style reference')).toHaveAttribute('src', /^blob:/);
  await dialog
    .getByLabel('Dialogue explanation', { exact: true })
    .fill('Explain resilience. "I believe in you."');
  await dialog.getByRole('button', { name: 'Save idea', exact: true }).click();
  await expect(page.getByRole('button', { name: concept, exact: true })).toBeVisible();
  await search.fill('no-matching-backlog-concept-' + Date.now());
  await expect(page.getByRole('button', { name: concept, exact: true })).toBeHidden();
  await search.clear();
  await status.selectOption('ARCHIVED');
  await expect(page.getByRole('button', { name: concept, exact: true })).toBeHidden();
  await status.selectOption('OPEN');
  await expect(page.getByRole('button', { name: concept, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'My Wall', exact: true }).click();
  await expect(page.getByRole('button', { name: concept, exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Backlog', exact: true }).click();
  await page.getByLabel('Backlog creator').selectOption(value!);
  await page.getByRole('button', { name: 'Edit ' + concept, exact: true }).click();
  await expect(page.getByRole('dialog').getByAltText('Attached style reference')).toHaveAttribute(
    'src',
    /^blob:/,
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Image details', { exact: true })
    .fill('Warm studio, blazer and microphone');
  await page.getByRole('dialog').getByRole('button', { name: 'Save idea', exact: true }).click();
  await expect(page.getByText('Warm studio, blazer and microphone', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});
