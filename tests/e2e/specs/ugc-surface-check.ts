import { expect, type Locator, type Page } from '@playwright/test';

/** Verify actual theme-resolved backgrounds, not merely class or data-attribute presence. */
export async function checkUgcSurfaces(page: Page, name: string, surfaces: Locator[]) {
  const previous = await page.evaluate(() => ({
    ux: document.documentElement.dataset.ux,
    theme: document.documentElement.dataset.theme,
  }));
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1000 });
  try {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((mode) => {
        document.documentElement.dataset.ux = 'v5';
        document.documentElement.dataset.theme = mode;
      }, theme);
      const colors = await Promise.all(
        surfaces.map((surface) => surface.evaluate((el) => getComputedStyle(el).backgroundColor)),
      );
      expect(new Set(colors).size, name + ' ' + theme + ' surfaces').toBe(surfaces.length);
      expect(colors).not.toContain('rgba(0, 0, 0, 0)');
      // Button transitions can briefly retain the previous theme's ink after switching.
      // Wait for the actual inactive text color, rather than accepting dark-on-dark controls.
      const inactive = page
        .locator('[aria-label="UGC workspace"] button:not([aria-current]):not(.text-ok):not(.text-bad)')
        .first();
      await expect
        .poll(() =>
          inactive.evaluate((el) => ({
            button: getComputedStyle(el).color,
            ink: getComputedStyle(document.body).color,
          })),
        )
        .toEqual(
          await page.evaluate(() => {
            const ink = getComputedStyle(document.body).color;
            return { button: ink, ink };
          }),
        );
      await page.screenshot({
        path: '/tmp/ugc-' + name + '-surfaces-' + theme + '.png',
        animations: 'disabled',
      });
    }
  } finally {
    await page.evaluate((original) => {
      for (const key of ['ux', 'theme'] as const) {
        if (original[key] === undefined) delete document.documentElement.dataset[key];
        else document.documentElement.dataset[key] = original[key];
      }
    }, previous);
    if (viewport) await page.setViewportSize(viewport);
  }
}
