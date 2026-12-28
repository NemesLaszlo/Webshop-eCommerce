import { api, formatMoney, type OrderStatus } from '@webshop/shared'
import { ObjectId, type UpdateFilter } from 'mongodb'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.ts'
import { Errors } from '../../src/errors.ts'
import { createLog } from '../../src/log.ts'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { HAS_WITHDRAWAL_TO_PAY_BACK } from '../../src/services/orders/order.store.ts'
import { createServices } from '../../src/services.ts'
import { PASSWORD, TestShop, type TestClient } from '../support/shop.ts'

let shop: TestShop
let admin: TestClient
beforeAll(async () => {
  // The limit has tests of its own, with its default.
  shop = await TestShop.open({ LIMIT_WITHDRAWAL: '100/15m', LIMIT_WITHDRAWAL_MAILBOX: '100/15m', TRUST_PROXY: '1' })
  admin = await shop.admin('Shop Admin')
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { refundStatus: 'succeeded', refundRefusal: null })
})
afterEach(() => vi.restoreAllMocks())

type Customer = Awaited<ReturnType<TestShop['customer']>>
const SUBJECT = /^We received your withdrawal from order \d+ – /

const placeOrder = async ({ names = ['Blue mug'], customer, at = shop }: { names?: string[]; customer?: Customer; at?: TestShop } = {}) => {
  const buyer = customer ?? await at.customer()
  const products = await Promise.all(names.map((name) => at.product({ name, slug: crypto.randomUUID(), price: 2_000, stock: 10 })))
  const { order, intentId } = await at.placeOrder(buyer, products.map(({ id }) => ({ productId: id, quantity: 2 })))
  return {
    customer: buyer, intentId, id: order.id, params: { id: order.id }, number: order.number, total: order.totals.total, productIds: products.map(({ id }) => id),
  }
}
type Placed = Awaited<ReturnType<typeof placeOrder>>
const paidOrder = async (options: Parameters<typeof placeOrder>[0] = {}) => {
  const placed = await placeOrder(options)
  const at = options.at ?? shop
  await at.pay(placed.intentId)
  await at.database.mails.deleteMany({ to: placed.customer.email })
  return placed
}

const stored = (id: string) => shop.services.store.get(new ObjectId(id))
const change = (id: string, update: UpdateFilter<OrderDocument>) => shop.database.orders.updateOne({ _id: new ObjectId(id) }, update)
const mailsTo = (to: string) => shop.database.mails.find({ to }).toArray()
const countMails = () => shop.database.mails.countDocuments()

const withdraw = ({ customer, params }: Placed, productIds: string[] | null = null, client: TestClient = customer) =>
  client.call(api.orders.withdraw, { params, body: { productIds } })
const form = ({ number, customer }: Placed, changes: Partial<{ name: string; orderNumber: string; email: string }> = {}) =>
  ({ name: 'Kovács Éva', orderNumber: number, email: customer.email, ...changes })
const sendForm = (body: ReturnType<typeof form>, at = shop, ip = '192.0.2.1') => at.visitor().call(api.orders.withdrawByNumber, { body }, { 'x-forwarded-for': ip })

const adminSees = async ({ params }: Placed) => (await admin.call(api.admin.order, { params })).data
const close = async (order: Placed, by: TestClient = admin) => {
  const { withdrawals } = await adminSees(order)
  return by.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt: withdrawals.at(-1)?.statedAt ?? '' } })
}
const refund = ({ params }: Placed, amount: number, restock = false) =>
  admin.call(api.admin.refundOrder, { params, body: { refundId: crypto.randomUUID(), amount, reason: 'Withdrawal', restock } })
const ship = ({ params }: Placed) => admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })
const deliver = ({ params }: Placed) => admin.call(api.admin.deliverOrder, { params })
const dispute = ({ id, intentId }: Placed, status: string) =>
  shop.stripe.sendEvent(shop.url, 'charge.dispute.created', shop.stripe.setDispute(`dp_${id}`, intentId, status))
/** The query of the overview and the flag of the list are the same rule in two forms, so each case checks that they agree. */
const isCounted = async ({ id, number }: Placed) => {
  const count = await shop.database.orders.countDocuments({ _id: new ObjectId(id), ...HAS_WITHDRAWAL_TO_PAY_BACK })
  const { data } = await admin.call(api.admin.orders, { query: { search: number } })
  expect(data.items.map(({ hasWithdrawalToPayBack }) => hasWithdrawalToPayBack)).toEqual([count === 1])
  return count === 1
}
const needsAttention = async ({ number }: Placed) => (await admin.call(api.admin.orders, { query: { needsAttention: 'true', search: number } })).data.totalCount === 1
const countOnOverview = async () => (await admin.call(api.admin.overview, {})).data.withdrawalCount

/** As an email says it. */
const momentText = (statedAt: string | Date | undefined) => {
  const at = new Date(statedAt ?? '')
  const [day, time] = [at.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }), at.toLocaleTimeString('en-US', { timeStyle: 'medium', timeZone: 'UTC' })]
  return `${day} at ${time} UTC`
}

/** The same shop on a second server. */
const secondServer = () => createServices({ ...shop, log: createLog(shop.config) })

describe('from the order, signed in', () => {
  it.each<OrderStatus>(['paid', 'shipped', 'delivered'])('is taken when the order is %s, and confirmed by email', async (status) => {
    const order = await paidOrder()
    if (status !== 'paid') await ship(order)
    if (status === 'delivered') await deliver(order)
    await shop.database.mails.deleteMany({})
    await change(order.id, { $set: { createdAt: new Date('2026-12-20T23:59:00Z') } })
    const [before, stock] = [await stored(order.id), await shop.stockOf(order.productIds[0] ?? '')]
    const from = Date.now()
    const { data } = await withdraw(order)

    const { withdrawal } = data
    expect(withdrawal).toEqual({ statedAt: expect.any(String) as string, email: order.customer.email, productIds: null, closedAt: null })
    const statedAt = new Date(withdrawal?.statedAt ?? '')
    expect(statedAt.getTime()).toBeGreaterThanOrEqual(from)
    expect(statedAt.getTime()).toBeLessThanOrEqual(Date.now())
    // Nothing else of the order changes, neither its status nor its money nor its history. Nothing goes into the stock.
    expect(await stored(order.id)).toEqual({
      ...before, updatedAt: expect.any(Date) as Date,
      withdrawals: [{
        statedAt, name: 'Anna Kiss', email: order.customer.email, isSignedIn: true, productIds: null, isOpen: true, closedAt: null, closedBy: null,
      }],
    })
    expect(await shop.stockOf(order.productIds[0] ?? '')).toBe(stock)

    const mails = await shop.database.mails.find().toArray()
    expect(mails.map(({ to, subject }) => [to, SUBJECT.test(subject)])).toEqual([[order.customer.email, true]])
    expect(mails[0]?.text).toBe([
      'Hello,',
      `We received your withdrawal from the contract on ${momentText(statedAt)}.`,
      [
        'Your statement:', 'Name of the account: Anna Kiss', `Order: ${order.number} of December 20, 2026`, 'Withdrawn from: the whole order',
        `Confirmation sent to: ${order.customer.email}`,
      ].join('\n'),
      'Keep this email. It confirms that your statement arrived.\nIf this was not you, or it was a mistake, please contact the shop right away.',
      `Your order: ${new URL(`/orders/${order.id}`, shop.config.publicUrl).href}`,
      shop.config.shop.name,
    ].join('\n\n'))
  })

  it('goes to the address that the account has today', async () => {
    const order = await paidOrder()
    const email = `new-${order.customer.email}`
    await shop.database.users.updateOne({ _id: new ObjectId(order.customer.id) }, { $set: { email } })
    expect((await withdraw(order)).data.withdrawal?.email).toBe(email)
    expect([(await mailsTo(email)).length, (await mailsTo(order.customer.email)).length]).toEqual([1, 0])
  })

  it('makes one record and one email when it is sent twice, also at the same moment on two servers', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    const statement = { productIds: [order.productIds[0] ?? ''] }
    const customer = { id: new ObjectId(order.customer.id), name: 'Anna Kiss', email: order.customer.email, role: 'customer' as const }
    const answers = await Promise.all([shop.services, secondServer(), shop.services, secondServer()]
      .map(({ withdrawals }) => withdrawals.withdraw(customer, new ObjectId(order.id), statement)))
    expect(answers.map(({ withdrawals }) => withdrawals?.length)).toEqual([1, 1, 1, 1])
    const { data } = await withdraw(order, statement.productIds)
    expect(data.withdrawal).toMatchObject({ statedAt: answers[0]?.withdrawals?.[0]?.statedAt.toISOString(), closedAt: null })
    expect((await stored(order.id)).withdrawals).toHaveLength(1)
    expect(await mailsTo(order.customer.email)).toHaveLength(1)
  })

  it('adds items to the open statement, with a record, an email and a time of its own', async () => {
    const order = await paidOrder({ names: ['Blue mug', 'Red bowl', 'Green plate'] })
    const [mug = '', bowl = '', plate = ''] = order.productIds
    const { data: first } = await withdraw(order, [bowl])
    await shop.database.users.updateOne({ _id: new ObjectId(order.customer.id) }, { $set: { name: 'Anna Nagy' } })
    // Only the new item. What was withdrawn before stays withdrawn.
    const { data: second } = await withdraw(order, [mug])
    expect(second.withdrawal).toMatchObject({ productIds: [mug, bowl], closedAt: null })
    expect(new Date(second.withdrawal?.statedAt ?? '').getTime()).toBeGreaterThan(new Date(first.withdrawal?.statedAt ?? '').getTime())
    const [replaced, open] = (await stored(order.id)).withdrawals ?? []
    // Nobody closed the first one, the second took its place.
    expect(replaced).toMatchObject({ productIds: [new ObjectId(bowl)], isOpen: false, closedAt: expect.any(Date) as Date, closedBy: null, name: 'Anna Kiss' })
    expect(open).toMatchObject({ isOpen: true, closedAt: null, closedBy: null, name: 'Anna Nagy' })
    const mails = await mailsTo(order.customer.email)
    expect(mails).toHaveLength(2)
    expect(mails[1]?.text).toContain('Withdrawn from:\n2 × Blue mug\n2 × Red bowl\nConfirmation')
    // The new time is not that of the items from before, and a period may have ended between the two.
    const [day3, day9] = [new Date('2026-12-03T10:00:00.000Z'), new Date('2026-12-09T10:00:00.000Z')]
    expect(mails[1]?.text).toContain(`\n\nYou already withdrew from 2 × Red bowl on ${momentText(first.withdrawal?.statedAt)}.\n\n`)
    expect(mails[0]?.text).not.toContain('already')

    await change(order.id, { $set: { 'withdrawals.0.statedAt': day3, 'withdrawals.1.statedAt': day9 } })
    expect((await withdraw(order, [plate])).data.withdrawal?.productIds).toBeNull()
    expect((await stored(order.id)).withdrawals?.map(({ isOpen }) => isOpen)).toEqual([false, false, true])
    const third = (await mailsTo(order.customer.email))[2]
    // Each item with the time when it was withdrawn first.
    expect(third?.text).toContain(`\n\nYou already withdrew from 2 × Red bowl on ${momentText(day3)}. You already withdrew from 2 × Blue mug on ${momentText(day9)}.\n\n`)
  })

  it('changes nothing when everything in it is withdrawn already', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl', 'Plate'] })
    const [mug = '', bowl = '', plate = ''] = order.productIds
    for (const [open, contained] of [[[mug, bowl], [[mug], [bowl, mug]]], [null, [[plate], null]]] as const) {
      await withdraw(order, open && [...open])
      const [before, mails] = [await stored(order.id), await countMails()]
      for (const again of contained) {
        const { status, data } = await withdraw(order, again && [...again])
        expect([status, data.withdrawal?.productIds]).toEqual([200, open])
      }
      expect(await stored(order.id)).toEqual(before)
      expect(await countMails()).toBe(mails)
    }
  })

  it('names the lines of a part, and stores all lines as the whole order', async () => {
    const part = await paidOrder({ names: ['Blue mug', 'Red bowl', 'Green plate'] })
    const [mug = '', bowl = '', plate = ''] = part.productIds
    expect((await withdraw(part, [plate, mug])).data.withdrawal?.productIds).toEqual([mug, plate])
    expect((await stored(part.id)).withdrawals?.[0]?.productIds).toEqual([new ObjectId(mug), new ObjectId(plate)])
    const [mail] = await mailsTo(part.customer.email)
    expect(mail?.text).toContain('Withdrawn from:\n2 × Blue mug\n2 × Green plate\nConfirmation')
    expect(mail?.text).not.toContain('Red bowl')
    expect((await adminSees(part)).withdrawals).toMatchObject([{ productIds: [mug, plate] }])

    const all = await paidOrder({ names: ['Mug', 'Bowl'] })
    expect((await withdraw(all, all.productIds.toReversed())).data.withdrawal?.productIds).toBeNull()
    expect((await withdraw(part, [bowl])).data.withdrawal?.productIds).toBeNull()
  })

  it('takes only items of the order, each once, and at least one', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    const [mug = ''] = order.productIds
    for (const productIds of [[mug, (await shop.product()).id], [mug, mug], []]) {
      const { error } = await withdraw(order, productIds)
      expect([error?.code, Object.keys(error?.fields ?? {})]).toEqual(['generic.invalid_input', ['productIds']])
    }
    expect((await stored(order.id)).withdrawals).toEqual([])
    expect(await mailsTo(order.customer.email)).toEqual([])
  })

  it('is not possible for the order of somebody else, nor for a visitor', async () => {
    const order = await paidOrder()
    expect((await withdraw(order, null, await shop.customer())).error?.code).toBe('order.not_found')
    expect((await withdraw(order, null, shop.visitor())).status).toBe(401)
    expect((await stored(order.id)).withdrawals).toEqual([])
  })

  it('writes nothing when the account is deleted at the last moment', async () => {
    const order = await paidOrder()
    shop.beforeTransaction(() => shop.database.users.deleteOne({ _id: new ObjectId(order.customer.id) }))
    expect((await withdraw(order)).status).toBe(401)
    expect((await stored(order.id)).withdrawals).toEqual([])
    // The form is still there for this person.
    expect((await sendForm(form(order))).status).toBe(204)
    expect((await stored(order.id)).withdrawals).toHaveLength(1)
  })

  const cancelled = async () => {
    const order = await placeOrder()
    await order.customer.call(api.orders.cancel, { params: order.params })
    return order
  }
  const processing = async () => {
    const order = await placeOrder()
    await shop.stripe.sendEvent(shop.url, 'payment_intent.processing', shop.stripe.setIntent(order.intentId, 'processing'))
    return order
  }
  const refunded = async () => {
    const order = await paidOrder()
    await refund(order, order.total)
    return order
  }
  it.each<[string, () => Promise<Placed>, string]>([
    ['waits for its payment', placeOrder, 'not paid yet'],
    ['waits for the bank', processing, 'Your bank is still working'],
    ['was canceled', cancelled, 'was canceled'],
    ['was refunded', refunded, 'went back already'],
  ])('is refused when the order %s, in both ways', async (_, prepare, sentence) => {
    const order = await prepare()
    const [before, mails] = [await stored(order.id), await countMails()]
    expect((await withdraw(order)).error).toMatchObject({ code: 'order.wrong_status', message: expect.stringContaining(sentence) as string })
    expect((await sendForm(form(order))).status).toBe(204)
    expect(await stored(order.id)).toEqual(before)
    expect(await countMails()).toBe(mails)
  })

  it('links the version of Returns that the order was placed under, and nothing when there is none', async () => {
    const [with3, without] = [await paidOrder(), await paidOrder()]
    await change(with3.id, { $set: { policies: { terms: 1, returns: 3 } } })
    await change(without.id, { $set: { policies: { terms: 1, returns: null } } })
    await withdraw(with3)
    await withdraw(without)
    expect((await mailsTo(with3.customer.email))[0]?.text).toContain(`How returns work, in the version of your order: ${new URL('/returns?version=3', shop.config.publicUrl).href}\n`)
    expect((await mailsTo(without.customer.email))[0]?.text).not.toContain('returns')
  })

  it('keeps the statement and its email while the mail server is down', async () => {
    // Nothing listens at the mail server of the tests.
    const order = await paidOrder()
    await withdraw(order)
    await shop.services.mails.sendQueued()
    expect((await stored(order.id)).withdrawals).toHaveLength(1)
    expect(await mailsTo(order.customer.email)).toMatchObject([{ attempts: 1 }])
  })

  it('is not there without its email, nor the email without it', async () => {
    const order = await paidOrder()
    vi.spyOn(shop.services.mails, 'queue').mockRejectedValueOnce(new Error('The database is gone'))
    expect((await withdraw(order)).status).toBe(500)
    expect((await stored(order.id)).withdrawals).toEqual([])
    vi.spyOn(shop.database.orders, 'replaceOne').mockRejectedValueOnce(new Error('The database is gone'))
    expect((await withdraw(order)).status).toBe(500)
    expect(await mailsTo(order.customer.email)).toEqual([])
    expect((await withdraw(order)).status).toBe(200)
  })
})

describe('with the form, without a sign-in', () => {
  it('is taken for the number and the address of the order', async () => {
    const order = await paidOrder()
    expect(await sendForm(form(order, { email: ` ${order.customer.email.toUpperCase()} ` }))).toEqual({ status: 204, data: undefined, error: null })
    expect((await stored(order.id)).withdrawals).toMatchObject([
      { name: 'Kovács Éva', email: order.customer.email, isSignedIn: false, productIds: null, isOpen: true },
    ])
    const mails = await mailsTo(order.customer.email)
    expect(mails).toHaveLength(1)
    expect(mails[0]?.text).toContain('\nName given in the form: Kovács Éva\n')
    expect(mails[0]?.text).not.toContain('Anna Kiss')
    expect((await adminSees(order)).withdrawals).toMatchObject([{ name: 'Kovács Éva', isSignedIn: false }])
  })

  it('answers the same for whatever does not fit, and leaves no trace', async () => {
    const [order, other, unpaid] = [await paidOrder(), await paidOrder(), await placeOrder()]
    const canceled = await placeOrder()
    await canceled.customer.call(api.orders.cancel, { params: canceled.params })
    const refunded = await paidOrder()
    await refund(refunded, refunded.total)
    const open = await paidOrder()
    await withdraw(open)
    const send = async (body: ReturnType<typeof form>) => {
      const response = await shop.visitor().fetch(api.orders.withdrawByNumber.path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const { date, ...headers } = Object.fromEntries(response.headers)
      expect(date).toBeDefined()
      return { status: response.status, headers, body: await response.text() }
    }
    const state = async () => ({ orders: await shop.database.orders.find().sort({ _id: 1 }).toArray(), mails: await countMails() })

    const before = await state()
    const misses = {
      'a wrong number': form(order, { orderNumber: '999999999999' }),
      'a wrong address': form(order, { email: 'nobody@example.com' }),
      'the address of another customer': form(order, { email: other.customer.email }),
      unpaid: form(unpaid), canceled: form(canceled), refunded: form(refunded), 'open already': form(open),
    }
    const answers = Object.entries(misses).map(async ([what, body]) => [what, await send(body)] as const)
    const missed = await Promise.all(answers)
    expect(await state()).toEqual(before)
    const match = await send(form(order))
    expect(match).toMatchObject({ status: 204, body: '' })
    expect((await stored(order.id)).withdrawals).toHaveLength(1)
    for (const [what, answer] of missed) expect(answer, what).toEqual(match)
  })

  it('is taken for the whole order when only a part is withdrawn, once', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    await withdraw(order, [order.productIds[0] ?? ''])
    for (let i = 0; i < 2; i++) expect(await sendForm(form(order))).toEqual({ status: 204, data: undefined, error: null })
    expect((await stored(order.id)).withdrawals).toMatchObject([
      { isOpen: false, closedAt: expect.any(Date) as Date, closedBy: null, isSignedIn: true }, { isOpen: true, productIds: null, isSignedIn: false },
    ])
    const mails = await mailsTo(order.customer.email)
    expect(mails).toHaveLength(2)
    expect(mails[1]?.text).toContain('Withdrawn from: the whole order')
    expect(mails[1]?.text).toContain('\n\nYou already withdrew from 2 × Mug on ')
  })

  it('refuses a name that could become a link, for a right and for a wrong number', async () => {
    const order = await paidOrder()
    for (const orderNumber of [order.number, '999999999999']) {
      const { error } = await sendForm(form(order, { orderNumber, name: 'see evil.example' }))
      expect([error?.code, Object.keys(error?.fields ?? {})]).toEqual(['generic.invalid_input', ['name']])
    }
  })

  it('makes one record and one email when it is sent twice at the same moment on two servers', async () => {
    const order = await paidOrder()
    await Promise.all([shop.services, secondServer(), shop.services].map(({ withdrawals }) => withdrawals.withdrawByNumber(form(order), '192.0.2.1')))
    expect((await stored(order.id)).withdrawals).toHaveLength(1)
    expect(await mailsTo(order.customer.email)).toHaveLength(1)
  })

  it('writes nothing when the order is paid back at the last moment', async () => {
    const order = await paidOrder()
    shop.beforeTransaction(() => refund(order, order.total))
    expect((await sendForm(form(order))).status).toBe(204)
    expect(await stored(order.id)).toMatchObject({ status: 'refunded', withdrawals: [] })
    expect((await shop.mailsTo(order.customer.email)).filter((subject) => SUBJECT.test(subject))).toEqual([])
  })

  it('writes nothing when the account gets another address than the typed one at the last moment', async () => {
    const order = await paidOrder()
    const [first, second] = [`first-${order.customer.email}`, `second-${order.customer.email}`]
    const setAddress = (email: string) => shop.database.users.updateOne({ _id: new ObjectId(order.customer.id) }, { $set: { email } })
    await setAddress(first)
    shop.beforeTransaction(() => setAddress(second))
    expect((await sendForm(form(order, { email: first }))).status).toBe(204)
    expect((await stored(order.id)).withdrawals).toEqual([])
    expect([await mailsTo(first), await mailsTo(second)]).toEqual([[], []])
  })

  it('takes the old and the new address of the account, and always writes to the new one', async () => {
    for (const typed of ['old', 'new'] as const) {
      const order = await paidOrder()
      const { email: old } = order.customer
      const today = `today-${old}`
      await shop.database.users.updateOne({ _id: new ObjectId(order.customer.id) }, { $set: { email: today } })
      const email = typed === 'old' ? old : today
      await sendForm(form(order, { email }))
      expect((await stored(order.id)).withdrawals).toMatchObject([{ email }])
      expect([(await mailsTo(old)).length, (await mailsTo(today)).length]).toEqual([typed === 'old' ? 1 : 0, 1])
      expect((await mailsTo(today))[0]?.text).toContain(`Confirmation sent to: ${email}`)
    }
  })

  it('is taken after the account was deleted, and while it is blocked', async () => {
    const [deleted, blocked] = [await paidOrder(), await paidOrder()]
    expect((await deleted.customer.call(api.account.delete, { body: { password: PASSWORD } })).status).toBe(204)
    await admin.call(api.admin.updateUser, { params: { id: blocked.customer.id }, body: { isBlocked: true } })
    for (const order of [deleted, blocked]) {
      expect((await sendForm(form(order))).status).toBe(204)
      expect((await stored(order.id)).withdrawals).toHaveLength(1)
      expect((await shop.mailsTo(order.customer.email)).filter((subject) => SUBJECT.test(subject))).toHaveLength(1)
    }
  })

  it('leaves nothing that somebody typed in the log', async () => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'debug', isProduction: true }, { write: (line) => void lines.push(line) })
    const server = createServer(createApp({ ...shop, services: createServices({ ...shop, log }), log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const send = async (body: ReturnType<typeof form>) => {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${api.orders.withdrawByNumber.path}`
      return (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
    }
    try {
      const order = await paidOrder()
      const statuses = [await send(form(order, { email: 'nobody@example.com' })), await send(form(order, { name: 'Kovács 2' }))]
      vi.spyOn(shop.database.orders, 'replaceOne').mockRejectedValueOnce(new Error('The database is gone'))
      statuses.push(await send(form(order)), await send(form(order)))
      expect(statuses).toEqual([204, 400, 500, 204])
      // One line for each request, and one for the error. So the log was really the one of these requests.
      expect(lines.filter((line) => line.includes(api.orders.withdrawByNumber.path))).toHaveLength(4)
      expect(lines.filter((line) => line.includes('The database is gone')).length).toBeGreaterThan(0)
      expect(lines.join('')).not.toMatch(new RegExp(`Kovács|@example|${order.number}`))
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

describe('the limit', () => {
  it('stops the eleventh form of a network, for a right and for a wrong number, but not the address from another network', async () => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const order = await paidOrder({ at: other })
    for (let i = 0; i < 10; i++) expect((await sendForm(form(order, { orderNumber: '1' }), other)).status).toBe(204)
    for (const orderNumber of [order.number, '1']) expect((await sendForm(form(order, { orderNumber }), other)).error?.code).toBe('generic.too_many_requests')
    const withdrawals = async () => (await other.services.store.get(new ObjectId(order.id))).withdrawals
    expect(await withdrawals()).toEqual([])
    expect((await sendForm(form(order), other, '192.0.2.2')).status).toBe(204)
    expect(await withdrawals()).toHaveLength(1)
  })

  it('stops the twenty-first form for one address from any network, however it is typed, and nobody else', async () => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const [order, neighbor] = [await paidOrder({ at: other }), await paidOrder({ at: other })]
    const { email } = order.customer
    let network = 0
    const send = (body: ReturnType<typeof form>) => sendForm(body, other, `2001:db8:0:${(network++).toString(16)}::1`)
    // The same address for the search of the order, so the same for the limit.
    const typed = [email, email.toUpperCase(), ` ${email} `]
    for (let i = 0; i < 20; i++) expect((await send(form(order, { orderNumber: '1', email: typed[i % 3] ?? '' }))).status).toBe(204)
    const refusals = await Promise.all([order.number, '1', neighbor.number].map((orderNumber) => send(form(order, { orderNumber }))))
    // The same for a right and for a wrong number, and the same as from the limit of a network.
    for (const { status, error } of refusals) {
      expect([status, error?.code, error?.message]).toEqual([429, 'generic.too_many_requests', Errors.tooManyRequests().message])
    }
    const withdrawalsOf = async ({ id }: Placed) => (await other.services.store.get(new ObjectId(id))).withdrawals
    expect(await withdrawalsOf(order)).toEqual([])
    expect((await send(form(neighbor))).status).toBe(204)
    expect(await withdrawalsOf(neighbor)).toHaveLength(1)
    // A stranger used up the tries, but the account still works.
    expect((await withdraw(order)).status).toBe(200)
    expect(await withdrawalsOf(order)).toHaveLength(1)
  })

  it('of an address does not count what the limit of the network refuses, so one network alone cannot use it up', async () => {
    await using other = await TestShop.open({ TRUST_PROXY: '1' })
    const order = await paidOrder({ at: other })
    for (let i = 0; i < 25; i++) await sendForm(form(order, { orderNumber: '1' }), other)
    expect((await sendForm(form(order), other, '192.0.2.2')).status).toBe(204)
    expect((await other.services.store.get(new ObjectId(order.id))).withdrawals).toHaveLength(1)
  })

  it('stops the eleventh statement of a customer, and nobody else', async () => {
    await using other = await TestShop.open()
    const [order, second] = [await paidOrder({ at: other }), await paidOrder({ at: other })]
    for (let i = 0; i < 10; i++) expect((await withdraw(order)).status).toBe(200)
    expect((await withdraw(order)).error?.code).toBe('generic.too_many_requests')
    expect((await withdraw(second)).status).toBe(200)
  })
})

describe('closing a request', () => {
  it('ends it with the day and the admin, once, and only for admins', async () => {
    const order = await paidOrder()
    expect((await close(order)).error?.code).toBe('generic.invalid_input')
    const statedAt = new Date().toISOString()
    expect((await admin.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt } })).error?.code).toBe('order.wrong_status')
    await withdraw(order)
    const mails = await countMails()
    expect((await close(order, order.customer)).status).toBe(403)
    expect((await close(order, shop.visitor())).status).toBe(401)

    const { data } = await close(order)
    expect(data).toMatchObject({ payBackBy: null, withdrawals: [{ closedBy: 'Shop Admin', closedAt: expect.any(String) as string }] })
    expect((await order.customer.call(api.orders.get, { params: order.params })).data.withdrawal?.closedAt).toBe(data.withdrawals[0]?.closedAt)
    const before = await stored(order.id)
    expect((await close(order, await shop.admin('Late Admin'))).data.withdrawals).toEqual(data.withdrawals)
    expect(await stored(order.id)).toEqual(before)
    // The customer gets no email about it.
    expect(await countMails()).toBe(mails)
  })

  it('is done by one of two admins on two servers', async () => {
    const order = await paidOrder()
    const statedAt = (await withdraw(order)).data.withdrawal?.statedAt ?? ''
    const id = new ObjectId(order.id)
    const answers = await Promise.all([
      shop.services.withdrawals.close(id, { statedAt }, 'First'), secondServer().withdrawals.close(id, { statedAt }, 'Second'),
    ])
    const [one] = (await stored(order.id)).withdrawals ?? []
    expect(['First', 'Second']).toContain(one?.closedBy)
    for (const { withdrawals } of answers) expect(withdrawals).toEqual([one])
  })

  it('lets the customer withdraw again, with a record and an email of its own', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    const { data: first } = await withdraw(order, [order.productIds[0] ?? ''])
    const { data: closed } = await close(order)
    const { data: second } = await withdraw(order)
    expect(second.withdrawal).toMatchObject({ productIds: null, closedAt: null })
    expect(second.withdrawal?.statedAt).not.toBe(first.withdrawal?.statedAt)
    expect((await adminSees(order)).withdrawals).toMatchObject([closed.withdrawals[0], { closedAt: null, closedBy: null }])
    const mails = await mailsTo(order.customer.email)
    expect(mails).toHaveLength(2)
    // The shop decided on the first one, so this is a request of its own.
    expect(mails[1]?.text).not.toContain('already')

    // The form does it too.
    await close(order)
    await sendForm(form(order))
    expect((await stored(order.id)).withdrawals?.map(({ isOpen, isSignedIn }) => [isOpen, isSignedIn])).toEqual([[false, true], [false, true], [true, false]])
    expect(await mailsTo(order.customer.email)).toHaveLength(3)
  })

  it('leaves the open one alone when the admin has read the one that it replaced', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    const [mug = '', bowl = ''] = order.productIds
    const statedAt = (await withdraw(order, [mug])).data.withdrawal?.statedAt ?? ''
    await withdraw(order, [bowl])
    const before = await stored(order.id)
    const closeOld = () => admin.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt } })
    expect((await closeOld()).data.withdrawals).toMatchObject([{ closedBy: null }, { closedAt: null }])
    expect(await stored(order.id)).toEqual(before)
    // Two requests of the same millisecond have the same time. The one to close is the last, because only that one can be open.
    await change(order.id, { $set: { 'withdrawals.1.statedAt': new Date(statedAt) } })
    expect((await closeOld()).data.withdrawals).toMatchObject([{ closedBy: null }, { closedBy: 'Shop Admin' }])
  })

  it('never closes a newer statement than the one that the admin has read', async () => {
    const order = await paidOrder()
    const statedAt = (await withdraw(order)).data.withdrawal?.statedAt ?? ''
    await close(order)
    await withdraw(order)
    // The page of this admin is from before.
    const { data } = await admin.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt } })
    expect(data.withdrawals.map(({ closedAt }) => closedAt === null)).toEqual([false, true])
  })
})

describe('at the same moment', () => {
  /** Several times, because either one can be first. On two servers, which have nothing in common but the database. */
  const race = async (other: (order: Placed) => Promise<unknown>, check: (order: Placed, document: OrderDocument) => Promise<void> | void, prepare = paidOrder) => {
    const server = secondServer()
    for (let i = 0; i < 6; i++) {
      const order = await prepare()
      // Every second time, the other one gets a head start.
      const state = () => (i % 2 ? server.withdrawals.withdrawByNumber(form(order), '192.0.2.1') : withdraw(order))
      await Promise.all(i % 3 ? [state(), other(order)] : [other(order), state()])
      const document = await stored(order.id)
      const receipts = (await shop.mailsTo(order.customer.email)).filter((subject) => SUBJECT.test(subject))
      expect(receipts).toHaveLength(document.withdrawals?.length ?? 0)
      await check(order, document)
    }
  }

  it('as "Mark as shipped", the order is shipped and has the statement, or it is not shipped', async () => {
    let answer: Awaited<ReturnType<typeof ship>> | undefined
    await race(async (order) => (answer = await ship(order)), (_, { status, withdrawals }) => {
      expect(withdrawals).toHaveLength(1)
      expect([status, answer?.error?.code]).toEqual(answer?.status === 200 ? ['shipped', undefined] : ['paid', 'order.wrong_status'])
    })
  })

  it('as a refund of everything, the statement is there before it, or was not taken', async () => {
    await race((order) => refund(order, order.total, true), async (order, { status, isRestocked, refundedAmount, withdrawals = [] }) => {
      expect({ status, isRestocked, refundedAmount }).toEqual({ status: 'refunded', isRestocked: true, refundedAmount: order.total })
      expect(withdrawals.length).toBeLessThanOrEqual(1)
      expect(await isCounted(order)).toBe(false)
      expect(await shop.stockOf(order.productIds[0] ?? '')).toBe(10)
    })
  })

  it('as a dispute, both are written down', async () => {
    await race((order) => dispute(order, 'needs_response'), (_, { disputes, withdrawals }) => {
      expect([disputes.length, withdrawals?.length]).toEqual([1, 1])
    })
  })

  it('as the payment or the end of an order that waits, a canceled order never has one', async () => {
    await race((order) => order.customer.call(api.orders.cancel, { params: order.params }), (_, { status, withdrawals }) => {
      expect([status, withdrawals]).toEqual(['cancelled', []])
    }, placeOrder)
    await race((order) => shop.pay(order.intentId), (_, { status, withdrawals = [] }) => {
      expect(status).toBe('paid')
      expect(withdrawals.length).toBeLessThanOrEqual(1)
    }, placeOrder)
  })

  it('as "Close the request", the statement is the closed one, or a new one stands behind it', async () => {
    const withdrawn = async () => {
      const order = await paidOrder()
      await withdraw(order)
      return order
    }
    await race((order) => close(order), (_, { withdrawals = [] }) => {
      expect([[false], [false, true]]).toContainEqual(withdrawals.map(({ isOpen }) => isOpen))
    }, withdrawn)
  })

  it('as another statement, no item is lost', async () => {
    const server = secondServer()
    for (let i = 0; i < 6; i++) {
      const order = await paidOrder({ names: ['Mug', 'Bowl', 'Plate'] })
      const [mug = '', bowl = ''] = order.productIds
      const customer = { id: new ObjectId(order.customer.id), name: 'Anna Kiss', email: order.customer.email, role: 'customer' as const }
      const isForm = i % 2 === 1
      await Promise.all([
        withdraw(order, [mug]),
        isForm ? server.withdrawals.withdrawByNumber(form(order), '192.0.2.1') : server.withdrawals.withdraw(customer, new ObjectId(order.id), { productIds: [bowl] }),
      ])
      const { withdrawals = [] } = await stored(order.id)
      expect(withdrawals.filter(({ isOpen }) => isOpen)).toEqual([withdrawals.at(-1)])
      expect(withdrawals.at(-1)?.productIds).toEqual(isForm ? null : [new ObjectId(mug), new ObjectId(bowl)])
      // When the form for the whole order was first, the mug is in it already.
      expect(isForm ? [1, 2] : [2]).toContain(withdrawals.length)
      expect(await mailsTo(order.customer.email)).toHaveLength(withdrawals.length)
    }
  })

  it('as "Close the request", an added item is open in any case', async () => {
    for (let i = 0; i < 6; i++) {
      const order = await paidOrder({ names: ['Mug', 'Bowl', 'Plate'] })
      const [mug = '', bowl = ''] = order.productIds
      const statedAt = (await withdraw(order, [mug])).data.withdrawal?.statedAt ?? ''
      const closing = () => secondServer().withdrawals.close(new ObjectId(order.id), { statedAt }, 'Second')
      await Promise.all(i % 2 ? [closing(), withdraw(order, [bowl])] : [withdraw(order, [bowl]), closing()])
      const { withdrawals = [] } = await stored(order.id)
      const [first, last] = withdrawals
      expect([withdrawals.length, first?.isOpen, last?.isOpen]).toEqual([2, false, true])
      expect(last?.productIds?.map(String)).toEqual(first?.closedBy ? [bowl] : [mug, bowl])
    }
  })

  it.each(['shipping', 'withdrawing'])('the one that comes second sees what %s has written', async (first) => {
    const order = await paidOrder()
    const { store } = shop.services
    const original = store.change.bind(store)
    let meanwhile: { done: Promise<unknown> } | undefined
    let rounds = 0
    vi.spyOn(store, 'change').mockImplementationOnce((id, edit) => original(id, async (document, session) => {
      rounds++
      const result = await edit(document, session)
      // The first one has decided, but its change is not written yet. The other one is faster.
      if (rounds === 1) meanwhile = await shop.startMeanwhile(() => (first === 'shipping' ? withdraw(order) : ship(order)))
      return result
    }))
    const { error } = await (first === 'shipping' ? ship(order) : withdraw(order))
    await meanwhile?.done
    // What was decided on the old state does not count: it starts again and finds the other one.
    expect(rounds).toBe(2)
    expect(await stored(order.id)).toMatchObject({ status: first === 'shipping' ? 'paid' : 'shipped', withdrawals: [{ isOpen: true }] })
    expect(error?.code).toBe(first === 'shipping' ? 'order.wrong_status' : undefined)
  })
})

describe('to pay back', () => {
  const DAYS_14 = 14 * 24 * 60 * 60_000

  it('is an open statement with money that is left, on the overview, in the list and on the order', async () => {
    const [order, untouched] = [await paidOrder(), await paidOrder()]
    const before = await countOnOverview()
    const statedAt = (await withdraw(order)).data.withdrawal?.statedAt ?? ''
    expect(await countOnOverview()).toBe(before + 1)
    expect([await isCounted(order), await isCounted(untouched)]).toEqual([true, false])
    expect([await needsAttention(order), await needsAttention(untouched)]).toEqual([true, false])
    expect(new Date((await adminSees(order)).payBackBy ?? '').getTime()).toBe(new Date(statedAt).getTime() + DAYS_14)
    expect(await adminSees(untouched)).toMatchObject({ payBackBy: null, withdrawal: null, withdrawals: [] })

    await close(order)
    expect([await countOnOverview(), await isCounted(order), await needsAttention(order)]).toEqual([before, false, false])
  })

  it('is due from the first statement of the request, also after items were added', async () => {
    const order = await paidOrder({ names: ['Mug', 'Bowl'] })
    const [mug = '', bowl = ''] = order.productIds
    const dueFrom = async () => new Date(new Date((await adminSees(order)).payBackBy ?? '').getTime() - DAYS_14)
    const at = (day: number) => new Date(`2026-12-${day}T10:00:00.000Z`)
    await withdraw(order, [mug])
    await change(order.id, { $set: { 'withdrawals.0.statedAt': at(10) } })
    await withdraw(order, [bowl])
    await change(order.id, { $set: { 'withdrawals.1.statedAt': at(20) } })
    expect(await dueFrom()).toEqual(at(10))
    // Two servers can write in another order than they received.
    await change(order.id, { $set: { 'withdrawals.0.statedAt': at(20), 'withdrawals.1.statedAt': at(11) } })
    expect(await dueFrom()).toEqual(at(11))

    // What an admin decided is over, and with it the statement that began it.
    await close(order)
    const { data } = await withdraw(order)
    expect(await dueFrom()).toEqual(new Date(data.withdrawal?.statedAt ?? ''))
  })

  it('ends while the whole rest is on its way back, and starts again when that refund fails', async () => {
    const order = await paidOrder()
    await withdraw(order)
    shop.stripe.refundStatus = 'pending'
    const { data } = await refund(order, order.total)
    expect(data).toMatchObject({ payBackBy: null, withdrawal: { closedAt: null } })
    expect(await isCounted(order)).toBe(false)

    const entry = [...shop.stripe.refunds.values()].find((one) => one.payment_intent === order.intentId)
    if (!entry) throw new Error('The refund is missing')
    await shop.stripe.sendEvent(shop.url, 'refund.updated', Object.assign(entry, { status: 'succeeded' }))
    expect([(await adminSees(order)).status, await isCounted(order)]).toEqual(['refunded', false])

    await shop.stripe.sendEvent(shop.url, 'refund.failed', Object.assign(entry, { status: 'failed', failure_reason: 'lost_or_stolen_card' }))
    expect(await adminSees(order)).toMatchObject({ status: 'paid', payBackBy: expect.any(String) as string, moneyBack: { owed: order.total } })
    expect(await isCounted(order)).toBe(true)
  })

  it('is taken but not counted when all of the money is on its way back already', async () => {
    const order = await paidOrder()
    shop.stripe.refundStatus = 'pending'
    await refund(order, order.total)
    expect((await withdraw(order)).data.withdrawal).not.toBeNull()
    expect(await isCounted(order)).toBe(false)
  })

  it('is also what is left of an order that was partly refunded', async () => {
    const order = await paidOrder()
    await refund(order, 1_000)
    await withdraw(order)
    expect(await isCounted(order)).toBe(true)
    expect((await refund(order, order.total - 1_000)).data).toMatchObject({ status: 'refunded', payBackBy: null })
    expect(await isCounted(order)).toBe(false)
  })

  it('waits for the bank when the payment is disputed', async () => {
    const order = await paidOrder()
    await dispute(order, 'needs_response')
    await withdraw(order)
    expect(await isCounted(order)).toBe(true)
    expect((await refund(order, order.total)).error?.code).toBe('refund.disputed')
    // The bank gives the money to the customer, so nothing is left to pay back.
    await dispute(order, 'lost')
    expect([(await adminSees(order)).status, await isCounted(order)]).toEqual(['refunded', false])
  })

  it('can be closed for an order without a payment, such as one of the demo data', async () => {
    const order = await paidOrder()
    await change(order.id, { $set: { status: 'delivered', paymentIntentId: null } })
    await withdraw(order)
    expect(await isCounted(order)).toBe(true)
    expect((await refund(order, order.total)).error?.code).toBe('order.wrong_status')
    expect((await close(order)).status).toBe(200)
    expect(await isCounted(order)).toBe(false)
  })
})

describe('the email to the shop', () => {
  const ALERTS = 'alerts@example.com'
  let other: TestShop
  let boss: TestClient
  beforeAll(async () => {
    other = await TestShop.open({ SHOP_ALERT_EMAIL: ALERTS, LIMIT_WITHDRAWAL: '100/15m' })
    boss = await other.admin()
  })
  afterAll(() => other[Symbol.asyncDispose]())
  beforeEach(() => other.database.mails.deleteMany({}))
  const alerts = () => other.database.mails.find({ to: ALERTS }).toArray()

  it('comes once for each new statement, with what is left, and says nothing about the customer', async () => {
    const order = await paidOrder({ at: other, names: ['Mug', 'Bowl'] })
    const [mug = '', bowl = ''] = order.productIds
    await boss.call(api.admin.refundOrder, { params: order.params, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Late', restock: false } })
    await withdraw(order, [mug])
    await withdraw(order, [mug])
    const [alert, ...more] = await alerts()
    expect(more).toEqual([])
    expect(alert?.subject).toContain(`A customer withdrew: order ${order.number}`)
    expect(alert?.text).toContain(`${formatMoney(order.total - 1_000, 'eur')} of the payment is left`)
    expect(alert?.text).toContain(new URL(`/admin/orders/${order.id}`, other.config.publicUrl).href)

    const { data } = await withdraw(order, [bowl])
    expect(await alerts()).toHaveLength(2)
    // The whole order is open now, so the form changes nothing.
    await sendForm(form(order), other)
    expect(await alerts()).toHaveLength(2)

    await boss.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt: data.withdrawal?.statedAt ?? '' } })
    await sendForm(form(order), other)
    const all = await alerts()
    expect(all).toHaveLength(3)
    for (const { subject, text } of all) expect(subject + text).not.toMatch(new RegExp(`Kiss|Kovács|${order.customer.email}`))
  })

  it('comes once when the statement is sent at the same moment on two servers', async () => {
    const order = await paidOrder({ at: other })
    const servers = [other.services, createServices({ ...other, log: createLog(other.config) })]
    await Promise.all([...servers, ...servers].map(({ withdrawals }) => withdrawals.withdrawByNumber(form(order), '192.0.2.1')))
    expect(await alerts()).toHaveLength(1)
  })

  it('is not there without the statement', async () => {
    const order = await paidOrder({ at: other })
    vi.spyOn(other.database.orders, 'replaceOne').mockRejectedValueOnce(new Error('The database is gone'))
    expect((await withdraw(order)).status).toBe(500)
    expect(await alerts()).toEqual([])
  })

  it('is not written without the setting', async () => {
    const order = await paidOrder()
    const before = await countMails()
    await withdraw(order)
    expect(await countMails()).toBe(before + 1)
  })
})

it('reads an order that the version before made as one without a statement', async () => {
  const order = await paidOrder()
  await change(order.id, { $unset: { withdrawals: 1 } })
  expect(await adminSees(order)).toMatchObject({ withdrawal: null, withdrawals: [], payBackBy: null, isToBeShipped: true })
  const { data } = await admin.call(api.admin.orders, { query: { toShip: 'true', search: order.number } })
  expect(data.items).toMatchObject([{ id: order.id, hasWithdrawalToPayBack: false }])
  expect(await isCounted(order)).toBe(false)
  expect((await admin.call(api.admin.closeWithdrawal, { params: order.params, body: { statedAt: new Date().toISOString() } })).error?.code).toBe('order.wrong_status')
  expect((await withdraw(order)).data.withdrawal).not.toBeNull()
  expect((await stored(order.id)).withdrawals).toHaveLength(1)
})
