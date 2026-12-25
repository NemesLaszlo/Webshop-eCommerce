import { StripeStandIn } from '../../backend/tests/support/stripeStandIn.ts'
import { PICTURE } from './support/app.ts'
import { SHOP_URL } from './support/settings.ts'
import { placePaidOrder, unique } from './support/shop.ts'
import { readPayment } from './support/stripe.ts'
import { expect, signUp, signUpAdmin, test } from './support/test.ts'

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
  await expect(customer.getByText(/Shipped with GLS .* Tracking number: TRACK-123/)).toBeVisible()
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

test('an admin sees on the overview that a payment is disputed, and finds the order', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const { id } = await shop.product()
  const disputed = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  const { paymentIntentId } = await shop.orderOf(email)
  const ordinary = await placePaidOrder(customer.request, [{ productId: id, quantity: 1 }])
  const dispute = { id: `dp_${unique()}`, payment_intent: paymentIntentId, reason: 'fraudulent', status: 'needs_response' }
  expect(await new StripeStandIn().sendEvent(SHOP_URL, 'charge.dispute.created', dispute)).toBe(200)

  await signUpAdmin(page, shop)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  await expect(page.getByText(/^\d+ orders? with an open dispute\./)).toBeVisible()
  await page.getByRole('link', { name: 'See what needs attention' }).click()

  await expect(page.getByRole('checkbox', { name: 'Only what needs attention' })).toBeChecked()
  const link = page.getByRole('link', { name: disputed.number })
  await expect(link).toBeVisible()
  await expect(page.getByRole('link', { name: ordinary.number })).toHaveCount(0)
  await link.click()
  await expect(page).toHaveURL(new RegExp(`/admin/orders/${disputed.id}$`))
  await expect(page.getByText('Dispute opened')).toBeVisible()
})
