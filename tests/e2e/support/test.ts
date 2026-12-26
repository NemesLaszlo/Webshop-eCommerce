import { randomInt } from 'node:crypto'
import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { api, type CartItemDTO, type OverviewDTO, type ShopConfigDTO } from '@webshop/shared'
import { CONTROL_URL, SHOP_URL } from './settings.ts'
import { ADDRESS, call, PASSWORD, Shop, unique } from './shop.ts'
import { routeStripe } from './stripe.ts'

export { expect }

interface Fixtures {
  /** A page of somebody else, with cookies of its own. */
  openOther: () => Promise<Page>
}

/**
 * Every test is a visitor from an address of its own, with nothing from the internet. And every test fails when a page has an error
 * or does something that the security policy forbids, whatever else the test is about.
 */
export const test = base.extend<Fixtures, { shop: Shop }>({
  shop: [async ({}, use) => {
    const shop = await Shop.open()
    await use(shop)
    await shop.close()
  }, { scope: 'worker' }],

  extraHTTPHeaders: async ({}, use) => use({ 'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}` }),

  context: async ({ context }, use) => {
    const problems = await watch(context)
    await use(context)
    expect(problems, 'errors and violations of the security policy').toEqual([])
  },

  openOther: async ({ browser, contextOptions, extraHTTPHeaders, baseURL, viewport }, use) => {
    const opened: { context: BrowserContext; problems: string[] }[] = []
    await use(async () => {
      const context = await browser.newContext({ ...contextOptions, viewport, ...(extraHTTPHeaders && { extraHTTPHeaders }), ...(baseURL && { baseURL }) })
      opened.push({ context, problems: await watch(context) })
      return context.newPage()
    })
    for (const { context, problems } of opened) {
      await context.close()
      expect(problems, 'errors and violations of the security policy').toEqual([])
    }
  },
})

async function watch(context: BrowserContext): Promise<string[]> {
  const problems: string[] = []
  context.on('weberror', (error) => problems.push(String(error.error())))
  context.on('console', (message) => { if (message.text().startsWith('Forbidden:')) problems.push(message.text()) })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI, sourceFile }) =>
      console.error(`Forbidden: ${effectiveDirective} ${blockedURI} in ${sourceFile}`))
  })
  // What was added last is asked first, so this one gets only what is not for Stripe.
  await context.route((url) => url.origin !== SHOP_URL, (route) => {
    problems.push(`A request to ${route.request().url()}`)
    return route.abort()
  })
  await routeStripe(context)
  return problems
}

/** The links in the header. The footer has some of them too. */
export const menu = (page: Page): Locator => page.getByRole('navigation', { name: 'Shop' })

/** The newest link with a token in the emails to an address. The server stores the email before it answers, so there is nothing to wait for. */
export async function linkTo(email: string): Promise<{ href: string; token: string }> {
  const mails = (await (await fetch(`${CONTROL_URL}/mails?${new URLSearchParams({ to: email }).toString()}`)).json()) as { text: string }[]
  const [href, token] = mails.map(({ text }) => /http\S+#(\S+)/.exec(text)).find((found) => found !== null) ?? []
  if (!href || !token) throw new Error(`${email} got no link`)
  return { href, token }
}

/** Asks for a link to register, without a page. */
export async function askForLink(page: Page, email = `${unique()}@example.com`): Promise<{ email: string; href: string; token: string }> {
  await call(page.request, api.account.register, { body: { email } })
  return { email, ...await linkTo(email) }
}

/** A new account that is signed in on this page. */
export async function signUp(page: Page, name = ADDRESS.name): Promise<string> {
  const { email, token } = await askForLink(page)
  await call(page.request, api.account.confirmRegistration, { body: { token, name, password: PASSWORD } })
  return email
}

/** On the page behind the link for new customers. */
export async function finishAccount(page: Page, name = ADDRESS.name): Promise<void> {
  await page.getByRole('textbox', { name: 'Name' }).fill(name)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
}

export async function signUpAdmin(page: Page, shop: Shop): Promise<string> {
  const email = await signUp(page, 'Admin')
  await shop.setRole(email, 'admin')
  return email
}

/**
 * Goes away and comes back, as the page notices it: from another tab, from another window next to it, or only from a frame inside of
 * the page. The browsers of the tests always say that they have the focus.
 *
 * A tab gets two events. With `until`, the second one waits for it.
 */
export async function comeBack(page: Page, from: 'tab' | 'window' | 'frame', until?: Promise<unknown>): Promise<void> {
  await page.evaluate(async (place) => {
    const tellState = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }
    document.hasFocus = () => place === 'frame'
    window.dispatchEvent(new Event('blur'))
    if (place === 'tab') tellState('hidden')
    await new Promise((resolve) => setTimeout(resolve, 20))
    document.hasFocus = () => true
    if (place === 'tab') tellState('visible')
  }, from)
  await until
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

/** On the page to sign in, wherever it leads. */
export async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** The shop as it is with other settings, from the next page on. */
export const changeSettings = (page: Page, settings: Partial<ShopConfigDTO>) =>
  page.route('**/api/config', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json() as ShopConfigDTO, ...settings } })
  })

/** The overview as it is with other news about the events of Stripe. The real ones belong to all tests that run at the same time. */
export const changeWebhook = (page: Page, webhook: OverviewDTO['webhook'] | undefined) =>
  page.route('**/api/admin/overview', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json() as OverviewDTO, webhook } })
  })

/** The server gets the next order, but the browser never hears of it. */
export const loseNextOrder = (page: Page) =>
  page.route('**/api/orders', async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })

/** Holds back a file of the shop, so that a test can look at what happens until it comes, or until it is known that it does not. */
export async function holdBack(page: Page, file: string, end: 'continue' | 'abort' = 'continue') {
  const asked = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  await page.route(file, async (route) => {
    asked.resolve()
    await released.promise
    await route[end]()
  })
  return { isAsked: asked.promise, release: released.resolve }
}

export async function fillCart(page: Page, items: CartItemDTO[]): Promise<void> {
  await page.goto('/cart')
  await page.evaluate((value) => localStorage.setItem('webshop.cart', value), JSON.stringify(items))
  await page.reload()
}

export async function fillAddress(page: Page): Promise<void> {
  await page.getByLabel('Full name').fill(ADDRESS.name)
  await page.getByLabel('Street and number').fill(ADDRESS.line1)
  await page.getByLabel('Postal code').fill(ADDRESS.postalCode)
  await page.getByLabel('City').fill(ADDRESS.city)
  await page.getByRole('combobox', { name: 'Country' }).click()
  await page.getByRole('option', { name: 'Hungary' }).click()
}

/** From a full cart to the payment form of the new order. */
export async function checkOut(page: Page): Promise<void> {
  await page.goto('/checkout')
  await fillAddress(page)
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page).toHaveURL(/\/orders\/\w+$/)
}

export async function pay(page: Page, card: string): Promise<void> {
  await page.getByLabel('Card number').fill(card)
  await page.getByRole('button', { name: /^Pay €/ }).click()
}
