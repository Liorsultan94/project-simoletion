import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/#drive');
});

async function pose(page: Page) {
  const txt = await page.getByTestId('mini-map').locator('..').locator('.mini-read').textContent();
  const m = /u (-?[\d.]+) · v (-?[\d.]+)/.exec(txt ?? '');
  return { u: Number(m?.[1]), v: Number(m?.[2]) };
}

test('the app connects to the simulator: IDLE, RTK FIXED after a few seconds', async ({ page, isMobile }) => {
  await expect(page.getByTestId('chip-link')).toBeAttached();
  if (!isMobile) await expect(page.getByTestId('chip-state')).toContainText('המתנה');
  await expect(page.getByTestId('chip-rtk')).toHaveClass(/\bok\b/, { timeout: 10_000 });
});

test('joystick drives the robot on the map', async ({ page }) => {
  await expect(page.locator('.mini-read')).toBeVisible();
  const before = await pose(page);
  const pad = page.getByTestId('joystick');
  const b = (await pad.boundingBox())!;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - b.height * 0.33, { steps: 4 });
  await page.waitForTimeout(3000);
  await page.mouse.up();
  await page.waitForTimeout(800);
  const after = await pose(page);
  expect(Math.hypot(after.u - before.u, after.v - before.v)).toBeGreaterThan(0.5);
});

test('keyboard arrows drive the robot (desktop)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await expect(page.locator('.mini-read')).toBeVisible();
  const before = await pose(page);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(800);
  const after = await pose(page);
  expect(Math.hypot(after.u - before.u, after.v - before.v)).toBeGreaterThan(0.4);
});

test('E-STOP latches the robot and reset releases it', async ({ page, isMobile }) => {
  await expect(page.locator('.mini-read')).toBeVisible();
  await page.getByTestId('estop').click();
  if (!isMobile) await expect(page.getByTestId('chip-state')).toContainText('עצירת חירום');
  await page.getByTestId('tab-map').click();
  const action = page.getByTestId('main-action');
  await expect(action).toHaveClass(/danger-solid/);
  await action.click();
  if (!isMobile) await expect(page.getByTestId('chip-state')).toContainText('המתנה');
  await expect(action).not.toHaveClass(/danger-solid/);
});

test('simulation panel: pause freezes time, step advances it, play resumes', async ({ page }) => {
  await page.getByTestId('tab-sim').click();
  const time = page.getByTestId('sim-time');
  await expect(time).not.toHaveText('00:00.0');
  await page.getByTestId('sim-pause').click();
  await expect(page.getByTestId('sim-status')).toHaveText('מושהית');
  await page.waitForTimeout(300); // telemetry already in flight
  const t1 = await time.textContent();
  await page.waitForTimeout(600);
  await expect(time).toHaveText(t1!);
  await page.getByTestId('sim-step').click();
  await expect(time).not.toHaveText(t1!);
  await page.getByTestId('sim-play').click();
  await expect(page.getByTestId('sim-status')).toHaveText('רצה');
  await page.getByTestId('sim-reset').click();
});

test('no screen is wider than the phone', async ({ page }) => {
  for (const s of ['map', 'field', 'drive', 'sim', 'logs', 'results', 'settings']) {
    await page.getByTestId(`tab-${s}`).click();
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, s).toBeLessThanOrEqual(0);
  }
});

test('M4: spraying while driving lays paint and empties the tank', async ({ page }) => {
  await expect(page.locator('.mini-read')).toBeVisible();
  await page.getByTestId('spray-toggle').click();
  await expect(page.getByTestId('spray-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('paint-status')).toHaveText('מוכן לריסוס', { timeout: 5000 });
  const pad = page.getByTestId('joystick');
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.17, { steps: 4 });
  await expect(page.getByTestId('paint-status')).toHaveText('מרסס', { timeout: 5000 });
  await page.waitForTimeout(2500);
  await page.mouse.up();
  await expect(page.locator('.meter').nth(2)).not.toContainText('10.00 L');
  await page.getByTestId('spray-toggle').click();
  await expect(page.getByTestId('spray-toggle')).toHaveAttribute('aria-pressed', 'false');
});
