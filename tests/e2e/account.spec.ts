import { api } from '@webshop/shared'
import { call, PASSWORD, placeOrder } from './support/shop.ts'
import { expect, signUp, signUpAdmin, test } from './support/test.ts'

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

  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('The email address or the password is wrong.')
  await page.getByLabel('Password', { exact: true }).fill('another long password')
  await page.getByRole('button', { name: 'Sign in' }).click()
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
  await expect(page.getByRole('link', { name: 'Orders' })).toBeVisible()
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
  await expect(page.getByText('Saved.')).toBeVisible()
  await expect(name).toHaveValue('Anna Maria Kiss')
  expect(await shop.mailTo(email, /./)).toContain(`new-${email}`)

  // Changed again somewhere else. This page still has the old address, so for the server it is a change.
  await call(page.request, api.account.updateProfile, { body: { name: 'Anna', email: `newer-${email}`, password: PASSWORD } })
  await name.fill('Anna Kiss')
  await save.click()
  await expect(password).toHaveAccessibleDescription('Enter your password to change the email.')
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
