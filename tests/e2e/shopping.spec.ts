import { api } from '@webshop/shared'
import { ADDRESS, call, PASSWORD, payOrder, placeOrder, placePaidOrder, unique } from './support/shop.ts'
import { CARDS, readPayment, reportDispute, setPayment, setRefunds, tellShop } from './support/stripe.ts'
import { changeSettings, checkOut, comeBack, expect, fillAddress, fillCart, holdBack, linkTo, loseNextOrder, menu, pay, signIn, signUp, test } from './support/test.ts'

test('from the search to a paid order, with a new account on the way', { tag: '@everywhere' }, async ({ page, shop }) => {
  const [word, category] = [unique(), `Category ${unique()}`]
  const product = await shop.product({ name: `Blue Teapot ${word}`, category, description: 'Holds one liter.\n- Glazed\n- Dishwasher safe' })
  await shop.product({ name: `Red Teapot ${word}`, category, stock: 0 })
  await shop.product({ name: `Lamp ${word}` })

  await page.goto('/')
  await page.getByRole('searchbox', { name: 'Search products' }).fill(word)
  await page.keyboard.press('Enter')
  await expect(page.getByText('3 products')).toBeVisible()
  const choice = page.getByRole('group', { name: 'Category' })
  await choice.getByRole('button', { name: category }).click()
  await expect(choice.getByRole('button', { name: category })).toHaveAttribute('aria-pressed', 'true')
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
  await page.getByRole('link', { name: 'Go to cart' }).click()
  await expect(page.getByText('€59.90')).toBeVisible()
  await page.getByRole('link', { name: 'Checkout' }).click()

  await page.getByRole('link', { name: 'Create an account' }).click()
  // The page to sign in has a field for the email too, and stays until the next one has loaded.
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible()
  const email = `${unique()}@example.com`
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByRole('button', { name: 'Send link' }).click()
  await expect(page.getByRole('status').filter({ hasText: email })).toBeVisible()

  // The email opens another tab, which goes on to the cart.
  const tab = await page.context().newPage()
  await tab.goto((await linkTo(email)).href)
  await tab.getByRole('textbox', { name: 'Name' }).fill(ADDRESS.name)
  await tab.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await tab.getByRole('button', { name: 'Create account' }).click()
  await expect(tab).toHaveURL('/cart')
  await tab.getByRole('link', { name: 'Checkout' }).click()
  await expect(tab.getByLabel('Full name')).toHaveValue(ADDRESS.name)
  await tab.close()
  // Whoever goes back to the first tab is at the checkout too, without signing in.
  await comeBack(page, 'tab')
  await expect(page).toHaveURL('/checkout')
  await expect(page.getByLabel('Full name')).toHaveValue(ADDRESS.name)
  await fillAddress(page)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await pay(page, CARDS.good)
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  await expect(page.getByText('Visa ending in 4242')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()

  const order = await shop.orderOf(email)
  expect(order).toMatchObject({ status: 'paid', totals: { items: 5_000, shipping: 990, total: 5_990 }, shippingAddress: ADDRESS })
  expect(await shop.stockOf(product.id)).toBe(8)
  expect(await shop.mailTo(email, `Your order ${order.number}`)).toContain('Total: €59.90')
})

test('a search for nothing but a space is no filter', async ({ page, shop }) => {
  await shop.product()
  await page.goto('/?search=%20')
  await expect(page.getByText(/^\d+ products?$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0)
  await page.goto(`/?search=${unique()}`)
  await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible()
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
  await expect(page.getByRole('alert')).toHaveText('The last payment attempt failed: Your bank refused the payment.')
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
  // Somebody who cannot see hears only what changes in an element that was there before.
  const status = await page.locator('form [role=status]').elementHandle()

  await shop.setStock(id, 1)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('alert')).toHaveText('There is not enough stock left for a product in your cart.')
  expect(await shop.stockOf(id)).toBe(1)

  await expect(page.getByRole('link', { name: 'Change your cart' })).toBeVisible()
  expect(await status?.textContent()).toContain('Change your cart')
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

test('when the answer to an order gets lost, the next click finds the order', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await page.goto('/checkout')
  await fillAddress(page)
  await loseNextOrder(page)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('alert')).toHaveText('The shop cannot be reached. Please check your connection.')
  const first = await shop.orderOf(email)

  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page).toHaveURL(`/orders/${first._id.toHexString()}`)
  expect((await shop.orderOf(email))._id).toEqual(first._id)
  expect(await shop.stockOf(id)).toBe(9)
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()
})

test('the checkout never says that the cart is empty while the page of the new order loads', async ({ page, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await page.goto('/checkout')
  await fillAddress(page)
  // It may be there for a moment only, so the page itself keeps watch.
  await page.evaluate(() => {
    new MutationObserver(() => { if (document.body.innerText.includes('Your cart is empty')) document.documentElement.dataset.wasEmpty = 'yes' })
      .observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const file = await holdBack(page, '**/assets/OrderPage*.js')
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await file.isAsked
  file.release()
  await expect(page.getByLabel('Card number')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-was-empty')
})

test('an order that was lost and then canceled is placed again, but never one that was paid', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  /** Up to an order that the page does not know of. */
  const lose = async () => {
    await fillCart(page, [{ productId: id, quantity: 1 }])
    await page.goto('/checkout')
    await expect(page.getByLabel('Full name')).toBeVisible()
    if (!await page.getByLabel('City').inputValue()) await fillAddress(page)
    await loseNextOrder(page)
    await page.getByRole('button', { name: 'Continue to payment' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    return (await shop.orderOf(email))._id.toHexString()
  }

  const canceled = await lose()
  await call(page.request, api.orders.cancel, { params: { id: canceled } })
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByLabel('Card number')).toBeVisible()
  const next = await shop.orderOf(email)
  expect(next._id.toHexString()).not.toBe(canceled)
  await expect(page).toHaveURL(`/orders/${next._id.toHexString()}`)

  const paid = await lose()
  await payOrder(page.request, paid)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  await expect(page).toHaveURL(`/orders/${paid}`)
  expect((await shop.orderOf(email))._id.toHexString()).toBe(paid)
})

test('when the connection to Stripe breaks, the shop knows whether the payment arrived', async ({ page, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await checkOut(page)

  await pay(page, CARDS.unheard)
  await expect(page.getByRole('alert')).toHaveText('Stripe cannot be reached.')
  await expect(page.getByText('This order is waiting for your payment.')).toBeVisible()
  await pay(page, CARDS.unanswered)
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
})

test('when the shop cannot be asked either, the page says only what is known, and checks again', async ({ page, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await checkOut(page)
  const loseCheck = () => page.route('**/payment/refresh', (route) => route.abort(), { times: 1 })
  const alert = page.getByRole('alert')
  const checkAgain = page.getByRole('button', { name: 'Check again' })
  const payButton = page.getByRole('button', { name: /^Pay €/ })

  // Also when Stripe.js breaks: the button must not say "Paying…" forever.
  for (const card of [CARDS.broken, CARDS.unheard]) {
    await loseCheck()
    await pay(page, card)
    await expect(alert).toHaveText('We could not find out whether your payment arrived. Check your connection, then press Check again. Do not pay again before that.')
    await page.evaluate(() => { document.documentElement.dataset.holdStripe = '' })
    await checkAgain.click()
    await expect(alert).toHaveText('No payment arrived. You can try again.')
    // The new form of Stripe is not there yet.
    await expect(page.getByText('Loading…')).toBeVisible()
    expect(await payButton.count()).toBe(0)
    await page.evaluate(() => { delete document.documentElement.dataset.holdStripe })
    await expect(payButton).toBeVisible()
  }

  await loseCheck()
  await pay(page, CARDS.good)
  await expect(alert).toHaveText('Your payment was sent, but the shop could not check it yet. Please do not pay again.')
  await checkAgain.click()
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
})

for (const { card, note, state } of [
  { card: CARDS.good, note: 'Your payment was sent, but your session ended. Please do not pay again.', state: 'Thank you. We received your payment.' },
  { card: CARDS.unheard, note: 'Your session ended before we could find out whether your payment arrived.', state: 'This order is waiting for your payment.' },
]) {
  test(`a session that ends during the payment leads to: ${note}`, async ({ page, shop }) => {
    const { id } = await shop.product()
    const email = await signUp(page)
    await fillCart(page, [{ productId: id, quantity: 1 }])
    await checkOut(page)
    const orderUrl = page.url()
    await expect(page.getByLabel('Card number')).toBeVisible()
    await call(page.request, api.account.logout, {})
    await pay(page, card)
    await expect(page.getByText(note)).toBeVisible()
    await signIn(page, email)
    await expect(page.getByText(state)).toBeVisible()
    await expect(page).toHaveURL(orderUrl)
  })
}

test('when the time to pay runs out, the open form goes away', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await page.clock.install()
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByLabel('Card number')).toBeVisible()

  await shop.endTimeToPay(order.id)
  await page.clock.fastForward('31:00')
  await expect(page.getByText('It was not paid in time, so the products went back on sale.')).toBeVisible()
  await expect(page.getByLabel('Card number')).toHaveCount(0)
  expect(await shop.stockOf(id)).toBe(10)
  expect((await readPayment((await shop.orderOf(email)).paymentIntentId ?? '')).status).toBe('canceled')
  expect(await shop.mailTo(email, `Your order ${order.number} was canceled`)).toContain('You were not charged.')
})

test('a cart that the server refuses can be emptied', async ({ page, shop }) => {
  const { id } = await shop.product()
  await page.route(`**${api.orders.quote.path}`, (route) => route.fulfill({ status: 400, json: { code: 'generic.invalid_input', message: 'Some of the input is not valid.' } }))
  await fillCart(page, [{ productId: id, quantity: 1 }])
  await page.getByRole('button', { name: 'Empty the cart' }).click()
  await expect(page.getByText('Your cart is empty')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()
})

test('an unpaid order can be canceled, and its products are for sale again', async ({ page, shop }) => {
  const product = await shop.product({ stock: 2 })
  const email = await signUp(page)
  await fillCart(page, [{ productId: product.id, quantity: 2 }])
  await checkOut(page)
  await expect(page.getByLabel('Card number')).toBeVisible()
  expect(await shop.stockOf(product.id)).toBe(0)

  await page.getByRole('button', { name: 'Cancel the order' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel the order' }).click()
  await expect(page.getByText('This order was canceled.')).toBeVisible()
  await expect(page.getByText('You canceled it before it was paid.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Progress' })).toContainText('Canceled by you')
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
  await expect(page.getByText('This order is too small to be paid online, so we canceled it.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Progress' })).toContainText('Canceled by the shop')
  expect(await shop.orderOf(email)).toMatchObject({ status: 'cancelled', cancelReason: 'shop' })
  expect(await shop.stockOf(product.id)).toBe(10)

  await page.getByRole('link', { name: 'Go to cart' }).click()
  await expect(page.getByRole('textbox', { name: `Quantity of ${product.name}` })).toHaveValue('2')
  // Later, the page only knows what the order says.
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('The payment did not work, so we canceled the order. You can order again.')).toBeVisible()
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
  await payOrder(page.request, order.id, 'processing')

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

test('an order that was paid after its end says what became of the money', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await call(page.request, api.orders.startPayment, { params: { id: order.id } })
  await call(page.request, api.orders.cancel, { params: { id: order.id } })
  await page.goto(`/orders/${order.id}`)
  const state = page.getByRole('region', { name: 'Status' })
  await expect(state.getByText('We did not receive any money for it.')).toBeVisible()

  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''
  await setRefunds(paymentId, 'pending')
  await setPayment(paymentId, 'succeeded')
  await tellShop('payment_intent.succeeded', { id: paymentId, metadata: { orderId: order.id } })
  await page.reload()
  await expect(state.getByText('Your payment came after that.')).toBeVisible()
  await expect(state.getByText('A refund of €34.90 is on its way.')).toBeVisible()
  await expect(state.getByText('We paid back')).toHaveCount(0)
  await expect(page.getByText('−€34.90')).toHaveCount(0)

  await setRefunds(paymentId, 'failed')
  await tellShop('refund.failed', { id: (await shop.orderOf(email)).refunds[0]?.stripeRefundId })
  await page.reload()
  await expect(state.getByText('A refund did not work, so we still owe you €34.90 and have to send it again.')).toBeVisible()
  await expect(state.getByText('Your payment came after that.')).toBeVisible()
  await expect(state.getByText('We did not receive any money')).toHaveCount(0)

  await reportDispute(`dp_${unique()}`, paymentId, 'lost')
  await page.reload()
  await expect(state.getByText('Your payment came after that. Your bank took it back.')).toBeVisible()
  await expect(state.getByText(/We did not receive any money|still owe/)).toHaveCount(0)
})

test('a customer reads what their bank took back', async ({ page, shop }) => {
  const { id } = await shop.product()
  const email = await signUp(page)
  const order = await placePaidOrder(page.request, [{ productId: id, quantity: 1 }])
  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''
  const disputeId = `dp_${unique()}`
  const state = page.getByRole('region', { name: 'Status' })
  const items = page.getByRole('region', { name: 'Items' })

  await reportDispute(disputeId, paymentId, 'lost', { amount: 1_000 })
  await page.goto(`/orders/${order.id}`)
  await expect(state.getByText('Your bank took back €10.00 of this payment.')).toBeVisible()
  await expect(items.getByText('−€10.00')).toBeVisible()

  await reportDispute(disputeId, paymentId, 'lost')
  await page.reload()
  await expect(state.getByText('This order was refunded.')).toBeVisible()
  await expect(state.getByText('Your bank took the payment back.')).toBeVisible()
  await expect(state.getByText(/We paid back|still owe/)).toHaveCount(0)
  await expect(items.getByText('Taken back by the bank')).toBeVisible()
  await expect(items.getByText('−€34.90')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Progress' }).getByRole('listitem').filter({ hasText: 'Refunded' })).toContainText('€34.90')
})

test('a canceled order is not what the lists still say', async ({ page, shop }) => {
  const [word, email] = [unique(), await signUp(page)]
  const { id } = await shop.product({ name: `Vase ${word}`, stock: 1 })
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  const openOrder = async (number: string) => {
    await page.getByRole('navigation', { name: 'Shop' }).getByRole('link', { name: 'Orders' }).click()
    await page.getByRole('link', { name: number }).click()
    await page.getByRole('button', { name: 'Cancel the order' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel the order' }).click()
  }
  await page.goto(`/?search=${word}`)
  await expect(page.getByRole('article').getByText('Sold out')).toBeVisible()
  await openOrder(order.number)
  await expect(page.getByText('This order was canceled.')).toBeVisible()
  await page.goBack()
  await page.goBack()
  await expect(page.getByRole('article')).toBeVisible()
  await expect(page.getByRole('article').getByText('Sold out')).toHaveCount(0)

  // Paid in another tab, a moment before.
  const paid = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await page.goto('/orders')
  await page.getByRole('link', { name: paid.number }).click()
  await expect(page.getByLabel('Card number')).toBeVisible()
  await setPayment((await shop.orderOf(email)).paymentIntentId ?? '', 'succeeded')
  await page.getByRole('button', { name: 'Cancel the order' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel the order' }).click()
  await expect(page.getByText('Thank you. We received your payment.')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('listitem').filter({ hasText: paid.number }).getByText('Paid')).toBeVisible()
})

test('the own review follows another tab, but not over what somebody is typing', async ({ page, shop }) => {
  const product = await shop.product()
  await signUp(page)
  await placePaidOrder(page.request, [{ productId: product.id, quantity: 1 }])
  const save = (comment: string) => call(page.request, api.catalog.saveReview, { params: { id: product.id }, body: { rating: 4, comment } })
  await save('First')
  await page.clock.install()
  // Far behind the last page of reviews.
  await page.goto(`/products/${product.slug}?page=99999`)
  await page.getByRole('button', { name: 'To the first page' }).click()
  await expect(page.getByRole('listitem').getByText('First')).toBeVisible()

  const comment = page.getByLabel('Comment (optional)')
  const comeBackLater = async () => {
    // What was loaded a moment ago is not asked again.
    await page.clock.fastForward(60_000)
    const answer = page.waitForResponse('**/reviews/own')
    await comeBack(page, 'window')
    await answer
  }
  await expect(comment).toHaveValue('First')
  await save('Second')
  await comeBackLater()
  await expect(comment).toHaveValue('Second')
  await comment.fill('Still writing')
  await save('Third')
  await comeBackLater()
  await expect(page.getByRole('listitem').getByText('Third')).toBeVisible()
  await expect(comment).toHaveValue('Still writing')
})

test('a review that cannot be loaded does not look like one that is not allowed', async ({ page, shop }) => {
  const product = await shop.product()
  await signUp(page)
  await placePaidOrder(page.request, [{ productId: product.id, quantity: 1 }])
  await page.route('**/reviews/own', (route) => route.fulfill({ status: 500, json: { code: 'generic.unhandled', message: 'Something went wrong.' } }), { times: 1 })
  await page.goto(`/products/${product.slug}`)
  await expect(page.getByText('We could not find out whether you can review this product.')).toBeVisible()
  await expect(page.getByText('Customers who bought this product can review it.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Write a review' })).toBeVisible()
})

test('the number in the cart is the one that counts', async ({ page, shop }) => {
  const { id, name } = await shop.product({ stock: 5 })
  await fillCart(page, [{ productId: id, quantity: 1 }])
  const field = page.getByRole('textbox', { name: `Quantity of ${name}` })
  await field.fill('999')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('5')
  await expect(page.getByRole('link', { name: 'Cart 5 items' })).toBeVisible()
})

test('of many categories, the first ones are shown and the others on request', async ({ page, shop }) => {
  const word = unique()
  // The last one in the alphabet, so that it is far to the right.
  const last = `Zz ${word} ${'with a very long name '.repeat(2)}`.trim()
  for (const category of [...Array.from({ length: 29 }, (_, i) => `Shelf ${i} ${word}`), last]) await shop.product({ name: `Box ${unique()} ${word}`, category })
  const row = page.getByRole('group', { name: 'Category' })
  const buttons = row.getByRole('button')
  const [all, chosen, more] = [row.getByRole('button', { name: 'All', exact: true }), row.getByRole('button', { name: last }), row.getByRole('button', { name: 'More categories' })]
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 740 })
    await page.goto('/')
    await expect(buttons).toHaveCount(14)
    await expect(buttons.first()).toHaveText('All')
    await expect(buttons.last()).toHaveText('More categories')
    const before = await buttons.allTextContents()
    await more.focus()
    // On the phone, the place where the next one comes is half outside of the row. A browser takes that for visible, and does not scroll by itself.
    await more.evaluate((button) => {
      const container = button.parentElement
      if (container) container.scrollLeft += button.getBoundingClientRect().left - container.getBoundingClientRect().right + 60
    })
    await page.keyboard.press('Enter')
    await expect(more).toHaveCount(0)
    expect((await buttons.allTextContents()).slice(0, 13)).toEqual(before.slice(0, 13))
    // The focus is on the first one that was not there before.
    await expect(buttons.nth(13)).toBeFocused()
    await expect(buttons.nth(13)).toBeInViewport({ ratio: 1 })
    expect(await buttons.count()).toBeGreaterThan(30)
    expect(await overflow()).toBe(0)
  }
  // On the phone, all of them are one row.
  const tops = await buttons.evaluateAll((every) => every.map((one) => one.getBoundingClientRect().top))
  expect(new Set(tops).size, 'rows').toBe(1)

  // From a link: the chosen one is there and in view, although it is the last one, and the page has not moved.
  await page.goto(`/?category=${encodeURIComponent(last)}`)
  await expect(page.getByText('1 product', { exact: true })).toBeVisible()
  await expect(buttons).toHaveCount(15)
  await expect(chosen).toHaveAttribute('aria-pressed', 'true')
  await expect(chosen).toBeInViewport({ ratio: 1 })
  expect(await overflow()).toBe(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await all.click()
  await expect(page).toHaveURL('/')
  await expect(all).toBeInViewport({ ratio: 1 })
})

test('the footer says what the settings of the shop say', async ({ page }) => {
  const footer = page.getByRole('contentinfo')
  await page.goto('/')
  await expect(footer.getByText('All prices include tax.')).toBeVisible()
  await expect(footer.getByText(/^Shipping costs €9.90 for each order/)).toBeVisible()
  await changeSettings(page, { freeShippingFrom: 0, taxPercent: 0 })
  await page.reload()
  await expect(footer.getByText('Shipping is free.')).toBeVisible()
  await expect(footer.getByText('All prices include tax.')).toHaveCount(0)
})

test('the page about payment and shipping says what the settings of the shop say', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Payment and shipping' }).click()
  await expect(page).toHaveURL('/payment-and-shipping')
  const main = page.getByRole('main')
  await expect(main.getByText('We hold the products for 30 minutes after you order.')).toBeVisible()
  await expect(main.getByText(/^Shipping costs €9.90 for each order/)).toBeVisible()
  await expect(main.getByText(/^We ship to Austria, .*Hungary.*\.$/)).toBeVisible()
  await expect(main.getByText('All prices and the shipping cost include 27% tax.')).toBeVisible()
  await changeSettings(page, { countries: ['HU'], shippingFee: 1_250, freeShippingFrom: null, taxPercent: 0, reservationMinutes: 60 })
  await page.reload()
  await expect(main.getByText('We hold the products for one hour after you order.')).toBeVisible()
  await expect(main.getByText('Shipping costs €12.50 for each order. You see the total before you order.')).toBeVisible()
  await expect(main.getByText('We ship to Hungary.')).toBeVisible()
  await expect(main.getByText('tax', { exact: false })).toHaveCount(0)
})

test('the payment form says what happens, and shows test cards only with test keys', async ({ page, shop }) => {
  await signUp(page)
  const { id } = await shop.product()
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  const testCards = page.getByRole('note', { name: 'Test cards' })
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('We never see your card number.')).toBeVisible()
  await expect(page.getByText('If you do not pay in time, we cancel the order and you are not charged.')).toBeVisible()
  await expect(page.getByText('Paid with')).toHaveCount(0)
  for (const card of [CARDS.good, CARDS.redirect, CARDS.declined]) await expect(testCards.getByText(card)).toBeVisible()

  await changeSettings(page, { stripePublishableKey: 'pk_live_stand_in' })
  await page.reload()
  await expect(page.getByText('We never see your card number.')).toBeVisible()
  await expect(testCards).toHaveCount(0)
})

test('the number at the cart moves with every change, but not when a page opens', async ({ page, shop }) => {
  const { slug } = await shop.product()
  await page.goto(`/products/${slug}`)
  const number = page.getByRole('link', { name: 'Cart 1 item' }).getByText('1 item')
  const add = async () => {
    await page.getByRole('button', { name: 'Add to cart' }).click()
    await expect(number).toHaveCSS('animation-name', 'pop')
  }
  await add()
  await page.reload()
  await expect(number).toHaveCSS('animation-name', 'none')
  // Back to the number that was there when the page opened.
  await menu(page).getByRole('link', { name: 'Cart' }).click()
  await page.getByRole('button', { name: /^Remove/ }).click()
  await expect(page.getByText('Your cart is empty')).toBeVisible()
  await page.goBack()
  await add()
})

test('a filter that comes back with the Back button can be seen on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/?inStock=true')
  const box = page.getByLabel('In stock only')
  await expect(box).toBeChecked()
  await page.getByRole('banner').getByRole('link').first().click()
  await expect(page).toHaveURL('/')
  await page.getByRole('button', { name: 'Fewer filters' }).click()
  await expect(box).toBeHidden()
  await page.goBack()
  await expect(box).toBeVisible()
  await expect(box).toBeChecked()
  // The name says in which currency, which otherwise only stands next to it.
  await expect(page.getByRole('textbox', { name: 'Lowest price in EUR' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Highest price in EUR' })).toBeVisible()
})
