import type { Page } from '@playwright/test'
import { api } from '@webshop/shared'
import { ADDRESS, call, PASSWORD, placeOrder, placePaidOrder } from './support/shop.ts'
import { comeBack, expect, fillCart, holdBack, linkTo, menu, signIn, signUp, signUpAdmin, test } from './support/test.ts'

test('a forgotten password is replaced with the link from the email, and old sessions end', { tag: '@everywhere' }, async ({ page, openOther, shop }) => {
  const email = await signUp(page)
  await page.goto('/account')
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()

  const other = await openOther()
  await other.goto('/login')
  await other.getByRole('link', { name: 'Forgot your password?' }).click()
  // The page before has a field for the email too, and stays until the next one has loaded.
  await expect(other.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible()
  await other.getByRole('textbox', { name: 'Email' }).fill(email)
  await other.getByRole('button', { name: 'Send link' }).click()
  await expect(other.getByText(`If there is an account for ${email}`)).toBeVisible()

  const link = /http\S+\/reset-password#\S+/.exec(await shop.mailTo(email, 'Set a new password'))?.[0] ?? ''
  await other.goto(link)
  await other.getByLabel('New password', { exact: true }).fill('another long password')
  // Whoever sees the token could use it.
  await expect(other).toHaveURL('/reset-password')
  await other.getByRole('button', { name: 'Set password' }).click()
  await expect(other.getByText('Your new password is set.')).toBeVisible()

  await page.reload()
  await expect(page).toHaveURL('/login?next=%2Faccount')

  await signIn(page, email)
  await expect(page.getByRole('alert')).toHaveText('The email address or the password is wrong.')
  await signIn(page, email, 'another long password')
  await expect(page).toHaveURL('/account')

  await other.goto('/')
  await other.goto(link)
  await other.getByLabel('New password', { exact: true }).fill('a third long password')
  await other.getByRole('button', { name: 'Set password' }).click()
  await expect(other.getByText('This link was used already or is too old.')).toBeVisible()
})

test('nobody sees the order of another person', async ({ page, openOther, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])

  const other = await openOther()
  await other.goto(`/orders/${order.id}`)
  await expect(other).toHaveURL(`/login?next=${encodeURIComponent(`/orders/${order.id}`)}`)
  await signUp(other, 'Somebody Else')
  await other.goto(`/orders/${order.id}`)
  await expect(other.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  await expect(other.getByText(order.number)).toHaveCount(0)
  expect((await other.request.get(`/api/orders/${order.id}`)).status()).toBe(404)
  expect((await other.request.post(`/api/orders/${order.id}/cancel`)).status()).toBe(404)
  expect((await other.request.post(`/api/orders/${order.id}/payment`)).status()).toBe(404)
  await other.goto('/orders')
  await expect(other.getByText('No orders yet')).toBeVisible()
})

test('the admin pages are only for admins', async ({ page, openOther, shop }) => {
  const paths = ['/admin', '/admin/orders', '/admin/products', '/admin/products/new', '/admin/users']
  const apis = ['/api/admin/overview', '/api/admin/orders', '/api/admin/products', '/api/admin/users']
  const visitor = await openOther()
  await signUp(page)
  await page.goto('/')
  await expect(menu(page).getByRole('link', { name: 'Orders' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0)
  for (const path of paths) {
    await visitor.goto(path)
    await expect(visitor).toHaveURL(`/login?next=${encodeURIComponent(path)}`)
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  }
  for (const path of apis) {
    expect((await visitor.request.get(path)).status(), path).toBe(401)
    expect((await page.request.get(path)).status(), path).toBe(403)
  }

  // The same addresses work for an admin, so the answers above are about the person.
  const admin = await openOther()
  await signUpAdmin(admin, shop)
  for (const path of apis) expect((await admin.request.get(path)).status(), path).toBe(200)
})

test('signing out and deleting the account lead to the catalog, also when its page takes long or does not come', async ({ page, openOther, shop }) => {
  const { id } = await shop.product()
  const signOut = (visitor: Page) => visitor.getByRole('button', { name: 'Sign out' }).click()
  const deleteAccount = async (visitor: Page) => {
    await visitor.getByRole('button', { name: 'Delete account' }).click()
    await visitor.getByLabel('Your password').fill(PASSWORD)
    await visitor.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click()
  }
  for (const [leave, isBroken] of [[signOut, false], [deleteAccount, false], [signOut, true]] as const) {
    const visitor = leave === signOut && !isBroken ? page : await openOther()
    await signUp(visitor)
    // Never on the catalog before: a page that is loaded already is shown at once.
    await visitor.goto('/account')
    await visitor.evaluate((value) => localStorage.setItem('webshop.cart', value), JSON.stringify([{ productId: id, quantity: 2 }]))
    await visitor.reload()
    await expect(visitor.getByRole('link', { name: 'Cart 2 items' })).toBeVisible()

    const file = await holdBack(visitor, '**/assets/CatalogPage*.js', isBroken ? 'abort' : 'continue')
    const seen: string[] = []
    visitor.on('framenavigated', (frame) => seen.push(new URL(frame.url()).pathname))
    await leave(visitor)
    await file.isAsked
    file.release()

    await expect(menu(visitor).getByRole('link', { name: 'Sign in' })).toBeVisible()
    await expect(visitor.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()
    await expect(visitor.getByRole('heading', { level: 1, name: isBroken ? 'Something went wrong' : 'Products' })).toBeVisible()
    expect(seen).toEqual(['/'])
  }
})

test('years after the account was deleted, an order does not say any more who made it', async ({ page, openOther, shop }) => {
  const customer = await openOther()
  const email = await signUp(customer)
  const order = await placePaidOrder(customer.request, [{ productId: (await shop.product()).id, quantity: 1 }])
  await signUpAdmin(page, shop)
  await call(page.request, api.admin.shipOrder, { params: { id: order.id }, body: { carrier: 'GLS', trackingNumber: 'TRACK-123' } })

  await customer.goto('/account')
  await customer.getByRole('button', { name: 'Delete account' }).click()
  const dialog = customer.getByRole('dialog')
  await expect(dialog.getByText('Your name, email and shipping address, except the country, are removed from an order 8 full calendar years after the year in which you ordered.')).toBeVisible()
  await dialog.getByLabel('Your password').fill(PASSWORD)
  await dialog.getByRole('button', { name: 'Delete account' }).click()
  await expect(menu(customer).getByRole('link', { name: 'Sign in' })).toBeVisible()

  await page.goto(`/admin/orders/${order.id}`)
  const main = page.getByRole('main')
  await expect(main.getByText(email)).toBeVisible()
  await expect(main.getByText('TRACK-123').first()).toBeVisible()
  const payment = page.getByRole('region', { name: 'Payment' })
  await expect(payment.getByText('Visa ending in 4242')).toBeVisible()
  await expect(payment.getByRole('link', { name: 'Open the receipt' })).toBeVisible()
  await shop.removeOldOrderData(order.id)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Customer' })).toHaveText(/Personal data removed on \w+ \d+, \d{4}$/)
  await expect(page.getByRole('region', { name: 'Ship to' })).toHaveText(/Hungary$/)
  for (const gone of [email, ADDRESS.name, ADDRESS.line1, 'TRACK-123']) await expect(main.getByText(gone)).toHaveCount(0)
  // The amounts stay. How it was paid is not there, and not called unknown.
  await expect(payment.getByText('Charged')).toBeVisible()
  await expect(payment.getByText('Payment method')).toHaveCount(0)
  await expect(payment.getByRole('link', { name: 'Open the receipt' })).toHaveCount(0)

  // It can still be paid back, and the page does not promise an email.
  await page.getByRole('button', { name: 'Refund' }).click()
  await page.getByLabel('Reason').fill('Late')
  await page.getByRole('button', { name: /^Refund €/ }).click()
  await expect(page.getByText('The money is paid back.', { exact: true })).toBeVisible()

  await page.goto(`/admin/orders?search=${order.number}`)
  await expect(page.getByRole('row').filter({ hasText: order.number })).toContainText('Personal data removed on')
})

test('somebody who stays on the page while signing out sees that it worked', async ({ page }) => {
  await signUp(page)
  await page.goto('/account')
  const file = await holdBack(page, '**/assets/CatalogPage*.js')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await file.isAsked
  await page.getByRole('link', { name: 'Account' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  file.release()
})

test('after signing out, the next person starts with nothing of the last one', async ({ page, openOther, shop }) => {
  const nextEmail = await signUp(await openOther(), 'Somebody Else')
  const { id } = await shop.product()
  await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await fillCart(page, [{ productId: id, quantity: 2 }])
  await menu(page).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('link', { name: order.number })).toBeVisible()

  await page.getByRole('link', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('link', { name: 'Cart', exact: true })).toBeVisible()

  await menu(page).getByRole('link', { name: 'Sign in' }).click()
  // The answer is held back, so that an old one would be seen.
  let release = () => {}
  const isReleased = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/orders?*', async (route) => {
    await isReleased
    await route.continue()
  })
  await signIn(page, nextEmail)
  await menu(page).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Orders' })).toBeVisible()
  // Looked at once, without waiting until it is right.
  expect(await page.getByRole('link', { name: order.number }).count()).toBe(0)
  await expect(page.getByText('Loading…')).toBeVisible()
  release()
  await expect(page.getByText('No orders yet')).toBeVisible()
})

test('a page follows when another person signs in somewhere else in the browser', async ({ page, shop }) => {
  const { id } = await shop.product()
  await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await page.goto(`/orders/${order.id}`)
  await expect(page.getByRole('heading', { name: `Order ${order.number}` })).toBeVisible()

  // The same cookies as the page.
  await signUp(page, 'Somebody Else')
  await comeBack(page, 'window')
  await expect(page.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  await expect(page.getByText(order.number)).toHaveCount(0)

  await page.goto('/account')
  await page.getByRole('textbox', { name: 'Name' }).fill('Not saved yet')
  await signUp(page, 'A Third Person')
  await comeBack(page, 'tab')
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('A Third Person')
})

test('who is signed in is asked once when somebody comes back, and not after a click in a frame', async ({ page }) => {
  let count = 0
  page.on('request', (request) => { if (request.url().endsWith(api.account.session.path)) count++ })
  await page.goto('/')
  await expect(menu(page).getByRole('link', { name: 'Sign in' })).toBeVisible()
  for (const from of ['window', 'tab'] as const) {
    count = 0
    const answer = page.waitForResponse(`**${api.account.session.path}`)
    // The worst case for a tab: its second event arrives when the first answer is there already.
    await comeBack(page, from, from === 'tab' ? answer : undefined)
    await answer
    await page.waitForLoadState('networkidle')
    expect(count, from).toBe(1)
    // The next one comes back later.
    await page.waitForTimeout(1_000)
  }
  count = 0
  await comeBack(page, 'frame')
  await page.waitForLoadState('networkidle')
  expect(count, 'frame').toBe(0)
})

test('the review of the last person is gone when the session ended', async ({ page, shop }) => {
  const product = await shop.product()
  await signUp(page)
  await placePaidOrder(page.request, [{ productId: product.id, quantity: 1 }])
  await call(page.request, api.catalog.saveReview, { params: { id: product.id }, body: { rating: 4, comment: 'Pours well' } })
  let count = 0
  page.on('request', (request) => { if (request.url().endsWith('/reviews/own')) count++ })
  await page.goto(`/products/${product.slug}`)
  await expect(page.getByRole('heading', { name: 'Your review' })).toBeVisible()
  await call(page.request, api.account.logout, {})
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(menu(page).getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your review' })).toHaveCount(0)
  await expect(page.getByText('Customers who bought this product can review it.')).toBeVisible()
  await page.waitForLoadState('networkidle')
  // The first look, the change, and at most one more that finds out the same.
  expect(count).toBeLessThanOrEqual(3)
})

test('an admin who loses the rights sees it at the next click', async ({ page, shop }) => {
  const email = await signUpAdmin(page, shop)
  await page.goto('/admin')
  // Not the title of the page, which is there before the server was asked for anything.
  await expect(page.getByRole('heading', { name: 'Revenue, last 30 days' })).toBeVisible()
  await shop.setRole(email, 'customer')
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Users' }).click()
  await expect(page.getByRole('heading', { name: 'There is nothing here' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0)
})

test('a session that ends in the middle is explained, and signing in leads back', async ({ page }) => {
  // Nobody who was never signed in has to read about a session.
  await page.goto('/orders')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('Your session ended')).toHaveCount(0)

  const email = await signUp(page)
  await page.goto('/')
  await expect(menu(page).getByRole('link', { name: 'Orders' })).toBeVisible()
  await call(page.request, api.account.logout, {})
  await menu(page).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByText('Your session ended. Please sign in again.')).toBeVisible()
  await signIn(page, email)
  await expect(page).toHaveURL('/orders')
  await expect(page.getByText('No orders yet')).toBeVisible()
})

test('a new email address needs the password, and the form says so at the field', async ({ page, shop }) => {
  const email = await signUp(page)
  await page.goto('/account')
  const name = page.getByRole('textbox', { name: 'Name' })
  const address = page.getByRole('textbox', { name: 'Email' })
  const password = page.getByLabel('Your password')
  const save = page.getByRole('button', { name: 'Save' })
  await expect(password).toHaveCount(0)
  // As it comes out of a spreadsheet. Nobody sees the tab, and the server refuses it.
  await name.fill('Anna\tMaria Kiss')
  await address.fill(`new-${email}`)
  await save.click()
  await expect(password).toHaveAccessibleDescription('Enter your password to change the email.')
  await expect(password).toBeFocused()
  // And only there.
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  await password.fill(PASSWORD)
  await save.click()
  await expect(page.getByText(`We sent a link to new-${email}. Until you open it, your address stays ${email}.`)).toBeVisible()
  await expect(name).toHaveValue('Anna Maria Kiss')
  await expect(address).toHaveValue(email)
  await expect(password).toHaveCount(0)
  expect(await shop.mailTo(email, 'A new email address for your account')).toContain(`new-${email}`)

  // Confirmed somewhere else. This page still has the old address, so for the server it is a change back, which nobody wants.
  await call(page.request, api.account.confirmEmail, { body: { token: (await linkTo(`new-${email}`)).token, password: PASSWORD } })
  await name.fill(ADDRESS.name)
  await save.click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The email address of your account has changed. Please check it and save again.')
  await expect(address).toHaveValue(`new-${email}`)
  await expect(name).toHaveValue(ADDRESS.name)
  await expect(password).toHaveCount(0)
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
  expect(await call(page.request, api.account.session, {})).toMatchObject({ user: { name: ADDRESS.name, email: `new-${email}` } })
})

test('a page that opens does not take the focus out of a field', async ({ page }) => {
  // The fastest person there can be: in the field as soon as it is on the page.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const field = document.querySelector<HTMLInputElement>('input[name="email"]:not([data-was-focused])')
      if (!field) return
      field.dataset.wasFocused = ''
      field.focus()
    }).observe(document, { childList: true, subtree: true })
  })
  await page.goto('/account')
  await expect(page).toHaveURL('/login?next=%2Faccount')
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeFocused()
  await page.keyboard.type('anna')
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('anna')

  // Without such a hurry, the new page has the focus, so that a screen reader starts there.
  await page.getByRole('link', { name: 'Webshop' }).click()
  await expect(page.getByRole('main')).toBeFocused()
})

test('a second reset link in the same tab gets the focus, and one that is not complete says so', async ({ page }) => {
  await page.goto('/reset-password#first')
  const password = page.getByLabel('New password', { exact: true })
  await password.fill('typed for the first link')
  // The address is empty again, and only this part of it changes.
  await expect(page).toHaveURL('/reset-password')
  await page.evaluate(() => { window.location.hash = 'second' })
  await expect(password).toHaveValue('')
  await expect(page.getByRole('main')).toBeFocused()

  // The link for keyboards must not look like a token.
  await password.fill('typed for the second link')
  await page.getByRole('link', { name: 'Skip to the content' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(password).toHaveValue('typed for the second link')

  await page.evaluate(() => { window.location.hash = 'x'.repeat(201) })
  await expect(page.getByRole('alert')).toContainText('This link is not valid.')
  await expect(page.getByRole('link', { name: 'Ask for a new link' })).toBeVisible()
})
