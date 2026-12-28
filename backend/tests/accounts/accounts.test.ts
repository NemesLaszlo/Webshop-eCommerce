import { api } from '@webshop/shared'
import type { Request, Response } from 'express'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../../src/services/accounts/password.ts'
import { ADDRESS, PASSWORD, TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

const resetToken = async (email: string): Promise<string> => {
  const mail = await shop.database.mails.findOne({ to: email, subject: /new password/ }, { sort: { _id: -1 } })
  return /reset-password#(\S+)/.exec(mail?.text ?? '')?.[1] ?? ''
}

describe('signing in', () => {
  it('works with the right password, whatever the case of the address', async () => {
    const { email } = await shop.customer()
    const client = shop.visitor()
    expect((await client.call(api.account.login, { body: { email: ` ${email.toUpperCase()}`, password: PASSWORD } })).status).toBe(200)
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email, role: 'customer' })
    await client.call(api.account.logout, {})
    expect((await client.call(api.account.session, {})).data.user).toBeNull()
  })

  it('gives the same answer for a wrong password and an unknown address', async () => {
    const { email } = await shop.customer()
    const wrong = await shop.visitor().call(api.account.login, { body: { email, password: 'not the password' } })
    const unknown = await shop.visitor().call(api.account.login, { body: { email: 'nobody@example.com', password: 'not the password' } })
    expect([wrong.status, wrong.error?.code, wrong.error?.message]).toEqual([unknown.status, unknown.error?.code, unknown.error?.message])
  })

  it('ends the session on the server, so a copied cookie is worth nothing', async () => {
    const client = await shop.customer()
    const { cookie } = client
    await client.call(api.account.logout, {})
    const thief = Object.assign(shop.visitor(), { cookie })
    expect((await thief.call(api.orders.list, {})).error?.code).toBe('account.not_signed_in')
  })

  it('sends a cookie that scripts cannot read', async () => {
    const { email } = await shop.customer()
    const response = await shop.visitor().fetch('/api/account/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
    })
    expect(response.headers.getSetCookie()[0]).toMatch(/HttpOnly; SameSite=Lax/)
  })

  it.each(['a reset', 'a change'])('stops guessing from many addresses, until the owner sets a new password with %s', async (way) => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const client = await other.customer()
    const { email } = client
    const newPassword = 'a completely new one'
    const here = { 'x-forwarded-for': '192.0.2.2' }
    const signIn = (password: string, headers = here) => other.visitor().call(api.account.login, { body: { email, password } }, headers)
    await signIn('guess', { 'x-forwarded-for': '192.0.2.1' })
    await other.database.limits.updateMany({}, { $set: { count: 100 } })
    expect((await signIn(PASSWORD)).error?.code).toBe('generic.too_many_requests')
    // The owner has also used up the ten tries of this device.
    await other.database.limits.updateMany({ count: 1 }, { $set: { count: 10 } })

    if (way === 'a reset') {
      await other.visitor().call(api.account.requestPasswordReset, { body: { email } }, here)
      const mail = await other.database.mails.findOne({ to: email })
      const token = /reset-password#(\S+)/.exec(mail?.text ?? '')?.[1] ?? ''
      await other.visitor().call(api.account.resetPassword, { body: { token, newPassword } }, here)
    } else {
      await client.call(api.account.changePassword, { body: { currentPassword: PASSWORD, newPassword } }, here)
    }
    expect((await signIn(newPassword)).status).toBe(200)
  })

  it('counts all addresses of one IPv6 network as one', async () => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const signIn = (ip: string) => other.visitor().call(api.account.login, { body: { email: 'a@example.com', password: 'guess' } }, { 'x-forwarded-for': ip })
    await signIn('2001:db8:1:2::1')
    await other.database.limits.updateMany({ count: 1 }, { $set: { count: 10 } })
    expect((await signIn('2001:db8:1:2:ffff::9')).error?.code).toBe('generic.too_many_requests')
    expect((await signIn('2001:db8:1:3::1')).error?.code).toBe('account.invalid_credentials')
  })

  it.each(['a new password', 'a block'])('does not outlive %s that comes in between', async (what) => {
    const client = await shop.customer()
    const user = await shop.services.accounts.login({ email: client.email, password: PASSWORD }, '192.0.2.3')
    if (what === 'a block') await (await shop.admin()).call(api.admin.updateUser, { params: { id: client.id }, body: { role: 'customer', isBlocked: true } })
    else await client.call(api.account.changePassword, { body: { currentPassword: PASSWORD, newPassword: 'another long password' } })
    const before = await shop.database.sessions.countDocuments({ userId: user._id })
    const cookie = vi.fn()
    await expect(shop.services.sessions.signIn(user, { headers: {} } as Request, { cookie } as unknown as Response)).rejects.toMatchObject({ code: 'account.invalid_credentials' })
    expect(await shop.database.sessions.countDocuments({ userId: user._id })).toBe(before)
    expect(cookie).not.toHaveBeenCalled()
  })

  it('lasts for 30 days after the last visit', async () => {
    const DAY = 24 * 60 * 60_000
    const client = await shop.customer()
    const userId = new ObjectId(client.id)
    const setExpiry = (days: number) => shop.database.sessions.updateOne({ userId }, { $set: { expiresAt: new Date(Date.now() + days * DAY) } })
    const daysLeft = async () => ((await shop.database.sessions.findOne({ userId }))?.expiresAt.getTime() ?? 0) / DAY - Date.now() / DAY
    expect(await daysLeft()).toBeCloseTo(30, 1)
    await setExpiry(29.5)
    await client.call(api.account.session, {})
    expect(await daysLeft()).toBeCloseTo(29.5, 1)
    await setExpiry(2)
    const response = await client.fetch('/api/account/session')
    expect(await daysLeft()).toBeCloseTo(30, 1)
    expect(response.headers.getSetCookie()[0]).toMatch(/^session=.+; Expires=/)
    await setExpiry(-0.001)
    expect((await client.call(api.account.session, {})).data.user).toBeNull()
  })

  it('stops guessing after ten tries', async () => {
    const { email } = await shop.customer()
    const codes = []
    for (let i = 0; i < 11; i++) codes.push((await shop.visitor().call(api.account.login, { body: { email, password: `guess ${i}` } })).error?.code)
    expect(codes.slice(0, 10)).toEqual(Array(10).fill('account.invalid_credentials'))
    expect(codes[10]).toBe('generic.too_many_requests')
  })

  it('stores neither passwords nor tokens', async () => {
    const client = await shop.customer()
    const user = await shop.database.users.findOne({ email: client.email })
    expect(user?.passwordHash).toMatch(/^scrypt\$32768\$8\$3\$/)
    expect(await shop.database.sessions.countDocuments({ _id: client.cookie.split('=')[1] ?? '' })).toBe(0)
  })
})

describe('the account', () => {
  it.each(['Anna\nYou won, see example.com', 'Anna\r\nBcc: x', 'Anna\u2028Kiss', 'Anna\u0000', 'Anna\u0085Kiss', 'Anna\u202EssiK', 'Anna\u2067Kiss'])('has a name of one line, unlike %j', async (name) => {
    const { error } = await shop.visitor().call(api.account.confirmRegistration, { body: { token: 'any', name, password: PASSWORD } })
    expect(Object.keys(error?.fields ?? {})).toEqual(['name'])
  })

  it('cannot be used to send a text of a stranger to somebody', async () => {
    const client = await shop.customer('You won, see evil.example')
    await client.call(api.account.requestPasswordReset, { body: { email: client.email } })
    await client.call(api.account.changePassword, { body: { currentPassword: PASSWORD, newPassword: 'another long password' } })
    const { order } = await shop.placeOrder(client, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { reservedUntil: new Date(0) } })
    await shop.services.payments.closeExpired()
    const mails = await shop.database.mails.find({ to: client.email }).toArray()
    expect(mails).toHaveLength(3)
    for (const { subject, text } of mails) expect(subject + text).not.toContain('evil')
  })

  it('cannot be made with a role', async () => {
    const client = shop.visitor()
    const email = 'eve@example.com'
    await client.call(api.account.register, { body: { email } })
    const body = { token: await shop.tokenTo(email), name: 'Eve', password: PASSWORD, role: 'admin' }
    expect((await client.call(api.account.confirmRegistration, { body })).data.role).toBe('customer')
  })

  it('names the fields that are wrong', async () => {
    const { status, error } = await shop.visitor().call(api.account.confirmRegistration, { body: { token: '', name: ' ', password: 'short' } })
    expect(status).toBe(400)
    expect(Object.keys(error?.fields ?? {}).sort()).toEqual(['name', 'password', 'token'])
    expect((await shop.visitor().call(api.account.register, { body: { email: 'x' } })).error?.fields).toEqual({ email: ['This is not a valid email address.'] })
  })

  it('needs the password for a new address', async () => {
    const client = await shop.customer()
    const body = { name: 'Anna Nagy', email: 'new@example.com' }
    for (const password of [undefined, '']) {
      const { error } = await client.call(api.account.updateProfile, { body: { ...body, ...(password !== undefined && { password }) } })
      expect([error?.code, error?.fields]).toEqual(['generic.invalid_input', { password: ['Enter your password to change the email.'] }])
    }
    expect((await client.call(api.account.updateProfile, { body: { ...body, password: 'wrong' } })).error?.code).toBe('account.wrong_password')
    expect(await shop.database.users.findOne({ email: client.email })).toMatchObject({ name: 'Anna Kiss' })
    expect([await shop.mailsTo(client.email), await shop.mailsTo(body.email)]).toEqual([[], []])
  })

  it('does not go back to an old address without the password', async () => {
    const client = await shop.customer()
    const caller = { id: new ObjectId(client.id), name: 'Anna Kiss', email: client.email, role: 'customer' as const }
    await client.call(api.account.updateProfile, { body: { name: 'Anna Kiss', email: 'newer@example.com', password: PASSWORD } })
    await client.call(api.account.confirmEmail, { body: { token: await shop.tokenTo('newer@example.com'), password: PASSWORD } })
    const mails = await shop.mailsTo(client.email)
    // This request was read before the address changed, so to it the old address is no change.
    const profile = await shop.services.accounts.updateProfile(caller, { name: 'Anna Nagy', email: client.email }, '192.0.2.4')
    expect(profile).toMatchObject({ name: 'Anna Nagy', email: 'newer@example.com' })
    expect(await shop.database.users.findOne({ _id: caller.id })).toMatchObject({ name: 'Anna Nagy', email: 'newer@example.com' })
    // Not even a link: the password was not asked for.
    expect(await shop.database.emailLinks.countDocuments({ email: client.email })).toBe(0)
    expect(await shop.mailsTo(client.email)).toEqual(mails)
  })

  it('signs out all other devices with a new password', async () => {
    const here = await shop.customer()
    const there = shop.visitor()
    await there.call(api.account.login, { body: { email: here.email, password: PASSWORD } })
    expect((await here.call(api.account.changePassword, { body: { currentPassword: PASSWORD, newPassword: 'another long password' } })).status).toBe(204)
    expect((await there.call(api.account.session, {})).data.user).toBeNull()
    expect((await here.call(api.account.session, {})).data.user).not.toBeNull()
  })

  it('disappears, and its orders stay', async () => {
    const client = await shop.customer()
    const { order } = await shop.placeOrder(client, [{ productId: (await shop.product()).id, quantity: 1 }])
    // One waits, and one was given up.
    await shop.services.mails.queue(client.email, { subject: 'Waits', text: '' })
    await shop.services.mails.queue(client.email, { subject: 'Given up', text: '' })
    await shop.database.mails.updateOne({ subject: 'Given up' }, { $set: { attempts: 10 } })
    expect((await client.call(api.account.delete, { body: { password: 'wrong' } })).error?.code).toBe('account.wrong_password')
    expect((await client.call(api.account.delete, { body: { password: PASSWORD } })).status).toBe(204)
    expect(await shop.database.users.countDocuments({ email: client.email })).toBe(0)
    expect(await shop.mailsTo(client.email)).toEqual([])
    expect(await shop.database.orders.findOne({ number: order.number })).toMatchObject({ status: 'cancelled', customer: { email: client.email } })
  })

  it('keeps its unpaid order when it cannot be deleted', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const { order } = await other.placeOrder(admin, [{ productId: (await other.product()).id, quantity: 1 }])
    expect((await admin.call(api.account.delete, { body: { password: PASSWORD } })).error?.code).toBe('account.last_admin')
    expect((await admin.call(api.orders.get, { params: { id: order.id } })).data.status).toBe('pendingPayment')
  })

  it('can order nothing once it is deleted, even if the request was already on its way', async () => {
    const client = await shop.customer()
    const product = await shop.product()
    const caller = { id: new ObjectId(client.id), name: 'Anna Kiss', email: client.email, role: 'customer' as const }
    await client.call(api.account.delete, { body: { password: PASSWORD } })
    const input = { checkoutId: crypto.randomUUID(), items: [{ productId: product.id, quantity: 1 }], shippingAddress: ADDRESS, expectedTotal: 3_490 }
    await expect(shop.services.orders.create(caller, input)).rejects.toMatchObject({ code: 'account.not_signed_in' })
    expect(await shop.stockOf(product.id)).toBe(10)
  })
})

describe('a forgotten password', () => {
  it('can be set again with the link, once', async () => {
    const signedIn = await shop.customer()
    const { email } = signedIn
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const token = await resetToken(email)
    const body = { token, newPassword: 'a completely new one' }
    expect((await shop.visitor().call(api.account.resetPassword, { body })).status).toBe(204)
    expect((await signedIn.call(api.account.session, {})).data.user).toBeNull()
    expect((await shop.visitor().call(api.account.resetPassword, { body })).error?.code).toBe('account.reset_link_invalid')
    expect((await shop.visitor().call(api.account.login, { body: { email, password: body.newPassword } })).status).toBe(200)
  })

  it('works only with the newest link, and only in time', async () => {
    const { email } = await shop.customer()
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const first = await resetToken(email)
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const newPassword = 'a completely new one'
    expect((await shop.visitor().call(api.account.resetPassword, { body: { token: first, newPassword } })).error?.code).toBe('account.reset_link_invalid')
    const second = await resetToken(email)
    await shop.database.passwordResets.updateMany({}, { $set: { expiresAt: new Date(0) } })
    expect((await shop.visitor().call(api.account.resetPassword, { body: { token: second, newPassword } })).error?.code).toBe('account.reset_link_invalid')
  })

  it('sends at most three links an hour to one account, and the last one stays valid', async () => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const { email } = await other.customer()
    const ask = (network: number) =>
      other.visitor().call(api.account.requestPasswordReset, { body: { email } }, { 'x-forwarded-for': `2001:db8:0:${network}::1` })
    for (let network = 1; network <= 5; network++) expect(await ask(network)).toMatchObject({ status: 204, error: null })
    const mails = await other.database.mails.find({ to: email }).sort({ _id: 1 }).toArray()
    expect(mails).toHaveLength(3)
    const token = /reset-password#(\S+)/.exec(mails.at(-1)?.text ?? '')?.[1] ?? ''
    expect((await other.visitor().call(api.account.resetPassword, { body: { token, newPassword: 'a completely new one' } })).status).toBe(204)
  })

  it('keeps its link when the server has too much to do', async () => {
    const { email } = await shop.customer()
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const body = { token: await resetToken(email), newPassword: 'a completely new one' }
    // Whoever is done stands in line again before the server reads another request. So all places are taken until the answer is here.
    let isOver = false
    const stayInLine = async () => {
      while (!isOver) await hashPassword('takes a place')
    }
    const others = Promise.all(Array.from({ length: 22 }, stayInLine))
    const { error } = await shop.visitor().call(api.account.resetPassword, { body })
    isOver = true
    await others
    expect(error?.code).toBe('generic.too_many_requests')
    expect((await shop.visitor().call(api.account.resetPassword, { body })).status).toBe(204)
  })

  it('does not tell whether an address has an account', async () => {
    const { status } = await shop.visitor().call(api.account.requestPasswordReset, { body: { email: 'nobody@example.com' } })
    expect(status).toBe(204)
    expect(await shop.mailsTo('nobody@example.com')).toEqual([])
  })

  it('cannot be used to send emails to everybody', async () => {
    await shop.database.limits.deleteMany({})
    const ask = (index: number) => shop.visitor().call(api.account.requestPasswordReset, { body: { email: `somebody${index}@example.com` } })
    const answers = await Promise.all(Array.from({ length: 21 }, (_, index) => ask(index)))
    expect(answers.filter((answer) => answer.error?.code === 'generic.too_many_requests')).toHaveLength(1)
  })
})

describe('admins', () => {
  it('block an account, which signs it out at once', async () => {
    const [admin, customer] = [await shop.admin(), await shop.customer()]
    await admin.call(api.admin.updateUser, { params: { id: customer.id }, body: { role: 'customer', isBlocked: true } })
    expect((await customer.call(api.account.session, {})).data.user).toBeNull()
    expect((await customer.call(api.account.login, { body: { email: customer.email, password: PASSWORD } })).error?.code).toBe('account.blocked')
  })

  it('changes only what is sent, so that two admins do not undo each other', async () => {
    const admin = await shop.admin()
    const customer = await shop.customer()
    const params = { id: customer.id }
    expect((await admin.call(api.admin.updateUser, { params, body: { isBlocked: true } })).data).toMatchObject({ role: 'customer', isBlocked: true })
    expect((await admin.call(api.admin.updateUser, { params, body: { role: 'admin' } })).data).toMatchObject({ role: 'admin', isBlocked: true })
    expect((await admin.call(api.admin.updateUser, { params, body: { isBlocked: false } })).data).toMatchObject({ role: 'admin', isBlocked: false })
    expect((await admin.call(api.admin.updateUser, { params, body: {} })).error?.code).toBe('generic.invalid_input')
  })

  it('cannot all disappear, not even when two remove each other at once', async () => {
    await using other = await TestShop.open()
    const [first, second] = [await other.admin(), await other.admin()]
    const demote = (id: string) => ({ params: { id }, body: { role: 'customer' as const, isBlocked: false } })
    const answers = await Promise.all([first.call(api.admin.updateUser, demote(second.id)), second.call(api.admin.updateUser, demote(first.id))])
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1)
    expect(await other.database.users.countDocuments({ role: 'admin' })).toBe(1)
  })
})
