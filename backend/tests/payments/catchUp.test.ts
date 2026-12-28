import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLog } from '../../src/log.ts'
import { createJobs, createServices } from '../../src/services.ts'
import { TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(async () => {
  shop.stripe.events.length = 0
  shop.stripe.failing.clear()
  Object.assign(shop.stripe, { isDown: false, refundStatus: 'succeeded', beforeAnswer: null, clockLead: 0 })
  await shop.database.stripeStatus.deleteMany({})
  await shop.database.mails.deleteMany({})
})
afterEach(() => vi.restoreAllMocks())

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const ALERTS = 'alerts@example.com'
const ago = (time: number) => new Date(Date.now() - time)
const status = () => shop.services.stripeStatus.read()
const stored = (id: string) => shop.services.store.get(new ObjectId(id))
const setCaughtUp = (caughtUpTo: Date) => shop.services.stripeStatus.setCaughtUp(caughtUpTo)

/** The same shop as another server, which can be online, with a log that the test can read. */
const createServer = ({ isOnline = false, isLive = false } = {}) => {
  const lines: string[] = []
  const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
  const { database, files, cache, config } = shop
  const services = createServices({ database, files, cache, log, config: {
    ...config, isOnline, shop: { ...config.shop, alertEmail: ALERTS }, stripe: { ...config.stripe, ...(isLive && { secretKey: 'sk_live_stand_in' }) },
  } })
  const problems = () => lines.map((line) => JSON.parse(line) as { level: number; msg: string; type?: string }).filter(({ level }) => level >= 40)
  return { services, lines, problems, run: () => services.eventCatchUp.run() }
}

const placeOrder = async () => shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
/** The customer paid, and nobody told the shop. */
const payUnheard = async () => {
  const { order, intentId } = await placeOrder()
  shop.stripe.addEvent('payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))
  return { id: order.id, total: order.totals.total, intentId }
}
const paidOrder = async () => {
  const { order, intentId } = await placeOrder()
  await shop.pay(intentId)
  shop.stripe.events.length = 0
  return { id: order.id, total: order.totals.total, intentId }
}
/** Somebody made it in the Stripe Dashboard. */
const refundUnheard = (id: string, intentId: string, amount: number, created?: Date) => {
  const refund = { id, object: 'refund' as const, amount, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
  shop.stripe.refunds.set(id, refund)
  shop.stripe.addEvent('refund.created', refund, created)
}
const disputeUnheard = (id: string, intentId: string, disputeStatus: string, amount?: number) =>
  shop.stripe.addEvent('charge.dispute.created', shop.stripe.setDispute(id, intentId, disputeStatus, amount === undefined ? {} : { amount }))

describe('the catch-up', () => {
  it('is on the schedule every 15 minutes', () => {
    expect(createJobs(shop.services).find(({ name }) => name === 'catch-up-events')?.everySeconds).toBe(15 * 60)
  })

  it('applies a payment, a refund and a dispute that no webhook told, the payment first and each once', async () => {
    const { id, total, intentId } = await payUnheard()
    refundUnheard('re_unheard', intentId, 500)
    disputeUnheard('dp_unheard', intentId, 'lost', 700)
    // As if Stripe told them in the wrong order.
    shop.stripe.events.reverse()
    await shop.services.eventCatchUp.run()
    const order = await stored(id)
    expect(order).toMatchObject({ status: 'paid', refundedAmount: 500, lostAmount: 700, refunds: [{ id: 're_unheard' }], disputes: [{ id: 'dp_unheard' }] })
    expect(order.events.map(({ type }) => type)).toEqual(['created', 'paid', 'refundRequested', 'refundSucceeded', 'disputeClosed'])
    expect(total).toBeGreaterThan(1_200)

    await shop.services.eventCatchUp.run()
    expect(await stored(id)).toEqual(order)
  })

  it('and the webhook at the same moment, on two servers, book it once', async () => {
    const { id, intentId } = await payUnheard()
    refundUnheard('re_both', intentId, 500)
    const events = [...shop.stripe.events]
    const other = createServer()
    await Promise.all([shop.services.eventCatchUp.run(), other.run(), ...events.map((event) => shop.stripe.deliver(shop.url, event))])
    const { events: history, refundedAmount } = await stored(id)
    expect(refundedAmount).toBe(500)
    expect(history.map(({ type }) => type).sort()).toEqual(['created', 'paid', 'refundRequested', 'refundSucceeded'])
  })

  it('pays a payment back that arrived for a canceled order', async () => {
    const { order, intentId } = await placeOrder()
    await shop.services.payments.closeUnpaid(new ObjectId(order.id), 'customer')
    shop.stripe.addEvent('payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))
    await shop.services.eventCatchUp.run()
    expect(await stored(order.id)).toMatchObject({ status: 'cancelled', refunds: [{ amount: order.totals.total, status: 'succeeded' }] })
  })

  it('does not ask Stripe about payments that change nothing any more, or that belong to another system', async () => {
    const { intentId } = await paidOrder()
    shop.stripe.addEvent('payment_intent.succeeded', shop.stripe.intents.get(intentId) ?? {})
    shop.stripe.addEvent('payment_intent.succeeded', { id: 'pi_other_system', object: 'payment_intent', metadata: {} })
    shop.stripe.requests.length = 0
    await shop.services.eventCatchUp.run()
    expect(shop.stripe.requests).toEqual([expect.stringMatching(/^GET \/v1\/events\?/)])
  })

  it('reads every page of a long list, and asks for each object once', async () => {
    const { id, intentId } = await payUnheard()
    const intent = shop.stripe.intents.get(intentId) ?? {}
    for (let index = 0; index < 2_499; index++) shop.stripe.addEvent('payment_intent.processing', intent, ago(index * 1_000))
    shop.stripe.requests.length = 0
    await shop.services.eventCatchUp.run()
    const asked = (start: string) => shop.stripe.requests.filter((request) => request.startsWith(start)).length
    expect(asked('GET /v1/events')).toBe(25)
    expect(asked(`GET /v1/payment_intents/${intentId}`)).toBe(1)
    expect((await stored(id)).status).toBe('paid')
  })

  it('asks for the last 30 days in the first run, and afterwards only from the last one on, with some time to spare', async () => {
    const since = () => {
      const request = shop.stripe.requests.findLast((text) => text.startsWith('GET /v1/events')) ?? ''
      return Date.now() - Number(new URL(request.slice(4), 'http://stripe').searchParams.get('created[gte]')) * 1_000
    }
    await shop.services.eventCatchUp.run()
    expect(since() / DAY).toBeCloseTo(30, 3)
    expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(Date.now() - MINUTE)
    await setCaughtUp(ago(10 * MINUTE))
    await shop.services.eventCatchUp.run()
    expect(since() / MINUTE).toBeCloseTo(10 + 5 + 15, 0)
  })

  it('goes back 5 minutes behind the last run for what it applies', async () => {
    await setCaughtUp(ago(15 * MINUTE))
    const { intentId, id } = await paidOrder()
    refundUnheard('re_old', intentId, 100, ago(21 * MINUTE))
    refundUnheard('re_new', intentId, 200, ago(19 * MINUTE))
    await shop.services.eventCatchUp.run()
    expect((await stored(id)).refunds.map((refund) => refund.id)).toEqual(['re_new'])
  })
})

describe('a clock that is off', () => {
  it.each([['ahead of', -10], ['behind', 10]])('ends the run with an error when it is %s that of Stripe, and loses no event', async (direction, lead) => {
    const before = ago(20 * MINUTE)
    await setCaughtUp(before)
    const { id, intentId } = await paidOrder()
    const { run } = createServer({ isOnline: true })
    shop.stripe.clockLead = lead * MINUTE
    await expect(run()).rejects.toThrow(`The clock of this server is 10 minutes ${direction} that of Stripe`)
    expect((await status()).caughtUpTo).toEqual(before)

    // Stripe wrote this down after the run, but the clock that was ahead had an older time for it.
    refundUnheard('re_clock', intentId, 100, ago(9 * MINUTE))
    shop.stripe.clockLead = 0
    await run()
    expect((await stored(id)).refundedAmount).toBe(100)
  })

  it('sends no alert that the shop was away when it is ahead by many days', async () => {
    await setCaughtUp(ago(40 * DAY))
    shop.stripe.clockLead = -40 * DAY
    await expect(createServer({ isOnline: true }).run()).rejects.toThrow('57600 minutes ahead of that of Stripe')
    expect(await shop.mailsTo(ALERTS)).toEqual([])
  })

  it('does not matter when it is less than the overlap', async () => {
    shop.stripe.clockLead = -4 * MINUTE
    await shop.services.eventCatchUp.run()
    expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(Date.now() - MINUTE)
  })
})

describe('a fault that passes', () => {
  it.each([['no connection', 0], ['a limit that stays', 429], ['an error at Stripe', 500], ['a wrong key', 401]])(
    'ends the run when it is %s, and the next run does everything again without harm', { timeout: 40_000 }, async (_, failure) => {
      const paid = await payUnheard()
      const [first, second, third] = [await paidOrder(), await paidOrder(), await paidOrder()]
      shop.stripe.addEvent('payment_intent.succeeded', shop.stripe.intents.get(paid.intentId) ?? {})
      const refunded = [first, second, third]
      refunded.forEach(({ intentId }, index) => refundUnheard(`re_${failure}_${index}`, intentId, 100))
      disputeUnheard(`dp_${failure}`, first.intentId, 'needs_response')
      const before = ago(10 * MINUTE)
      await setCaughtUp(before)
      shop.stripe.failing.set('refunds', failure)
      const { run, problems } = createServer()
      shop.stripe.requests.length = 0
      await run()
      // The payment was done before, and nothing after the second fault.
      expect((await stored(paid.id)).status).toBe('paid')
      expect(new Set(shop.stripe.requests.filter((request) => request.startsWith('GET /v1/refunds/'))).size).toBe(2)
      expect(shop.stripe.requests.filter((request) => request.startsWith('GET /v1/disputes/'))).toEqual([])
      expect((await status()).caughtUpTo).toEqual(before)
      expect(problems()).toHaveLength(2)

      shop.stripe.failing.clear()
      await run()
      await run()
      for (const { id } of refunded) expect(await stored(id)).toMatchObject({ refundedAmount: 100, refunds: [{ status: 'succeeded' }] })
      expect((await stored(first.id)).disputes).toHaveLength(1)
      expect((await stored(paid.id)).events.filter(({ type }) => type === 'paid')).toHaveLength(1)
      expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(before.getTime())
    })

  it('of one object alone does not keep the others waiting, but it is looked at again', async () => {
    const [first, second] = [await paidOrder(), await paidOrder()]
    refundUnheard('re_good', first.intentId, 100)
    refundUnheard('re_stuck', second.intentId, 100)
    const before = ago(10 * MINUTE)
    await setCaughtUp(before)
    const handle = shop.services.refunds.applyReport.bind(shop.services.refunds)
    vi.spyOn(shop.services.refunds, 'applyReport').mockImplementation(async (id) => {
      if (id === 're_stuck') shop.stripe.failing.set('refunds', 500)
      await handle(id).finally(() => shop.stripe.failing.clear())
    })
    await shop.services.eventCatchUp.run()
    expect((await stored(first.id)).refundedAmount).toBe(100)
    expect((await status()).caughtUpTo).toEqual(before)
    vi.restoreAllMocks()
    await shop.services.eventCatchUp.run()
    expect((await stored(second.id)).refundedAmount).toBe(100)
  })

  it('of a dispute that changes each time it is read keeps the event for the next run', async () => {
    const { id, intentId } = await paidOrder()
    disputeUnheard('dp_restless', intentId, 'lost')
    const before = ago(10 * MINUTE)
    await setCaughtUp(before)
    let isWon = false
    shop.stripe.beforeAnswer = (request) => {
      isWon = !isWon
      if (request === 'GET /v1/disputes/dp_restless') shop.stripe.setDispute('dp_restless', intentId, isWon ? 'won' : 'lost')
      return Promise.resolve()
    }
    const { run, problems } = createServer()
    await run()
    expect((await status()).caughtUpTo).toEqual(before)
    expect(problems()).toMatchObject([{ level: 40, type: 'charge.dispute.created' }])

    shop.stripe.beforeAnswer = null
    shop.stripe.setDispute('dp_restless', intentId, 'lost')
    await run()
    expect(await stored(id)).toMatchObject({ status: 'refunded', disputes: [{ status: 'lost' }] })
  })

  it('of the database keeps the event for the next run', async () => {
    const { id, intentId } = await paidOrder()
    refundUnheard('re_database', intentId, 100)
    const before = ago(10 * MINUTE)
    await setCaughtUp(before)
    const { MongoNetworkError } = await import('mongodb')
    vi.spyOn(shop.services.refunds, 'applyReport').mockRejectedValueOnce(new MongoNetworkError('connection closed'))
    await shop.services.eventCatchUp.run()
    expect((await status()).caughtUpTo).toEqual(before)
    await shop.services.eventCatchUp.run()
    expect((await stored(id)).refundedAmount).toBe(100)
  })

  it('while the list is read changes nothing', async () => {
    const before = ago(10 * MINUTE)
    await setCaughtUp(before)
    shop.stripe.isDown = true
    const { run, problems } = createServer()
    await run()
    expect((await status()).caughtUpTo).toEqual(before)
    expect(problems()).toHaveLength(1)
  })
})

describe('an event that fails for good', () => {
  /** It is in the list behind the bad one, and is a dispute because those come last. */
  const goodOne = async () => {
    const { id, intentId } = await paidOrder()
    return { report: () => disputeUnheard(`dp_after_${id}`, intentId, 'needs_response'), isDone: async () => (await stored(id)).disputes.length === 1 }
  }
  const expectCaughtUp = async () => expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(Date.now() - MINUTE)

  it('because Stripe does not know its object is logged, and the others are done', async () => {
    const good = await goodOne()
    shop.stripe.addEvent('refund.created', { id: 're_unknown', object: 'refund' })
    good.report()
    const { run, problems } = createServer()
    await run()
    expect(await good.isDone()).toBe(true)
    expect(problems()).toMatchObject([{ level: 50, type: 'refund.created' }])
    await expectCaughtUp()
  })

  it('because the amount is wrong is logged, and the others are done', async () => {
    const good = await goodOne()
    const { id, intentId } = await payUnheard()
    Object.assign(shop.stripe.intents.get(intentId) ?? {}, { amount_received: 1 })
    good.report()
    const { run, problems } = createServer()
    await run()
    expect(await good.isDone()).toBe(true)
    expect((await stored(id)).status).toBe('pendingPayment')
    expect(problems()).toMatchObject([{ level: 50, type: 'payment_intent.succeeded' }])
    await expectCaughtUp()
  })

  it.each([['refunds', 'Charges and Refunds'], ['disputes', 'Disputes']])('because the key may not read %s is one warning for each run, and the others are done', async (resource, right) => {
    const [first, second] = [await paidOrder(), await paidOrder()]
    refundUnheard(`re_${resource}_1`, first.intentId, 100)
    refundUnheard(`re_${resource}_2`, second.intentId, 100)
    disputeUnheard(`dp_${resource}_1`, first.intentId, 'warning_needs_response')
    disputeUnheard(`dp_${resource}_2`, second.intentId, 'warning_needs_response')
    shop.stripe.failing.set(resource, 403)
    const { run, problems } = createServer()
    await run()
    expect(problems()).toMatchObject([{ level: 40, msg: expect.stringContaining(`"${right}"`) as string }])
    for (const { id } of [first, second]) {
      expect(await stored(id)).toMatchObject(resource === 'refunds' ? { refunds: [], disputes: [{ isOpen: true }] } : { refunds: [{ amount: 100 }], disputes: [] })
    }
    await expectCaughtUp()
  })
})

describe('without the right to read events', () => {
  it('there is one warning for each run, and everything else works', async () => {
    shop.stripe.failing.set('events', 403)
    const { run, problems } = createServer({ isOnline: true })
    await run()
    await run()
    expect(problems().map(({ msg }) => msg)).toEqual([expect.stringContaining('Events: read'), expect.stringContaining('Events: read')])
    expect(await status()).toEqual({})
    const { order, intentId } = await placeOrder()
    await shop.pay(intentId)
    expect((await stored(order.id)).status).toBe('paid')
  })
})

describe('after a break of 40 days', () => {
  it('the last 30 days are read, and there are one error and one alert with the time to look at', async () => {
    const since = ago(40 * DAY)
    await setCaughtUp(since)
    const { id, intentId } = await paidOrder()
    refundUnheard('re_break', intentId, 100, ago(29 * DAY))
    const { run, problems } = createServer({ isOnline: true })
    await run()
    expect((await stored(id)).refundedAmount).toBe(100)
    expect(problems().filter(({ level }) => level === 50)).toHaveLength(1)
    const mails = await shop.database.mails.find({ to: ALERTS }).toArray()
    expect(mails).toHaveLength(1)
    expect(mails[0]?.text).toContain(`since ${since.toISOString().slice(0, 10)}`)
    expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(Date.now() - MINUTE)
  })
})

describe('a live shop that ran on test keys for a while', () => {
  const live = () => createServer({ isOnline: true, isLive: true })

  it('goes on where its live keys stopped, and finds a refund from the time between', async () => {
    const { services, run } = live()
    const { id, intentId } = await paidOrder()
    Object.assign(shop.stripe.intents.get(intentId) ?? {}, { livemode: true })
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: { isLive: true } })
    const stoppedAt = ago(3 * DAY)
    await services.stripeStatus.setCaughtUp(stoppedAt)
    refundUnheard('re_between', intentId, 100, ago(2 * DAY))
    await shop.services.eventCatchUp.run()
    expect((await status()).caughtUpTo?.getTime()).toBeGreaterThan(Date.now() - MINUTE)
    expect(await services.stripeStatus.read()).toMatchObject({ caughtUpTo: stoppedAt, watchedSince: stoppedAt })
    expect((await stored(id)).refunds).toEqual([])
    await run()
    expect((await stored(id)).refundedAmount).toBe(100)
    expect(await shop.mailsTo(ALERTS)).toHaveLength(1)
  })

  it('hears of an event that did not arrive, also when a newer one of a test did', async () => {
    const { services, run } = live()
    await services.stripeStatus.setCaughtUp(ago(DAY))
    shop.stripe.addEvent('payment_intent.canceled', { id: 'pi_real', object: 'payment_intent', metadata: {} }, ago(20 * MINUTE))
    expect(await shop.stripe.sendEvent(shop.url, 'customer.created', { id: 'cus_test' })).toBe(200)
    await run()
    expect((await services.overview.get()).webhook.missedAt).not.toBeNull()
    expect((await shop.services.overview.get()).webhook.missedAt).toBeNull()
  })

  it('does not take the event of a test for a sign that its webhook works', async () => {
    const { services } = live()
    const event = shop.stripe.addEvent('customer.created', { id: 'cus_test' }) as unknown as Stripe.Event
    await services.stripeStatus.accept(event)
    expect((await services.overview.get()).webhook.acceptedAt).toBeNull()
    await services.stripeStatus.accept({ ...event, livemode: true })
    expect((await services.overview.get()).webhook.acceptedAt).not.toBeNull()
  })

  it('is told when that took so long that Stripe has forgotten events', async () => {
    const { services, run } = live()
    const since = ago(40 * DAY)
    await services.stripeStatus.setCaughtUp(since)
    await shop.services.eventCatchUp.run()
    await run()
    expect((await shop.database.mails.find({ to: ALERTS }).toArray()).map(({ text }) => text)).toEqual([expect.stringContaining(`since ${since.toISOString().slice(0, 10)}`)])
  })
})

describe('after an update from the version that did not tell the modes apart', () => {
  const setBefore = (caughtUpTo: Date) => shop.database.stripeStatus.insertOne({ _id: 'webhook', caughtUpTo, watchedSince: caughtUpTo })

  it('everything that Stripe has is looked at once more, because the last place can be that of the other keys', async () => {
    await setBefore(ago(10 * MINUTE))
    const { id, intentId } = await paidOrder()
    refundUnheard('re_before', intentId, 100, ago(20 * DAY))
    const { run, problems } = createServer({ isOnline: true })
    await run()
    expect((await stored(id)).refundedAmount).toBe(100)
    expect(problems()).toEqual([])
    expect(await shop.mailsTo(ALERTS)).toEqual([])
  })

  it('a break of 40 days is told once, and not again when the shop goes live later', async () => {
    const since = ago(40 * DAY)
    await setBefore(since)
    await createServer({ isOnline: true }).run()
    await shop.database.stripeStatus.updateMany({}, { $unset: { alerted: 1 } })
    await createServer({ isOnline: true }).run()
    await createServer({ isOnline: true, isLive: true }).run()
    expect((await shop.database.mails.find({ to: ALERTS }).toArray()).map(({ text }) => text)).toEqual([expect.stringContaining(`since ${since.toISOString().slice(0, 10)}`)])
  })
})

describe('an event that the webhook did not bring', () => {
  const alerts = () => shop.mailsTo(ALERTS)
  const missedOnOverview = async () => (await (await shop.admin()).call(api.admin.overview, {})).data.webhook.missedAt
  /** The shop has asked for a long time, and the run before was 15 minutes ago. */
  const missed = async (age: number) => {
    await setCaughtUp(ago(DAY))
    await setCaughtUp(ago(15 * MINUTE))
    const { created } = shop.stripe.addEvent('payment_intent.canceled', { id: 'pi_missed', object: 'payment_intent', metadata: {} }, ago(age))
    return new Date(created * 1_000)
  }

  it('is on the overview and in one email when the shop is online, also with two servers at once and in the next run', async () => {
    const created = await missed(20 * MINUTE)
    const [one, two] = [createServer({ isOnline: true }), createServer({ isOnline: true })]
    await Promise.all([one.run(), two.run()])
    expect((await status()).missedAt).toEqual(created)
    expect(await missedOnOverview()).toBe(created.toISOString())
    await missed(18 * MINUTE)
    await one.run()
    expect(await alerts()).toHaveLength(1)
    // A day later it is told again.
    await shop.database.stripeStatus.updateOne({}, { $set: { 'alerted.missed': ago(DAY + MINUTE) } })
    await missed(17 * MINUTE)
    await one.run()
    expect(await alerts()).toHaveLength(2)
  })

  it('is noticed whatever its age was in the run before', async () => {
    const { run } = createServer({ isOnline: true })
    // It was 14 minutes old then, so too young to say that it was missed.
    const created = await missed(29 * MINUTE)
    await run()
    expect((await status()).missedAt).toEqual(created)
  })

  it('is no reason to warn on a computer without a webhook, when it is new, or in the first run', async () => {
    await missed(20 * MINUTE)
    await createServer().run()
    await shop.database.stripeStatus.deleteMany({})
    await createServer({ isOnline: true }).run()
    shop.stripe.events.length = 0
    await missed(14 * MINUTE)
    await createServer({ isOnline: true }).run()
    expect((await status()).missedAt).toBeUndefined()
    expect(await alerts()).toEqual([])
  })

  it('does not count when it is older than the first run, because the version before did not write down what it took', async () => {
    const { run } = createServer({ isOnline: true })
    await run()
    shop.stripe.addEvent('payment_intent.canceled', { id: 'pi_taken', object: 'payment_intent', metadata: {} }, ago(16 * MINUTE))
    await run()
    expect((await status()).missedAt).toBeUndefined()
    expect(await alerts()).toEqual([])
  })

  it('is not hidden by an event with a time in the future, and the clock may be a little behind', async () => {
    const send = async (created: Date) => {
      const event = { id: 'evt_future', object: 'event', type: 'customer.created', livemode: false, created: Math.floor(created.getTime() / 1_000), data: { object: { id: 'cus_1' } } }
      expect(await shop.stripe.deliver(shop.url, event)).toBe(200)
    }
    const slightlyLater = new Date(Math.floor(Date.now() / 1_000) * 1_000 + 2 * MINUTE)
    await send(slightlyLater)
    expect((await status()).accepted?.eventCreated).toEqual(slightlyLater)
    await send(new Date(Date.now() + 365 * DAY))
    const { accepted } = await status()
    expect(accepted?.eventCreated.getTime()).toBeLessThanOrEqual(Date.now() + 5 * MINUTE)
  })

  it('does not count when the webhook brought a newer one, before or after', async () => {
    const newer = async (age: number) => {
      const event = shop.stripe.addEvent('customer.created', { id: 'cus_1' }, ago(age))
      expect(await shop.stripe.deliver(shop.url, event)).toBe(200)
    }
    await missed(20 * MINUTE)
    await newer(19 * MINUTE)
    await createServer({ isOnline: true }).run()
    expect((await status()).missedAt).toBeUndefined()

    await missed(18 * MINUTE)
    await createServer({ isOnline: true }).run()
    expect(await missedOnOverview()).not.toBeNull()
    await newer(17 * MINUTE)
    expect(await missedOnOverview()).toBeNull()
  })
})
