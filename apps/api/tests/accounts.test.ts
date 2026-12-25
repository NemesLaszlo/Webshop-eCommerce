import { api } from '@webshop/contracts'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ADDRESS, PASSWORD, TestShop } from './support/shop.ts'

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
  it('is made once for an address', async () => {
    const { email } = await shop.customer()
    const again = await shop.visitor().call(api.account.register, { body: { name: 'Eve', email: email.toUpperCase(), password: PASSWORD } })
    expect(again.error?.code).toBe('account.email_taken')
  })

  it('cannot be made with a role', async () => {
    const client = shop.visitor()
    const body = { name: 'Eve', email: 'eve@example.com', password: PASSWORD, role: 'admin' }
    expect((await client.call(api.account.register, { body })).data.role).toBe('customer')
  })

  it('names the fields that are wrong', async () => {
    const { status, error } = await shop.visitor().call(api.account.register, { body: { name: ' ', email: 'x', password: 'short' } })
    expect(status).toBe(400)
    expect(Object.keys(error?.fields ?? {}).sort()).toEqual(['email', 'name', 'password'])
  })

  it('needs the password for a new address, and tells the old one', async () => {
    const client = await shop.customer()
    const body = { name: 'Anna Nagy', email: 'new@example.com' }
    expect((await client.call(api.account.updateProfile, { body })).error?.code).toBe('account.wrong_password')
    expect((await client.call(api.account.updateProfile, { body: { ...body, password: PASSWORD } })).data).toMatchObject(body)
    expect(await shop.mailsTo(client.email)).toEqual(['Your account was changed – Webshop'])
  })

  it('does not go back to an old address without the password', async () => {
    const client = await shop.customer()
    const caller = { id: new ObjectId(client.id), name: 'Anna Kiss', email: client.email, role: 'customer' as const }
    await client.call(api.account.updateProfile, { body: { name: 'Anna Kiss', email: 'newer@example.com', password: PASSWORD } })
    // This request was read before the address changed, so to it the old address is no change.
    const profile = await shop.services.accounts.updateProfile(caller, { name: 'Anna Nagy', email: client.email })
    expect(profile).toMatchObject({ name: 'Anna Nagy', email: 'newer@example.com' })
    expect(await shop.database.users.findOne({ _id: caller.id })).toMatchObject({ name: 'Anna Nagy', email: 'newer@example.com' })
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
    expect((await client.call(api.account.delete, { body: { password: 'wrong' } })).error?.code).toBe('account.wrong_password')
    expect((await client.call(api.account.delete, { body: { password: PASSWORD } })).status).toBe(204)
    expect(await shop.database.users.countDocuments({ email: client.email })).toBe(0)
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
    const { email } = await shop.customer()
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const token = await resetToken(email)
    const body = { token, newPassword: 'a completely new one' }
    expect((await shop.visitor().call(api.account.resetPassword, { body })).status).toBe(204)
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

  it('cannot all disappear, not even when two remove each other at once', async () => {
    await using other = await TestShop.open()
    const [first, second] = [await other.admin(), await other.admin()]
    const demote = (id: string) => ({ params: { id }, body: { role: 'customer' as const, isBlocked: false } })
    const answers = await Promise.all([first.call(api.admin.updateUser, demote(second.id)), second.call(api.admin.updateUser, demote(first.id))])
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1)
    expect(await other.database.users.countDocuments({ role: 'admin' })).toBe(1)
  })
})
