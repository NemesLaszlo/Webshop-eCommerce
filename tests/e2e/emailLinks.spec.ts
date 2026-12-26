import type { Page } from '@playwright/test'
import { api } from '@webshop/shared'
import { ADDRESS, call, PASSWORD, placeOrder, unique } from './support/shop.ts'
import { askForLink, changeSettings, comeBack, expect, fillCart, finishAccount, linkTo, menu, signIn, signUp, test } from './support/test.ts'

const email = (page: Page) => page.getByRole('textbox', { name: 'Email' })
const dead = (page: Page) => page.getByRole('main').getByRole('alert').filter({ hasText: 'This link does not work any more.' })

/** Counts how often a page asks about a link. */
function countQuestions(page: Page): () => number {
  let count = 0
  page.on('request', (request) => { if (request.url().endsWith(api.account.readEmailLink.path)) count++ })
  return () => count
}

test('registering says the same for every address, and a typo can be corrected', { tag: '@everywhere' }, async ({ page, openOther }) => {
  const taken = await signUp(await openOther())
  await page.goto('/register?next=%2Fcheckout')
  const answer = page.getByRole('main').getByRole('status')
  const texts: string[] = []
  // One after another in the same form. The last one is more than an address gets in an hour.
  for (const address of [`${unique()}@example.com`, taken, taken, taken]) {
    await email(page).fill(address)
    const sent = page.waitForResponse(`**${api.account.register.path}`)
    await page.getByRole('button', { name: /^Send/ }).click()
    expect((await sent).status()).toBe(204)
    await expect(answer).toContainText(address)
    texts.push((await answer.innerText()).replace(address, '…'))
  }
  expect(new Set(texts).size).toBe(1)
  expect(texts[0]).toContain('spam folder')
  expect(texts[0]).toContain('The link in it works for 24 hours.')
  expect(texts[0]).toContain('One address gets at most 3 emails in one hour.')
  await expect(email(page)).toHaveValue(taken)

  // The link was opened where this tab does not notice it.
  await page.getByRole('link', { name: 'Sign in here to go on' }).click()
  await signIn(page, taken)
  await expect(page).toHaveURL('/checkout')
})

test('the pages that send a link say what the settings of the shop say', async ({ page }) => {
  const status = page.getByRole('main').getByRole('status')
  const send = async (path: string) => {
    await page.goto(path)
    await email(page).fill(`${unique()}@example.com`)
    await page.getByRole('button', { name: 'Send link' }).click()
  }
  await send('/forgot-password')
  await expect(status).toContainText('It works for one hour.')
  await changeSettings(page, { resetLinkMinutes: 90, emailLinkMinutes: 7 * 24 * 60, mailboxLimit: { count: 1, minutes: 15 } })
  await send('/forgot-password')
  await expect(status).toContainText('It works for 90 minutes.')
  await send('/register')
  await expect(status).toContainText('The link in it works for 7 days.')
  await expect(status).toContainText('One address gets at most 1 email in 15 minutes.')
})

test('a link that is opened on another device makes the account there', { tag: '@everywhere' }, async ({ page, openOther }) => {
  const { email: address, href } = await askForLink(page)
  const phone = await openOther()
  await phone.goto(href)
  await expect(phone.getByRole('heading', { level: 1, name: 'Finish your account' })).toBeVisible()
  // For password managers, which save what stands there.
  await expect(email(phone)).toHaveValue(address)
  await expect(email(phone)).toHaveAttribute('autocomplete', 'username')
  await expect(email(phone)).not.toBeEditable()
  // Whoever sees the token could use it.
  await expect(phone).toHaveURL('/register/confirm')

  await phone.getByRole('button', { name: 'Create account' }).click()
  await expect(phone.getByRole('textbox', { name: 'Name' })).toBeFocused()
  await finishAccount(phone)
  await expect(phone.getByRole('heading', { level: 1, name: 'Your account is ready' })).toBeVisible()
  await expect(phone.getByRole('main')).toBeFocused()
  await expect(phone.getByRole('main').getByRole('alert')).toContainText('Your account is ready. If you began on another device or in another browser, sign in there to go on.')
  await expect(menu(phone).getByRole('link', { name: 'Account' })).toBeVisible()

  // The email is still there, and somebody opens it again.
  await phone.goto('/')
  await phone.goto(href)
  await expect(dead(phone)).toContainText(`You are signed in as ${address}.`)
  await page.goto(href)
  await expect(dead(page)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/register')
  await dead(page).getByRole('link', { name: 'Sign in' }).click()
  await signIn(page, address)
  await expect(menu(page).getByRole('link', { name: 'Account' })).toBeVisible()
})

test('a new account takes over from somebody who was signed in, with nothing of theirs', async ({ page, openOther, shop }) => {
  const { id } = await shop.product()
  const last = await signUp(page)
  const order = await placeOrder(page.request, [{ productId: id, quantity: 1 }])
  await fillCart(page, [{ productId: id, quantity: 2 }])
  const { token } = await askForLink(await openOther())
  // In the same page all the time, so that what it has loaded is still there.
  await page.goto('/register/confirm')
  await expect(page.getByRole('main').getByText(`You are signed in as ${last}.`)).toBeVisible()
  await menu(page).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('link', { name: order.number })).toBeVisible()
  await page.goBack()
  await page.evaluate((value) => { window.location.hash = value }, token)
  const note = `You are signed in as ${last}. Creating this account signs you out of that one and empties the cart.`
  await expect(page.getByText(note)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create account' })).toHaveAccessibleDescription(note)
  await finishAccount(page, 'Somebody Else')

  await expect(page.getByRole('heading', { level: 1, name: 'Your account is ready' })).toBeVisible()
  await expect(menu(page).getByRole('link', { name: 'Cart', exact: true })).toBeVisible()
  const released = Promise.withResolvers<void>()
  await page.route('**/api/orders?*', async (route) => {
    await released.promise
    await route.continue()
  })
  await menu(page).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByText('Loading…')).toBeVisible()
  expect(await page.getByRole('link', { name: order.number }).count()).toBe(0)
  released.resolve()
  await expect(page.getByText('No orders yet')).toBeVisible()
})

test('a page asks about its link once, and too many tries do not make a link dead', async ({ page }) => {
  const { href, email: address } = await askForLink(page)
  const count = countQuestions(page)
  for (const [link, seen] of [[href, email(page)], ['/register/confirm#dead', dead(page)]] as const) {
    const before = count()
    await page.goto('/')
    await page.goto(link)
    await expect(seen).toBeVisible()
    await comeBack(page, 'window')
    await page.context().setOffline(true)
    await page.context().setOffline(false)
    await page.waitForLoadState('networkidle')
    expect(count() - before, link).toBe(1)
  }

  await page.route(`**${api.account.readEmailLink.path}`, (route) =>
    route.fulfill({ status: 429, json: { code: 'generic.too_many_requests', message: 'Too many attempts. Please wait a while, then try again.' } }), { times: 1 })
  await page.goto('/')
  await page.goto(href)
  await expect(page.getByText('Too many attempts. Please wait a while, then try again.')).toBeVisible()
  await expect(dead(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(email(page)).toHaveValue(address)
})

test('a link that ends while its form is open says so, and one that is not complete too', async ({ page }) => {
  const { href, token } = await askForLink(page)
  await page.goto(href)
  await expect(email(page)).toBeVisible()
  // Not with the cookies of the page: this happens somewhere else.
  const response = await fetch(new URL(api.account.confirmRegistration.path, page.url()), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, name: 'Anna', password: PASSWORD }),
  })
  expect(response.status).toBe(200)
  await finishAccount(page)
  await expect(dead(page)).toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()

  await page.evaluate(() => { window.location.hash = 'x'.repeat(201) })
  await expect(page.getByRole('main').getByRole('alert')).toContainText('This link is not complete. Open it from the email again.')
  await page.reload()
  await expect(page.getByText('Open the link from the email again.')).toBeVisible()
})

test('a new address counts after its link was opened, on any device and with the password', { tag: '@everywhere' }, async ({ page, openOther }) => {
  const old = await signUp(page)
  const taken = await signUp(await openOther())
  await page.goto('/account')
  const ask = async (address: string) => {
    await email(page).fill(address)
    await page.getByLabel('Your password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Save' }).click()
    // The same words for an address that somebody else has.
    await expect(page.getByRole('region', { name: 'Name and email' }).getByRole('status')).toHaveText(`We sent a link to ${address}. Until you open it, your address stays ${old}.`)
    await expect(email(page)).toHaveValue(old)
  }
  const wanted = `new-${old}`
  await ask(taken)
  await ask(wanted)

  const phone = await openOther()
  const { href } = await linkTo(wanted)
  await phone.goto(href)
  await expect(phone.getByText(`Enter the password of your account to change its address to ${wanted}.`)).toBeVisible()
  await expect(phone).toHaveURL('/confirm-email')
  const password = phone.getByLabel('Your password')
  await password.fill('not the password')
  await phone.getByRole('button', { name: 'Confirm' }).click()
  await expect(password).toHaveAccessibleDescription('The password is wrong.')
  await expect(password).toBeFocused()
  await password.fill(PASSWORD)
  await phone.getByRole('button', { name: 'Confirm' }).click()
  await expect(phone.getByRole('heading', { level: 1, name: 'Your email address was changed' })).toBeVisible()
  await expect(phone.getByRole('main')).toBeFocused()
  // Confirming does not sign in.
  await phone.getByRole('main').getByRole('link', { name: 'Sign in' }).click()
  await signIn(phone, wanted)
  await expect(menu(phone).getByRole('link', { name: 'Account' })).toBeVisible()

  // The page where it began follows, and does not ask for the password to change it back.
  await comeBack(page, 'tab')
  await expect(email(page)).toHaveValue(wanted)
  await expect(page.getByLabel('Your password')).toHaveCount(0)
  await expect(page.getByText('We sent a link')).toHaveCount(0)

  await phone.goto(href)
  await expect(dead(phone)).toBeVisible()
  await phone.getByRole('link', { name: 'Go to your account' }).click()
  await expect(phone).toHaveURL('/account')
})

test('in the browser of the account, the new address is there at once', async ({ page }) => {
  const old = await signUp(page)
  await call(page.request, api.account.updateProfile, { body: { name: ADDRESS.name, email: `new-${old}`, password: PASSWORD } })
  await page.goto((await linkTo(`new-${old}`)).href)
  await page.getByLabel('Your password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await page.getByRole('link', { name: 'Go to your account' }).click()
  await expect(email(page)).toHaveValue(`new-${old}`)
})

test('where somebody else is signed in, a confirmed address does not lead to their account', async ({ page, openOther }) => {
  const old = await signUp(page)
  const wanted = `new-${old}`
  await call(page.request, api.account.updateProfile, { body: { name: ADDRESS.name, email: wanted, password: PASSWORD } })
  const other = await openOther()
  const somebody = await signUp(other, 'Somebody Else')
  await other.goto((await linkTo(wanted)).href)
  await other.getByLabel('Your password').fill(PASSWORD)
  await other.getByRole('button', { name: 'Confirm' }).click()
  await expect(other.getByText(`On this device, ${somebody} is signed in.`)).toBeVisible()
  await expect(other.getByRole('link', { name: 'Go to your account' })).toHaveCount(0)

  await other.getByRole('button', { name: 'Sign out and sign in again' }).click()
  await expect(other).toHaveURL('/login')
  await signIn(other, wanted)
  await expect(menu(other).getByRole('link', { name: 'Account' })).toBeVisible()
  expect(await call(other.request, api.account.session, {})).toMatchObject({ user: { email: wanted } })
})

test('a link works only on the page that it was made for', async ({ page }) => {
  const { token } = await askForLink(page)
  await page.goto(`/confirm-email#${token}`)
  await expect(dead(page)).toBeVisible()

  const old = await signUp(page)
  await call(page.request, api.account.updateProfile, { body: { name: ADDRESS.name, email: `new-${old}`, password: PASSWORD } })
  await page.goto(`/register/confirm#${(await linkTo(`new-${old}`)).token}`)
  await expect(dead(page)).toBeVisible()
})
