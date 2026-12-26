import AxeBuilder from '@axe-core/playwright'
import type { Locator, Page } from '@playwright/test'
import { api } from '@webshop/shared'
import { ADDRESS, call, placeOrder, placePaidOrder, unique } from './support/shop.ts'
import { CARDS } from './support/stripe.ts'
import { expect, fillCart, signUp, signUpAdmin, test } from './support/test.ts'

/** A page, with something that is there only when all of it has arrived, and what has to be opened first. */
interface View { path: string; ready: (page: Page) => Locator; open?: (page: Page) => Promise<void> }
const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name })
const click = (name: string) => (page: Page) => page.getByRole('button', { name }).click()

/** The rules of WCAG 2.2 AA that a program can check, and no sideways scrolling on a small phone. */
async function check(page: Page, views: View[]): Promise<void> {
  const size = page.viewportSize() ?? { width: 1280, height: 720 }
  for (const { path, ready, open } of views) {
    await test.step(path, async () => {
      await page.setViewportSize(size)
      await page.goto(path)
      await expect(ready(page).first()).toBeVisible()
      await open?.(page)
      if (open) await expect(page.getByRole('dialog')).toBeVisible()
      for (const width of new Set([size.width, 360])) {
        await page.setViewportSize({ width, height: size.height })
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
        expect.soft(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html, failureSummary }) => `${html} ${failureSummary}`).join('\n')}`), `${path} at ${width} pixels`).toEqual([])
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect.soft(overflow, `${path} scrolls sideways at 360 pixels`).toBe(0)
    })
  }
}

const LONG = 'Averyveryverylongnamewithoutanyspacesinit'

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme} pages work for everyone`, () => {
    test.use({ colorScheme })
    // One of these looks at many pages.
    test.slow()

    test('of visitors', async ({ page, shop }) => {
      const product = await shop.product({ name: `${LONG} ${unique()}`, description: `${LONG}\n- One\n- Two` })
      const soldOut = await shop.product({ stock: 0 })
      await fillCart(page, [{ productId: product.id, quantity: 20 }, { productId: soldOut.id, quantity: 1 }, { productId: '0'.repeat(24), quantity: 1 }])
      await check(page, [
        { path: '/cart', ready: (on) => on.getByText('no longer sold') },
        { path: '/', ready: (on) => on.getByRole('article') },
        { path: `/?search=${unique()}`, ready: heading('Nothing found') },
        { path: `/products/${product.slug}`, ready: (on) => on.getByText('No reviews yet.') },
        { path: `/products/${soldOut.slug}`, ready: (on) => on.getByText('Sold out') },
        { path: '/login', ready: heading('Sign in') },
        { path: '/register', ready: heading('Create an account') },
        { path: '/forgot-password', ready: heading('Forgot your password?') },
        { path: '/reset-password', ready: heading('Set a new password') },
        { path: '/reset-password#token', ready: (on) => on.getByLabel('New password', { exact: true }) },
        { path: '/nothing', ready: heading('There is nothing here') },
      ])
    })

    test('of customers', async ({ page, shop }) => {
      await signUp(page, LONG)
      const product = await shop.product({ name: `${LONG} ${unique()}` })
      const items = [{ productId: product.id, quantity: 1 }]
      await check(page, [{ path: '/orders', ready: heading('No orders yet') }])
      const paid = await placePaidOrder(page.request, items)
      await call(page.request, api.catalog.saveReview, { params: { id: product.id }, body: { rating: 4, comment: LONG } })
      const unpaid = await placeOrder(page.request, items)
      await fillCart(page, items)
      await check(page, [
        { path: '/checkout', ready: (on) => on.getByLabel('Full name') },
        { path: `/orders/${unpaid.id}`, ready: (on) => on.getByLabel('Card number') },
        { path: `/orders/${unpaid.id}`, ready: (on) => on.getByLabel('Card number'), open: click('Cancel the order') },
        { path: `/orders/${paid.id}`, ready: (on) => on.getByText('Thank you. We received your payment.') },
        { path: '/orders', ready: (on) => on.getByRole('link', { name: paid.number }) },
        { path: `/products/${product.slug}`, ready: heading('Your review') },
        { path: '/account', ready: heading('Password') },
        { path: '/account', ready: heading('Password'), open: click('Delete account') },
      ])
    })

    test('of admins', async ({ page, shop }) => {
      await signUpAdmin(page, shop)
      const product = await shop.product({ name: `${LONG} ${unique()}`, stock: 1 })
      const order = await placePaidOrder(page.request, [{ productId: product.id, quantity: 1 }])
      await check(page, [
        { path: '/admin', ready: heading('Overview') },
        { path: '/admin/orders', ready: (on) => on.getByRole('link', { name: order.number }) },
        { path: `/admin/orders/${order.id}`, ready: heading('History') },
        { path: `/admin/orders/${order.id}`, ready: heading('History'), open: click('Mark as shipped') },
        { path: `/admin/orders/${order.id}`, ready: heading('History'), open: click('Refund') },
        { path: '/admin/products', ready: (on) => on.getByRole('link', { name: product.name }) },
        { path: '/admin/products/new', ready: heading('Add product') },
        { path: `/admin/products/${product.id}`, ready: (on) => on.getByRole('textbox', { name: 'Name' }) },
        { path: '/admin/users', ready: heading('Users') },
      ])
    })
  })
}

test('the shop fits on a phone, with nothing to scroll sideways', { tag: '@everywhere' }, async ({ page, shop }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const product = await shop.product({ name: `${LONG} ${unique()}` })
  await signUp(page, LONG)
  const items = [{ productId: product.id, quantity: 1 }]
  const order = await placeOrder(page.request, items)
  await fillCart(page, items)
  for (const [path, last] of [
    ['/', page.getByRole('article').first()], [`/products/${product.slug}`, page.getByText('No reviews yet.')], ['/cart', page.getByRole('link', { name: 'Checkout' })],
    ['/checkout', page.getByRole('button', { name: 'Continue to payment' })], [`/orders/${order.id}`, page.getByLabel('Card number')], ['/account', page.getByRole('button', { name: 'Delete account' })],
  ] as const) {
    await page.goto(path)
    await expect(last).toBeVisible()
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360)
  }
  const show = await page.getByRole('button', { name: 'Show Current password' }).boundingBox()
  expect(show?.height, 'a finger has to hit it').toBeGreaterThanOrEqual(40)
})

test('somebody without a mouse can buy', async ({ page, shop }) => {
  const product = await shop.product()
  await signUp(page)
  const { keyboard } = page
  /** Goes on with the Tab key, like a person, until the focus is there. */
  const tabTo = async (target: Locator) => {
    await expect(target).toBeVisible()
    for (let i = 0; i < 60; i++) {
      await keyboard.press('Tab')
      if (await target.evaluate((element) => element === document.activeElement)) return
    }
    throw new Error(`The Tab key does not reach ${String(target)}`)
  }

  await page.goto(`/products/${product.slug}`)
  await tabTo(page.getByRole('button', { name: 'Add to cart' }))
  await keyboard.press('Enter')
  await tabTo(page.getByRole('link', { name: 'Go to cart' }))
  await keyboard.press('Enter')
  await tabTo(page.getByRole('link', { name: 'Checkout' }))
  await keyboard.press('Enter')

  // Sent empty, the form leads to the first thing that is missing.
  await tabTo(page.getByRole('button', { name: 'Continue to payment' }))
  await keyboard.press('Enter')
  await expect(page.getByLabel('Street and number')).toBeFocused()
  await keyboard.type(ADDRESS.line1)
  await tabTo(page.getByLabel('Postal code'))
  await keyboard.type(ADDRESS.postalCode)
  await tabTo(page.getByLabel('City'))
  await keyboard.type(ADDRESS.city)
  await tabTo(page.getByRole('combobox', { name: 'Country' }))
  await keyboard.press('Enter')
  await keyboard.type('hun')
  await keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Country' })).toHaveText('Hungary')
  await tabTo(page.getByRole('button', { name: 'Continue to payment' }))
  await keyboard.press('Enter')

  await tabTo(page.getByLabel('Card number'))
  await keyboard.type(CARDS.good)
  await keyboard.press('Enter')
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  // The form is gone, and the focus is not lost with it.
  await expect(page.getByRole('main')).toBeFocused()
})

test('a link that looks like a button reacts to the mouse like one', async ({ page }) => {
  await page.goto('/cart')
  const link = page.getByRole('main').getByRole('link', { name: 'Browse products' })
  await expect(link).toHaveCSS('opacity', '1')
  await link.hover()
  await expect(link).toHaveCSS('opacity', '0.9')
})

test('a page that breaks is still one page with one heading', async ({ page }) => {
  const check = async () => {
    await expect(page.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeVisible()
    await expect(page.getByRole('main')).toHaveCount(1)
  }
  await page.route('**/assets/CartPage*.js', (route) => route.abort())
  await page.goto('/')
  await page.getByRole('link', { name: 'Cart', exact: true }).click()
  await check()
  await expect(page.getByRole('banner')).toBeVisible()

  await page.route('**/api/config', (route) => route.fulfill({ status: 500, json: { code: 'generic.unhandled', message: 'Something went wrong.' } }))
  await page.goto('/')
  await check()
  await expect(page.getByRole('banner')).toHaveCount(0)
})
