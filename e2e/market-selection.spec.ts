import { expect, test, type Page } from '@playwright/test'
import { completeOnboarding } from './fixtures/onboarding'

async function selectCity(page: Page, query: string, optionName: string) {
  await page.getByTestId('coast-city-switcher').click()
  await page.getByRole('searchbox', { name: /Search cities/i }).fill(query)
  await page.getByRole('listbox', { name: 'Supported cities' }).getByRole('option', { name: optionName }).click()
}

test('selects one U.S. city and preserves it across refresh and tabs', async ({ page }) => {
  await page.goto('/')
  await completeOnboarding(page)
  const city = page.getByTestId('coast-city-switcher')
  await expect(city).toHaveAttribute('data-city-key', 'seattle')
  await city.click()
  const citiesList = page.getByRole('listbox', { name: 'Supported cities' })
  await expect(citiesList.getByRole('option')).toHaveCount(50)
  await page.getByRole('searchbox', { name: /Search cities/i }).fill('Portland')
  await citiesList.getByRole('option', { name: 'Portland, OR' }).click()
  await expect(city).toHaveAttribute('data-city-key', 'portland')
  await page.reload()
  await expect(city).toHaveAttribute('data-city-key', 'portland')
  await page.getByTestId('tab-Map').click()
  await expect(page.getByRole('region', { name: 'Street map' })).toBeVisible()
  await expect(city).toHaveAttribute('data-city-key', 'portland')
  await selectCity(page, 'Aurora', 'Aurora, CO')
  await page.getByRole('searchbox', { name: /Search venues and events/i }).fill('Aurora Fox')
  await expect(page.getByRole('button', { name: /Open Aurora Fox/ })).toBeVisible()
  await page.getByTestId('tab-Tonight').click()
  await expect(city).toHaveAttribute('data-city-key', 'aurora')
  await selectCity(page, 'Seattle', 'Seattle, WA')
  await expect(city).toHaveAttribute('data-city-key', 'seattle')
})

for (const width of [390, 1440]) {
  test(`market control and navigation fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await completeOnboarding(page)
    await expect(page.getByLabel('Explore city')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Plan my night' }).first()).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/market-${width}.png`, fullPage: true })
  })
}
