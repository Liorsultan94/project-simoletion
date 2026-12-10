import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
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
