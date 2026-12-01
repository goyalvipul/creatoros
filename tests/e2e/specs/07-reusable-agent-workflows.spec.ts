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
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Inspect ' + name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Coverage', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Production capability coverage' })).toBeVisible();
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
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
  await page.getByLabel('Search workflows').fill(workflowName);
  await page.getByLabel('Creator filter').selectOption({ label: 'Workflow creator ' + suffix });
  await page.getByLabel('Status filter').selectOption('ENABLED');
  await expect(page.getByText('No matching workflows. Adjust the filters.')).toBeVisible();
  await page.getByLabel('Status filter').selectOption('DISABLED');
  await page.getByRole('button', { name: new RegExp(workflowName) }).click();
  const card = page.getByRole('region', { name: 'Workflow inspector' }).locator('article');
  await expect(card.getByRole('heading', { name: workflowName })).toBeVisible();
  const canvas = card.getByLabel('Scrollable workflow canvas');
  await expect(canvas).toBeVisible();
  const node = canvas.getByRole('button', { name: new RegExp(name) });
  await expect(node).toHaveAttribute('draggable', 'false');
  await expect(card.getByLabel('Selected reusable agent revision').locator('option:checked')).toHaveText(
    name + ' · v1',
  );
  await node.scrollIntoViewIfNeeded();
  const start = (await node.boundingBox())!;
  await page.mouse.move(start.x + 24, start.y + 24);
  await page.mouse.down();
  await page.mouse.move(start.x + 84, start.y + 74, { steps: 12 });
  await expect
    .poll(async () => Math.round((await node.boundingBox())!.x - start.x))
    .toBeGreaterThanOrEqual(58);
  await expect
    .poll(async () => Math.round((await node.boundingBox())!.y - start.y))
    .toBeGreaterThanOrEqual(48);
  // The actual node must move before release; a native drag ghost cannot pass this assertion.
  await expect(card.getByText('Unsaved canvas changes')).toHaveCount(0);
  await page.mouse.up();
  await expect(card.getByText('Unsaved canvas changes')).toBeVisible();
  await card.getByRole('button', { name: 'Discard changes' }).click();
  await expect(card.getByText('Unsaved canvas changes')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await node.boundingBox())!.x - start.x)).toBeLessThan(2);
  await card.getByLabel('Node-specific instructions').fill('Canvas revision instructions.');
  await expect(card.getByRole('button', { name: 'Run workflow' })).toBeDisabled();
  await card.getByRole('button', { name: 'Save canvas revision' }).click();
  await expect(card.getByText('Unsaved canvas changes')).toHaveCount(0);
  await expect(card.getByLabel('Node-specific instructions')).toHaveValue('Canvas revision instructions.');
  await card.getByRole('button', { name: 'Configuration', exact: true }).click();
  await expect(card.getByText('Use the selected reusable role.', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Run workflow' })).toBeDisabled();
  await card.getByText('Clone & export', { exact: true }).click();
  await expect(card.getByRole('button', { name: 'Clone workflow' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Export bundle' })).toBeVisible();
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Export workflow JSON' }).click();
  expect((await download).suggestedFilename()).toBe('kemokem-workflow.json');
  await page.getByText('Import & workflow templates', { exact: true }).click();
  await expect(page.getByLabel('Import independent workflow JSON')).toBeVisible();
  const portableName = 'Portable workflow ' + suffix;
  const portable = {
    schemaVersion: 2,
    kind: 'workflow-bundle',
    creatorName: 'Workflow creator ' + suffix,
    agents: [
      {
        key: 'strategy',
        agent: { name, stage: 'CONTENT_STRATEGY', instructions: 'Use original content.' },
      },
    ],
    workflow: {
      config: {
        name: portableName,
        brandId: '',
        subscriptionId: '',
        workflow: 'STRATEGY',
        schedule: { kind: 'MANUAL', time: '01:00' },
        instructions: 'Use the imported role.',
        skills: [],
        memory: [],
        projectId: null,
        workerId: null,
        aspect: '9:16',
        durationSec: 12,
        research: 'NONE',
        dailyTasks: 1,
        dailyImages: 0,
        vidiqCredits: 0,
        dag: [{ id: 'CONTENT_STRATEGY', stage: 'CONTENT_STRATEGY', dependsOn: [], join: 'ALL_SETTLED' }],
      },
      bindings: [{ stage: 'CONTENT_STRATEGY', nodeId: 'CONTENT_STRATEGY', agentKey: 'strategy' }],
    },
  };
  await page.getByLabel('Portable workflow JSON').setInputFiles({
    name: 'portable.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(portable)),
  });
  await page.getByRole('button', { name: 'Resolve and preview workflow' }).click();
  await expect(page.getByText('Existing reusable roles: 1')).toBeVisible();
  await expect(
    page.getByText('Create 0 new reusable roles and a disabled workflow with 1 stages.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create from bundle' }).click();
  await expect(
    page.getByRole('region', { name: 'Workflow inspector' }).getByRole('heading', { name: portableName }),
  ).toBeVisible();
  await page.getByLabel('Search workflows').fill(workflowName);
  await page.getByRole('button', { name: new RegExp(workflowName) }).click();
  await expect(card.getByRole('heading', { name: workflowName })).toBeVisible();
  await expect(page.getByLabel('Import workflow bundle (workflow and new reusable agents)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New legacy workflow' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Convert legacy agent' })).toBeVisible();
  await page.getByText('Import & workflow templates', { exact: true }).click();
  await card.getByRole('button', { name: 'Edit workflow' }).click();
  await expect(page.getByLabel('Workflow name')).toHaveValue(workflowName);
  await page.getByRole('button', { name: 'Back to workflows' }).click();
  await expect(card.getByRole('heading', { name: workflowName })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.getByRole('heading', { name: workflowName, exact: true })).toHaveCount(0);
  await page.getByLabel('Search reusable agents').fill(name);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Test role', exact: true }).click();
  await expect(page.getByLabel('Agent test fixture')).toBeVisible();
  await page.getByRole('button', { name: 'Close test' }).click();
  await page
    .getByRole('navigation', { name: 'Agent detail views' })
    .getByRole('button', { name: 'Workflows', exact: true })
    .click();
  await page.getByRole('button', { name: 'Open ' + workflowName, exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Workflow inspector' })
      .getByRole('heading', { name: workflowName, exact: true }),
  ).toBeVisible();
  await nav.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByLabel('Search reusable agents').fill(name);
  await page.getByRole('button', { name: 'Inspect ' + name, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Agent details' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
