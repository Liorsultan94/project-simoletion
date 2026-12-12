import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// every screen, light and dark, passes the automatic accessibility rules (WCAG 2 A/AA)
const HASHES = ['map', 'field', 'drive', 'logs', 'results', 'config'];

for (const theme of ['light', 'dark'] as const) {
  test(`no automatic accessibility violations (${theme})`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate((th) => {
      localStorage.clear();
      localStorage.setItem('fm.tour', 'done');
      localStorage.setItem('fm.theme', th);
    }, theme);
    for (const h of HASHES) {
      await page.goto(`/#${h}`);
      await expect(page.getByTestId('estop')).toBeVisible();
      await page.waitForTimeout(400); // let the sheet and pills settle
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      const found = res.violations.map((v) => `${h}: ${v.id} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
      expect(found).toEqual([]);
    }
  });
}
