import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

test('selects one U.S. city and preserves it across refresh and tabs', async ({ page }) => {
  await page.goto('/');
  await completeOnboarding(page);
  const city = page.getByLabel('Explore city');
  await expect(city.locator('option')).toHaveCount(50);
  await expect(city).toHaveValue('seattle');
  await city.selectOption('portland');
  await expect(city).toHaveValue('portland');
  await page.reload();
  await expect(city).toHaveValue('portland');
  await page.getByTestId('tab-Map').click();
  await expect(page.getByRole('region', { name: 'Street map' })).toBeVisible();
  await expect(city).toHaveValue('portland');
  await city.selectOption('aurora');
  await page.getByRole('searchbox', { name: /Search venues and events/i }).fill('Aurora Fox');
  await expect(page.getByRole('button', { name: /Open Aurora Fox/ })).toBeVisible();
  await page.getByTestId('tab-Tonight').click();
  await expect(city).toHaveValue('aurora');
  await city.selectOption('seattle');
  await expect(city).toHaveValue('seattle');
});

for (const width of [390, 1440]) {
  test(`market control and navigation fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await completeOnboarding(page);
    await expect(page.getByLabel('Explore city')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Plan my night' }).first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.screenshot({ path: `test-results/market-${width}.png`, fullPage: true });
  });
}
