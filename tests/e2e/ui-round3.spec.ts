import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); });
  await page.goto('/#map');
});

test('no field until the area is scanned: the main action is the scan, once RTK is FIXED', async ({ page }) => {
  const action = page.getByTestId('main-action');
  await expect(action).toHaveText(/סריקת השטח/);
  await expect(action).toBeEnabled({ timeout: 12_000 });
  await expect(page.getByText('מתחילים בסריקת השטח')).toBeAttached();
  await page.goto('/#field');
  await expect(page.getByTestId('scan-card')).toContainText('השטח עוד לא נסרק');
});

test('layers menu opens, toggles and closes with Escape', async ({ page }) => {
  await page.getByTestId('layers-btn').click();
  const pop = page.locator('.layers-pop');
  await expect(pop).toBeVisible();
  const first = pop.locator('input[type=checkbox]').first();
  const was = await first.isChecked();
  await first.click({ force: true });
  await expect(first).toBeChecked({ checked: !was });
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
});

test('phone bottom sheet opens and closes', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  const handle = page.getByTestId('sheet-handle');
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('רובוט הסימון')).toBeVisible();
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
});

test('first-run tour: three bubbles, then gone for good; it can be shown again from settings', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('fm.tour'));
  await page.reload();
  const coach = page.getByTestId('coach');
  await expect(coach).toBeVisible();
  await expect(coach).toContainText('1/3');
  await expect(coach).toContainText('סריקת השטח');
  await page.getByTestId('coach-next').click();
  await expect(coach).toContainText('בחירת מגרש');
  await page.getByTestId('coach-next').click();
  await expect(coach).toContainText('3/3');
  await page.getByTestId('coach-next').click();
  await expect(coach).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('main-action')).toBeVisible();
  await expect(coach).toHaveCount(0);
  // the page under the bubbles stays usable, and the tour comes back on request
  await page.goto('/#config');
  await page.getByTestId('tour-again').click();
  await expect(coach).toBeVisible();
  await page.getByTestId('coach-skip').click();
  await expect(coach).toHaveCount(0);
});

test('night mode: settings switch the whole app to dark, and it is kept on reload', async ({ page }) => {
  await page.goto('/#config');
  await expect(page.getByTestId('theme-auto')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('theme-dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(11, 18, 32)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('theme-light').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('estop')).toBeVisible();
});
