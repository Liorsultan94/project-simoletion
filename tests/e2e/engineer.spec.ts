import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#map');
  await page.reload();
});

test('engineer view: a switch on the map shows the estimator and controller numbers, and is remembered', async ({ page }) => {
  await expect(page.getByTestId('eng-panel')).toHaveCount(0);
  await page.getByTestId('eng-btn').click();
  const panel = page.getByTestId('eng-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('eng-btn')).toHaveAttribute('aria-pressed', 'true');
  // open it on phones (it starts folded there) and read the live values
  const head = panel.locator('.eng-head');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await expect(panel).toContainText('EKF');
  await expect(panel).toContainText('RTK');
  await expect(panel).toContainText('rpm');
  await page.reload();
  await expect(page.getByTestId('eng-panel')).toBeVisible();
  await page.getByTestId('eng-btn').click();
  await expect(page.getByTestId('eng-panel')).toHaveCount(0);
});
