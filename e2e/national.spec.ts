import { expect, test, type Page } from '@playwright/test'

async function selectCity(page: Page, query: string, optionName: string) {
  await page.getByTestId('coast-city-switcher').click()
  await page.getByRole('searchbox', { name: /Search cities/i }).fill(query)
  await page.getByRole('option', { name: optionName }).click()
}

test('guest compares venues and opens a shared plan in another city', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await selectCity(page, 'El Paso', 'El Paso, TX')
  await expect(page.getByText(/\d+ listings · El Paso/)).toBeVisible()
  await expect(page.getByText('No live signal').first()).toBeVisible()
  const compare = (name: string) => page.getByRole('article')
    .filter({ has: page.getByRole('button', { name: 'Open ' + name, exact: true }) })
    .getByRole('button', { name: 'Compare', exact: true })
  await page.getByRole('searchbox', { name: /Search venues and events/i }).fill('Abraham Chavez')
  await compare('Abraham Chavez Theatre').click()
  await expect(page.getByRole('heading', { name: 'My night · 1/4', exact: true })).toBeVisible()
  await page.getByRole('searchbox', { name: /Search venues and events/i }).fill('Don Haskins')
  await compare('Don Haskins Center').click()
  await expect(page.getByText('My night · 2/4')).toBeVisible()
  const link = page.url()
  await selectCity(page, 'Seattle', 'Seattle, WA')
  await page.goto(link)
  await expect(page.getByText('My night · 2/4')).toBeVisible()
  await expect(page.getByTestId('coast-city-switcher')).toHaveAttribute('data-city-key', 'el-paso')
  await page.getByTestId('tab-Pulse').click()
  await expect(page.getByText('Post here').first()).toBeVisible()
})

test('bakersfield hides chain restaurants and museums', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await selectCity(page, 'Bakersfield', 'Bakersfield, CA')
  await expect(page.getByText(/\d+ listings · Bakersfield/)).toBeVisible()
  await expect(page.getByRole('button', { name: "Open Applebee's" })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open Kern County Museum' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open Dionysus Brewing' }).first()).toBeVisible()
})

test('virginia beach hides dance schools on Tonight', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await selectCity(page, 'Virginia Beach', 'Virginia Beach, VA')
  await expect(page.getByText(/\d+ listings · Virginia Beach/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open Arthur Murray Dance Center' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: "Open Studio Rio's Twisted Fitness" })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open The Dance Center' })).toHaveCount(0)
  await page.getByRole('searchbox', { name: /Search venues and events/i }).fill('Peabody')
  await expect(page.getByRole('button', { name: "Open Peabody's" })).toBeVisible()
})

test('discover and challenges stay honest', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await page.goto('/discover')
  await expect(page.getByText('Track your own progress')).toBeVisible()
  await expect(page.getByText('Not in this release')).toBeVisible()
  await page.getByRole('button', { name: /Challenges:/ }).click()
  await expect(page.getByRole('heading', { name: 'Challenges' })).toBeVisible()
  await expect(page.getByText('Progress comes from your own pulses and follows.')).toBeVisible()
})

test('posting venue picker ignores undisplayed browsing filters', async ({ page }) => {
  await page.goto('/trending')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await selectCity(page, 'El Paso', 'El Paso, TX')
  await page.getByRole('button', { name: 'Saved', exact: true }).click()
  await expect(page.getByText('No matches for these filters.')).toBeVisible()
  await page.getByTestId('tab-Pulse').click()
  await expect(page.getByRole('button', { name: 'Post here' }).first()).toBeVisible()
})

test('plans a walkable night from open places when nobody has reported', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-12-12T05:15:00Z')) // Friday 9:15 PM in Seattle
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore as a guest' }).click()
  await expect(page.getByRole('article').first().getByText(/^Open until/)).toBeVisible()
  await page.getByRole('button', { name: 'Plan my night' }).click()
  await expect(page.getByRole('heading', { name: 'My night · 3/4' })).toBeVisible()
  const plan = page.locator('#night-plan')
  await expect(plan.getByText(/^Open until/)).toHaveCount(3)
  await expect(plan.getByText(/^About \d+ min walk$/)).toHaveCount(2)
  await expect(plan.getByRole('link', { name: 'Walking route' })).toHaveAttribute('href', /travelmode=walking/)
})
