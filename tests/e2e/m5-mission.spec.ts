import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#field');
  await page.reload();
});

/** Scan the grass area at ×20 and confirm the (default) futsal field for it. */
async function scanAndConfirm(page: Page) {
  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toBeEnabled({ timeout: 12_000 }); // RTK FIXED
  await act.click();
  await expect(act).toContainText('עצירת הסריקה');
  await page.getByTestId('speed-20').click();
  await expect(act).toContainText('בחירת מגרש', { timeout: 90_000 });
  await act.click();
  await expect(page.getByTestId('site-size')).toContainText('48.0 × 27.0');
  await page.getByTestId('confirm-field').click();
  await expect(page.getByTestId('field-ok')).toBeVisible();
  await page.goto('/#map');
  await page.getByTestId('speed-1').click();
}

test('scan, pick the field, plan, start, pause and resume a mission', async ({ page, isMobile }) => {
  test.setTimeout(150_000);
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await expect(act).toContainText('תכנון');
  // the lines of the confirmed field are listed and can be picked
  if (isMobile) await page.getByTestId('sheet-handle').click();
  const row = page.getByTestId('line-boundary');
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await row.click();
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await act.click();
  await expect(act).toContainText('התחלת סימון');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 }); // MARKING
  await page.waitForTimeout(1500);
  await act.click();
  await expect(act).toContainText('המשך');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 });
});

test('selective marking: lines can be left out before the job and are locked once it starts', async ({ page, isMobile }) => {
  test.setTimeout(150_000);
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await expect(act).toContainText('תכנון');
  if (isMobile) await page.getByTestId('sheet-handle').click();
  const panel = page.locator('.lines-panel');
  const total = async () => Number((await panel.locator('.panel-head .num').innerText()).split('/')[1]!.replace(/[^0-9.]/g, ''));
  const before = await total();
  const pick = page.getByTestId('pick-boundary');
  await expect(pick).toBeChecked();
  await pick.uncheck();
  await expect(page.locator('li.skip')).toHaveCount(1);
  const after = await total();
  expect(after).toBeLessThan(before - 50); // the boundary is the longest line
  await expect(panel.locator('.lines-hint')).toContainText('רק הקווים המסומנים');
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await act.click();
  await expect(act).toContainText('התחלת סימון');
  // still open after planning: putting a line back plans again
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await pick.check();
  await expect(page.locator('li.skip')).toHaveCount(0);
  await pick.uncheck();
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await expect(act).toContainText('התחלת סימון');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 }); // MARKING
  if (isMobile) await page.getByTestId('sheet-handle').click();
  await expect(pick).toBeDisabled();
  await expect(pick).not.toBeChecked();
});

test('the scan can be stopped', async ({ page }) => {
  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toBeEnabled({ timeout: 12_000 });
  await act.click();
  await expect(act).toContainText('עצירת הסריקה');
  await act.click();
  await expect(act).toContainText('סריקת השטח');
});

test('fast-forward: the speed buttons on the map change how fast the robot works', async ({ page }) => {
  await page.goto('/#map');
  const x10 = page.getByTestId('speed-5');
  await expect(x10).toBeVisible();
  await expect(page.getByTestId('speed-1')).toHaveAttribute('aria-checked', 'true');
  await x10.click();
  await expect(x10).toHaveAttribute('aria-checked', 'true');
  // the simulator clock now runs about five times faster than the wall clock
  const clock = () => page.evaluate(() => (window as unknown as { __simT?: () => number }).__simT?.() ?? NaN);
  const t0 = await clock();
  await page.waitForTimeout(1000);
  const dt = (await clock()) - t0;
  expect(dt).toBeGreaterThan(3);
  await page.getByTestId('speed-1').click();
});

test('there is no simulation control panel', async ({ page }) => {
  await page.goto('/#sim');
  await expect(page.getByTestId('screen-map')).toBeVisible();
  await expect(page.getByTestId('tab-sim')).toHaveCount(0);
});

test('a finished mission opens a detailed results screen: score, heat map, per-line table, charts', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a whole mission takes about a minute; once is enough');
  test.setTimeout(300_000);
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await act.click(); // plan
  await expect(act).toContainText('התחלת סימון');
  await act.click();
  await page.getByTestId('speed-20').click();
  await expect(act).toContainText('לתוצאות', { timeout: 240_000 });
  await act.click();
  await expect(page.getByTestId('screen-results')).toBeVisible();
  await expect(page.getByTestId('results-score')).toContainText('/9');
  await expect(page.getByTestId('error-map')).toBeVisible();
  await expect(page.getByTestId('error-along')).toBeVisible();
  await expect(page.getByTestId('time-split')).toContainText('צביעה');
  const rows = page.locator('[data-testid=results-lines] tbody tr');
  expect(await rows.count()).toBeGreaterThanOrEqual(4);
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');

  // replay: the heat map fills in the order the lines were painted
  await page.getByTestId('replay-play').click();
  await expect(page.getByTestId('replay-play')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1500);
  const [done, total] = ((await page.getByTestId('replay-read').textContent()) ?? '').split('/').map((x) => parseFloat(x));
  expect(done).toBeGreaterThan(0);
  expect(done).toBeLessThan(total!);
  await page.getByTestId('replay-slider').fill(String(await page.getByTestId('replay-slider').getAttribute('max')));
  await expect(page.getByTestId('replay-play')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('replay-read')).toContainText(`${total} / ${total}`);

  // the printed report: a header with the field and date, no app chrome
  await expect(page.getByTestId('print-head')).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('print-head')).toBeVisible();
  await expect(page.getByTestId('print-head')).toContainText('דוח סימון מגרש');
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.getByTestId('export-pdf')).toBeHidden();
  await expect(page.getByTestId('error-map')).toBeVisible();
  await expect(page.getByTestId('run-history')).toBeHidden(); // not in the printed report
  await page.emulateMedia({ media: 'screen' });

  // the job is kept in the run history, also after a reload
  const hist = page.getByTestId('run-history');
  await expect(hist.locator('tbody tr')).toHaveCount(1);
  await expect(hist).toContainText('מיני כדורגל');
  await page.reload();
  await expect(page.getByTestId('run-history').locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'מחיקת ההיסטוריה' }).click();
  await expect(page.getByTestId('run-history')).toBeHidden();
});

test('presentation demo: one button runs scan, field, plan and marking, with a caption, then opens the results', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a whole run takes over a minute; once is enough');
  test.setTimeout(300_000);
  await page.goto('/#map');
  await page.getByTestId('demo-start').click();
  const cap = page.getByTestId('demo-caption');
  await expect(cap).toBeVisible();
  await expect(page.getByTestId('demo-start')).toHaveCount(0);
  await expect(cap).toHaveAttribute('data-stage', 'scan', { timeout: 20_000 });
  await expect(cap).toHaveAttribute('data-stage', 'mark', { timeout: 120_000 });
  await expect(cap).toContainText('סימון הקווים');
  await expect(page.getByTestId('screen-results')).toBeVisible({ timeout: 200_000 });
  await expect(page.getByTestId('results-score')).toBeVisible();
  // the demo is over: the speed is back to ×1 and the button is offered again on the map
  await page.goto('/#map');
  await expect(page.getByTestId('demo-start')).toBeVisible();
  await expect(page.getByTestId('speed-1')).toHaveAttribute('aria-checked', 'true');
});

test('the demo can be stopped from its caption', async ({ page }) => {
  await page.goto('/#map');
  await page.getByTestId('demo-start').click();
  await expect(page.getByTestId('demo-caption')).toBeVisible();
  await page.getByTestId('demo-stop').click();
  await expect(page.getByTestId('demo-caption')).toHaveCount(0);
  await expect(page.getByTestId('demo-start')).toBeVisible();
});

test('low paint: the robot goes back to where it started; "I refilled the tank" lets it carry on', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a long mission; once is enough');
  test.setTimeout(240_000);
  await page.evaluate(() => localStorage.setItem('fm.config.patch.v1', JSON.stringify({ paint: { initialL: 1.5 } })));
  await page.reload();
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await act.click(); // plan
  await expect(act).toContainText('התחלת סימון');
  await act.click();
  await page.getByTestId('speed-20').click();
  await expect(act).toContainText('מילאתי את המכל', { timeout: 120_000 });
  await expect(page.getByText('הרובוט חזר לבסיס. מלאו את המכל')).toBeVisible();
  await page.getByTestId('speed-1').click();
  await act.click();
  await expect(page.locator('.toast', { hasText: 'המכל מולא' })).toBeVisible();
  await expect(act).toContainText('המשך סימון');
  await act.click();
  await expect(act).toContainText('השהיה', { timeout: 10_000 });
});

test('no-go zones: drag a box on the map, the lines through it are left out, a click removes it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the zone tool is on the desktop map');
  test.setTimeout(150_000);
  await scanAndConfirm(page);
  const act = page.getByTestId('main-action');
  await act.click();
  await expect(act).toContainText('התחלת סימון');
  await page.getByTestId('zone-btn').click();
  await expect(page.getByTestId('zone-hint')).toBeVisible();
  // a tall box over the middle of the open part of the map: the halfway line runs through it
  const box = (await page.getByTestId('map-canvas').boundingBox())!;
  const shift = Math.min(392, box.width / 2) / 2; // the side panel covers the map's right (start) edge
  const cx = box.x + box.width / 2 - shift;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx - 15, cy - 40);
  await page.mouse.down();
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.move(cx + 15, cy + 40, { steps: 4 });
  await page.mouse.up();
  const zones = () => page.evaluate(() => JSON.parse(localStorage.getItem('fm.zones.v1') ?? '[]').length as number);
  await expect.poll(zones).toBe(1);
  await expect(page.locator('.toast', { hasText: 'אזור אסור' })).toBeVisible();
  await expect(act).toContainText('התחלת סימון'); // planned again, still ready
  // a click on the zone removes it
  await page.mouse.click(cx, cy);
  await expect.poll(zones).toBe(0);
  await page.getByRole('button', { name: 'סיום' }).click();
  await expect(page.getByTestId('zone-hint')).toBeHidden();
});
