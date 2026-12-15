import { expect, test } from '@playwright/test';

// spec ch. 16 / M7: every ready-made scenario ends in the response from the ch. 12 table
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough: the scenarios run on the simulator');
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1');
    localStorage.setItem('fm.config.patch.v1', JSON.stringify({ sim: { timeScale: 20 } }));
  });
  await page.goto('/#config');
  await page.reload();
});

// the ids of packages/core/src/scenarios.ts; each scenario carries its own expected ending
const IDS = ['futsal', 'line20', 'circle3', 'rtkLoss', 'cornerSlip', 'clog', 'battery'];

for (const id of IDS) {
  test(`scenario ${id} ends as the ch. 12 table says`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.getByTestId('scenario-pick').selectOption(id);
    await page.getByTestId('scenario-run').click();
    await expect(page).toHaveURL(/#map/);
    await expect(page.locator('.toast', { hasText: 'התרחיש הסתיים כמצופה' })).toBeVisible({ timeout: 270_000 });
    const state = await page.evaluate(() => (window as unknown as { __simT: () => number | undefined }).__simT());
    expect(state).toBeGreaterThan(5);
  });
}
