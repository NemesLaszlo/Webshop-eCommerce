import { api } from '@webshop/shared'
import { call, PASSWORD, placeOrder, unique } from './support/shop.ts'
import { CARDS, readPayment, setPayment } from './support/stripe.ts'
import { checkOut, expect, fillAddress, fillCart, pay, signUp, test } from './support/test.ts'

test('from the search to a paid order, with a new account on the way', { tag: '@everywhere' }, async ({ page, shop }) => {
  const [word, category] = [unique(), `Category ${unique()}`]
  const product = await shop.product({ name: `Blue Teapot ${word}`, category, description: 'Holds one liter.\n- Glazed\n- Dishwasher safe' })
  await shop.product({ name: `Red Teapot ${word}`, category, stock: 0 })
  await shop.product({ name: `Lamp ${word}` })

  await page.goto('/')
  await page.getByRole('searchbox', { name: 'Search products' }).fill(word)
  await page.keyboard.press('Enter')
  await expect(page.getByText('3 products')).toBeVisible()
  await page.getByRole('combobox', { name: 'Category' }).click()
  await page.getByRole('option', { name: category }).click()
  await expect(page.getByText('2 products')).toBeVisible()
  const more = page.getByRole('button', { name: 'More filters' })
  if (await more.isVisible()) await more.click()
  // Not check(): the box follows the address, so it is not on at the very moment of the click.
  await page.getByLabel('In stock only').click()
  await expect(page.getByLabel('In stock only')).toBeChecked()
  await expect(page.getByText('1 product', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: product.name }).click()
  await expect(page.getByRole('heading', { level: 1, name: product.name })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Dishwasher safe' })).toBeVisible()
  await page.getByRole('button', { name: 'One more' }).click()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(page.getByText('Added. You have 2 in your cart.')).toBeVisible()
  await page.getByRole('link', { name: 'Go to the cart' }).click()
  await expect(page.getByText('€59.90')).toBeVisible()
  await page.getByRole('link', { name: 'Checkout' }).click()

  await page.getByRole('link', { name: 'Create an account' }).click()
  const email = `${unique()}@example.com`
  await page.getByRole('textbox', { name: 'Name' }).fill('Anna Kiss')
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page).toHaveURL('/checkout')
  await fillAddress(page)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await pay(page, CARDS.good)
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()

  const order = await shop.orderOf(email)
  expect(order).toMatchObject({ status: 'paid', totals: { items: 5_000, shipping: 990, total: 5_990 }, shippingAddress: { city: 'Budapest', country: 'HU' } })
  expect(await shop.stockOf(product.id)).toBe(8)
  expect(await shop.mailTo(email, `Your order ${order.number}`)).toContain('Total: €59.90')
})

test('a declined card can be followed by a good one', { tag: '@everywhere' }, async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await checkOut(page)

  await pay(page, CARDS.declined)
  await expect(page.getByRole('alert')).toHaveText('Your card was declined.')
  expect(await shop.orderOf(email)).toMatchObject({ status: 'pendingPayment', paidAt: null })

  await pay(page, CARDS.good)
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  expect(await shop.orderOf(email)).toMatchObject({ status: 'paid' })
})

test('the page of the bank leads back to the order, refused or approved', { tag: '@everywhere' }, async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await checkOut(page)
  const orderUrl = page.url()

  await pay(page, CARDS.redirect)
  await page.getByRole('link', { name: 'Refuse' }).click()
  await expect(page.getByRole('alert')).toHaveText('The last try did not work: Your bank refused the payment.')
  // What Stripe adds to the address is secret.
  await expect(page).toHaveURL(orderUrl)

  await pay(page, CARDS.redirect)
  await page.getByRole('link', { name: 'Approve' }).click()
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  await expect(page).toHaveURL(orderUrl)
  expect(await shop.orderOf(email)).toMatchObject({ status: 'paid' })
})

test('a browser that says "paid" is not believed', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await checkOut(page)

  const checked = page.waitForResponse('**/payment/refresh')
  await pay(page, CARDS.lying)
  await checked
  await expect(page.getByRole('button', { name: /^Pay €/ })).toBeVisible()
  await expect(page.getByText('This order is waiting for your payment.')).toBeVisible()
  await expect(page.getByText('We received your payment')).toHaveCount(0)
  expect(await shop.orderOf(email)).toMatchObject({ status: 'pendingPayment', paidAt: null })
})

test('a price that changes during the checkout is shown before anything is ordered', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await page.goto('/checkout')
  await fillAddress(page)
  await expect(page.getByText('€34.90')).toBeVisible()

  await shop.setPrice(id, 3_000)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('alert')).toContainText('A price has changed.')
  await expect(page.getByText('€39.90')).toBeVisible()
  await expect(shop.orderOf(email)).rejects.toThrow('has no order')

  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('button', { name: 'Pay €39.90' })).toBeVisible()
  expect(await shop.orderOf(email)).toMatchObject({ totals: { total: 3_990 } })
})

test('a product that somebody else buys during the checkout can be reduced in the cart', async ({ page, shop }) => {
  const { id, name } = await shop.product({ stock: 3 })
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 3 }])
  await page.goto('/checkout')
  await fillAddress(page)

  await shop.setStock(id, 1)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('alert')).toContainText('there are not enough pieces left')
  expect(await shop.stockOf(id)).toBe(1)

  await page.getByRole('link', { name: 'Change your cart' }).click()
  await expect(page.getByText('Only 1 left. Please choose fewer.')).toBeVisible()
  await page.getByRole('textbox', { name: `Quantity of ${name}` }).fill('1')
  await page.getByRole('link', { name: 'Checkout' }).click()
  await fillAddress(page)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('button', { name: 'Pay €34.90' })).toBeVisible()
  expect(await shop.orderOf(email)).toMatchObject({ lines: [{ quantity: 1 }] })
  expect(await shop.stockOf(id)).toBe(0)
})

test('an unpaid order can be cancelled, and its products are for sale again', async ({ page, shop }) => {
  const product = await shop.product({ stock: 2 })
  const email = await signUp(page)
  await fillCart(page, [{ productId: product.id, quantity: 2 }])
  await checkOut(page)
  await expect(page.getByLabel('Card number')).toBeVisible()
  expect(await shop.stockOf(product.id)).toBe(0)

  await page.getByRole('button', { name: 'Cancel the order' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel the order' }).click()
  await expect(page.getByText('This order was cancelled.')).toBeVisible()
  await expect(page.getByText('You cancelled it before it was paid.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Cancelled by you')
  await expect(page.getByLabel('Card number')).toHaveCount(0)

  const order = await shop.orderOf(email)
  expect(order.status).toBe('cancelled')
  // Otherwise somebody could still pay for it in another tab.
  expect((await readPayment(order.paymentIntentId ?? '')).status).toBe('canceled')
  expect(await shop.stockOf(product.id)).toBe(2)
  await page.goto(`/products/${product.slug}`)
  await expect(page.getByText('Only 2 left')).toBeVisible()
})

test('an order that is too small for Stripe is cancelled, and its products are in the cart again', async ({ page, shop }) => {
  const product = await shop.product()
  const email = await signUp(page)
  const order = await placeOrder(page.request, [{ productId: product.id, quantity: 2 }])
  // With the shipping fee of this shop, no cart is that cheap.
  await shop.setTotal(order.id, 20)
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('This order is too small to be paid online, so we cancelled it.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Cancelled by the shop')
  expect(await shop.orderOf(email)).toMatchObject({ status: 'cancelled', cancelReason: 'shop' })
  expect(await shop.stockOf(product.id)).toBe(10)

  await page.getByRole('link', { name: 'To the cart' }).click()
  await expect(page.getByRole('textbox', { name: `Quantity of ${product.name}` })).toHaveValue('2')
  // Later, the page only knows what the order says.
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('It could not be paid, so we cancelled it.')).toBeVisible()
})

test('a cart that costs more than one payment can be says so', async ({ page, shop }) => {
  const { id, name } = await shop.product({ price: 60_000_000 })
  await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 2 }])
  await expect(page.getByText('One order can cost at most €999,999.99. Please order less at once.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Checkout' })).toBeDisabled()
  await page.goto('/checkout')
  await expect(page.getByText('One order can cost at most €999,999.99.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeDisabled()

  await page.getByRole('link', { name: 'Change your cart' }).click()
  await page.getByRole('textbox', { name: `Quantity of ${name}` }).fill('1')
  await expect(page.getByRole('link', { name: 'Checkout' })).toBeVisible()
})

test('while the bank works on a payment, the page asks seldom, and the account stays', async ({ page, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  const { clientSecret } = await call(page.request, api.orders.startPayment, { params: { id: order.id } })
  await setPayment(clientSecret.split('_secret_')[0] ?? '', 'processing')
  await call(page.request, api.orders.refreshPayment, { params: { id: order.id } })

  let calls = 0
  page.on('request', (request) => { if (request.url().endsWith('/payment/refresh')) calls++ })
  await page.clock.install()
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('Your bank is working on the payment.')).toBeVisible()
  const passSeconds = async (seconds: number) => {
    // In small steps, because the next question is planned when the answer to the last one is there.
    for (let i = 0; i < seconds; i++) {
      const before = calls
      await page.clock.runFor(1_000)
      if (calls > before) await page.waitForLoadState('networkidle')
    }
  }
  await passSeconds(60)
  // The server allows 60 in a minute, for all tabs together.
  expect(calls, 'in the first minute').toBeGreaterThanOrEqual(3)
  expect(calls, 'in the first minute').toBeLessThanOrEqual(5)
  calls = 0
  await passSeconds(300)
  expect(calls, 'in the next five minutes').toBeLessThanOrEqual(6)

  await page.goto('/account')
  await page.getByRole('button', { name: 'Delete account' }).click()
  await page.getByLabel('Your password').fill(PASSWORD)
  await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByRole('alert')).toHaveText('Your bank is still working on the payment of an order. You can delete your account when that is done.')
})
