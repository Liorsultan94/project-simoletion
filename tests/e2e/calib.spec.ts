import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1');
    // a fast simulator: the runs drive 20 m and spin 10 turns
    localStorage.setItem('fm.config.patch.v1', JSON.stringify({ sim: { timeScale: 20 } }));
  });
  await page.goto('/#config');
  await page.reload();
});

const patch = (page: import('@playwright/test').Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('fm.config.patch.v1') ?? '{}'));

test('calibration: the robot measures its wheel radius, proposes a value, and nothing changes until Apply', async ({ page }) => {
  const row = page.getByTestId('calib-wheelRadius');
  await row.scrollIntoViewIfNeeded();
  const start = row.getByTestId('calib-start');
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(row).toHaveAttribute('data-state', 'running');
  await expect(row).toContainText('בביצוע');
  // the other runs wait their turn
  await expect(page.getByTestId('calib-trackWidth').getByTestId('calib-start')).toBeDisabled();
  await expect(row).toHaveAttribute('data-state', 'done', { timeout: 40_000 });
  await expect(row.getByTestId('calib-result')).toContainText('99.0 →');
  expect((await patch(page)).robot).toBeUndefined();
  await row.getByTestId('calib-apply').click();
  await expect(row).toContainText('הוחל');
  const p = await patch(page);
  expect(p.robot.wheelRadius).toBeGreaterThan(0.0990);
  expect(p.robot.wheelRadius).toBeLessThan(0.0998);
  // the simulated robot itself stays the same: R·(1+ε) is kept
  expect(p.robot.wheelRadius * (1 + p.sim.calibErrorR)).toBeCloseTo(0.099 * 1.005, 9);
});

test('calibration: nozzle offset from two dots, measured and applied; a run can be stopped', async ({ page }) => {
  const row = page.getByTestId('calib-nozzleOffset');
  await row.scrollIntoViewIfNeeded();
  await expect(row.getByTestId('calib-start')).toBeEnabled({ timeout: 15_000 });
  await row.getByTestId('calib-start').click();
  await expect(row).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
  // the simulator fills in the tape measurement: half the gap between the dots, in mm. The true
  // offset is 10 mm; wheel slip during the half turn moves the second dot by up to ~1.5 mm
  await expect(row.getByTestId('calib-x')).toHaveValue(/^(8|9|10|11)\.\d$/);
  await row.getByTestId('calib-apply').click();
  await expect(row).toContainText('הוחל');
  const p = await patch(page);
  expect(p.robot.nozzleOffset.x).toBeCloseTo(0.01, 2);
  expect(p.robot.nozzleOffset.y).toBeCloseTo(0.006, 2);

  const tw = page.getByTestId('calib-trackWidth');
  await tw.getByTestId('calib-start').click();
  await expect(tw).toHaveAttribute('data-state', 'running');
  await tw.getByTestId('calib-stop').click();
  await expect(tw).toContainText('בוטל');
  await expect(tw.getByTestId('calib-start')).toBeEnabled();
});
