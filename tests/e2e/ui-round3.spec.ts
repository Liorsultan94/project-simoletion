import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#map');
  await page.reload();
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

test('phone map: full-bleed map under glass bars, a sheet that follows a drag, a pill that slides', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await page.reload(); // start without the first-run tour bubble over the sheet
  // the map runs under the floating top bar, and the E-STOP stays on screen
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  expect((await page.getByTestId('map-canvas').boundingBox())!.y).toBe(0);
  await expect(page.getByTestId('estop')).toBeInViewport();
  await expect(page.getByTestId('sheet-head')).toBeVisible();

  // a quick drag up throws the sheet open; a tap on the handle closes it
  const sheet = page.getByTestId('sheet');
  const handle = page.getByTestId('sheet-handle');
  await page.waitForTimeout(500);
  const y0 = (await sheet.boundingBox())!.y;
  const hb = (await handle.boundingBox())!;
  const x = hb.x + hb.width / 2;
  await page.mouse.move(x, hb.y + 6);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x, hb.y + 6 - i * 50);
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(y0 - 300);
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeGreaterThan(y0 - 30);

  // the dark pill of the 2D/3D switch sits under the chosen segment
  const seg = page.locator('.view-seg');
  const pill = seg.locator('.seg-pill');
  const on = await page.getByTestId('view-2d').boundingBox();
  await expect.poll(async () => Math.round((await pill.boundingBox())!.x)).toBe(Math.round(on!.x));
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

test('field alerts: a fault vibrates the phone; the vibration can be switched off in settings', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __vib: number[][] };
    w.__vib = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p: number[]) => (w.__vib.push(p), true) });
  });
  await page.reload(); // the init script runs on the next load
  await expect(page.getByTestId('main-action')).toBeEnabled({ timeout: 12_000 });
  await page.getByTestId('estop').click();
  // the button's own short tap, then the fault alert
  const vib = () => page.evaluate(() => (window as unknown as { __vib: number[][] }).__vib);
  await expect.poll(async () => (await vib()).at(-1)).toEqual([400, 150, 400, 150, 400]);
  const n = (await vib()).length;
  await page.getByTestId('main-action').click(); // release the E-STOP

  await page.goto('/#config');
  await expect(page.getByTestId('alerts-sound')).toBeChecked();
  await expect(page.getByTestId('alerts-vibrate')).toBeChecked();
  await expect(page.getByTestId('alerts-notify')).not.toBeChecked();
  await page.getByTestId('alerts-vibrate').uncheck();
  await page.getByTestId('alerts-test').click();
  expect((await vib()).length).toBe(n);
  await page.reload();
  await expect(page.getByTestId('alerts-vibrate')).not.toBeChecked();
});

test('maintenance: live motor temperatures, a service reminder that fills up and is cleared, and the heavy-grass switch', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('fm.maint.v1', JSON.stringify({ distM: 1200, sprayS: 11_000, paintL: 4, done: { nozzle: 0, filter: 0, wheels: 0 } })));
  await page.reload();
  await page.goto('/#config');
  const card = page.getByTestId('maint-card');
  await card.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('motor-state')).toHaveText('תקין', { timeout: 10_000 });
  await expect(card).toContainText('°C');
  const nozzle = page.getByTestId('service-nozzle');
  await expect(nozzle).toContainText('הגיע הזמן');
  await expect(nozzle).toContainText('3.1 מתוך 3.0');
  await nozzle.getByRole('button', { name: 'בוצע' }).click();
  await expect(nozzle).not.toContainText('הגיע הזמן');
  await expect(nozzle.getByRole('button', { name: 'בוצע' })).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fm.maint.v1')!).done.nozzle)).toBeGreaterThanOrEqual(11_000);
  const heavy = page.getByTestId('heavy-grass');
  await heavy.check();
  await expect(heavy).toBeChecked();
});
