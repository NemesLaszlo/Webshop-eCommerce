import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readConfig } from '../../src/config.ts'
import { createLog } from '../../src/log.ts'
import { createServices } from '../../src/services.ts'
import { ADDRESS, TestShop } from '../support/shop.ts'

const ALERTS = 'alerts@example.com'
let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open({ SHOP_ALERT_EMAIL: ALERTS })
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(async () => {
  shop.stripe.failing.clear()
  Object.assign(shop.stripe, { refundStatus: 'succeeded', refundRefusal: null })
  await shop.database.mails.deleteMany({})
  await shop.database.stripeStatus.deleteMany({})
})

const alerts = () => shop.database.mails.find({ to: ALERTS }).toArray()
const stored = (id: string) => shop.services.store.get(new ObjectId(id))
/** Both hear of the same thing at the same moment. */
const servers = () => [shop.services, createServices({ ...shop, log: createLog(shop.config) })]
const report = async (type: string, object: object) => {
  const event = { type, data: { object } } as unknown as Stripe.Event
  await Promise.allSettled([1, 2].flatMap(() => servers().map(({ payments }) => payments.handleEvent(event))))
}

const placeOrder = async () => {
  const customer = await shop.customer()
  const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
  return { customer, id: order.id, number: order.number, total: order.totals.total, intentId }
}
const paidOrder = async () => {
  const order = await placeOrder()
  await shop.pay(order.intentId)
  return { ...order, admin: await shop.admin() }
}
type Order = Awaited<ReturnType<typeof placeOrder>>

const REASON = 'Anna Kiss called and was angry'
const refund = async ({ id }: Order, amount: number) =>
  (await shop.admin()).call(api.admin.refundOrder, { params: { id }, body: { refundId: crypto.randomUUID(), amount, reason: REASON, restock: false } })
const inDashboard = (id: string, intentId: string, amount: number) => {
  const entry = { id, object: 'refund' as const, amount, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
  shop.stripe.refunds.set(id, entry)
  return entry
}

/** Makes each thing happen, on two servers at once and more than once. Returns the amount that the email has to name, and what makes Stripe say it again. */
const CASES: Record<string, { subject: string; happen: () => Promise<{ order: Order; amount: string; again: () => Promise<unknown> }> }> = {
  'a refund that the bank sends back': {
    subject: 'A refund failed',
    happen: async () => {
      const order = await paidOrder()
      const { data } = await refund(order, 1_000)
      const entry = [...shop.stripe.refunds.values()].find(({ metadata }) => metadata.refundId === data.refunds[0]?.id) ?? {}
      Object.assign(entry, { status: 'failed', failure_reason: 'lost_or_stolen_card' })
      const again = () => report('refund.failed', entry)
      await again()
      return { order, amount: '10.00', again }
    },
  },
  'a refund that Stripe refuses': {
    subject: 'A refund failed',
    happen: async () => {
      const order = await paidOrder()
      shop.stripe.refundRefusal = `The balance is too low for ${ADDRESS.name}`
      await refund(order, 1_000)
      return { order, amount: '10.00', again: () => Promise.all(servers().map(({ refunds }) => refunds.finishPending())) }
    },
  },
  'a refund that Stripe does not know': {
    subject: 'A refund failed',
    happen: async () => {
      const order = await paidOrder()
      shop.stripe.refundStatus = 'pending'
      await refund(order, 1_000)
      shop.stripe.refunds.clear()
      const again = () => Promise.all(servers().map(({ refunds }) => refunds.finishPending()))
      await again()
      return { order, amount: '10.00', again }
    },
  },
  'a payment for a canceled order': {
    subject: 'A payment for a canceled order',
    happen: async () => {
      const order = await placeOrder()
      await shop.services.payments.closeUnpaid(new ObjectId(order.id), 'customer')
      const again = () => report('payment_intent.succeeded', shop.stripe.setIntent(order.intentId, 'succeeded'))
      await again()
      return { order, amount: '34.90', again }
    },
  },
  'a payment that Stripe does not know': {
    subject: 'Stripe does not know a payment',
    happen: async () => {
      const order = await placeOrder()
      shop.stripe.intents.delete(order.intentId)
      await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { reservedUntil: new Date(0) } })
      const again = () => Promise.all(servers().map(({ payments }) => payments.closeExpired()))
      await again()
      return { order, amount: '34.90', again }
    },
  },
  'a payment with a wrong amount': {
    subject: 'A payment with a wrong amount',
    happen: async () => {
      const order = await placeOrder()
      const intent = Object.assign(shop.stripe.setIntent(order.intentId, 'succeeded'), { amount_received: 1 })
      const again = () => report('payment_intent.succeeded', intent)
      await again()
      return { order, amount: '34.90', again }
    },
  },
  'a refund that is more than what is left': {
    subject: 'A refund that does not fit',
    happen: async () => {
      const order = await paidOrder()
      const entry = inDashboard(`re_${order.id}`, order.intentId, 999_900)
      const again = () => report('refund.created', entry)
      await again()
      return { order, amount: '9,999.00', again }
    },
  },
  'a refund that failed here and succeeded at Stripe': {
    subject: 'A refund that does not fit',
    happen: async () => {
      const order = await paidOrder()
      shop.stripe.refundStatus = 'pending'
      const { data } = await refund(order, 1_000)
      const [entry] = [...shop.stripe.refunds.values()].filter(({ metadata }) => metadata.refundId === data.refunds[0]?.id)
      if (!entry) throw new Error('The refund is missing')
      shop.stripe.refunds.delete(entry.id)
      await shop.services.refunds.finishPending()
      await shop.database.mails.deleteMany({ to: ALERTS })
      shop.stripe.refunds.set(entry.id, { ...entry, status: 'succeeded' })
      const again = () => report('refund.updated', entry)
      await again()
      return { order, amount: '10.00', again }
    },
  },
}

describe('an alert about an order', () => {
  it.each(Object.entries(CASES))('is one email for %s, however often and on however many servers it is told', async (_, { subject, happen }) => {
    const { order, amount, again } = await happen()
    await again()
    const mails = await alerts()
    expect(mails.map((mail) => mail.subject)).toEqual([`${subject}: order ${order.number} – Webshop`])
    const text = mails[0]?.text ?? ''
    expect(text).toContain(order.number)
    expect(text).toContain(amount)
    expect(text).toContain(`/admin/orders/${order.id}`)
    // Nothing about the person, nothing that somebody typed, and nothing that Stripe answered.
    const { name, line1, postalCode, city } = ADDRESS
    for (const secret of [order.customer.email, name, line1, postalCode, city, REASON, 'angry', 'lost_or_stolen_card', order.intentId]) {
      expect(`${mails[0]?.subject} ${text}`).not.toContain(secret)
    }
  })

  it('is not written when the change that it is about is taken back', async () => {
    const order = await placeOrder()
    await shop.services.payments.closeUnpaid(new ObjectId(order.id), 'customer')
    shop.stripe.setIntent(order.intentId, 'succeeded')
    const { store } = shop.services
    await expect(store.change(new ObjectId(order.id), async (current, session) => {
      await shop.services.alerts.aboutOrder('latePayment', current, 1, session)
      throw new Error('The server stops here')
    })).rejects.toThrow('stops here')
    expect(await alerts()).toEqual([])
  })

  it('about a wrong amount is there although each report fails, with one line in the history', async () => {
    const { id, intentId } = await placeOrder()
    const intent = Object.assign(shop.stripe.setIntent(intentId, 'succeeded'), { amount_received: 1 })
    const answers = []
    for (let round = 0; round < 5; round++) answers.push(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', intent))
    expect(answers).toEqual([500, 500, 500, 500, 500])
    expect(await stored(id)).toMatchObject({ status: 'pendingPayment', paidAt: null })
    expect((await stored(id)).events.map(({ type }) => type)).toEqual(['created', 'paymentFailed'])
    expect(await alerts()).toHaveLength(1)
  })
})

describe('an alert about events', () => {
  it('is one email a day for thin events, on two servers at once', async () => {
    const problem = { kind: 'thin' } as const
    await shop.services.stripeStatus.refuse('thin', 'v1.payment_intent.succeeded')
    await Promise.all(servers().flatMap((server) => [server.alerts.aboutEvents(problem), server.alerts.aboutEvents(problem)]))
    expect((await alerts()).map(({ text }) => text)).toEqual([expect.stringContaining('payload style Snapshot')])
  })

  it('is not swallowed by one about another problem on the same day', async () => {
    const { alerts: service, stripeStatus } = shop.services
    await stripeStatus.refuse('thin', 'v1.payment_intent.succeeded')
    for (let round = 0; round < 2; round++) {
      await service.aboutEvents({ kind: 'thin' })
      await service.aboutEvents({ kind: 'away', since: new Date('2026-10-01T10:00:00Z'), until: new Date('2026-11-26T10:00:00Z') })
    }
    expect((await alerts()).map(({ text }) => text)).toEqual([expect.stringContaining('payload style Thin'), expect.stringContaining('2026-10-01 10:00 UTC')])
  })

  it('comes the next time when the server stopped before the email was written', async () => {
    await shop.services.stripeStatus.refuse('thin', 'v1.payment_intent.succeeded')
    await expect(shop.database.transaction(async (session) => {
      expect(await shop.services.stripeStatus.claimAlert('thin', session)).toBe(true)
      throw new Error('The server stops here')
    })).rejects.toThrow('stops here')
    await shop.services.alerts.aboutEvents({ kind: 'thin' })
    expect(await alerts()).toHaveLength(1)
  })
})

describe('an alert', () => {
  it('waits like every email while the mail server is down, and causes no other', async () => {
    const order = await placeOrder()
    await shop.services.payments.closeUnpaid(new ObjectId(order.id), 'customer')
    await shop.pay(order.intentId)
    await shop.services.mails.sendQueued()
    await shop.services.mails.sendQueued()
    const mails = await alerts()
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ attempts: 1 })
  })

  it('is not written without SHOP_ALERT_EMAIL, and nothing fails', async () => {
    await using other = await TestShop.open()
    const customer = await other.customer()
    const { order, intentId } = await other.placeOrder(customer, [{ productId: (await other.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await other.pay(intentId)
    expect(await other.stripe.sendThinEvent(other.url, 'v1.payment_intent.succeeded')).toBe(400)
    expect(await other.database.mails.distinct('to')).toEqual([customer.email])
    // So the first one comes right away when somebody sets it.
    expect((await other.services.stripeStatus.read()).alerted).toBeUndefined()
  })

  it('goes to one address, and nobody else gets to know it', async () => {
    const { data } = await shop.visitor().call(api.shop.config, {})
    expect(JSON.stringify(data)).not.toContain(ALERTS)
    const read = (SHOP_ALERT_EMAIL: string) =>
      readConfig({ STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1', SHOP_ALERT_EMAIL }).shop.alertEmail
    expect(read('')).toBeNull()
    expect(read(' You@example.com ')).toBe('You@example.com')
    for (const wrong of ['nobody', 'a@example.com, b@example.com', 'Me <me@example.com>']) expect(() => read(wrong)).toThrow(/SHOP_ALERT_EMAIL: Write one email address/)
  })
})
