import { expect, test, type Page } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

async function openFirstVenue(page: Page): Promise<boolean> {
  const venueBtn = page
    .locator('article')
    .getByRole('button', { name: /^Open /i })
    .first();
  const visible = await venueBtn
    .waitFor({ state: 'visible', timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (!visible) return false;
  await venueBtn.click();
  await expect(page).toHaveURL(/\/venue\//, { timeout: 8_000 });
  return true;
}

test.describe('Signed-in pulse loop', () => {
  test('login path lands on a signed-in session and can open a pulse composer', async ({
    page,
  }) => {
    await page.goto('/auth');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);

    await expect(page).not.toHaveURL(/\/auth/, { timeout: 10_000 });
    await page.getByTestId('tab-Profile').click();
    await expect(page.getByRole('heading', { name: 'nightowl' })).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('tab-Tonight').click();
    if (!(await openFirstVenue(page))) {
      test.skip(true, 'No venue cards available without seeded backend data');
      return;
    }

    const createBtn = page.getByRole('button', { name: /I’m here · Pulse/i }).first();
    await expect(createBtn).toBeVisible({ timeout: 10_000 });
    await createBtn.click();
    await expect(page.getByRole('button', { name: /^Post$/i })).toBeVisible({ timeout: 5_000 });
  });
});
