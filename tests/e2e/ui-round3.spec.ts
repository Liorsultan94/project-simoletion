import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/#map');
});

test('stage guide and main action lead to the A/B points card', async ({ page }) => {
  const action = page.getByTestId('main-action');
  await expect(action).toBeVisible();
  await expect(action).toHaveText(/קביעת נקודות A ו-B/);
  await action.click();
  await expect(page.getByTestId('screen-field')).toBeVisible();
  await expect(page.locator('#field-origin')).toBeInViewport();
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

test('lines list selects a line', async ({ page, isMobile }) => {
  if (isMobile) await page.getByTestId('sheet-handle').click();
  const row = page.getByTestId('line-boundary');
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'false');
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
