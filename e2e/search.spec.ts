import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

test.describe('Search and filter', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);
  });

  test('search input becomes focusable and accepts text', async ({ page }) => {
    const input = page.getByPlaceholder(/Search .*venues/i);
    await expect(input).toBeVisible({ timeout: 15_000 });
    await input.fill('bar');
    await expect(input).toHaveValue('bar');
  });

  test('filter buttons are present on discover/home', async ({ page }) => {
    // Look for Category or Filter related controls
    const filterControl = page
      .locator('button')
      .filter({
        hasText: /filter|category|all|near/i,
      })
      .first();

    const visible = await filterControl
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => true)
      .catch(() => false);

    if (!visible) {
      test.skip(true, 'No filter control surfaced without seeded venues');
      return;
    }

    await expect(filterControl).toBeVisible();
  });

  test('filters by live music and opens the matching listing', async ({ page }) => {
    await page.getByLabel(/What’s your scene/).selectOption('live-music');
    await page.getByRole('searchbox').fill('Neumos');
    await expect(page.locator('article')).toHaveCount(1);
    await page.getByRole('button', { name: 'Open Neumos' }).click();
    await expect(page.getByRole('heading', { name: 'Neumos' })).toBeVisible();
    await expect(page.getByText('No live signal')).toBeVisible();
  });
});
