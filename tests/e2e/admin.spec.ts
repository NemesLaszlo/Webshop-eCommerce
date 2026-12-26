import { PICTURE, StripeStandIn } from './support/app.ts'
import { SHOP_URL } from './support/settings.ts'
import { api } from '@webshop/shared'
import { call, placePaidOrder, unique } from './support/shop.ts'
import { readPayment } from './support/stripe.ts'
import { expect, signIn, signUp, signUpAdmin, test } from './support/test.ts'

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
  await change('Add', '4')
  await expect(stock.getByText('Added 4.')).toBeVisible()
  await expect(stock.getByText('7 in stock now')).toBeVisible()
  release()
  await arrived
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)))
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
