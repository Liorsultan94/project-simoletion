import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); });
  await page.goto('/#map');
  await page.reload();
});

test('X-ray robot: labelled parts with live values, remembered, and switched off again', async ({ page }) => {
  // software WebGL in CI: each 3D warm-up takes 10–15 s, and this test opens the view twice
  test.setTimeout(120_000);
  await page.getByTestId('view-3d').click();
  await expect(page.getByTestId('map-3d-canvas')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('xray-btn').click();
  await expect(page.getByTestId('xray-btn')).toHaveAttribute('aria-pressed', 'true');
  const battery = page.getByTestId('xray-callouts').locator('[data-part="battery"]');
  await expect(battery).toBeVisible({ timeout: 45_000 });
  await expect(battery).toContainText('סוללת');
  await expect(battery).toContainText('V');
  await expect(page.getByTestId('xray-callouts').locator('[data-part="gnss"]')).toContainText('RTK');
  await page.reload();
  await expect(page.getByTestId('xray-btn')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect(battery).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('xray-btn').click();
  await expect(page.getByTestId('xray-callouts')).toHaveCount(0);
  await expect(page.getByTestId('estop')).toBeVisible();
});
