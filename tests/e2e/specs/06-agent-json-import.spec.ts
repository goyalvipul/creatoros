import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, signIn, watchProblems } from './helpers';

test('Agent Studio imports and exports a disabled agent with its workflow', async ({ page }, testInfo) => {
  await signIn(page);
  const problems = watchProblems(page);
  const creatorName = 'JSON import creator ' + testInfo.project.name + ' ' + Date.now();
  await page.goto('/channels');
  await page.getByRole('button', { name: 'New brand' }).click();
  await page.getByLabel('Brand name').fill(creatorName);
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.getByRole('heading', { name: creatorName }).first().waitFor();
  await page.goto('/agents');
  const file = page.locator('input[aria-label="Agent JSON file"]');
  const upload = (body: string) =>
    file.setInputFiles({
      name: 'agent.json',
      mimeType: 'application/json',
      buffer: Buffer.from(body),
    });
  await upload('not json');
  await expect(page.getByRole('alert')).toBeVisible();
  const config = {
    name: 'Imported agent ' + testInfo.project.name + ' ' + Date.now(),
    workflow: 'SCRIPT',
    schedule: { kind: 'MANUAL', time: '01:00' },
    graph: [
      { stage: 'CONTENT_STRATEGY', dependsOn: [] },
      { stage: 'SCRIPT_GENERATION', dependsOn: ['CONTENT_STRATEGY'], instructions: 'Write a hook.' },
    ],
    instructions: 'Produce original content.',
    skills: [],
    memory: [],
    projectId: null,
    workerId: null,
    aspect: '9:16',
    durationSec: 12,
    research: 'NONE',
    dailyTasks: 2,
    dailyImages: 0,
    vidiqCredits: 0,
  };
  const envelope = { schemaVersion: 1, creatorName, config };
  await upload(JSON.stringify({ ...envelope, schemaVersion: 2 }));
  await expect(page.getByRole('alert')).toContainText('schemaVersion');
  await upload(JSON.stringify({ ...envelope, config: { ...config, graph: [config.graph[1]] } }));
  await expect(page.getByRole('alert')).toContainText('required');
  await upload(JSON.stringify(envelope));
  await expect(page.getByRole('heading', { name: 'Create agent · Review' })).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Cancel', exact: true }).first().click();
  const card = page.locator('article').filter({
    has: page.getByRole('heading', { name: config.name, exact: true }),
  });
  await expect(card).toHaveCount(0);
  await upload(JSON.stringify(envelope));
  await expect(page.getByRole('heading', { name: 'Create agent · Review' })).toBeVisible();
  await page.getByRole('button', { name: 'Save agent', exact: true }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Run now' })).toBeDisabled();
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Export JSON' }).click();
  expect((await download).suggestedFilename()).toBe('kemokem-agent.json');
  await card.getByRole('button', { name: 'Workflow', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Workflow designer' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Skills imports portable JSON only after review and preserves immutable versions', async ({ page }, testInfo) => {
  await signIn(page);
  const problems = watchProblems(page);
  await page.goto('/agents');
  await page.getByRole('button', { name: 'Skills', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Skills library' })).toBeVisible();
  const file = page.getByLabel('Skill JSON file');
  const upload = (body: string) =>
    file.setInputFiles({
      name: 'skill.json',
      mimeType: 'application/json',
      buffer: Buffer.from(body),
    });
  const name = 'Imported skill ' + testInfo.project.name + ' ' + Date.now();
  const skill = { name, instructions: 'Use original references. Review motion.' };
  await upload('not json');
  await expect(page.getByRole('alert')).toContainText('Invalid skill JSON');
  await upload(JSON.stringify({ ...skill, skillId: 'unexpected' }));
  await expect(page.getByRole('alert')).toContainText('only name and instructions');
  await upload(JSON.stringify(skill));
  await expect(page.getByRole('status').filter({ hasText: 'JSON validated' })).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name);
  await expect(page.getByLabel('Instructions', { exact: true })).toHaveValue(skill.instructions);
  const card = page.getByRole('button', { name: new RegExp(name) });
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Create skill', exact: true }).click();
  await expect(card).toContainText('Latest v1');
  await upload(JSON.stringify({ ...skill, instructions: 'Updated guidance.' }));
  await expect(page.getByRole('button', { name: 'Create new immutable version' })).toBeVisible();
  await expect(card).toContainText('Latest v1');
  await page.getByRole('button', { name: 'Create new immutable version' }).click();
  await expect(card).toContainText('Latest v2');
  await card.click();
  await page.getByLabel('Version history').selectOption('1');
  await expect(page.getByLabel('Instructions', { exact: true })).toHaveValue(skill.instructions);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('kemokem-skill.json');
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});
