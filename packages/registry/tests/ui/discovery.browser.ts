import { expect, test } from '@playwright/test'
import { PANTRY_FEATURES } from '../../src/features'

test('one left-aligned registry search and a compact header on the homepage', async ({ page }) => {
  await page.goto('/')
  const header = page.locator('header')
  await expect(page.locator('input[name="q"]')).toHaveCount(1)
  for (const path of ['/features', '/about', '/settings']) {
    await expect(header.locator(`a[href="${path}"]`)).toHaveCount(0)
    await expect(page.locator(`footer a[href="${path}"]`)).toBeVisible()
  }
  for (const width of [1280, 960, 768, 320]) {
    await page.setViewportSize({ width, height: 760 })
    const logo = await header.getByRole('link', { name: 'Pantry home' }).boundingBox()
    const search = await header.getByRole('combobox').boundingBox()
    const gap = search!.x - logo!.x - logo!.width
    expect(gap).toBeGreaterThan(0)
    expect(Math.round(gap)).toBeLessThanOrEqual(24)
    expect(search!.width).toBeGreaterThan(180)
  }
  await page.getByText('Services', { exact: true }).first().click()
  await expect(page.locator('.terminal-panel-services')).toBeVisible()
  await expect(page.locator('.terminal-panel-system')).toBeHidden()
})

test('mobile blog navigation and return to search', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/pricing')
  const toggle = page.getByRole('button', { name: 'Toggle navigation' })
  await toggle.click()
  await page.locator('header').getByRole('link', { name: 'Blog' }).click()
  await expect(page.getByRole('heading', { name: 'Pantry Blog' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Our first post is coming soon')
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://pantry.dev/blog')
  await expect(page.locator('footer a[href="/blog"]')).toHaveAttribute('aria-current', 'page')
  await toggle.click()
  await page.keyboard.press('/')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const input = page.getByRole('combobox')
  await expect(input).toBeFocused()
  await input.fill('curl')
  await expect(page.locator('#header-result-0')).toContainText('curl.se')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/package\/curl\.se$/)
})

test('feature directory links to the entire catalog', async ({ page }) => {
  await page.goto('/features')
  await page.setViewportSize({ width: 320, height: 740 })
  const links = page.locator('.feature-list a')
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href'))))
    .toEqual(PANTRY_FEATURES.map(feature => `/features/${feature.slug}`))
  await page.locator('a[href="#cat-security"]').click()
  await expect(page.locator('#cat-security h2')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

for (const feature of PANTRY_FEATURES) {
  test(`feature page: ${feature.slug}`, async ({ page }) => {
    const response = await page.goto(`/features/${feature.slug}`)
    expect(response?.status()).toBe(200)
    await expect(page.locator('h1')).toHaveText(feature.headline)
    await expect(page.locator('.feature-hero .primary-link')).toHaveAttribute('href', feature.ctaHref)
    await expect(page.locator('.feature-hero .text-link')).toHaveAttribute('href', feature.docsHref === feature.ctaHref ? '#commands' : feature.docsHref)
    await expect(page.locator('.terminal-lines > div')).toHaveText(feature.terminalLines.map(line => line.text))
    await expect(page.locator('#commands code')).toHaveText(feature.commands.map(item => item.command))
    const copies = await page.locator('main [data-copy]').evaluateAll(items => items.map(item => item.getAttribute('data-copy')))
    expect(copies).toEqual([feature.heroCommand, ...feature.commands.map(item => item.command)])
    await expect(page.locator('.feature-body a[href^="/features/"]')).toHaveCount(feature.relatedSlugs.length)
    for (const width of [1280, 841, 320]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      // Check actual line boxes against the copy control, including wrapped commands.
      const clipped = await page.locator('main code').evaluateAll(items => items.filter(code => {
        const row = code.closest('.command-line, li')!
        const button = row.querySelector('button')!.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(code)
        return Array.from(range.getClientRects()).some(line => line.right > button.left)
      }).map(code => code.textContent))
      expect(clipped).toEqual([])
    }
  })
}

test('desktop app feature leads to install commands while the API stays JSON', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/features/desktop-apps')
  await page.locator('.primary-link').click()
  await expect(page).toHaveURL(/\/apps$/)
  const { apps } = await (await request.get('/desktop-apps')).json()
  await expect(page.locator('main [data-copy]')).toHaveCount(apps.length)
  await expect(page.locator('main [data-copy="pantry install ghostty.org"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
