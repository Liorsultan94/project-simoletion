import { expect, test } from '@playwright/test';

const SCREENS = ['map', 'field', 'drive', 'logs', 'results', 'settings'] as const;
const HASH: Record<(typeof SCREENS)[number], string> = {
  map: 'map', field: 'field', drive: 'drive', logs: 'logs', results: 'results', settings: 'config',
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#map');
  await page.reload();
});

test('document is Hebrew RTL', async ({ page }) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'he');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const dir = await page.evaluate(() => getComputedStyle(document.body).direction);
  expect(dir).toBe('rtl');
});

test('navigation reaches every screen and E-STOP is always visible', async ({ page }) => {
  for (const s of SCREENS) {
    await page.getByTestId(`tab-${s}`).click();
    await expect(page.getByTestId(`screen-${s}`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#${HASH[s]}$`));
    await expect(page.getByTestId('estop')).toBeInViewport();
  }
});

test('deep link opens the right screen', async ({ page }) => {
  await page.goto('/#config');
  await expect(page.getByTestId('screen-settings')).toBeVisible();
  await expect(page.getByTestId('tab-settings')).toHaveAttribute('aria-current', 'page');
});

test('E-STOP latches until RESET', async ({ page }) => {
  await page.getByTestId('estop').click();
  await expect(page.getByTestId('chip-state')).toContainText('עצירת חירום');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: 'RESET' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('config from default.json is loaded and edits persist', async ({ page }) => {
  await page.goto('/#config');
  const tw = page.locator('#cfg-robot\\.trackWidth');
  await expect(tw).toHaveValue('0.5');
  await expect(page.locator('#cfg-sim\\.seed')).toHaveValue('42');

  await tw.fill('0.52');
  await tw.press('Enter');
  await page.reload();
  await expect(page.locator('#cfg-robot\\.trackWidth')).toHaveValue('0.52');

  // invalid value is rejected and the stored value is kept
  const tw2 = page.locator('#cfg-robot\\.trackWidth');
  await tw2.fill('-1');
  await tw2.press('Enter');
  await page.reload();
  await expect(page.locator('#cfg-robot\\.trackWidth')).toHaveValue('0.52');
});

test('field template selection and nozzle height hint', async ({ page }) => {
  await page.goto('/#field');
  await expect(page.getByTestId('tpl-futsal')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('4.8 ס״מ')).toBeVisible();
  await page.getByTestId('tpl-tennis').click();
  await expect(page.getByTestId('tpl-tennis')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('3 ס״מ')).toBeVisible(); // h = 0.05 / (2·tan40°) ≈ 3.0 cm
});

test('map canvas renders', async ({ page }) => {
  const canvas = page.locator('canvas.map-canvas');
  await expect(canvas).toBeVisible();
  const size = await canvas.evaluate((c: HTMLCanvasElement) => c.width * c.height);
  expect(size).toBeGreaterThan(0);
});

test('map side panels: robot card, status tabs, telemetry and events (offline)', async ({ page, isMobile }) => {
  await page.evaluate(() => localStorage.setItem('fm.link', 'none'));
  await page.reload();
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await expect(page.getByText('רובוט הסימון')).toBeVisible();
  // on a wide screen the side panel shows one tab at a time: lines, data, events (decision 51)
  if (!isMobile) await page.getByTestId('side-tab-data').click();
  await expect(page.getByRole('tab', { name: 'מצב' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'תקלות' }).click();
  await expect(page.getByText('אין תקלות פעילות')).toBeVisible();
  await expect(page.getByText('הגרף יתמלא כשהסימולציה או הרובוט ישלחו נתונים')).toBeVisible();
  if (!isMobile) await page.getByTestId('side-tab-events').click();
  await expect(page.getByText('אין אירועים עדיין')).toBeVisible();
});

test('top bar shows battery percent and paint left in the tank', async ({ page }) => {
  await expect(page.getByTestId('gauge-battery')).toContainText('100%');
  await expect(page.getByTestId('gauge-tank')).toContainText('10.0/10 L');
  await expect(page.getByTestId('gauge-tank')).toContainText('100%');
});

test('wide screens: the side panel tab is remembered after a reload', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones use the bottom sheet');
  await page.reload(); // past the first-run tips
  await page.getByTestId('side-tab-events').click();
  await expect(page.getByTestId('side-tab-events')).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(page.getByTestId('side-tab-events')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('side-tab-lines').click();
  await expect(page.getByTestId('side-tab-lines')).toHaveAttribute('aria-selected', 'true');
});
