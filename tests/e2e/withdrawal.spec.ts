import type { Page } from '@playwright/test'
import { api, type OrderDTO } from '@webshop/shared'
import { ADDRESS, call, payOrder, placeOrder, placePaidOrder, PASSWORD, unique, type Shop } from './support/shop.ts'
import { reportDispute } from './support/stripe.ts'
import { expect, signIn, signUp, signUpAdmin, test } from './support/test.ts'

const LINK = 'Withdraw from contract here'
const RECEIPT = 'We received your withdrawal'
const main = (page: Page) => page.getByRole('main')
const linkOnOrder = (page: Page) => main(page).getByRole('link', { name: LINK, exact: true })
const confirm = (page: Page) => main(page).getByRole('button', { name: 'Confirm withdrawal', exact: true })
const notice = (page: Page) => main(page).getByText(/^The customer withdrew from (this order|a part of this order)$/).locator('..')

const orderFor = async (page: Page, shop: Shop, lineCount = 1): Promise<OrderDTO> => {
  const items = []
  for (let i = 0; i < lineCount; i++) items.push({ productId: (await shop.product()).id, quantity: i + 1 })
  return placePaidOrder(page.request, items)
}
const withdraw = (page: Page, { id }: OrderDTO, productIds: string[] | null = null) => call(page.request, api.orders.withdraw, { params: { id }, body: { productIds } })

const fillForm = async (page: Page, { name = ADDRESS.name, orderNumber, email }: { name?: string; orderNumber: string; email: string }) => {
  await page.getByRole('textbox', { name: 'Name' }).fill(name)
  await page.getByRole('textbox', { name: 'Order number' }).fill(orderNumber)
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
}

test('every page leads to the form to withdraw, with the words of the directive', async ({ page, shop }) => {
  const link = page.getByRole('contentinfo').getByRole('link', { name: LINK, exact: true })
  for (const path of ['/', '/cart', '/login', '/nothing']) {
    await page.goto(path)
    await expect(link).toHaveCount(1)
  }
  await link.click()
  await expect(page).toHaveURL(/\/withdraw$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Withdraw from contract' })).toBeVisible()
  await expect(confirm(page)).toHaveText('Confirm withdrawal')
  await expect(main(page).getByText('This form is for a whole order. For single items, sign in and use the link there, or write to us.')).toBeVisible()

  const email = await signUpAdmin(page, shop)
  for (const path of ['/admin', '/admin/orders', '/account']) {
    await page.goto(path)
    await expect(link).toHaveCount(1)
  }
  await link.click()
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Admin')
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue(email)
  await expect(page.getByRole('textbox', { name: 'Order number' })).toHaveValue('')
})

test('a customer withdraws from an order with two clicks, and gets the confirmation', { tag: '@everywhere' }, async ({ page, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop, 2)
  await page.goto(`/orders/${order.id}`)
  await linkOnOrder(page).click()
  await expect(page).toHaveURL(new RegExp(`/withdraw\\?order=${order.id}$`))
  for (const text of [ADDRESS.name, order.number, email]) await expect(main(page).getByText(text)).toBeVisible()
  const items = page.getByRole('group', { name: 'Items that you withdraw from' }).getByRole('checkbox')
  await expect(items).toHaveCount(2)
  for (const item of await items.all()) await expect(item).toBeChecked()
  await expect(main(page).getByRole('button')).toHaveCount(1)
  await expect(confirm(page)).toHaveText('Confirm withdrawal')
  await expect(confirm(page).locator('svg')).toHaveCount(0)
  await confirm(page).click()

  await expect(page).toHaveURL(new RegExp(`/orders/${order.id}$`))
  await expect(main(page)).toBeFocused()
  await expect(main(page).getByText(/^You withdrew from this order\. /)).toContainText(`The confirmation went to ${email}.`)
  await expect(linkOnOrder(page)).toHaveCount(0)
  await expect(main(page).getByText('This order is not sent while the shop looks at your withdrawal.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Progress' })).not.toContainText('Not shipped')

  const mail = await shop.mailTo(email, `${RECEIPT} from order ${order.number}`)
  const [stated] = (await shop.orderOf(email)).withdrawals ?? []
  if (!stated) throw new Error('Nothing was recorded')
  expect(mail).toContain(new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeStyle: 'long', timeZone: 'UTC' }).format(stated.statedAt))
  expect(mail).toContain('Withdrawn from: the whole order')
  // The page of the withdrawal does not wait behind the Back button.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/orders/${order.id}$`))
})

test('the link is there for every order that the server takes a withdrawal for, and the page says why for the others', async ({ page, openOther, shop }) => {
  const admin = await openOther()
  await signUpAdmin(admin, shop)
  await signUp(page)
  const adminDoes = {
    ship: (id: string) => call(admin.request, api.admin.shipOrder, { params: { id }, body: { carrier: 'GLS', trackingNumber: '' } }),
    deliver: (id: string) => call(admin.request, api.admin.deliverOrder, { params: { id } }),
  }
  const [shipped, delivered, refunded, canceled] = [await orderFor(page, shop), await orderFor(page, shop), await orderFor(page, shop), await placeOrder(page.request, [{ productId: (await shop.product()).id, quantity: 1 }])]
  await adminDoes.ship(shipped.id)
  await adminDoes.ship(delivered.id)
  await adminDoes.deliver(delivered.id)
  await call(admin.request, api.admin.refundOrder, { params: { id: refunded.id }, body: { refundId: crypto.randomUUID(), amount: refunded.totals.total, reason: 'Broken', restock: false } })
  await call(page.request, api.orders.cancel, { params: { id: canceled.id } })
  for (const { id } of [shipped, delivered]) {
    await page.goto(`/orders/${id}`)
    await expect(linkOnOrder(page)).toHaveAttribute('href', `/withdraw?order=${id}`)
  }

  const check = async ({ id }: OrderDTO, reason: string) => {
    await page.goto(`/orders/${id}`)
    await expect(page.getByRole('region', { name: 'Items' })).toBeVisible()
    await expect(linkOnOrder(page)).toHaveCount(0)
    await page.goto(`/withdraw?order=${id}`)
    await expect(main(page).getByText(reason)).toBeVisible()
    await expect(confirm(page)).toHaveCount(0)
    await expect(main(page).getByRole('link', { name: 'Back to the order' })).toHaveAttribute('href', `/orders/${id}`)
  }
  await check(refunded, 'This order was refunded, so there is nothing to withdraw from.')
  await check(canceled, 'This order was canceled, so there is nothing to withdraw from.')
  const unpaid = await placeOrder(page.request, [{ productId: (await shop.product()).id, quantity: 1 }])
  await check(unpaid, 'This order is waiting for your payment, so you can simply cancel it on its page.')
  await payOrder(page.request, unpaid.id, 'processing')
  await check(unpaid, 'Your bank is still working on the payment. To withdraw now, write to us.')
  await withdraw(page, shipped)
  await check(shipped, 'You withdrew from this order. Your latest statement arrived on ')
})

test('a customer withdraws from single items, but not from none', { tag: '@everywhere' }, async ({ page, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop, 2)
  const [first, second] = order.lines
  if (!first || !second) throw new Error('The order needs two lines')
  await page.goto(`/withdraw?order=${order.id}`)
  const boxes = [page.getByRole('checkbox', { name: first.name }), page.getByRole('checkbox', { name: second.name })] as const
  for (const box of boxes) await box.uncheck()
  await confirm(page).click()
  await expect(main(page).getByText('Choose at least one item.')).toBeVisible()
  await expect(boxes[0]).toBeFocused()
  await expect(boxes[0]).toHaveAccessibleDescription('Choose at least one item.')
  expect((await shop.orderOf(email)).withdrawals ?? []).toEqual([])

  await boxes[1].check()
  await expect(main(page).getByText('Choose at least one item.')).toHaveCount(0)
  await confirm(page).click()
  await expect(main(page).getByText(/^You withdrew from a part of this order\. /)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Withdrawal' }).getByRole('listitem')).toHaveText([`2 × ${second.name}`])
  expect(await shop.mailTo(email, RECEIPT)).toContain(`2 × ${second.name}`)

  const single = await orderFor(page, shop)
  await page.goto(`/withdraw?order=${single.id}`)
  await expect(confirm(page)).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
})

test('a customer adds items to an open withdrawal, and the admin sees the days since the first one', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop, 4)
  const [first, second, third, fourth] = order.lines
  if (!first || !second || !third || !fourth) throw new Error('The order needs four lines')
  await withdraw(page, order, [first.productId])
  await shop.ageWithdrawal(order.id, 10)

  await page.goto(`/orders/${order.id}`)
  await expect(main(page).getByText('You can still withdraw from the other items too:')).toBeVisible()
  await linkOnOrder(page).click()
  await expect(main(page).getByRole('heading', { name: 'Already withdrawn' })).toBeVisible()
  await expect(main(page).getByText(first.name)).toBeVisible()
  await expect(page.getByRole('checkbox', { name: first.name })).toHaveCount(0)
  const boxes = page.getByRole('group', { name: 'Items that you add' }).getByRole('checkbox')
  await expect(boxes).toHaveCount(3)
  // What is confirmed cannot be taken back, so nothing is ticked that nobody chose.
  for (const box of await boxes.all()) await expect(box).not.toBeChecked()
  await confirm(page).click()
  await expect(main(page).getByText('Choose at least one item.')).toBeVisible()
  await boxes.nth(1).check()
  await confirm(page).click()

  await expect(page).toHaveURL(new RegExp(`/orders/${order.id}$`))
  const statement = page.getByRole('region', { name: 'Withdrawal' })
  await expect(statement.getByRole('listitem')).toHaveText([`1 × ${first.name}`, `3 × ${third.name}`])
  const mails = await shop.mailsTo(email, RECEIPT)
  expect(mails).toHaveLength(2)
  for (const text of [`1 × ${first.name}`, `3 × ${third.name}`]) expect(mails[1]).toContain(text)
  const saved = (await shop.orderOf(email)).withdrawals ?? []
  expect(saved.map(({ isOpen }) => isOpen)).toEqual([false, true])

  const admin = await openOther()
  await signUpAdmin(admin, shop)
  await admin.goto(`/admin/orders/${order.id}`)
  await expect(notice(admin).getByRole('listitem')).toHaveText([`1 × ${first.name}`, `3 × ${third.name}`])
  const due = new Date(saved[0]?.statedAt ?? 0)
  due.setUTCDate(due.getUTCDate() + 14)
  await expect(notice(admin)).toContainText(`Pay back by ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(due)}, 14 days after the first statement of this request.`)
  await expect(main(admin).getByText(new RegExp(`^The customer withdrew on .+ from 1 × ${first.name}\\. A later statement added to it\\.$`))).toBeVisible()

  await admin.getByRole('button', { name: 'Close the request' }).click()
  await expect(admin.getByRole('dialog')).toContainText('This also ends what the customer withdrew from before in this request.')
  await admin.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

  // The last item has no choice, and with it nothing is left to add.
  await withdraw(page, order, [second.productId])
  await page.goto(`/withdraw?order=${order.id}`)
  await expect(main(page).getByRole('heading', { name: 'Item that you add' })).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await confirm(page).click()
  await expect(main(page).getByText(/^You withdrew from this order\. /)).toBeVisible()
  await expect(linkOnOrder(page)).toHaveCount(0)

  // This page still shows an older statement. Closing that one must not close the newest.
  await admin.getByRole('button', { name: 'Close the request' }).click()
  await admin.getByRole('dialog').getByRole('button', { name: 'Close the request' }).click()
  await expect(admin.getByRole('alert')).toContainText('The customer has withdrawn again since, and that request is still open.')
  await expect(notice(admin)).toContainText('The customer withdrew from this order')
  await expect(main(admin).getByText(/A later statement added to it\.$/)).toHaveCount(3)
})

test('the form takes the whole order while a part of it is withdrawn', async ({ page, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop, 2)
  await withdraw(page, order, [order.lines[0]?.productId ?? ''])
  await page.goto('/withdraw')
  await fillForm(page, { orderNumber: order.number, email })
  await confirm(page).click()
  await expect(confirm(page)).toHaveCount(0)
  expect(await shop.mailsTo(email, RECEIPT)).toHaveLength(2)
  await page.goto(`/orders/${order.id}`)
  await expect(main(page).getByText(/^You withdrew from this order\. /)).toBeVisible()
})

test('a visitor withdraws with a form that never says whether there is such an order', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const order = await orderFor(customer, shop, 2)
  await page.goto('/withdraw')
  await fillForm(page, { name: 'see evil.example', orderNumber: '99', email })
  let requestCount = 0
  page.on('request', (request) => { if (request.url().endsWith('/api/withdrawals')) requestCount++ })
  await confirm(page).click()
  await expect(main(page).getByText(/^Write only the name, without digits/)).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused()
  expect(requestCount).toBe(0)

  const answerFor = async (orderNumber: string) => {
    await fillForm(page, { orderNumber, email })
    await confirm(page).click()
    const answer = main(page).getByRole('status').filter({ hasText: 'If we found a paid order' })
    await expect(answer).toContainText('we may not have recorded your withdrawal')
    await expect(main(page)).toBeFocused()
    await expect(confirm(page)).toHaveCount(0)
    return (await answer.innerText()).replace(orderNumber, 'NUMBER')
  }
  const wrong = await answerFor('99')
  expect(await shop.mailsTo(email, RECEIPT)).toHaveLength(0)
  // What was typed is still there, to look for the mistake.
  await page.getByRole('button', { name: 'Back to the form' }).click()
  await expect(page.getByRole('textbox', { name: 'Order number' })).toHaveValue('99')
  expect(await answerFor(order.number)).toBe(wrong)
  expect(await shop.mailTo(email, RECEIPT)).toContain(`Name given in the form: ${ADDRESS.name}`)
  expect(await shop.mailsTo(email, RECEIPT)).toHaveLength(1)
})

test('somebody without the right to see an order gets the form, and can sign in to come back', async ({ page, openOther, shop }) => {
  const owner = await openOther()
  const email = await signUp(owner)
  const order = await orderFor(owner, shop)
  await page.goto(`/withdraw?order=${order.id}`)
  await expect(page.getByRole('textbox', { name: 'Order number' })).toHaveValue('')
  await expect(main(page)).not.toContainText(order.number)
  await main(page).getByRole('link', { name: 'sign in' }).click()
  await signIn(page, email)
  await expect(page).toHaveURL(new RegExp(`/withdraw\\?order=${order.id}$`))
  await expect(main(page).getByText(order.number)).toBeVisible()

  await signUp(page)
  for (const id of [order.id, '0'.repeat(24), 'letters', '..', '']) {
    await page.goto(`/withdraw?order=${id}`)
    await expect(page.getByRole('textbox', { name: 'Order number' })).toHaveValue('')
    await expect(main(page)).not.toContainText(order.number)
  }
})

test('when the answer to a withdrawal is lost, the next click finds it, and a refusal is shown with what is true now', async ({ page, openOther, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop, 2)
  const loseAnswer = () => page.route(`**/api/orders/${order.id}/withdrawal`, async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await page.goto(`/withdraw?order=${order.id}`)
  await loseAnswer()
  await confirm(page).click()
  await expect(main(page).getByRole('alert')).toHaveText('The shop cannot be reached. Please check your connection.')
  await expect(main(page)).not.toContainText('You withdrew')
  await confirm(page).click()
  await expect(main(page).getByText(/^You withdrew from this order\. /)).toBeVisible()
  expect((await shop.orderOf(email)).withdrawals).toHaveLength(1)
  expect(await shop.mailsTo(email, RECEIPT)).toHaveLength(1)

  // The shop pays everything back while the page is open to add an item.
  const next = await orderFor(page, shop, 2)
  await withdraw(page, next, [next.lines[0]?.productId ?? ''])
  await page.goto(`/withdraw?order=${next.id}`)
  await expect(confirm(page)).toBeVisible()
  const admin = await openOther()
  await signUpAdmin(admin, shop)
  await call(admin.request, api.admin.refundOrder, { params: { id: next.id }, body: { refundId: crypto.randomUUID(), amount: next.totals.total, reason: 'Withdrawal', restock: false } })
  await confirm(page).click()
  await expect(main(page).getByRole('alert')).toHaveText('The money of this order went back already.')
  await expect(main(page).getByText(/^You withdrew from a part of this order\. /)).toBeVisible()
  await expect(confirm(page)).toHaveCount(0)
  await expect(main(page)).toBeFocused()
  expect((await shop.orderOf(email)).withdrawals).toHaveLength(1)
})

test('nothing says that a withdrawal arrived unless the server took it', async ({ page, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop)
  const address = '**/api/withdrawals'
  await page.goto('/withdraw')
  await page.getByRole('textbox', { name: 'Order number' }).fill(order.number)
  const error = main(page).getByRole('alert')
  const check = async (text: string) => {
    await confirm(page).click()
    await expect(error).toHaveText(text)
    await expect(main(page)).not.toContainText('is recorded')
    await expect(page.getByRole('textbox', { name: 'Order number' })).toHaveValue(order.number)
    await page.unroute(address)
  }
  await page.route(address, (route) => route.abort())
  await check('The shop cannot be reached. Please check your connection.')
  await page.route(address, (route) => route.fulfill({ status: 429, json: { code: 'generic.too_many_requests', message: 'Too many attempts. Please wait a while, then try again.' } }))
  await check('Too many attempts. Please wait a while, then try again. Your withdrawal is not recorded yet. You can also open the order and withdraw there, or write to us.')
  // The version before does not know the address.
  await page.route(address, (route) => route.fulfill({ status: 404, json: { code: 'generic.not_found', message: 'There is nothing at this address.' } }))
  await check('There is nothing at this address.')
  expect((await shop.orderOf(email)).withdrawals ?? []).toEqual([])
})

test('when the session ends on the page from the order, the form takes its place', async ({ page, shop }) => {
  const email = await signUp(page)
  const order = await orderFor(page, shop)
  await page.goto(`/withdraw?order=${order.id}`)
  await expect(confirm(page)).toBeVisible()
  await call(page.request, api.account.logout, {})
  await confirm(page).click()
  await expect(main(page).getByText('Your session ended. Sign in again, or use this form.')).toBeVisible()
  await expect(main(page)).toBeFocused()
  await expect(main(page)).not.toContainText('recorded')
  // What belonged to the last person is gone.
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('')
  expect((await shop.orderOf(email)).withdrawals ?? []).toEqual([])
})

test('the keyboard alone is enough to withdraw from one of two items', async ({ page, shop }) => {
  await signUp(page)
  const items = [{ productId: (await shop.product({ name: `${'Long'.repeat(27)} ${unique()}` })).id, quantity: 1 }, { productId: (await shop.product()).id, quantity: 1 }]
  const order = await placePaidOrder(page.request, items)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(`/orders/${order.id}`)
  await linkOnOrder(page).focus()
  await page.keyboard.press('Enter')
  const boxes = page.getByRole('checkbox')
  await expect(boxes).toHaveCount(2)
  await expect(main(page)).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(boxes.first()).toBeFocused()
  await page.keyboard.press('Space')
  await expect(boxes.first()).not.toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(confirm(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(main(page).getByText(/^You withdrew from a part of this order\. /)).toBeVisible()
})

test('an admin sees a withdrawal and until when to decide, closes it, and the order can be shipped', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const order = await orderFor(customer, shop, 2)
  const [, second] = order.lines
  if (!second) throw new Error('The order needs two lines')
  await withdraw(customer, order, [second.productId])

  await signUpAdmin(page, shop)
  await page.goto('/admin')
  await expect(page.getByRole('region', { name: 'Needs attention' }).getByText(/^\d+ orders? with a withdrawal\. Pay back or close the request within 14 days of the statement\.$/)).toBeVisible()
  await page.getByRole('link', { name: 'See what needs attention' }).click()
  const row = page.getByRole('row').filter({ hasText: order.number })
  await expect(row).toContainText('Withdrawn')
  await row.getByRole('link', { name: order.number }).click()

  await expect(notice(page)).toContainText('The customer withdrew from a part of this order')
  await expect(notice(page)).toContainText(`through the account. The confirmation went to ${email}.`)
  await expect(notice(page).getByRole('listitem')).toHaveText([`2 × ${second.name}`])
  const [stated] = (await shop.orderOf(email)).withdrawals ?? []
  const due = new Date(stated?.statedAt ?? 0)
  due.setUTCDate(due.getUTCDate() + 14)
  await expect(notice(page)).toContainText(`Pay back by ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(due)}, 14 days after the statement.`)
  await expect(notice(page)).toContainText('Then close the request, so that the rest can be shipped.')
  await expect(notice(page)).not.toContainText('You may wait until the goods are back')
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('not all items go back into stock. Add them under Products.')).toBeVisible()
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await dialog.getByLabel('Amount in EUR').fill('50.00')
  await dialog.getByLabel('Reason').fill('Withdrawal')
  await dialog.getByRole('button', { name: 'Refund €50.00' }).click()
  await expect(page.getByText('The money is paid back, and the customer gets an email.')).toBeVisible()

  await page.getByRole('button', { name: 'Close the request' }).click()
  await expect(dialog).toContainText('The customer gets no email about it, so write to them.')
  await expect(dialog).toContainText('After that, the order waits to be shipped again.')
  await expect(dialog).not.toContainText('This also ends')
  await dialog.getByRole('button', { name: 'Close the request' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'The request is closed. The order waits to be shipped again.' })).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await expect(main(page).getByText(/^The customer withdrew on .+ The request was closed on .+ by Admin\.$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mark as shipped' })).toBeVisible()

  await customer.goto(`/orders/${order.id}`)
  await expect(main(customer).getByText(/^You withdrew from a part of this order\. .+ The shop closed this request on /)).toBeVisible()
  await linkOnOrder(customer).click()
  await confirm(customer).click()
  await expect(main(customer).getByText(/^You withdrew from this order\. .+ The confirmation went to /)).toBeVisible()
  await page.reload()
  await expect(notice(page)).toContainText('The customer withdrew from this order')
  await expect(main(page).getByText(/^The customer withdrew on .+ by Admin\.$/)).toHaveCount(1)
})

test('an admin with an old page does not close a statement that nobody has read', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  await signUp(customer)
  const order = await orderFor(customer, shop)
  const first = await withdraw(customer, order)
  await signUpAdmin(page, shop)
  await page.goto(`/admin/orders/${order.id}`)
  await expect(notice(page)).toBeVisible()
  await call(page.request, api.admin.closeWithdrawal, { params: { id: order.id }, body: { statedAt: first.withdrawal?.statedAt ?? '' } })
  await withdraw(customer, order)

  await page.getByRole('button', { name: 'Close the request' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close the request' }).click()
  await expect(page.getByRole('alert')).toContainText('The customer has withdrawn again since, and that request is still open.')
  await expect(notice(page)).toBeVisible()
  await expect(main(page).getByText(/^The customer withdrew on /)).toHaveCount(1)
})

test('an admin reads what to do for each kind of order, as in the guide', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  await signUpAdmin(page, shop)
  const ship = (id: string) => call(page.request, api.admin.shipOrder, { params: { id }, body: { carrier: 'GLS', trackingNumber: '' } })

  const whole = await orderFor(customer, shop)
  await withdraw(customer, whole)
  await page.goto(`/admin/orders/${whole.id}`)
  await expect(notice(page)).toContainText('Refund the whole amount, and tick that all items go back into stock.')
  await expect(notice(page)).toContainText('If the customer has no right to withdraw, close the request and write to them.')

  // Somebody who pays by bank transfer now may lose the money twice, so nothing presses them, also after the day.
  await shop.ageWithdrawal(whole.id, 15)
  await page.reload()
  await expect(notice(page)).toContainText('The day to pay back is over.')
  const late = await notice(page).locator('..').getAttribute('class') ?? ''
  const { paymentIntentId } = await shop.orderOf(email)
  await reportDispute(`dp_${unique()}`, paymentIntentId ?? '', 'needs_response')
  await page.reload()
  await expect(notice(page)).toContainText("The customer's bank decides first. Pay nothing back until then.")
  for (const text of ['Refund the whole amount', 'The day to pay back is over.']) await expect(notice(page)).not.toContainText(text)
  await expect(notice(page).locator('..')).not.toHaveClass(late)

  // The refund of a part ends nothing. Without the last step, the order would turn red after the day.
  const part = await orderFor(customer, shop, 2)
  await ship(part.id)
  await withdraw(customer, part, [part.lines[0]?.productId ?? ''])
  await call(page.request, api.admin.refundOrder, { params: { id: part.id }, body: { refundId: crypto.randomUUID(), amount: 2_500, reason: 'Withdrawal', restock: false } })
  await page.goto(`/admin/orders/${part.id}`)
  await expect(notice(page)).toContainText('add them under Products when they are back. Then close the request, or it stays under "Needs attention".')
  await page.getByRole('button', { name: 'Close the request' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close the request' }).click()
  await expect(page.getByRole('status').filter({ hasText: /^The request is closed\.$/ })).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
})

test('an admin sees who withdrew without a sign-in, when it is late, and when nothing is left to pay back', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const order = await orderFor(customer, shop)
  await signUpAdmin(page, shop)
  await call(page.request, api.admin.shipOrder, { params: { id: order.id }, body: { carrier: 'GLS', trackingNumber: '' } })
  await call(customer.request, api.orders.withdrawByNumber, { body: { name: 'Anna K.', orderNumber: order.number, email } })
  await page.goto(`/admin/orders/${order.id}`)
  await expect(notice(page)).toContainText(`through the form without a sign-in. The confirmation went to ${email}.`)
  await expect(notice(page)).toContainText('Name in the form: Anna K.')
  await expect(notice(page)).toContainText('You may wait until the goods are back or the customer shows that they sent them.')
  await expect(notice(page)).toContainText('If you keep a part of the money, close the request after the refund.')
  await expect(notice(page)).not.toContainText('Refund only these items')
  await expect(notice(page)).not.toContainText('The day to pay back is over.')
  await shop.ageWithdrawal(order.id, 15)
  await page.reload()
  await expect(notice(page)).toContainText('The day to pay back is over.')

  await page.getByRole('button', { name: 'Refund' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason').fill('Withdrawal')
  await dialog.getByRole('checkbox', { name: /^Put all items of this order back into stock/ }).check()
  await dialog.getByRole('button', { name: 'Refund €34.90' }).click()
  await expect(notice(page)).toContainText('Nothing is left to pay back.')
  await expect(notice(page)).not.toContainText('Pay back by')
  await expect(page.getByRole('button', { name: 'Close the request' })).toHaveCount(0)

  // After the account is deleted and the years are over, nobody can be named any more.
  await call(customer.request, api.account.delete, { body: { password: PASSWORD } })
  await shop.removeOldOrderData(order.id)
  await page.reload()
  await expect(notice(page)).toContainText('through the form without a sign-in.')
  await expect(notice(page)).not.toContainText('Name in the form')
  await expect(notice(page)).not.toContainText('The confirmation went to')
})
