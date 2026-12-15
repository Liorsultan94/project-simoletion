import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#drive');
  await page.reload();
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

test('no screen is wider than the phone', async ({ page }) => {
  for (const s of ['map', 'field', 'drive', 'logs', 'results', 'settings']) {
    await page.getByTestId(`tab-${s}`).click();
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, s).toBeLessThanOrEqual(0);
  }
});

test('M4: spraying while driving lays paint and empties the tank', async ({ page }) => {
  await expect(page.locator('.mini-read')).toBeVisible();
  // lock the spray on (the big button sprays only while held)
  await page.getByTestId('spray-lock').click();
  await expect(page.getByTestId('spray-lock')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('spray-hold')).toHaveAttribute('aria-pressed', 'true');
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
  await expect(page.getByTestId('drive-tank')).not.toContainText('10.00 L');
  await page.getByTestId('spray-lock').click();
  await expect(page.getByTestId('spray-hold')).toHaveAttribute('aria-pressed', 'false');
});

test('drive screen: full-screen map, speed modes, hold-to-spray', async ({ page }) => {
  await expect(page.getByTestId('mini-map')).toBeVisible();
  const box = (await page.getByTestId('mini-map').boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.width).toBeGreaterThan(vp.width * 0.6);
  await page.getByTestId('drive-mode-slow').click();
  await expect(page.getByTestId('drive-mode-slow')).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(page.getByTestId('drive-mode-slow')).toHaveAttribute('aria-checked', 'true');
  const hold = page.getByTestId('spray-hold');
  const b = (await hold.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(hold).toHaveAttribute('aria-pressed', 'false');
});

test('obstacles: a cone can be put in front of the robot and taken away; driving into it is blocked', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a simulation tool on the computer layout (the phone tools are full)');
  await page.evaluate(() => localStorage.setItem('fm.map.view', '2d'));
  await page.goto('/#map');
  const btn = page.getByTestId('obstacle-btn');
  await expect(btn).toHaveAttribute('aria-pressed', 'false', { timeout: 10_000 });
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  // manual driving towards it stops short (keyboard: desktop)
  await page.goto('/#drive');
  await expect(page.locator('.mini-read')).toBeVisible();
  {
    const start = await pose(page);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(7000);
    await page.keyboard.up('ArrowUp');
    await page.waitForTimeout(800);
    const end = await pose(page);
    const moved = Math.hypot(end.u - start.u, end.v - start.v);
    expect(moved).toBeGreaterThan(0.3);
    expect(moved).toBeLessThan(1.6); // the cone stands 2 m ahead of the chassis
  }
  await page.goto('/#map');
  await page.getByTestId('obstacle-btn').click();
  await expect(page.getByTestId('obstacle-btn')).toHaveAttribute('aria-pressed', 'false');
});
