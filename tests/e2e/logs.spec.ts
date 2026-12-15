import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#logs');
  await page.reload();
});

test('logs: live tiles fill from telemetry, events are in Hebrew, the tab is remembered', async ({ page }) => {
  await expect(page.getByTestId('logs-live')).toBeVisible();
  await expect(page.getByTestId('kpi-b')).toContainText('V');
  await expect(page.getByTestId('kpi-b')).not.toContainText('—');
  await expect(page.getByTestId('logs-events')).toContainText('בדיקה עצמית');
  await expect(page.getByTestId('logs-events')).not.toContainText('Self-test');
  await expect(page.getByTestId('export-csv')).toBeEnabled();
  await page.getByTestId('logs-tab-loop').click();
  await page.reload();
  await expect(page.getByTestId('logs-tab-loop')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('control-loop')).toBeVisible();
});

test('control loop: blocks open their formula, also from the keyboard; the loop is open while idle', async ({ page }) => {
  await page.getByTestId('logs-tab-loop').click();
  await expect(page.getByTestId('loop-state')).toContainText('פתוח');
  await expect(page.getByTestId('loop-detail')).toContainText('Kanayama');
  await page.getByTestId('loop-b-ekf').click();
  await expect(page.getByTestId('loop-detail').locator('h3')).toHaveText('מסנן קלמן EKF');
  await expect(page.getByTestId('loop-detail')).toContainText('d²');
  await page.getByTestId('loop-b-ik').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('loop-detail').locator('h3')).toHaveText('קינמטיקה הפוכה');
  await expect(page.getByTestId('spray-gate')).toContainText('RTK FIXED');
});

test('controller tests: the default gains pass spec 11.5; a weak heading gain fails; defaults restore', async ({ page }) => {
  await page.getByTestId('logs-tab-tests').click();
  const track = page.getByTestId('test-tracking');
  await expect(track.getByTestId('verdict')).toContainText('עובר');
  await page.getByTestId('sl-kth').fill('1');
  await expect(track.getByTestId('verdict')).toContainText('לא עובר');
  await page.getByTestId('reset-track').click();
  await expect(track.getByTestId('verdict')).toContainText('עובר');
  // a big step on a full tank runs into the torque limit
  await expect(page.getByTestId('wheel-limited')).toHaveCount(0);
  await page.getByTestId('sl-step').fill('2');
  await expect(page.getByTestId('wheel-limited')).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`logs tabs have no automatic accessibility violations (${theme})`, async ({ page }) => {
    await page.evaluate((th) => localStorage.setItem('fm.theme', th), theme);
    await page.reload();
    for (const tab of ['live', 'loop', 'tests']) {
      await page.getByTestId(`logs-tab-${tab}`).click();
      await page.waitForTimeout(1100); // charts finish drawing in
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      const found = res.violations.map((v) => `${tab}: ${v.id} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
      expect(found).toEqual([]);
    }
  });
}
