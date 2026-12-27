import { expect, test } from '@playwright/test';
import { signIn, expectNoHorizontalOverflow } from './helpers';

test('project SEO queues the selected video without Drive and keeps status visible', async ({ page }) => {
  await signIn(page);
  const projectId = 'c17b22af-4153-4a42-abf6-f8a5934cf933',
    fileId = 'c17b22af-4153-4a42-abf6-f8a5934cf934';
  let queued = false;
  const prefix = '**/api/v1/projects/' + projectId;
  await page.route(prefix, (route) =>
    route.fulfill({
      json: {
        data: {
          id: projectId,
          title: 'SEO fixture',
          type: 'VIDEO',
          stage: 'DRAFT',
          checklist: [],
          scenes: [],
          history: [],
          decisions: [],
          variants: [],
          progress: { total: 0, pct: 0 },
          tags: [],
        },
      },
    }),
  );
  await page.route(prefix + '/seo', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON().fileId).toBe(fileId);
      queued = true;
      return route.fulfill({ status: 202, json: { data: { requestId: projectId } } });
    }
    return route.fulfill({
      json: {
        data: {
          files: [{ fileId, fileName: 'Uploaded clip.mp4' }],
          accounts: [{ accountId: projectId, platform: 'youtube' }],
          tasks: queued
            ? [
                {
                  requestId: projectId,
                  fileId,
                  state: 'QUEUED',
                  progress: 'Preparing local video frames and audio',
                  errorCode: null,
                  audio: null,
                },
              ]
            : [],
        },
      },
    });
  });
  await page.route(prefix + '/drive', (route) =>
    route.fulfill({ json: { data: { configured: false, folderUrl: null, job: null } } }),
  );
  await page.route(prefix + '/drive/assets', (route) => route.fulfill({ json: { data: [] } }));
  await page.route(prefix + '/social-drafts', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/production/' + projectId);
  await page.getByRole('tab', { name: 'Assets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate SEO', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Drive Sync', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate SEO', exact: true }).click();
  await expect(page.getByText('Preparing local video frames and audio')).toBeVisible();
  await expect(page.getByRole('button', { name: 'SEO running…' })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
});
