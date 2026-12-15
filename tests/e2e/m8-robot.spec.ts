import { expect, test } from '@playwright/test';

/**
 * M8 (spec ch. 19): the same app works against a Node server that runs the simulator behind the
 * robot's WebSocket protocol, which proves the protocol. The server runs at ×20 (playwright.config).
 */
test('the app drives a whole job on the mock robot over WebSocket, and finds it again after a reload', async ({ page, isMobile }) => {
  test.skip(isMobile, 'one robot is shared by the run; once is enough');
  test.setTimeout(300_000);
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); localStorage.setItem('fm.pro', '1'); });
  await page.goto('/#config');
  await page.reload();
  await page.getByTestId('link-url').fill('ws://localhost:8090');
  await page.getByTestId('link-connect').click();
  const chip = page.getByTestId('chip-link');
  await expect(chip).toHaveAttribute('data-kind', 'robot');
  await expect(chip).toHaveAttribute('data-status', 'open', { timeout: 10_000 });
  await expect(chip).toContainText('ms', { timeout: 10_000 });
  await expect(page.getByTestId('link-robot')).toHaveAttribute('aria-checked', 'true');

  await page.goto('/#map');
  const act = page.getByTestId('main-action');
  await expect(act).toBeEnabled({ timeout: 15_000 }); // RTK FIXED, from the server
  await act.click();
  await expect(act).toContainText('בחירת מגרש', { timeout: 120_000 });
  await act.click();
  await page.getByTestId('confirm-field').click();
  await expect(page.getByTestId('field-ok')).toBeVisible();
  await page.goto('/#map');
  await act.click(); // plan
  await expect(act).toContainText('התחלת סימון', { timeout: 10_000 });
  await act.click();
  await expect(act).toContainText('לתוצאות', { timeout: 200_000 });
  await act.click();
  await expect(page.getByTestId('results-score')).toBeVisible();

  // the link is remembered: a reload connects to the robot again and gets its state (the plan and paint)
  await page.reload();
  await expect(page.getByTestId('chip-link')).toHaveAttribute('data-status', 'open', { timeout: 10_000 });
  await page.goto('/#map');
  await expect(page.getByTestId('main-action')).not.toContainText('סריקת השטח', { timeout: 10_000 });

  // back to the simulation in the browser
  await page.goto('/#config');
  await page.getByTestId('link-sim').click();
  await expect(page.getByTestId('chip-link')).toHaveAttribute('data-kind', 'sim');
});
