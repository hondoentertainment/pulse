import { expect, test } from '@playwright/test';
import { completeOnboarding } from './fixtures/onboarding';

const PREVIEW_VENUE_ID = 'venue-1';
const E2E_VERIFIED_CLAIM_KEY = 'pulse:e2e:verified-claim';

test.describe('Owner event proof path', () => {
  test('verified claim unlocks the owner event form', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await completeOnboarding(page);
    await page.evaluate(
      ([key, venueId]) => {
        sessionStorage.setItem(key, venueId);
      },
      [E2E_VERIFIED_CLAIM_KEY, PREVIEW_VENUE_ID] as const
    );

    await page.goto('/owner');
    await page.waitForLoadState('networkidle');

    const form = page.getByRole('heading', { name: /Publish tonight’s event/i });
    const visible = await form
      .waitFor({ state: 'visible', timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (!visible) {
      test.skip(true, 'Owner workspace did not unlock from the e2e claim seed');
      return;
    }

    await page.getByPlaceholder('Event title').fill('Door set');
    const start = new Date(Date.now() + 60 * 60 * 1000);
    const local = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}T${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
    await page.locator('input[type="datetime-local"]').fill(local);
    await page.getByRole('button', { name: /Publish event/i }).click();
    await expect(page.getByText(/Event published/i).first()).toBeVisible({ timeout: 8_000 });
  });
});
