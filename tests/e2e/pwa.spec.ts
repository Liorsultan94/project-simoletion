import { expect, test } from '@playwright/test';

test('the app can be installed and opens with no network after the first visit', async ({ page, context }) => {
  await page.goto('/#map');
  await expect(page.getByTestId('estop')).toBeVisible();
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href;
    return href ? (await fetch(href)).json() : null;
  });
  expect(manifest?.lang).toBe('he');
  expect(manifest?.dir).toBe('rtl');
  expect(manifest?.display).toBe('standalone');
  // the service worker has saved every file of the build
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg?.active && (await caches.keys()).some((k) => k.startsWith('fm-'));
  }, undefined, { timeout: 30_000 });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('estop')).toBeVisible();
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  // the simulator (a worker file) runs too: the robot reports a state
  await expect(page.getByTestId('chip-state')).not.toBeEmpty();
  await context.setOffline(false);
});
