import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); });
});

test('all grass templates are offered, basketball is gone', async ({ page }) => {
  await page.goto('/#field');
  for (const id of ['futsal', 'soccer', 'tennis', 'americanFootball', 'rugby', 'custom']) {
    await expect(page.getByTestId(`tpl-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId('tpl-basketball')).toHaveCount(0);
});

test('soccer stats and parameter validation', async ({ page }) => {
  await page.goto('/#field');
  await page.getByTestId('tpl-soccer').click();
  await expect(page.getByTestId('stat-length')).toContainText('716');
  const width = page.locator('#p-width');
  await width.fill('200');
  await expect(page.getByText('הרוחב גדול מהאורך')).toBeVisible();
  await expect(width).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'חזרה למידות התקניות' }).click();
  await expect(width).toHaveValue('68');
  await expect(page.getByTestId('stat-length')).toContainText('716');
});

test('edited dimensions persist across reloads', async ({ page }) => {
  await page.goto('/#field');
  await page.getByTestId('tpl-tennis').click();
  await page.locator('#p-length').fill('25');
  await page.reload();
  await expect(page.getByTestId('tpl-tennis')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#p-length')).toHaveValue('25');
});

test('custom field from JSON', async ({ page }) => {
  await page.goto('/#field');
  await page.getByTestId('tpl-custom').click();
  await page.getByTestId('custom-json').fill('{"primitives": []}');
  await page.getByRole('button', { name: 'החלה' }).click();
  await expect(page.getByText('הקובץ לא תקין')).toBeVisible();
  await page.getByRole('button', { name: 'טעינת דוגמה' }).click();
  await expect(page.getByTestId('stat-length')).toBeVisible();
});

test('map switches between 2D and 3D', async ({ page }) => {
  await page.goto('/#map');
  await expect(page.locator('canvas.map-canvas')).toBeVisible();
  await page.getByTestId('view-3d').click();
  await expect(page.getByTestId('map-3d')).toBeVisible({ timeout: 15_000 });
  const canvas = page.getByTestId('map-3d-canvas');
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('cam-top').click();
  await expect(page.getByTestId('cam-top')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByTestId('map-3d-canvas')).toBeVisible({ timeout: 15_000 }); // the choice is remembered
  await page.getByTestId('view-2d').click();
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  await expect(page.getByTestId('estop')).toBeVisible();
});

test('a 3D start that crashed the page reopens the 2D map', async ({ page }) => {
  await page.goto('/#map');
  await page.evaluate(() => {
    localStorage.setItem('fm.map.view', '3d');
    localStorage.setItem('fm.map.3d.booting', '1'); // left behind by a start that never finished
  });
  await page.reload();
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  await expect(page.getByText('תצוגת התלת-ממד לא הצליחה לעלות')).toBeVisible();
  await expect(page.getByTestId('estop')).toBeVisible();
});
