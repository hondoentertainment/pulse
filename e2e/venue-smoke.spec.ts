import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

test.describe('Venue shell smoke', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);
  });

  test('map home, search, and primary nav render', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: /^(Pulse|Tonight|Where the energy is)/i }).first()
    ).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByPlaceholder(/Search .*venues/i)).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('button', { name: 'Map' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Tonight' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Profile' })).toBeVisible();
    await expect(page.locator('text=/Error Boundary/i')).not.toBeVisible();
  });

  test('Tonight tab opens from the venue shell', async ({ page }) => {
    await page.getByTestId('tab-Tonight').click();
    await expect(page.getByRole('heading', { name: 'Tonight', exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator('text=/Error Boundary/i')).not.toBeVisible();
  });
});
