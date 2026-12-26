import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import type { Locator, Page } from '@playwright/test'
import { api, type AdminPaymentDTO, type ImageDTO } from '@webshop/shared'
import { PICTURE } from './support/app.ts'
import { ADDRESS, call, PASSWORD, payOrder, placeOrder, placePaidOrder, unique } from './support/shop.ts'
import { CARDS, reportDispute, setRefunds } from './support/stripe.ts'
import { askForLink, changeSettings, changeWebhook, expect, fillCart, finishAccount, holdBack, linkTo, menu, signUp, signUpAdmin, test } from './support/test.ts'

/** A page, with something that is there only when all of it has arrived, and what has to be opened first. */
interface View { path: string; ready: (page: Page) => Locator; open?: (page: Page) => Promise<void> }
const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name })
const click = (name: string) => (page: Page) => page.getByRole('button', { name }).click()

/** The rules of WCAG 2.2 AA that a program can check, and no sideways scrolling on a small phone, for the page as it is now. */
async function checkNow(page: Page, what: string): Promise<void> {
  const size = page.viewportSize() ?? { width: 1280, height: 720 }
  for (const width of new Set([size.width, 360])) {
    await page.setViewportSize({ width, height: size.height })
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
    expect.soft(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html, failureSummary }) => `${html} ${failureSummary}`).join('\n')}`), `${what} at ${width} pixels`).toEqual([])
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect.soft(overflow, `${what} scrolls sideways at 360 pixels`).toBe(0)
  await page.setViewportSize(size)
}

/** Opens every page and checks it. */
async function check(page: Page, views: View[]): Promise<void> {
  for (const { path, ready, open } of views) {
    await test.step(path, async () => {
      await page.goto(path)
      await expect(ready(page).first()).toBeVisible()
      await open?.(page)
      if (open) await expect(page.getByRole('dialog')).toBeVisible()
      await checkNow(page, path)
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
      const { email, token } = await askForLink(page, `${unique()}.${LONG.toLowerCase()}@example.com`)
      await fillCart(page, [{ productId: product.id, quantity: 20 }, { productId: soldOut.id, quantity: 1 }, { productId: '0'.repeat(24), quantity: 1 }])
      await check(page, [
        { path: '/cart', ready: (on) => on.getByText('no longer sold') },
        { path: '/', ready: (on) => on.getByRole('article') },
        { path: `/?search=${unique()}`, ready: heading('Nothing found') },
        { path: `/products/${product.slug}`, ready: (on) => on.getByText('No reviews yet.') },
        { path: `/products/${soldOut.slug}`, ready: (on) => on.getByText('Sold out') },
        { path: '/payment-and-shipping', ready: heading('Payment and shipping') },
        { path: '/terms', ready: heading('Your order') },
        { path: '/terms?version=1', ready: (on) => on.getByText('This is version 1') },
        { path: '/returns', ready: heading('Returns by post') },
        { path: '/withdraw', ready: (on) => on.getByLabel('Order number') },
        { path: '/login', ready: heading('Sign in') },
        { path: '/register', ready: heading('Create an account') },
        { path: '/register/confirm', ready: (on) => on.getByText('Open the link from the email again.') },
        { path: `/register/confirm#${token}`, ready: (on) => on.getByLabel('Password', { exact: true }) },
        { path: '/register/confirm#dead', ready: (on) => on.getByText('This link does not work any more.') },
        { path: '/confirm-email', ready: (on) => on.getByText('Open the link from the email again.') },
        { path: '/confirm-email#dead', ready: (on) => on.getByText('This link does not work any more.') },
        { path: '/forgot-password', ready: heading('Forgot your password?') },
        { path: '/reset-password', ready: heading('Set a new password') },
        { path: '/reset-password#token', ready: (on) => on.getByLabel('New password', { exact: true }) },
        { path: '/nothing', ready: heading('There is nothing here') },
      ])
      await page.goto('/register')
      await page.getByRole('textbox', { name: 'Email' }).fill(email)
      await page.getByRole('button', { name: 'Send link' }).click()
      await expect(page.getByRole('status').filter({ hasText: email })).toBeVisible()
      await checkNow(page, 'registering, after the link was sent')
      await page.goto('/withdraw')
      await page.getByRole('textbox', { name: 'Name' }).fill(LONG)
      await page.getByRole('textbox', { name: 'Order number' }).fill('1'.repeat(12))
      await page.getByRole('textbox', { name: 'Email' }).fill(email)
      await page.getByRole('button', { name: 'Confirm withdrawal' }).click()
      await expect(page.getByRole('heading', { name: 'Look for our email' })).toBeVisible()
      await checkNow(page, 'withdrawing, after the form was sent')
    })

    test('after a link from an email', async ({ page }) => {
      const longAddress = () => `${unique()}.${LONG.toLowerCase()}@example.com`
      const main = page.getByRole('main')
      const password = page.getByLabel('Your password')
      const askToChange = async (address: string) => {
        await page.goto('/account')
        await page.getByRole('textbox', { name: 'Email' }).fill(address)
        await password.fill(PASSWORD)
        await page.getByRole('button', { name: 'Save' }).click()
        await expect(page.getByText(`We sent a link to ${address}.`)).toBeVisible()
      }
      const confirm = async (address: string) => {
        await page.goto((await linkTo(address)).href)
        await password.fill(PASSWORD)
        await page.getByRole('button', { name: 'Confirm' }).click()
        await expect(page.getByRole('heading', { name: 'Your email address was changed' })).toBeVisible()
      }

      const { href } = await askForLink(page, longAddress())
      await signUp(page)
      await page.goto(href)
      await expect(main.getByText('Creating this account signs you out')).toBeVisible()
      await checkNow(page, 'a new account while somebody is signed in')
      await finishAccount(page)
      await expect(page.getByRole('heading', { name: 'Your account is ready' })).toBeVisible()
      await checkNow(page, 'the account is ready')

      const [second, third] = [longAddress(), longAddress()]
      await askToChange(second)
      await checkNow(page, 'the profile, after a link was sent')
      await confirm(second)
      await expect(main.getByRole('link', { name: 'Go to your account' })).toBeVisible()
      await checkNow(page, 'the address was changed')
      await askToChange(third)
      await signUp(page)
      await confirm(third)
      await expect(main.getByRole('button', { name: 'Sign out and sign in again' })).toBeVisible()
      await checkNow(page, 'the address was changed where somebody else is signed in')
    })

    test('of customers', async ({ page, shop }) => {
      const email = await signUp(page, LONG)
      const newEmail = `${LONG.toLowerCase()}.${email}`
      await call(page.request, api.account.updateProfile, { body: { name: LONG, email: newEmail, password: PASSWORD } })
      const { token } = await linkTo(newEmail)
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
        { path: `/confirm-email#${token}`, ready: (on) => on.getByLabel('Your password') },
        { path: '/account', ready: heading('Password'), open: click('Delete account') },
      ])
    })

    test('of customers, with an order in every state', async ({ page, openOther, shop }) => {
      const admin = await openOther()
      await signUpAdmin(admin, shop)
      const email = await signUp(page)
      const items = [{ productId: (await shop.product()).id, quantity: 1 }]
      const refund = (id: string, amount: number) =>
        call(admin.request, api.admin.refundOrder, { params: { id }, body: { refundId: crypto.randomUUID(), amount, reason: 'Broken', restock: true } })
      const ship = (id: string) => call(admin.request, api.admin.shipOrder, { params: { id }, body: { carrier: LONG, trackingNumber: LONG } })

      const canceled = await placeOrder(page.request, items)
      await call(page.request, api.orders.cancel, { params: { id: canceled.id } })
      const stopped = await placePaidOrder(page.request, items)
      await refund(stopped.id, 1_000)
      const shipped = await placePaidOrder(page.request, items)
      await ship(shipped.id)
      const delivered = await placePaidOrder(page.request, items)
      await ship(delivered.id)
      await call(admin.request, api.admin.deliverOrder, { params: { id: delivered.id } })
      const refunded = await placePaidOrder(page.request, items)
      await ship(refunded.id)
      await call(admin.request, api.admin.deliverOrder, { params: { id: refunded.id } })
      await refund(refunded.id, refunded.totals.total)
      const reversed = await placePaidOrder(page.request, items)
      await reportDispute(`dp_${unique()}`, (await shop.orderOf(email)).paymentIntentId ?? '', 'lost')
      const processing = await placeOrder(page.request, items)
      await payOrder(page.request, processing.id, 'processing')

      const steps = (name: string) => (on: Page) => on.getByRole('region', { name: 'Progress' }).getByRole('listitem').filter({ hasText: name })
      await check(page, [
        { path: `/orders/${canceled.id}`, ready: steps('Canceled by you') },
        { path: `/orders/${stopped.id}`, ready: steps('Not shipped') },
        { path: `/orders/${shipped.id}`, ready: steps('Shipped') },
        { path: `/orders/${delivered.id}`, ready: steps('Delivered') },
        { path: `/orders/${refunded.id}`, ready: steps('Refunded') },
        { path: `/orders/${reversed.id}`, ready: (on) => on.getByText('Your bank took the payment back.') },
        { path: `/orders/${processing.id}`, ready: (on) => on.getByText('Your bank is working on the payment.') },
        { path: '/orders', ready: (on) => on.getByRole('link', { name: refunded.number }) },
      ])
      await check(admin, [
        { path: '/admin/orders', ready: (on) => on.getByRole('link', { name: refunded.number }) },
        { path: `/admin/orders/${refunded.id}`, ready: (on) => on.getByText('Stripe fee') },
        { path: `/admin/orders/${reversed.id}`, ready: (on) => on.getByText('The bank took this payment back') },
      ])
    })

    test('with a withdrawal, for the customer and the admin', async ({ page, openOther, shop }) => {
      await signUp(page, LONG)
      const items = []
      for (let i = 0; i < 2; i++) items.push({ productId: (await shop.product({ name: `${LONG} ${unique()}` })).id, quantity: 1 })
      const order = await placePaidOrder(page.request, items)
      const state = (id: string, productIds: string[] | null) => call(page.request, api.orders.withdraw, { params: { id }, body: { productIds } })
      await check(page, [{ path: `/withdraw?order=${order.id}`, ready: (on) => on.getByRole('checkbox') }])
      await page.getByRole('checkbox').first().uncheck()
      await page.getByRole('checkbox').last().uncheck()
      await page.getByRole('button', { name: 'Confirm withdrawal' }).click()
      await expect(page.getByText('Choose at least one item.')).toBeVisible()
      await checkNow(page, 'withdrawing from nothing')
      await state(order.id, items.slice(0, 1).map(({ productId }) => productId))
      await check(page, [
        { path: `/withdraw?order=${order.id}`, ready: (on) => on.getByText('Already withdrawn') },
        { path: `/orders/${order.id}`, ready: (on) => on.getByText('You withdrew from a part of this order') },
      ])

      const admin = await openOther()
      await signUpAdmin(admin, shop)
      const notice = (on: Page) => on.getByText('The customer withdrew from a part of this order')
      const late = await placePaidOrder(page.request, items)
      await state(late.id, null)
      await shop.ageWithdrawal(late.id, 15)
      await check(admin, [
        { path: `/admin/orders/${order.id}`, ready: notice },
        { path: `/admin/orders/${order.id}`, ready: notice, open: click('Refund') },
        { path: `/admin/orders/${order.id}`, ready: notice, open: click('Close the request') },
        { path: `/admin/orders/${late.id}`, ready: (on) => on.getByText('The day to pay back is over.') },
        { path: '/admin', ready: (on) => on.getByText('with a withdrawal') },
        { path: '/admin/orders?needsAttention=true', ready: (on) => on.getByText('Withdrawn') },
      ])
    })

    test('and show the focus on the dark header', async ({ page }) => {
      await signUp(page)
      await page.goto('/')
      for (const link of [page.getByRole('link', { name: 'Webshop' }), ...await menu(page).getByRole('link').all()]) {
        await link.focus()
        // Firefox and Chromium show the ring only for somebody who uses the keyboard.
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        await expect(link).toBeFocused()
        const contrast = await link.evaluate(async (element) => {
          // The ring fades in from the color of the text, and only its last color counts.
          await Promise.all(element.getAnimations().map((animation) => animation.finished))
          const header = element.closest('header')
          if (!header) throw new Error('The link is not in the header')
          const luminance = (color: string) => {
            const [red = 0, green = 0, blue = 0] = (color.match(/[\d.]+/g) ?? []).map((part) => Number(part) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue
          }
          const { outlineStyle, outlineColor } = getComputedStyle(element)
          const [dark = 0, light = 0] = [luminance(outlineColor), luminance(getComputedStyle(header).backgroundColor)].sort((a, b) => a - b)
          return outlineStyle === 'solid' ? (light + 0.05) / (dark + 0.05) : 0
        })
        expect(contrast, String(link)).toBeGreaterThanOrEqual(3)
      }
    })

    test('of admins', async ({ page, shop }) => {
      const email = await signUpAdmin(page, shop)
      const product = await shop.product({ name: `${LONG} ${unique()}`, stock: 1 })
      const order = await placePaidOrder(page.request, [{ productId: product.id, quantity: 1 }])
      const risky = await placePaidOrder(page.request, [{ productId: (await shop.product()).id, quantity: 1 }])
      await page.route(`**/api/admin/orders/${risky.id}/payment`, async (route) => {
        const payment = await (await route.fetch()).json() as AdminPaymentDTO
        const answer: AdminPaymentDTO = { ...payment, charge: payment.charge && { ...payment.charge, risk: 'highest' }, fee: null, left: null, notRead: { part: 'fee', reason: 'notAllowed' } }
        await route.fulfill({ json: answer })
      })
      /** One more order, and its payment. */
      const placeNext = async () => {
        const { id } = await placePaidOrder(page.request, [{ productId: (await shop.product()).id, quantity: 1 }])
        return { id, paymentId: (await shop.orderOf(email)).paymentIntentId ?? '' }
      }
      const [asked, disputed, owed] = [await placeNext(), await placeNext(), await placeNext()]
      await reportDispute(`dp_${unique()}`, asked.paymentId, 'warning_needs_response')
      for (const { id, paymentId } of [asked, disputed, owed]) {
        await setRefunds(paymentId, 'failed')
        await call(page.request, api.admin.refundOrder, { params: { id }, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Broken', restock: false } })
      }
      await reportDispute(`dp_${unique()}`, disputed.paymentId, 'needs_response')
      await check(page, [
        { path: '/admin', ready: heading('Overview') },
        { path: '/admin/orders', ready: (on) => on.getByRole('link', { name: order.number }) },
        { path: `/admin/orders/${order.id}`, ready: (on) => on.getByText('Stripe fee') },
        { path: `/admin/orders/${risky.id}`, ready: (on) => on.getByText('Stripe rates this payment a higher fraud risk.') },
        { path: `/admin/orders/${order.id}`, ready: heading('History'), open: click('Mark as shipped') },
        { path: `/admin/orders/${order.id}`, ready: heading('History'), open: click('Refund') },
        { path: `/admin/orders/${asked.id}`, ready: (on) => on.getByText("The customer's bank asks about this payment") },
        { path: `/admin/orders/${disputed.id}`, ready: (on) => on.getByText('The customer disputes this payment') },
        { path: `/admin/orders/${owed.id}`, ready: (on) => on.getByText('The customer is still owed €10.00') },
        { path: `/admin/orders/${asked.id}`, ready: heading('History'), open: click('Paid back another way') },
        { path: '/admin/products', ready: (on) => on.getByRole('link', { name: product.name }) },
        { path: '/admin/products/new', ready: heading('Add product') },
        { path: `/admin/products/${product.id}`, ready: (on) => on.getByRole('textbox', { name: 'Name' }) },
        { path: '/admin/users', ready: heading('Users') },
        { path: '/admin/pages', ready: (on) => on.getByRole('link', { name: 'Terms' }) },
        { path: '/admin/pages/terms', ready: heading('Preview') },
        { path: '/admin/pages/returns', ready: heading('Preview'), open: async (on) => {
          await on.getByRole('textbox', { name: 'Text' }).fill(LONG)
          await on.getByRole('button', { name: 'Publish' }).click()
        } },
      ])

      const { id } = await (await page.request.post('/api/admin/images', { data: await readFile(PICTURE), headers: { 'content-type': 'image/jpeg' } })).json() as ImageDTO
      const full = await shop.product({ imageIds: [id], stock: 0 })
      await changeSettings(page, { picturesPerProduct: 1, lowStock: 0 })
      const now = new Date().toISOString()
      await changeWebhook(page, { acceptedAt: null, refusedAt: now, refusedReason: 'thin', missedAt: now })
      await check(page, [
        { path: '/admin', ready: heading('Sold-out products') },
        { path: `/admin/products/${full.id}`, ready: (on) => on.getByText('To add another, remove one first.') },
      ])
      await changeSettings(page, { stripePublishableKey: 'pk_live_browser_tests' })
      await check(page, [
        { path: '/admin/orders', ready: (on) => on.getByText('Test', { exact: true }) },
        { path: `/admin/orders/${owed.id}`, ready: (on) => on.getByText('This is a test order') },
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
    ['/checkout', page.getByRole('button', { name: 'Continue to payment' })], [`/orders/${order.id}`, page.getByLabel('Card number')],
    ['/payment-and-shipping', page.getByRole('heading', { name: 'Tax' })], ['/terms', page.getByRole('heading', { name: 'Prices' })],
    ['/withdraw', page.getByRole('button', { name: 'Confirm withdrawal' })],
    ['/account', page.getByRole('button', { name: 'Delete account' })],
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

test('the footer does not jump when a slow page arrives, long or short', async ({ page, shop }) => {
  await page.addInitScript(() => {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if ('value' in entry) document.documentElement.dataset.shift = String(Number(document.documentElement.dataset.shift ?? 0) + Number(entry.value))
    }).observe({ type: 'layout-shift', buffered: true })
  })
  const { slug } = await shop.product()
  await signUp(page)
  const missing = '0'.repeat(24)
  const views = [
    { path: `/products/${slug}`, file: `**/api/products/${slug}`, ready: page.getByRole('button', { name: 'Add to cart' }) },
    { path: '/orders', file: '**/api/orders?*', ready: page.getByRole('heading', { name: 'No orders yet' }) },
    { path: `/orders/${missing}`, file: `**/api/orders/${missing}`, ready: page.getByRole('heading', { name: 'There is nothing here' }) },
  ]
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 740 })
    for (const { path, file, ready } of views) {
      await test.step(`${path} at ${width} pixels`, async () => {
        const answer = await holdBack(page, file)
        await page.goto(path)
        await answer.isAsked
        await expect(page.getByText('Loading…')).toHaveCSS('opacity', '1')
        // Until the browser has drawn the empty page, nothing can jump.
        await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length)).toBe(1)
        answer.release()
        await expect(ready).toBeVisible()
        // Two frames, so that the browser has measured the new page.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        // More than 0.1 is what Google calls "needs improvement".
        expect(await page.evaluate(() => Number(document.documentElement.dataset.shift ?? 0))).toBeLessThan(0.1)
        await page.unroute(file)
      })
    }
  }
})

test('the chosen category can be told without its color', async ({ page, shop }) => {
  const category = `Aa ${unique()}`
  await shop.product({ category })
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/')
  const button = page.getByRole('button', { name: category })
  const icon = () => button.locator('svg').innerHTML()
  const before = await icon()
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  expect(await icon()).not.toBe(before)
})

test('an order that waits for the money shows the payment first', async ({ page, shop }) => {
  await signUp(page)
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const parts = page.getByRole('main').getByRole('heading', { level: 2 })
  await page.goto(`/orders/${(await placeOrder(page.request, items)).id}`)
  await expect(parts).toHaveText(['Status', 'Progress', 'Shipping address', 'Items'])
  await page.goto(`/orders/${(await placePaidOrder(page.request, items)).id}`)
  await expect(parts).toHaveText(['Progress', 'Status', 'Withdrawal', 'Shipping address', 'Items'])
})

test('nothing moves for somebody who asked for that', async ({ page, shop }) => {
  const { slug } = await shop.product()
  await page.goto(`/products/${slug}`)
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(page.getByText('Added. You have 1 in your cart.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cart 1 item' })).toBeVisible()
  await page.goto('/')
  const card = page.getByRole('article').first()
  await card.hover()
  const longest = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].map((element) => {
    const { transitionDuration, animationDuration } = getComputedStyle(element)
    return Math.max(...`${transitionDuration},${animationDuration}`.split(',').map((time) => parseFloat(time)))
  })))
  expect(longest, 'seconds').toBeLessThan(0.001)
  await expect(card).toHaveCSS('translate', 'none')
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
