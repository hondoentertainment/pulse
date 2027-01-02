import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

test.describe('Social flows', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);
  });

  test('Profile tab shows the signed-in user', async ({ page }) => {
    await page.getByTestId('tab-Profile').click();
    await expect(page.getByRole('heading', { name: 'Your pulses' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('heading', { name: 'Invite Friends' })).toBeVisible();
    await expect(page.locator('text=/Error Boundary/i')).not.toBeVisible();
  });

  test('Friends tab renders the notification surface', async ({ page }) => {
    await page.getByTestId('tab-Friends').click();
    await expect(
      page.getByRole('heading', { name: /No notifications yet|Notifications/i })
    ).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator('text=/Error Boundary/i')).not.toBeVisible();
  });

  test('social surfaces stay up when moving between You and Following', async ({ page }) => {
    await page.getByTestId('tab-Profile').click();
    await expect(page.getByRole('heading', { name: 'Your pulses' })).toBeVisible();
    await page.getByTestId('tab-Friends').click();
    await expect(
      page.getByRole('heading', { name: /No notifications yet|Notifications/i })
    ).toBeVisible();
    await page.getByTestId('tab-Profile').click();
    await expect(page.getByRole('heading', { name: 'Invite Friends' })).toBeVisible();
    await expect(page.locator('body')).toBeVisible();
  });
});
