import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

test.describe('Venue nightlife shell (Figma Enhanced)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);
  });

  test('Tonight is home with Pulse title, energy pills, and nav', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: /^(Pulse|Tonight|Where the energy is)/i }).first()
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'For you' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Scheduled' }).first()).toBeVisible();
    await expect(page.getByPlaceholder(/Search .*venues/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Electric' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Buzzing' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Near me/i }).first()).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('button', { name: 'Tonight' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await expect(nav.getByRole('button', { name: 'Tonight' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Pulse' })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^Friends/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Profile' })).toBeVisible();
  });

  test('Tonight offers a local plan', async ({ page }) => {
    await page.getByTestId('tab-Tonight').click();
    await expect(page.getByRole('heading', { name: 'Tonight', exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('Plan my night')).toBeVisible();
  });
});
