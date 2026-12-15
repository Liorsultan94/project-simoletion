import { expect, test } from '@playwright/test';

// decision 65: a calm app by default; engineer mode brings back the technical screens and tools
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('fm.tour', 'done'); });
  await page.reload();
});

test('by default the technical screens and tools are hidden; engineer mode shows them, and is kept', async ({ page, isMobile }) => {
  await page.goto('/#map');
  await expect(page.getByTestId('screen-map')).toBeVisible();
  await expect(page.getByTestId('tab-logs')).toHaveCount(0);
  await expect(page.getByTestId('eng-btn')).toHaveCount(0);
  await expect(page.getByTestId('layers-btn')).toHaveCount(0);
  if (!isMobile) {
    await expect(page.getByTestId('side-tab-data')).toHaveCount(0);
    await expect(page.getByTestId('obstacle-btn')).toHaveCount(0);
  }
  await page.goto('/#config');
  await expect(page.getByTestId('settings-search')).toHaveCount(0);
  await expect(page.getByTestId('scenario-pick')).toHaveCount(0);
  await expect(page.getByTestId('calib-wheelRadius')).toHaveCount(0);

  await page.getByTestId('pro-toggle').check({ force: true });
  await expect(page.getByTestId('settings-search')).toBeVisible();
  await expect(page.getByTestId('tab-logs')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('pro-toggle')).toBeChecked();
  await page.goto('/#map');
  await expect(page.getByTestId('eng-btn')).toBeVisible();

  // off again: the log screen goes away
  await page.goto('/#config');
  await page.getByTestId('pro-toggle').uncheck({ force: true });
  await expect(page.getByTestId('tab-logs')).toHaveCount(0);
  await expect(page.getByTestId('estop')).toBeVisible();
});
