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

test('M7: RTK loss during marking → FAULT; resume once RTK is back', async ({ page }) => {
  test.setTimeout(60_000);
  const quick = page.getByTestId('quick-origin');
  await quick.scrollIntoViewIfNeeded();
  await expect(quick).toBeEnabled({ timeout: 12_000 });
  await quick.click();
  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await act.click(); // plan
  await expect(act).toContainText('התחלת סימון');
  await act.click(); // start
  await expect(act).toContainText('השהיה', { timeout: 10_000 });

  await page.goto('/#sim');
  const sw = page.getByTestId('fault-rtk_lost');
  await sw.scrollIntoViewIfNeeded();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.toast').filter({ hasText: 'איבוד RTK' })).toBeVisible({ timeout: 5_000 });
  await sw.click(); // RTK back
  await page.goto('/#map');
  await expect(act).toContainText('המשך', { timeout: 5_000 });
  await page.waitForTimeout(1500);
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 15_000 });
});

test('M7: a ready-made scenario sets up, plans and starts by itself', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/#sim');
  const run = page.getByTestId('scn-straight');
  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(run).toContainText('רץ', { timeout: 3_000 });
  await page.goto('/#map');
  await expect(page.getByTestId('main-action')).toContainText('השהיה', { timeout: 20_000 });
});
