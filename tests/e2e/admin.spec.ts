import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import sharp from 'sharp'
import { PICTURE } from './support/app.ts'
import { api, type AdminPaymentDTO, type ImageDTO } from '@webshop/shared'
import { call, payOrder, placeOrder, placePaidOrder, unique, type Shop } from './support/shop.ts'
import { readPayment, reportDispute, setDispute, setPayment, setRefunds, tellShop } from './support/stripe.ts'
import { changeSettings, changeWebhook, expect, signIn, signUp, signUpAdmin, test } from './support/test.ts'

test('an admin adds a product with a picture, and customers see it', async ({ page, openOther, shop }) => {
  await signUpAdmin(page, shop)
  const [name, category] = [`Camera ${unique()}`, `Category ${unique()}`]
  await page.goto('/admin/products/new')
  await page.getByRole('textbox', { name: 'Name' }).fill(name)
  await page.getByRole('textbox', { name: 'Brand' }).fill('Orsa')
  await page.getByRole('combobox', { name: 'Category' }).fill(category)
  await page.getByRole('textbox', { name: /^Price/ }).fill('249.50')
  await page.getByRole('textbox', { name: 'In stock' }).fill('4')
  await page.getByRole('textbox', { name: 'Description' }).fill('Takes 35 mm film.')
  await page.getByLabel('Add pictures').setInputFiles(PICTURE)
  await expect(page.getByRole('img', { name: 'Picture 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Add product' }).click()
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f]{24}$/)

  const visitor = await openOther()
  await visitor.goto(`/?category=${encodeURIComponent(category)}`)
  await visitor.getByRole('link', { name }).click()
  await expect(visitor.getByText('€249.50')).toBeVisible()
  await expect(visitor.getByText('Only 4 left')).toBeVisible()
  await expect(visitor.getByText('Takes 35 mm film.')).toBeVisible()
  const picture = visitor.getByRole('img', { name })
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), 'the picture has arrived').toBeGreaterThan(0)
})

test('an admin ships an order, and the customer is told', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])

  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders?search=${order.number}`)
  await page.getByRole('link', { name: order.number }).click()
  await page.getByRole('button', { name: 'Mark as shipped' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Carrier').fill('GLS')
  await dialog.getByLabel(/^Tracking number/).fill('TRACK-123')
  await dialog.getByRole('button', { name: 'Mark as shipped' }).click()
  await expect(page.getByText('The order is shipped, and the customer gets an email.')).toBeVisible()

  expect(await shop.mailTo(email, `Your order ${order.number} is on its way`)).toContain('TRACK-123')
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('Your parcel is on its way.')).toBeVisible()
  await expect(customer.getByText('Shipped with GLS. Tracking number: TRACK-123')).toBeVisible()
})

test('an admin pays back a part of an order', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])

  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders/${order.id}`)
  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  // More than was paid is refused in the form.
  await dialog.getByLabel('Amount in EUR').fill('35.00')
  await dialog.getByLabel('Reason').fill('A scratch')
  await dialog.getByRole('button', { name: 'Refund €35.00' }).click()
  await expect(dialog.getByText('At most €34.90.')).toBeVisible()
  await dialog.getByLabel('Amount in EUR').fill('5.00')
  await dialog.getByRole('button', { name: 'Refund €5.00' }).click()
  await expect(page.getByText('The money is paid back, and the customer gets an email.')).toBeVisible()

  const { paymentIntentId, status } = await shop.orderOf(email)
  expect((await readPayment(paymentIntentId ?? '')).refunds).toMatchObject([{ amount: 500, status: 'succeeded' }])
  // Only a part went back, so the order goes on.
  expect(status).toBe('paid')
  expect(await shop.mailTo(email, `A refund for your order ${order.number}`)).toContain('€5.00')
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('−€5.00')).toBeVisible()
})

test('a refund whose answer is lost is paid back once, although the admin clicks again', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])

  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders/${order.id}`)
  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount in EUR').fill('5.00')
  await dialog.getByLabel('Reason').fill('A scratch')
  // The server gets it, but the connection is gone, also for the look at what became of it.
  await page.route(`**/api/admin/orders/${order.id}/refunds`, async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await page.route(`**/api/admin/orders/${order.id}`, (route) => route.abort(), { times: 1 })
  await dialog.getByRole('button', { name: 'Refund €5.00' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('The shop cannot be reached. Please check your connection.')
  await dialog.getByRole('button', { name: 'Refund €5.00' }).click()
  await expect(page.getByText('The money is paid back, and the customer gets an email.')).toBeVisible()

  const { paymentIntentId, refundedAmount } = await shop.orderOf(email)
  expect(refundedAmount).toBe(500)
  expect((await readPayment(paymentIntentId ?? '')).refunds).toMatchObject([{ amount: 500, status: 'succeeded' }])
})

test('an admin sees on the overview that a payment is disputed, and finds the order', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const disputed = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  const { paymentIntentId } = await shop.orderOf(email)
  const ordinary = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  await reportDispute(`dp_${unique()}`, paymentIntentId ?? '', 'needs_response')

  await signUpAdmin(page, shop)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  await expect(page.getByText(/^\d+ orders? with an open dispute or a question from a bank\./)).toBeVisible()
  await page.getByRole('link', { name: 'See what needs attention' }).click()

  await expect(page.getByRole('checkbox', { name: 'Only what needs attention' })).toBeChecked()
  const link = page.getByRole('link', { name: disputed.number })
  await expect(link).toBeVisible()
  await expect(page.getByRole('link', { name: ordinary.number })).toHaveCount(0)
  await link.click()
  await expect(page).toHaveURL(new RegExp(`/admin/orders/${disputed.id}$`))
  await expect(page.getByText('Dispute opened')).toBeVisible()
})

test('the overview says when the events of Stripe do not reach the shop, and what to do', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  const title = page.getByRole('heading', { name: 'Check the connection to Stripe' })
  const catchesUp = page.getByText('Orders catch up by themselves')
  const [before, after] = ['2026-12-20T10:00:00.000Z', '2026-12-22T10:00:00.000Z']
  const open = async (webhook: Parameters<typeof changeWebhook>[1]) => {
    await page.unrouteAll({ behavior: 'wait' })
    await changeWebhook(page, webhook)
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: 'Revenue', exact: true })).toBeVisible()
  }

  await test.step('an event with the payload style Thin, after the last one that arrived', async () => {
    await open({ acceptedAt: before, refusedAt: after, refusedReason: 'thin', missedAt: null })
    await expect(title).toBeVisible()
    await expect(page.getByText(/^On Dec 22, 2026, .* Make the endpoint in the Stripe Dashboard again with the payload style Snapshot, and put its new secret into STRIPE_WEBHOOK_SECRET\.$/)).toBeVisible()
    await expect(catchesUp).toBeVisible()
  })
  await test.step('an event that the shop could not handle', async () => {
    await open({ acceptedAt: before, refusedAt: after, refusedReason: 'failed', missedAt: null })
    await expect(page.getByText(/^On Dec 22, 2026, .* The log of the server says why\./)).toBeVisible()
    await expect(page.getByText('an order may not be up to date')).toBeVisible()
    await expect(catchesUp).toHaveCount(0)
  })
  await test.step('an event that did not arrive', async () => {
    await open({ acceptedAt: before, refusedAt: null, refusedReason: null, missedAt: after })
    await expect(page.getByText(/^An event of Dec 22, 2026, .* did not arrive\. .* npm run cli -- check-stripe tells more\.$/)).toBeVisible()
    await expect(catchesUp).toBeVisible()
  })
  await test.step('nothing for a new shop, one that works, and the version before', async () => {
    for (const webhook of [
      { acceptedAt: null, refusedAt: null, refusedReason: null, missedAt: null }, { acceptedAt: after, refusedAt: null, refusedReason: null, missedAt: null }, undefined,
    ]) {
      await open(webhook)
      await expect(title).toHaveCount(0)
    }
  })
})

test('an admin changes the stock, and an old answer does not bring the old number back', async ({ page, shop }) => {
  const { id } = await shop.product({ stock: 3 })
  await signUpAdmin(page, shop)
  await page.goto(`/admin/products/${id}`)
  const stock = page.getByRole('region', { name: 'Stock' })
  await expect(stock.getByText('3 in stock now')).toBeVisible()
  const change = async (direction: string, amount: string) => {
    await stock.getByRole('combobox', { name: 'Change' }).click()
    await page.getByRole('option', { name: direction }).click()
    await stock.getByRole('textbox', { name: 'How many' }).fill(amount)
    await stock.getByRole('button', { name: 'Change the stock' }).click()
  }

  // The page asks for the product again when it is refused. This answer is slow.
  let release = () => {}
  const isReleased = new Promise<void>((resolve) => { release = resolve })
  let arrived = Promise.resolve()
  await page.route(`**/api/admin/products/${id}`, (route) => {
    arrived = (async () => {
      const response = await route.fetch()
      await isReleased
      // The page may have stopped waiting for it.
      await route.fulfill({ response }).catch(() => {})
    })()
    return arrived
  }, { times: 1 })
  await change('Take away', '5')
  await expect(stock.getByRole('textbox', { name: 'How many' })).toHaveAccessibleDescription(/not enough/)
  const stopped = page.waitForEvent('requestfailed', (request) => request.url().endsWith(`/api/admin/products/${id}`))
  await change('Add', '4')
  await expect(stock.getByText('Added 4.')).toBeVisible()
  await expect(stock.getByText('7 in stock now')).toBeVisible()
  // Nobody waits for the old answer any more.
  await stopped
  release()
  await arrived
  await expect(stock.getByText('7 in stock now')).toBeVisible()
  expect(await shop.stockOf(id)).toBe(7)
})

test('a product that somebody else changed is not overwritten, and nothing typed is lost without a question', async ({ page, shop }) => {
  const { id, name, slug, brand, category, description, price, imageIds, isActive, version } = await shop.product()
  await signUpAdmin(page, shop)
  await page.goto(`/admin/products/${id}`)
  const field = page.getByRole('textbox', { name: 'Brand' })
  await expect(field).toHaveValue(brand)
  await call(page.request, api.admin.updateProduct, { params: { id }, body: { name, slug, brand: 'Theirs', category, description, price, imageIds, isActive, version } })

  await field.fill('Mine')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('alert')).toContainText('Somebody else changed this product')
  await expect(field).toHaveValue('Mine')
  await page.getByRole('button', { name: 'Drop my changes and load the new version' }).click()
  await expect(field).toHaveValue('Theirs')
  await field.fill('Ours')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  expect(await call(page.request, api.admin.product, { params: { id } })).toMatchObject({ brand: 'Ours', version: version + 2 })

  await field.fill('Not saved')
  const orders = page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Orders' })
  await orders.click()
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Stay' }).click()
  await expect(field).toHaveValue('Not saved')
  await orders.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click()
  await expect(page).toHaveURL('/admin/orders')
})

test('an admin makes somebody an admin, and blocks them', async ({ page, openOther, shop }) => {
  const other = await openOther()
  const email = await signUp(other, 'New Colleague')
  await signUpAdmin(page, shop)
  await page.goto(`/admin/users?search=${encodeURIComponent(email)}`)
  const row = page.getByRole('row').filter({ hasText: email })
  await expect(row.getByRole('cell', { name: 'Customer' })).toBeVisible()
  await row.getByRole('button', { name: 'Make admin: New Colleague' }).click()
  await page.getByRole('dialog', { name: 'Make this person an admin?' }).getByRole('button', { name: 'Make admin' }).click()
  await expect(row.getByRole('cell', { name: 'Admin', exact: true })).toBeVisible()
  await other.goto('/admin')
  await expect(other.getByRole('heading', { name: 'Overview' })).toBeVisible()

  await row.getByRole('button', { name: 'Block: New Colleague' }).click()
  await page.getByRole('dialog', { name: 'Block this account?' }).getByRole('button', { name: 'Block' }).click()
  await expect(row.getByRole('cell', { name: 'Blocked' })).toBeVisible()
  await other.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Orders' }).click()
  await signIn(other, email)
  await expect(other.getByRole('alert')).toHaveText('This account is blocked.')
})

test('an open order follows the bank: the payment, and a refund that fails later', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const order = await placeOrder(customer.request, [{ productId: id, quantity: 1 }])
  await payOrder(customer.request, order.id, 'processing')
  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''

  await signUpAdmin(page, shop)
  await page.clock.install()
  await page.goto(`/admin/orders/${order.id}`)
  await expect(page.getByText('The bank is still working on this payment.')).toBeVisible()
  await setPayment(paymentId, 'succeeded')
  await tellShop('payment_intent.succeeded', { id: paymentId, metadata: { orderId: order.id } })
  await page.clock.fastForward(11_000)
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toBeVisible()

  await setRefunds(paymentId, 'pending')
  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Lost')
  await dialog.getByRole('button', { name: 'Refund €34.90' }).click()
  await expect(page.getByText('The refund is on its way.')).toBeVisible()
  // The customer does not read about a parcel, and not that the money is there.
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('This order will not be shipped.')).toBeVisible()
  await expect(customer.getByText('A refund of €34.90 is on its way.')).toBeVisible()

  await setRefunds(paymentId, 'failed')
  await tellShop('refund.failed', { id: (await shop.orderOf(email)).refunds[0]?.stripeRefundId })
  await page.clock.fastForward(11_000)
  await expect(page.getByRole('alert')).toHaveText('The refund failed. The reason is in the history below.')
  await expect(page.getByText('The refund is on its way.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toHaveCount(0)
  await customer.reload()
  await expect(customer.getByText('This order will not be shipped.')).toBeVisible()
  await expect(customer.getByText('A refund did not work, so we still owe you €34.90')).toBeVisible()
  await expect(customer.getByText('when the parcel is on its way')).toHaveCount(0)

  // What is owed is said once for the order. After a new refund, nothing invites to pay it a second time.
  await expect(page.getByText('The customer is still owed €34.90')).toBeVisible()
  await setRefunds(paymentId, 'succeeded')
  await page.getByRole('button', { name: 'Refund' }).click()
  await dialog.getByLabel('Reason').fill('Lost, second try')
  await dialog.getByRole('button', { name: 'Refund €34.90' }).click()
  await expect(page.getByText('The money is paid back, and the customer gets an email.')).toBeVisible()
  await expect(page.getByText('This refund failed. The reason is in the history.')).toBeVisible()
  await expect(page.getByText(/still owed|Start a new one/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Paid back another way' })).toHaveCount(0)
})

/** A paid order of a new customer, on the page of an admin. */
async function openPaidOrder({ page, openOther, shop }: { page: Page; openOther: () => Promise<Page>; shop: Shop }) {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id: productId } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId, quantity: 1 }])
  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''
  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders/${order.id}`)
  await expect(page.getByRole('heading', { name: `Order ${order.number}` })).toBeVisible()
  return { customer, email, order, paymentId }
}

/** The same order with the whole amount owed, because its refund failed. */
async function openOwedOrder(fixtures: Parameters<typeof openPaidOrder>[0]) {
  const opened = await openPaidOrder(fixtures)
  await setRefunds(opened.paymentId, 'failed')
  await call(fixtures.page.request, api.admin.refundOrder, { params: { id: opened.order.id }, body: { refundId: crypto.randomUUID(), amount: 3_490, reason: 'Lost', restock: false } })
  await fixtures.page.reload()
  await expect(fixtures.page.getByText('The customer is still owed €34.90')).toBeVisible()
  return opened
}

test('an admin sees what to do about a dispute and until when, and what the bank took', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const { customer, email, order, paymentId } = await openPaidOrder({ page, openOther, shop })
  const refund = page.getByRole('button', { name: 'Refund' })
  const disputeId = `dp_${unique()}`
  const ship = page.getByRole('button', { name: 'Mark as shipped' })
  const colorOf = (button: Locator) => button.evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(await colorOf(ship), 'the main button').not.toBe(await colorOf(refund))

  // The bank only asks. A refund still works.
  await reportDispute(disputeId, paymentId, 'warning_needs_response')
  await page.reload()
  await expect(page.getByText("The customer's bank asks about this payment")).toBeVisible()
  await expect(page.getByText(/Answer in the Stripe Dashboard by Jan 1[45], 2027/)).toBeVisible()
  await expect(page.getByText('A full refund can end it too.')).toBeVisible()
  await expect(page.getByText('Do not ship the order until this is over.')).toBeVisible()
  expect(await colorOf(ship), 'nothing invites to ship it').toBe(await colorOf(refund))
  await refund.click()

  // Now it wants the money back, while somebody fills in a refund. The page says why that does not work any more.
  await reportDispute(disputeId, paymentId, 'needs_response')
  await page.getByRole('dialog').getByLabel('Reason').fill('Ends the dispute')
  await page.getByRole('dialog').getByRole('button', { name: 'Refund €34.90' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toHaveText('The customer disputes this payment, and their bank decides about it. Nothing can be paid back before that.')
  await expect(page.locator(':focus').getByRole('alert')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Their bank decides who gets €34.90.')).toBeVisible()
  await expect(page.getByText(/Answer in the Stripe Dashboard by Jan 1[45], 2027/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open in the Stripe Dashboard' }).first()).toHaveAttribute('href', `https://dashboard.stripe.com/test/payments/${paymentId}`)
  await expect(refund).toHaveCount(0)
  // To the customer, their own dispute is no news.
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('Thank you. We received your payment.')).toBeVisible()
  await expect(customer.getByText(/your bank/i)).toHaveCount(0)

  await reportDispute(disputeId, paymentId, 'under_review')
  await page.reload()
  await expect(page.getByText('There is nothing to answer now.')).toBeVisible()

  await reportDispute(disputeId, paymentId, 'lost')
  await page.reload()
  await expect(page.getByText('The bank took this payment back')).toBeVisible()
  await expect(page.getByText('The goods are still out of the stock.')).toBeVisible()
  await expect(page.getByText('The customer disputes this payment')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Items' }).getByText('−€34.90')).toBeVisible()
  for (const name of ['Refund', 'Mark as shipped', 'Paid back another way']) await expect(page.getByRole('button', { name })).toHaveCount(0)
  expect((await shop.orderOf(email)).status).toBe('refunded')

  // After an appeal, the bank decided for the shop.
  await reportDispute(disputeId, paymentId, 'won')
  await page.reload()
  await expect(page.getByText('The bank decided for you after all')).toBeVisible()
  await expect(page.getByText('take them out there again')).toBeVisible()
  await expect(page.getByText('The bank took this payment back')).toHaveCount(0)
  await expect(refund).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toBeVisible()
})

test('a dispute about a part leaves the rest, and one in another currency takes all', async ({ page, openOther, shop }) => {
  const { order, paymentId } = await openPaidOrder({ page, openOther, shop })
  const disputeId = `dp_${unique()}`
  await reportDispute(disputeId, paymentId, 'lost', { amount: 1_000 })
  await page.reload()
  await expect(page.getByText('The bank took back €10.00 of this payment')).toBeVisible()
  await expect(page.getByText('You can still refund up to €24.90.')).toBeVisible()
  await expect(page.getByText('The goods are still out of the stock.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toBeVisible()
  await page.getByRole('button', { name: 'Refund' }).click()
  await expect(page.getByRole('dialog').getByLabel('Amount in EUR')).toHaveValue('24.90')
  await expect(page.getByRole('dialog').getByText('At most €24.90.')).toBeVisible()

  await reportDispute(disputeId, paymentId, 'lost', { amount: 3_990, currency: 'usd' })
  await page.goto(`/admin/orders/${order.id}`)
  await expect(page.getByText('The bank took this payment back')).toBeVisible()
  await expect(page.getByText('It was about $39.90.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refund' })).toHaveCount(0)
})

test('an admin records that owed money goes back another way', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const { customer, email, order, paymentId } = await openOwedOrder({ page, openOther, shop })
  const settle = page.getByRole('button', { name: 'Paid back another way' })
  await settle.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Record it here first. Send the money only after this worked.')).toBeVisible()
  await dialog.getByLabel('Amount in EUR').fill('35.00')
  await dialog.getByLabel('Reason').fill('Bank transfer, the card is closed')
  await dialog.getByRole('button', { name: 'Record €35.00' }).click()
  await expect(dialog.getByText('At most €34.90.')).toBeVisible()
  await expect(dialog.getByLabel('Amount in EUR')).toBeFocused()

  // The server gets it, but the connection is gone, also for the look at what became of it. The second click records nothing twice.
  await dialog.getByLabel('Amount in EUR').fill('4.90')
  await page.route(`**/api/admin/orders/${order.id}/refunds/outside`, async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await page.route(`**/api/admin/orders/${order.id}`, (route) => route.abort(), { times: 1 })
  await dialog.getByRole('button', { name: 'Record €4.90' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('The shop cannot be reached. Please check your connection.')
  await dialog.getByRole('button', { name: 'Record €4.90' }).click()
  await expect(page.getByText('It is recorded. Now send €4.90 to the customer.')).toBeVisible()
  await expect(page.getByText('The customer is still owed €30.00')).toBeVisible()

  await settle.click()
  await expect(dialog.getByLabel('Amount in EUR')).toHaveValue('30.00')
  await dialog.getByLabel('Reason').fill('Bank transfer, the rest')
  await dialog.getByRole('button', { name: 'Record €30.00' }).click()
  await expect(page.getByText('It is recorded. Now send €30.00 to the customer.')).toBeVisible()
  await expect(page.getByText(/still owed/)).toHaveCount(0)
  await expect(settle).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Refund' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Payment' }).getByText('Another way')).toHaveCount(2)

  // Only the refund that failed was ever at Stripe.
  expect((await readPayment(paymentId)).refunds).toMatchObject([{ status: 'failed' }])
  const { refundedAmount, status } = await shop.orderOf(email)
  expect({ refundedAmount, status }).toEqual({ refundedAmount: 3_490, status: 'refunded' })
  expect(await shop.mailTo(email, `A refund for your order ${order.number}`)).toContain('goes back to you another way, not through your payment.')
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('€34.90 goes back to you another way, not through your payment.')).toBeVisible()
  await expect(customer.getByText(/We paid back|still owe|card is closed/)).toHaveCount(0)
})

test('owed money waits while the bank decides, also when the shop did not know of the dispute', async ({ page, openOther, shop }) => {
  const { customer, order, paymentId } = await openOwedOrder({ page, openOther, shop })
  await page.getByRole('button', { name: 'Paid back another way' }).click()
  // Stripe has the dispute, but its event did not arrive.
  await setDispute(`dp_${unique()}`, paymentId, 'needs_response')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Bank transfer')
  await dialog.getByRole('button', { name: 'Record €34.90' }).click()
  await expect(page.getByRole('alert')).toContainText('Nothing can be paid back before that.')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('The customer disputes this payment', { exact: true })).toBeVisible()
  await expect(page.getByText('The next one has to wait until the bank has decided.')).toBeVisible()
  for (const name of ['Refund', 'Paid back another way']) await expect(page.getByRole('button', { name })).toHaveCount(0)
  await customer.goto(`/orders/${order.id}`)
  await expect(customer.getByText('Your bank is looking at this payment. What we owe you waits for its decision.')).toBeVisible()
  await expect(customer.getByText('we still owe you')).toHaveCount(0)
})

test('a dispute that ended without a report blocks nothing any more when an admin opens the order', async ({ page, openOther, shop }) => {
  const { order, paymentId } = await openPaidOrder({ page, openOther, shop })
  const disputeId = `dp_${unique()}`
  await reportDispute(disputeId, paymentId, 'needs_response')
  let count = 0
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === `/api/admin/orders/${order.id}`) count++
  })
  await page.reload()
  const payment = page.getByRole('region', { name: 'Payment' })
  await expect(payment.getByText('€34.90').first()).toBeVisible()
  await expect(page.getByText('The customer disputes this payment')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refund' })).toHaveCount(0)
  // The order is read once more after the payment, and then it is quiet.
  await expect.poll(() => count).toBe(2)
  await page.waitForLoadState('networkidle')
  expect(count).toBe(2)

  await setDispute(disputeId, paymentId, 'won')
  await payment.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('button', { name: 'Refund' })).toBeVisible()
  await expect(page.getByText('The customer disputes this payment')).toHaveCount(0)
})

test('while the bank only asks, an admin is warned before money goes back another way', async ({ page, openOther, shop }) => {
  const { paymentId } = await openOwedOrder({ page, openOther, shop })
  const settle = page.getByRole('button', { name: 'Paid back another way' })
  const dialog = page.getByRole('dialog')
  const warning = dialog.getByText('the customer would have the money twice')
  await settle.click()
  await expect(dialog.getByText('Record it here first.')).toBeVisible()
  await expect(warning).toHaveCount(0)

  await reportDispute(`dp_${unique()}`, paymentId, 'warning_needs_response')
  await page.reload()
  await settle.click()
  await expect(warning).toBeVisible()
  await dialog.getByLabel('Reason').fill('Bank transfer')
  await dialog.getByRole('button', { name: 'Record €34.90' }).click()
  await expect(page.getByText('It is recorded. Now send €34.90 to the customer.')).toBeVisible()
})

test('an order with test money offers no payback in a shop with live keys', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const { customer, email, order, paymentId } = await openPaidOrder({ page, openOther, shop })
  await setRefunds(paymentId, 'failed')
  const params = { id: order.id }
  await call(page.request, api.admin.refundOrder, { params, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Broken', restock: false } })
  await call(customer.request, api.orders.withdraw, { params, body: { productIds: null } })

  // With test keys, all orders are tests. So nothing says it, and all of it can be tried.
  const paybacks = page.getByRole('button', { name: /^(Refund|Paid back another way)$/ })
  const badge = page.getByRole('main').getByText('Test', { exact: true })
  await page.reload()
  await expect(paybacks).toHaveCount(2)
  await expect(page.getByText('The customer is still owed €10.00')).toBeVisible()
  await expect(page.getByText(/^Pay back by/)).toBeVisible()
  await expect(badge).toHaveCount(0)

  await changeSettings(page, { stripePublishableKey: 'pk_live_browser_tests' })
  await page.reload()
  await expect(page.getByText('This is a test order', { exact: true })).toBeVisible()
  await expect(page.getByText('npm run cli -- delete-test-orders')).toBeVisible()
  await expect(badge).toBeVisible()
  await expect(page.getByText('This is a test order, so there is nothing to pay back.')).toBeVisible()
  await expect(page.getByText(/still owed|Pay back by|Start a new one/)).toHaveCount(0)
  await expect(paybacks).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Open in the Stripe Dashboard' })).toHaveAttribute('href', `https://dashboard.stripe.com/test/payments/${paymentId}`)

  // The request can still be closed, or the overview would count it until the order is deleted.
  await expect(page.getByText('Do not ship it.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close the request' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close the request' }).click()
  await expect(page.getByText('The request is closed.')).toBeVisible()
  await expect(page.getByText('Do not ship it.')).toBeVisible()
  await expect(paybacks).toHaveCount(0)

  await page.goto(`/admin/orders?search=${encodeURIComponent(email)}`)
  await expect(page.getByRole('row').filter({ hasText: order.number }).getByText('Test', { exact: true })).toBeVisible()
})

test('nothing is recorded while Stripe does not answer', async ({ page, openOther, shop }) => {
  const { order } = await openOwedOrder({ page, openOther, shop })
  await page.route(`**/api/admin/orders/${order.id}/refunds/outside`, (route) =>
    route.fulfill({ status: 503, json: { code: 'payment.unavailable', message: 'The payment service does not answer.' } }))
  await page.getByRole('button', { name: 'Paid back another way' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Bank transfer')
  await dialog.getByRole('button', { name: 'Record €34.90' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('The shop could not check the payment at Stripe, so nothing was recorded. Do not send the money yet. Try again in a minute.')
})

test('a refund that failed here and succeeded at Stripe is looked at before anybody pays again', async ({ page, openOther, shop }) => {
  const { email, paymentId } = await openOwedOrder({ page, openOther, shop })
  await setRefunds(paymentId, 'succeeded', true)
  await tellShop('refund.updated', { id: (await shop.orderOf(email)).refunds[0]?.stripeRefundId })
  await page.reload()
  await expect(page.getByText('A refund of €34.90 failed here, but not at Stripe')).toBeVisible()
  await expect(page.getByText('Do not start a new refund.')).toBeVisible()
  await expect(page.getByText('Start a new one.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Paid back another way' })).toBeVisible()
})

test('the overview leads to the orders that can be shipped, and to no others', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  await signUp(customer)
  const { id } = await shop.product()
  await signUpAdmin(page, shop)
  const [toShip, restocked] = [await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }]), await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])]
  await call(page.request, api.admin.refundOrder, { params: { id: restocked.id }, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Broken', restock: true } })
  // The customer is not promised a parcel either.
  await customer.goto(`/orders/${restocked.id}`)
  await expect(customer.getByText('This order will not be shipped.')).toBeVisible()
  await expect(customer.getByText('We paid back €10.00.')).toBeVisible()
  await expect(customer.getByText('when the parcel is on its way')).toHaveCount(0)
  await page.goto('/admin')
  await page.getByRole('link', { name: 'Orders to ship' }).click()
  await expect(page.getByRole('checkbox', { name: 'Only what has to be shipped' })).toBeChecked()
  await expect(page.getByRole('link', { name: toShip.number })).toBeVisible()
  await expect(page.getByRole('link', { name: restocked.number })).toHaveCount(0)
})

test('an admin removes a review of a product that is not for sale', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  await signUp(customer)
  const product = await shop.product()
  await placePaidOrder(customer.request, [{ productId: product.id, quantity: 1 }])
  await call(customer.request, api.catalog.saveReview, { params: { id: product.id }, body: { rating: 1, comment: 'Rude words' } })
  await signUpAdmin(page, shop)
  const { name, slug, brand, category, description, price, imageIds, version } = product
  await call(page.request, api.admin.updateProduct, { params: { id: product.id }, body: { name, slug, brand, category, description, price, imageIds, version, isActive: false } })

  await page.goto(`/admin/products/${product.id}`)
  const reviews = page.getByRole('region', { name: 'Reviews' })
  await expect(reviews.getByText('Rude words')).toBeVisible()
  await reviews.getByRole('button', { name: /^Remove the review/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(reviews.getByText('No reviews yet.')).toBeVisible()
})

test('a picture that needs a second try keeps its place, and there are never more than eight', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/products/new')
  const uploads: string[] = []
  const finished = new Set<string>()
  const lost = new Set(['0.png', '9.png'])
  // The names are in the pictures, which arrive as they are, each in one part.
  await page.route(/\/api\/admin\/images\/uploads/, (route) => {
    const [, id, step] = /uploads\/(\d+)\/(\w+)/.exec(route.request().url()) ?? []
    if (!id) return route.fulfill({ json: { id: String(uploads.push('')).padStart(24, '0'), partSize: 1024, partCount: 1 } })
    const index = Number(id) - 1
    if (step === 'finish') {
      finished.add(id)
      return route.fulfill({ json: { id: uploads[index]?.charAt(0).repeat(24) } })
    }
    const name = route.request().postData() ?? ''
    if (lost.has(name)) return route.abort()
    uploads[index] = name
    return route.fulfill({ status: 204 })
  })
  const add = (...names: string[]) => page.getByLabel('Add pictures').setInputFiles(names.map((name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(name) })))
  const pictures = page.locator('[data-picture]')
  const order = () => pictures.evaluateAll((all) => all.map((one) => one.getAttribute('data-picture')?.charAt(0)).join(''))

  await add('0.png', '1.png', '2.png')
  await expect(pictures).toHaveCount(2)
  lost.delete('0.png')
  await page.getByRole('button', { name: 'Try again: 0.png' }).click()
  await expect(pictures).toHaveCount(3)
  expect(await order()).toBe('012')

  await add('9.png', '3.png', '4.png', '5.png', '6.png')
  await expect(pictures).toHaveCount(7)
  await add('7.png')
  await expect(pictures).toHaveCount(8)
  await page.getByRole('button', { name: 'Try again: 9.png' }).click()
  await expect(page.getByRole('alert')).toHaveText('A product can have 8 pictures. To add another, remove one first.')
  expect(finished.size).toBe(8)
  lost.delete('9.png')
  await page.getByRole('button', { name: 'Remove picture 1' }).click()
  await page.getByRole('button', { name: 'Try again: 9.png' }).click()
  await expect(pictures).toHaveCount(8)
  expect(await order()).toBe('12934567')
})

test('a large picture arrives in parts, and only the one that gets lost is sent again', { tag: '@everywhere' }, async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/products/new')
  const parts: string[] = []
  await page.route('**/parts/*', async (route) => {
    parts.push(route.request().url().split('/').at(-1) ?? '')
    if (parts.length === 2) return route.abort()
    return route.continue()
  })
  // Noise, because a plain color would be a tiny file. A bit more than 2 MB, so three parts of 900 KB.
  const noise = { type: 'gaussian', mean: 128, sigma: 60 } as const
  const buffer = await sharp({ create: { width: 920, height: 920, channels: 3, background: '#336699', noise } }).png().toBuffer()
  expect(Math.ceil(buffer.length / (900 * 1024))).toBe(3)
  await page.getByLabel('Add pictures').setInputFiles({ name: 'noise.png', mimeType: 'image/png', buffer })
  await expect(page.getByText('Uploading… 33 %')).toBeVisible()
  // Only this is announced, and not every number.
  await expect(page.getByRole('list', { name: 'Uploads' }).getByRole('status')).toHaveText('Uploading…')
  const picture = page.getByRole('img', { name: 'Picture 1' })
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), 'the picture has arrived').toBeGreaterThan(0)
  expect(parts).toEqual(['0', '1', '1', '2'])
})

test('an empty file is refused like one that is no picture, and nothing is sent', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/products/new')
  let requests = 0
  await page.route(/\/api\/admin\/images/, (route) => {
    requests++
    return route.continue()
  })
  await page.getByLabel('Add pictures').setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) })
  await expect(page.getByRole('alert')).toHaveText('This file cannot be used. Choose a JPEG, PNG or WebP picture with at most 50 megapixels.')
  await expect(page.getByRole('button', { name: /^Dismiss/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Try again/ })).toHaveCount(0)
  expect(requests).toBe(0)
})

test('a proxy that refuses the parts is named, and a second try works once it is set right', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/products/new')
  await page.route('**/parts/*', (route) => route.fulfill({ status: 413, contentType: 'text/html', body: '<html><h1>413 Request Entity Too Large</h1></html>' }))
  await page.getByLabel('Add pictures').setInputFiles(PICTURE)
  await expect(page.getByRole('alert')).toHaveText(
    'The proxy in front of the shop refuses parts of this size. Lower PICTURE_PART_SIZE, or raise the limit of the proxy.',
  )
  await page.unroute('**/parts/*')
  await page.getByRole('button', { name: /^Try again/ }).click()
  await expect(page.getByRole('img', { name: 'Picture 1' })).toBeVisible()
})

test('a product keeps the pictures that it had before the limit was lowered, but gets no more', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  const imageIds: string[] = []
  for (let i = 0; i < 3; i++) {
    const response = await page.request.post('/api/admin/images', { data: await readFile(PICTURE), headers: { 'content-type': 'image/jpeg' } })
    imageIds.push((await response.json() as ImageDTO).id)
  }
  const { id } = await shop.product({ imageIds })
  const add = page.getByLabel('Add pictures')
  const pictures = page.locator('[data-picture]')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await changeSettings(page, { picturesPerProduct: 1, pictureMaxMb: 1, pictureMaxMegapixels: 1 })
  await page.goto(`/admin/products/${id}`)
  await expect(page.getByText('A product can have 1 picture. This one has 3 and can keep them. To add another, remove 3 first.')).toBeVisible()
  await expect(add).toBeDisabled()

  // The page still has the old setting: the server allows fewer than it thinks.
  await page.route(`**/api/admin/products/${id}`, (route) => (route.request().method() === 'PUT'
    ? route.fulfill({ status: 400, json: { code: 'generic.invalid_input', message: 'Some of the input is not valid.', fields: { imageIds: ['A product can have at most 2 pictures.'] } } })
    : route.fallback()))
  await page.getByRole('button', { name: 'Move picture 3 earlier' }).click()
  await save.click()
  await expect(add).toBeFocused()
  await expect(add).toHaveAccessibleDescription('A product can have at most 2 pictures.')
  await page.unroute(`**/api/admin/products/${id}`)

  await page.getByRole('button', { name: 'Remove picture 1' }).click()
  await expect(page.getByText('This one has 2 and can keep them.')).toBeVisible()
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.reload()
  await expect(pictures).toHaveCount(2)
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Remove picture 1' }).click()
  await expect(add).toBeEnabled()
  await expect(add).toHaveAccessibleDescription(/each at most 1 MB and 1 megapixel\. A product can have 1 picture\./)
  await add.setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') })
  await expect(page.getByRole('alert')).toHaveText('This file cannot be used. Choose a JPEG, PNG or WebP picture with at most 1 megapixel.')
})

test('with a limit of 0, the pages for admins speak of sold-out products', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  const { name } = await shop.product({ stock: 0 })
  await page.goto('/admin')
  await expect(page.getByRole('region', { name: 'Running out', exact: true })).toContainText('5 or fewer left.')
  await changeSettings(page, { lowStock: 0 })
  await page.reload()
  await expect(page.getByRole('region', { name: 'Sold out', exact: true })).toContainText('None left of these products.')
  await page.getByRole('region', { name: 'Sold-out products' }).getByRole('link', { name: 'All sold-out products' }).click()
  await expect(page.getByRole('checkbox', { name: 'Only sold out' })).toBeChecked()
  await expect(page.getByRole('link', { name })).toBeVisible()
})

test('the list of categories opens with the arrow keys, from both ends', async ({ page, shop }) => {
  for (const name of ['First', 'Last']) await shop.product({ category: `${name} ${unique()}` })
  await signUpAdmin(page, shop)
  await page.goto('/admin/products/new')
  const field = page.getByRole('combobox', { name: 'Category' })
  const options = page.getByRole('listbox', { name: 'Categories' }).getByRole('option')
  await field.focus()
  await page.keyboard.press('ArrowDown')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowUp')
  await expect(options.last()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  // As it can come from another program.
  await field.fill('Mugs\tand \u202Ecups')
  await expect(field).toHaveValue('Mugs and cups')
})

test('while a filter is being removed, the list does not say that there is nothing at all', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto(`/admin/users?search=${unique()}`)
  await expect(page.getByRole('heading', { name: 'No user matches' })).toBeVisible()
  let release = () => {}
  const isReleased = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/admin/users?*', async (route) => {
    await isReleased
    await route.continue()
  })
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL('/admin/users')
  await expect(page.locator('main [aria-busy="true"]')).toBeVisible()
  expect(await page.getByText('There is no user yet').count()).toBe(0)
  release()
  await expect(page.getByRole('row').nth(1)).toBeVisible()
})

test('an admin sees the payment as Stripe has it, and again after a refund', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''

  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders/${order.id}`)
  const payment = page.getByRole('region', { name: 'Payment' })
  /** The definition behind a term, as a screen reader finds it. */
  const row = (name: string) => payment.locator('dl > div').filter({ has: page.getByRole('term').getByText(name, { exact: true }) }).getByRole('definition')
  await expect(row('Status')).toHaveText('Paid')
  await expect(row('Payment method')).toHaveText('Visa ending in 4242')
  await expect(row('Charged')).toHaveText('€34.90')
  await expect(row('Refunded')).toHaveText('€0.00')
  await expect(row('Stripe fee')).toHaveText('€1.13')
  await expect(row('Net')).toHaveText('€33.77')
  await expect(row('Risk')).toHaveText('Normal')
  await expect(payment.getByRole('link', { name: 'Open the receipt' })).toHaveAttribute('href', `https://pay.stripe.com/receipts/${paymentId}`)
  await expect(payment.getByRole('link', { name: 'Open in the Stripe Dashboard' })).toHaveAttribute('href', `https://dashboard.stripe.com/test/payments/${paymentId}`)

  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Broken')
  await dialog.getByRole('button', { name: 'Refund €34.90' }).click()
  await expect(row('Refunded')).toHaveText('€34.90')
  // Stripe keeps its fee.
  await expect(row('Net')).toHaveText('-€1.13')
})

// The stand-in could only fail for all tests at once, so these two change the next answer on its way.
const changePayment = (page: Page, orderId: string, change: Partial<AdminPaymentDTO>) => page.route(`**/api/admin/orders/${orderId}/payment`, async (route) => {
  const response = await route.fetch()
  await route.fulfill({ response, json: { ...await response.json() as AdminPaymentDTO, ...change } })
}, { times: 1 })
const failPayment = (page: Page, orderId: string) => page.route(`**/api/admin/orders/${orderId}/payment`, (route) =>
  route.fulfill({ status: 502, json: { code: 'payment.unavailable', message: 'The payment service does not answer. Please try again in a minute.' } }), { times: 1 })

test('an admin sees where a payment is that has not arrived', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const items = [{ productId: id, quantity: 1 }]
  const order = await placeOrder(customer.request, items)
  await signUpAdmin(page, shop)
  const payment = page.getByRole('region', { name: 'Payment' })
  const refresh = payment.getByRole('button', { name: 'Refresh' })
  await page.goto(`/admin/orders/${order.id}`)
  await expect(payment.getByText('This order has no payment at Stripe.')).toBeVisible()
  await expect(payment.getByRole('link')).toHaveCount(0)
  // Also without a payment, an error can be tried again.
  await failPayment(page, order.id)
  await page.reload()
  await expect(payment.getByRole('alert')).toBeVisible()
  await expect(payment.getByRole('link')).toHaveCount(0)
  await refresh.focus()
  await page.keyboard.press('Enter')
  await expect(payment.getByText('This order has no payment at Stripe.')).toBeVisible()
  await expect(refresh).toBeFocused()

  await call(customer.request, api.orders.startPayment, { params: { id: order.id } })
  await page.reload()
  await expect(payment.getByText('The customer has not tried to pay.')).toBeVisible()

  await setPayment((await shop.orderOf(email)).paymentIntentId ?? '', 'requires_payment_method', 'Your card was declined.')
  await refresh.click()
  await expect(payment.getByText('Visa ending in 4242')).toBeVisible()
  await expect(payment.getByText('€0.00')).toBeVisible()
  await expect(payment.getByText('Stripe fee')).toHaveCount(0)

  // When the approval of the bank fails, Stripe knows an error but no charge.
  await call(customer.request, api.orders.refreshPayment, { params: { id: order.id } })
  await changePayment(page, order.id, { charge: null })
  await page.reload()
  await expect(payment.getByText('The last payment attempt failed: Your card was declined.')).toBeVisible()
  await expect(payment.getByText('Waiting for payment')).toBeVisible()
  await expect(payment.getByText('The customer has not tried to pay.')).toHaveCount(0)

  await payOrder(customer.request, order.id, 'processing')
  await page.reload()
  await expect(payment.getByText('With the bank')).toBeVisible()
  await expect(payment.getByText('SEPA Direct Debit')).toBeVisible()
  await expect(payment.getByText('Not rated by Stripe')).toBeVisible()
})

test('what Stripe does not tell about a payment is named, and the order works without it', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  await signUp(customer)
  const { id } = await shop.product()
  const order = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  await signUpAdmin(page, shop)
  const payment = page.getByRole('region', { name: 'Payment' })
  const refresh = payment.getByRole('button', { name: 'Refresh' })
  const heard = payment.getByRole('status').filter({ hasText: 'The payment is up to date.' })

  await failPayment(page, order.id)
  await page.goto(`/admin/orders/${order.id}`)
  await expect(payment.getByRole('alert')).toHaveText('The payment service does not answer. Please try again in a minute.')
  // The shop knows it without Stripe.
  await expect(payment.getByText('Visa ending in 4242')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toBeVisible()
  await expect(heard).toHaveCount(0)
  await refresh.focus()
  await page.keyboard.press('Enter')
  await expect(payment.getByText('€33.77')).toBeVisible()
  await expect(heard).toHaveCount(1)
  await expect(payment.getByRole('alert')).toHaveCount(0)
  await expect(refresh).toBeFocused()

  const cases: { answer: Partial<AdminPaymentDTO>; text: string; missing: string[] }[] = [
    {
      answer: { charge: null, fee: null, left: null, notRead: { part: 'charge', reason: 'notAllowed' } },
      text: 'give the key write access to Charges and Refunds.',
      missing: ['Charged', 'Stripe fee', 'Net'],
    },
    {
      answer: { charge: null, fee: null, left: null, notRead: { part: 'charge', reason: 'noAnswer' } },
      text: 'Stripe did not send the amounts, fee, risk and receipt.',
      missing: ['Charged', 'Stripe fee', 'Net'],
    },
    {
      answer: { fee: null, left: null, notRead: { part: 'fee', reason: 'notAllowed' } },
      text: 'give the key read access to Balance.',
      missing: ['Stripe fee', 'Net'],
    },
    {
      answer: { fee: null, left: null, notRead: { part: 'fee', reason: 'noAnswer' } },
      text: 'Stripe did not send the fee, so the net amount is missing too.',
      missing: ['Stripe fee', 'Net'],
    },
    {
      answer: { fee: null, left: null },
      text: 'Not available yet. Stripe can take up to an hour to report it.',
      missing: ['Net'],
    },
    {
      answer: { fee: { amount: 132, currency: 'usd' }, left: null },
      text: 'Unknown, because the fee is in USD',
      missing: [],
    },
    {
      answer: { left: null },
      text: 'Unknown, because the customer disputed the payment',
      missing: [],
    },
    {
      answer: { state: 'unknown', charge: null, fee: null, left: null },
      text: 'Stripe does not know this payment.',
      missing: ['Charged'],
    },
  ]
  for (const { answer, text, missing } of cases) {
    await test.step(text, async () => {
      await changePayment(page, order.id, answer)
      await refresh.click()
      await expect(payment.getByText(text)).toBeVisible()
      for (const name of missing) await expect(payment.getByRole('term').getByText(name, { exact: true })).toHaveCount(0)
      await expect(payment.getByText('Visa ending in 4242')).toBeVisible()
    })
  }
})

test('a customer never gets what admins see of a payment', async ({ page, shop }) => {
  const email = await signUp(page)
  const { id } = await shop.product()
  const order = await placePaidOrder(page.request, [{ productId: id, quantity: 1 }])
  const paymentId = (await shop.orderOf(email)).paymentIntentId ?? ''
  const answers: Promise<string>[] = []
  const asked: string[] = []
  page.on('response', (response) => {
    if (!response.url().includes('/api/')) return
    asked.push(new URL(response.url()).pathname)
    answers.push(response.text())
  })
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByText('Visa ending in 4242')).toBeVisible()
  const seen = [await page.content(), ...await Promise.all(answers)].join('\n')
  expect(asked).toContain(`/api/orders/${order.id}`)
  expect(asked.filter((path) => path.startsWith('/api/admin'))).toEqual([])
  for (const secret of [paymentId, 'paymentIntentId', 'receiptUrl', 'pay.stripe.com', 'dashboard.stripe.com', '"risk"', '"fee"', '€1.13']) expect(seen, secret).not.toContain(secret)

  // Neither the page of the admins nor the endpoint behind it.
  await page.goto(`/admin/orders/${order.id}`)
  await expect(page.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Payment' })).toHaveCount(0)
  expect((await page.request.get(`/api/admin/orders/${order.id}/payment`)).status()).toBe(403)
})
