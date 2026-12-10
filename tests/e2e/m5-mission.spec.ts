import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); });
  await page.goto('/#field');
});

/** Scan the grass area at ×20 and confirm the (default) futsal field for it. */
async function scanAndConfirm(page: Page) {
  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toBeEnabled({ timeout: 12_000 }); // RTK FIXED
  await act.click();
  await expect(act).toContainText('עצירת הסריקה');
  await page.getByTestId('speed-20').click();
  await expect(act).toContainText('בחירת מגרש', { timeout: 90_000 });
  await act.click();
  await expect(page.getByTestId('site-size')).toContainText('48.0 × 27.0');
  await page.getByTestId('confirm-field').click();
  await expect(page.getByTestId('field-ok')).toBeVisible();
  await page.goto('/#map');
  await page.getByTestId('speed-1').click();
}

test('scan, pick the field, plan, start, pause and resume a mission', async ({ page, isMobile }) => {
  test.setTimeout(150_000);
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await expect(act).toContainText('תכנון');
  // the lines of the confirmed field are listed and can be picked
  if (isMobile) await page.getByTestId('sheet-handle').click();
  const row = page.getByTestId('line-boundary');
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await row.click();
  if (isMobile) await page.getByTestId('sheet-handle').click();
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

test('the scan can be stopped', async ({ page }) => {
  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toBeEnabled({ timeout: 12_000 });
  await act.click();
  await expect(act).toContainText('עצירת הסריקה');
  await act.click();
  await expect(act).toContainText('סריקת השטח');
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
