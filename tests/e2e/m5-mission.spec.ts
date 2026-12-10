import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/#field');
});

test('quick A/B, plan, start, pause and resume a mission', async ({ page }) => {
  test.setTimeout(60_000);
  const quick = page.getByTestId('quick-origin');
  await quick.scrollIntoViewIfNeeded();
  await expect(quick).toBeEnabled({ timeout: 12_000 }); // RTK FIXED
  await quick.click();
  await expect(page.getByTestId('origin-ok')).toBeVisible();

  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toContainText('תכנון');
  await act.click();
  await expect(act).toContainText('התחלת סימון');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 }); // MARKING
  await page.waitForTimeout(1500);
  await act.click();
  await expect(act).toContainText('המשך');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 });
});

test('the A/B buttons wait for RTK FIXED', async ({ page }) => {
  const a = page.getByTestId('set-a');
  await a.scrollIntoViewIfNeeded();
  await expect(a).toBeDisabled();
  await expect(a).toBeEnabled({ timeout: 12_000 });
});

test('fast-forward: the speed buttons on the map change how fast the robot works', async ({ page }) => {
  await page.goto('/#map');
  const x10 = page.getByTestId('speed-10');
  await expect(x10).toBeVisible();
  await expect(page.getByTestId('speed-1')).toHaveAttribute('aria-checked', 'true');
  await x10.click();
  await expect(x10).toHaveAttribute('aria-checked', 'true');
  // the simulator clock now runs about ten times faster than the wall clock
  const clock = () => page.evaluate(() => (window as unknown as { __simT?: () => number }).__simT?.() ?? NaN);
  const t0 = await clock();
  await page.waitForTimeout(1000);
  const dt = (await clock()) - t0;
  expect(dt).toBeGreaterThan(5);
  await page.getByTestId('speed-1').click();
});

test('there is no simulation control panel', async ({ page }) => {
  await page.goto('/#sim');
  await expect(page.getByTestId('screen-map')).toBeVisible();
  await expect(page.getByTestId('tab-sim')).toHaveCount(0);
});
