/// <reference lib="dom" />
import { expect, firefox, type Browser, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

/**
 * Makes the pictures in docs/images. The shop has to be new and to have the demo data, with real test keys of Stripe for the payment form:
 *
 *   docker compose --profile mailbox down --volumes
 *   docker compose --profile mailbox up -d --build --wait
 *   docker compose exec shop node backend/dist/cli.js seed
 *   node scripts/screenshots.ts
 */
const SHOP = 'http://localhost:8080'
const FOLDER = join(import.meta.dirname, '../docs/images')
const PASSWORD = 'webshop-demo'

type Theme = 'light' | 'dark'

async function open(browser: Browser, width: number, height: number, theme: Theme = 'light'): Promise<Page> {
  const context = await browser.newContext({
    baseURL: SHOP, viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme, locale: 'en-US', timezoneId: 'Europe/Budapest', reducedMotion: 'reduce',
  })
  return context.newPage()
}

async function picture(page: Page): Promise<Buffer> {
  // Not until the network is quiet, because the form of Stripe never is.
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(1_000)
  // The bar of tools that Stripe shows with test keys. Customers never see it.
  await page.locator('iframe[title="Stripe developer tools frame"]').evaluateAll((frames) => { for (const frame of frames) frame.remove() })
  // The test cards, which the shop itself shows only with test keys.
  await page.getByRole('note', { name: 'Test cards' }).evaluateAll((notes) => { for (const note of notes) note.remove() })
  return page.screenshot()
}

async function save(name: string, image: Buffer): Promise<void> {
  await sharp(image).webp({ quality: 82 }).toFile(join(FOLDER, `${name}.webp`))
  console.log(name)
}

async function signIn(page: Page, email: string, next: string): Promise<void> {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname === next)
}

async function addToCart(page: Page, product: string): Promise<void> {
  await page.goto('/')
  await page.getByRole('link', { name: product }).first().click()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart.*\d/ }).waitFor()
}

/** From the catalog to the paid order. */
async function shopping(browser: Browser): Promise<void> {
  const page = await open(browser, 1280, 860)
  await page.goto('/')
  await save('catalog', await picture(page))
  await addToCart(page, 'Glazed Mug')
  await addToCart(page, 'Spring-Arm Lamp')
  await save('product', await picture(page))
  await signIn(page, 'anna@example.com', '/checkout')
  await page.getByLabel('Full name').fill('Anna Kiss')
  await page.getByLabel('Street and number').fill('Fő utca 1.')
  await page.getByLabel('Postal code').fill('1011')
  await page.getByLabel('City').fill('Budapest')
  const country = page.getByRole('combobox', { name: 'Country' })
  if (!(await country.textContent())?.includes('Hungary')) {
    await country.click()
    await page.getByRole('option', { name: 'Hungary' }).click()
  }
  await page.getByRole('heading', { level: 1 }).click()
  await save('checkout', await picture(page))

  await page.getByRole('button', { name: 'Continue to payment' }).click()
  const form = page.frameLocator('iframe[title="Secure payment input frame"]').first()
  await form.locator('[name=number]').fill('4242424242424242')
  await form.locator('[name=expiry]').fill('12 / 34')
  await form.locator('[name=cvc]').fill('123')
  await save('payment', await picture(page))
  await page.getByRole('button', { name: /^Pay / }).click()
  await page.getByText('We received your payment').waitFor()
  await save('order', await picture(page))
}

/** Three pages on a phone next to each other, in the dark. */
async function phone(browser: Browser): Promise<void> {
  const page = await open(browser, 360, 740, 'dark')
  const shots: Buffer[] = []
  await page.goto('/')
  shots.push(await picture(page))
  await page.getByRole('link', { name: 'Leather Strap Watch' }).first().click()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart.*\d/ }).waitFor()
  shots.push(await picture(page))
  await page.goto('/cart')
  shots.push(await picture(page))
  const [width, height, gap] = [720, 1480, 48]
  await save('phone', await sharp({ create: { width: 3 * width + 2 * gap, height, channels: 4, background: '#0000' } })
    .composite(shots.map((input, index) => ({ input, left: index * (width + gap), top: 0 }))).png().toBuffer())
}

async function admin(browser: Browser): Promise<void> {
  const page = await open(browser, 1280, 860)
  await signIn(page, 'admin@example.com', '/admin')
  await page.getByText('Revenue, last 30 days').waitFor()
  await save('admin-overview', await picture(page))
  await page.goto('/admin/orders')
  await save('admin-orders', await picture(page))
  // The order that was just paid is the first one.
  await page.getByRole('main').getByRole('link', { name: /\d{6}/ }).first().click()
  await page.getByRole('button', { name: 'Refund' }).click()
  await page.getByRole('dialog').getByRole('textbox').first().fill('24.00')
  await page.getByRole('dialog').getByRole('textbox').nth(1).fill('The mug arrived broken')
  await save('admin-refund', await picture(page))
  await page.goto('/admin/products')
  await page.getByRole('link', { name: 'Glazed Mug' }).first().click()
  await page.getByRole('heading', { level: 1 }).waitFor()
  await save('admin-product', await picture(page))
  await page.goto('/admin/pages/returns')
  await page.getByRole('heading', { level: 1 }).waitFor()
  await save('admin-page', await picture(page))
}

/** What the customer sees and what the admin sees, for the order that was just paid. */
async function withdrawal(browser: Browser): Promise<void> {
  const [customer, admin] = [await open(browser, 1280, 860), await open(browser, 1280, 860)]
  await signIn(customer, 'anna@example.com', '/orders')
  await customer.getByRole('main').getByRole('link', { name: /\d{6}/ }).first().click()
  await customer.waitForURL(/orders\/\w+$/)
  // Not the one at the bottom of every page, which does not know the order.
  await customer.getByRole('main').getByRole('link', { name: 'Withdraw from contract here' }).click()
  await customer.getByRole('checkbox').first().uncheck()
  await save('withdraw', await picture(customer))
  await customer.getByRole('button', { name: 'Confirm withdrawal' }).click()
  await customer.getByText('You withdrew from a part of this order').waitFor()

  await signIn(admin, 'admin@example.com', '/admin/orders')
  await admin.getByRole('main').getByRole('link', { name: /\d{6}/ }).first().click()
  await admin.getByText('The customer withdrew from a part of this order').waitFor()
  await save('admin-withdrawal', await picture(admin))
}

await mkdir(FOLDER, { recursive: true })
// Chromium cuts the form of Stripe in half when a picture has twice the resolution.
const browser = await firefox.launch()
await shopping(browser)
await Promise.all([phone(browser), admin(browser)])
// Last, because the order looks different after it.
await withdrawal(browser)
await browser.close()
