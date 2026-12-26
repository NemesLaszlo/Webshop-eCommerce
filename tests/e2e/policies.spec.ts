import type { Page } from '@playwright/test'
import { api, type OverviewDTO, type PolicySummaryDTO } from '@webshop/shared'
import { CURRENT } from './support/pages.ts'
import { call, placeOrder } from './support/shop.ts'
import { checkOut, expect, fillAddress, fillCart, signUp, signUpAdmin, test } from './support/test.ts'

const footer = (page: Page) => page.getByRole('contentinfo')
const preview = (page: Page) => page.getByRole('region', { name: 'Preview' })
const field = (page: Page) => page.getByRole('textbox', { name: 'Text' })
const publish = (page: Page) => page.getByRole('button', { name: 'Publish' }).click()
const order = (page: Page) => page.getByRole('button', { name: 'Continue to payment' }).click()

test('an admin writes a page, sees it as customers will, publishes it and takes it away', async ({ page, openOther, shop }) => {
  await signUpAdmin(page, shop)
  const visitor = await openOther()
  await visitor.goto('/contact')
  await expect(visitor.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  await expect(footer(visitor).getByRole('link', { name: 'Contact' })).toHaveCount(0)

  await page.goto('/admin/pages')
  const row = page.getByRole('row').filter({ hasText: 'Contact' })
  await expect(row).toContainText('Empty')
  await row.getByRole('link', { name: 'Contact' }).click()
  await expect(preview(page)).toContainText('customers cannot open this page')
  const hostile = '<img src=x onerror=alert(1)><script>alert(1)</script> [x](javascript:alert(1))'
  await field(page).fill(`# Write to us\n- help@example.com\n- https://example.com/form\n\n${hostile}`)
  const dialogs: string[] = []
  for (const on of [page, visitor]) on.on('dialog', (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss() })
  /** The same in the preview and on the page. */
  const check = async (text: ReturnType<typeof preview>) => {
    await expect(text.getByRole('heading', { name: 'Write to us' })).toBeVisible()
    await expect(text.getByRole('link', { name: 'help@example.com' })).toHaveAttribute('href', 'mailto:help@example.com')
    await expect(text.getByRole('link', { name: 'https://example.com/form' })).toHaveAttribute('target', '_blank')
    await expect(text.getByText(hostile)).toBeVisible()
    await expect(text.getByRole('link')).toHaveCount(2)
    await expect(text.locator('img, script')).toHaveCount(0)
  }
  await check(preview(page))

  await publish(page)
  const dialog = page.getByRole('dialog', { name: 'Publish the page "Contact"?' })
  await expect(dialog).not.toContainText('New orders')
  await dialog.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Version 1 is published.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Publish' })).toBeFocused()
  await expect(footer(page).getByRole('link', { name: 'Contact' })).toBeVisible()
  await publish(page)
  await expect(page.getByText('There is nothing new to publish.')).toBeVisible()

  await visitor.goto('/')
  await footer(visitor).getByRole('link', { name: 'Contact' }).click()
  await expect(visitor.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible()
  await check(visitor.getByRole('main'))
  expect(dialogs).toEqual([])

  await field(page).fill('')
  await publish(page)
  await page.getByRole('dialog', { name: 'Take the page "Contact" away?' }).getByRole('button', { name: 'Take it away' }).click()
  await expect(page.getByText('The page is empty now')).toBeVisible()
  await expect(footer(page).getByRole('link', { name: 'Contact' })).toHaveCount(0)
  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
})

test('a page that somebody else published is not overwritten, and no text is lost without a question', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/pages/privacy')
  await field(page).fill('Mine')
  await call(page.request, api.admin.publishPage, { params: { slug: 'privacy' }, body: { text: 'Theirs', baseVersion: 0 } })

  await publish(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByRole('alert')).toContainText('Admin published version 1.')
  await expect(field(page)).toHaveValue('Mine')
  await expect(field(page)).toBeFocused()
  await page.getByRole('button', { name: 'Drop my text and load the new version' }).click()
  await expect(field(page)).toHaveValue('Theirs')
  await expect(field(page)).toBeFocused()
  await field(page).fill('Ours')
  await publish(page)
  await expect(page.getByRole('dialog')).toContainText('The text from before is deleted.')
  await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('Version 2 is published.')).toBeVisible()

  await field(page).fill('Not published')
  const pages = page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Pages' })
  await pages.click()
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Stay' }).click()
  await expect(field(page)).toHaveValue('Not published')
  await pages.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Privacy' })).toContainText('Version 2')
})

test('on a phone, the keyboard switches between the text and its preview', async ({ page, shop }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await signUpAdmin(page, shop)
  await page.goto('/admin/pages/terms')
  const [write, look] = [page.getByRole('button', { name: 'Write' }), page.getByRole('button', { name: 'Preview' })]
  await expect(write).toHaveAttribute('aria-pressed', 'true')
  await expect(preview(page)).toBeHidden()
  await field(page).fill('  # Something new')
  await write.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(look).toHaveAttribute('aria-pressed', 'true')
  await expect(preview(page).getByRole('heading', { name: 'Something new' })).toBeVisible()
  await expect(field(page)).toBeHidden()
  await page.keyboard.press('Tab')
  await expect(preview(page).getByRole('group')).toBeFocused()

  await publish(page)
  const dialog = page.getByRole('dialog', { name: 'Publish the page "Terms"?' })
  await expect(dialog).toContainText('Every version stays readable under its number for good. So write nothing private in it.')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('on a phone, a text that is refused comes back into view, also a second time', async ({ page, shop }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await signUpAdmin(page, shop)
  await page.goto('/admin/pages/terms')
  await field(page).fill('a'.repeat(30_001))
  // The text is still wrong when somebody looks at the preview again, and it is refused again.
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Preview' }).click()
    await expect(field(page)).toBeHidden()
    await publish(page)
    await expect(page.getByText('At most 30000 characters.')).toBeVisible()
    await expect(field(page)).toBeFocused()
  }
})

test('a text that is hard to read does not stop the typing, and one that is too long is refused', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  await page.goto('/admin/pages/returns')
  await field(page).fill('a@'.repeat(15_000))
  const start = Date.now()
  await field(page).press('End')
  await page.keyboard.type('bcdefghij')
  await expect(preview(page).getByText(/a@bcdefghij$/)).toBeVisible()
  expect(Date.now() - start, 'milliseconds for nine letters').toBeLessThan(3_000)
  await publish(page)
  await expect(page.getByText('At most 30000 characters.')).toBeVisible()
  await expect(field(page)).toBeFocused()
})

test('the version that an order names stays readable, and says that it is an old one', { tag: '@everywhere' }, async ({ page }) => {
  await page.goto('/terms?version=1')
  const main = page.getByRole('main')
  await expect(main.getByText('These were our first terms.')).toBeVisible()
  await expect(main).toContainText('This is version 1, of Jan 15, 2026.')
  await main.getByRole('link', { name: 'Read the current version' }).click()
  await expect(main.getByRole('heading', { name: 'Your order' })).toBeVisible()
  await expect(main).not.toContainText('This is version')
  await expect(main).toContainText('Version 2, published on Feb 15, 2026')
  await expect(main).toBeFocused()
  for (const address of ['/terms?version=99', '/terms?version=x', '/privacy?version=99']) {
    await page.goto(address)
    await expect(page.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  }
})

test('terms that change during the checkout are shown before anything is ordered', { tag: '@everywhere' }, async ({ page, shop }) => {
  const email = await signUp(page)
  await fillCart(page, [{ productId: (await shop.product()).id, quantity: 1 }])
  await page.route('**/api/pages', async (route) => {
    const pages = await (await route.fetch()).json() as PolicySummaryDTO[]
    await route.fulfill({ json: pages.map((one) => (one.slug === 'terms' ? { ...one, version: 1 } : one)) })
  }, { times: 1 })
  await page.goto('/checkout')
  await fillAddress(page)
  const line = page.getByRole('main').getByText('By ordering, you accept our Terms')
  await expect(line).toContainText('Please also read: Returns')
  await expect(line.getByRole('link', { name: 'Terms' })).toHaveAttribute('target', '_blank')

  await order(page)
  await expect(page.getByRole('alert')).toHaveText('Our terms have changed. Please read them and continue.')
  // Nothing is ordered, although the server got the request.
  await expect(shop.orderOf(email)).rejects.toThrow('has no order')
  await order(page)
  await expect(page.getByLabel('Card number')).toBeVisible()
  expect((await shop.orderOf(email)).policies).toEqual(CURRENT)
})

test('a shop whose list of pages does not load still works, but nothing is ordered without the terms', async ({ page, shop }) => {
  const email = await signUp(page)
  let isBroken = true
  await page.route('**/api/pages', (route) => (isBroken ? route.fulfill({ status: 500, json: { code: 'generic.unhandled', message: 'Something went wrong.' } }) : route.continue()))
  await fillCart(page, [{ productId: (await shop.product()).id, quantity: 1 }])
  await page.goto('/checkout')
  await fillAddress(page)
  await expect(footer(page).getByRole('link', { name: 'Payment and shipping' })).toBeVisible()
  await expect(footer(page).getByRole('link', { name: 'Terms' })).toHaveCount(0)
  await order(page)
  await expect(page.getByRole('alert')).toHaveText('We could not load our terms. Please try again.')

  isBroken = false
  await order(page)
  await expect(page.getByRole('alert')).toContainText('Please read them and continue.')
  await expect(page.getByRole('main').getByRole('link', { name: 'Terms' })).toBeVisible()
  await expect(shop.orderOf(email)).rejects.toThrow('has no order')
  await order(page)
  await expect(page.getByLabel('Card number')).toBeVisible()
  expect((await shop.orderOf(email)).policies).toEqual(CURRENT)
})

test('an order leads to the versions that it was placed under, for the customer and for admins', async ({ page, openOther, shop }) => {
  await signUp(page)
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  await fillCart(page, items)
  await checkOut(page)
  const placedUnder = page.getByRole('region', { name: 'Items' }).getByText('Placed under').locator('..')
  await expect(placedUnder.getByRole('link', { name: 'Returns, version 1' })).toBeVisible()
  await expect(placedUnder.getByRole('link', { name: 'Terms, version 2' })).toHaveAttribute('href', '/terms?version=2')
  const admin = await openOther()
  await signUpAdmin(admin, shop)
  await admin.goto(`/admin${new URL(page.url()).pathname}`)
  const dates = admin.getByRole('region', { name: 'Dates' })
  await expect(dates.getByRole('link', { name: 'Terms, version 2' })).toHaveAttribute('href', '/terms?version=2')
  await expect(dates.getByRole('link', { name: 'Returns, version 1' })).toBeVisible()

  // As a page from before the policies does it.
  const { id } = await placeOrder(page.request, items)
  await page.goto(`/orders/${id}`)
  await expect(page.getByRole('region', { name: 'Items' })).toBeVisible()
  await expect(placedUnder).toHaveCount(0)
  await admin.goto(`/admin/orders/${id}`)
  await expect(dates).toBeVisible()
  await expect(dates.getByText('Placed under')).toHaveCount(0)
})

test('the overview names the pages that customers cannot read', async ({ page, shop }) => {
  await signUpAdmin(page, shop)
  // Other tests write and empty pages at the same time, and their disputes and withdrawals are in the same box.
  let changes: Partial<OverviewDTO> = { emptyPages: ['terms', 'privacy'], openDisputeCount: 0, owedRefundCount: 0, withdrawalCount: 0 }
  await page.route('**/api/admin/overview', async (route) => {
    await route.fulfill({ json: { ...await (await route.fetch()).json() as OverviewDTO, ...changes } })
  })
  await page.goto('/admin')
  const box = page.getByRole('region', { name: 'Needs attention' })
  await expect(box).toContainText('Customers cannot read: Terms, Privacy.')
  await expect(box.getByRole('link', { name: 'See what needs attention' })).toHaveCount(0)

  changes = { emptyPages: ['contact'], openDisputeCount: 1, owedRefundCount: 0, withdrawalCount: 0 }
  await page.reload()
  await expect(box).toContainText('Customers cannot read: Contact.')
  await expect(box.getByRole('link', { name: 'See what needs attention' })).toBeVisible()
  await box.getByRole('link', { name: 'Write the pages' }).click()
  await expect(page).toHaveURL('/admin/pages')

  changes = { emptyPages: [], openDisputeCount: 0, owedRefundCount: 0, withdrawalCount: 0 }
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'To ship' })).toBeVisible()
  await expect(box).toHaveCount(0)
})
