import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLog } from '../../src/log.ts'
import { createServices } from '../../src/services.ts'
import { TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { isDown: false, downStatus: 500, refundStatus: 'succeeded', refundRefusal: null, beforeAnswer: null, unknownPaymentIsEmpty: false })
})

const statusOf = async (id: string) => (await shop.services.store.get(new ObjectId(id))).status

describe('refunds', () => {
  const paidOrder = async (quantity = 2) => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 5_000, stock: 5 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity }])
    await shop.pay(intentId)
    return { customer, product, order, intentId, admin: await shop.admin() }
  }
  const refund = (amount: number, restock = false) => ({ refundId: crypto.randomUUID(), amount, reason: 'Broken', restock })

  const refundsAtStripe = (intentId: string) => [...shop.stripe.refunds.values()].filter((entry) => entry.payment_intent === intentId)
  /** As if somebody had made it in the Stripe Dashboard. */
  const refundInDashboard = (id: string, amount: number, intentId: string) => {
    const entry = { id, object: 'refund' as const, amount, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
    shop.stripe.refunds.set(id, entry)
    return entry
  }

  it('pays back a part, and then the rest', async () => {
    const { admin, order, product, customer } = await paidOrder()
    const first = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(4_000) })
    expect(first.data).toMatchObject({ status: 'paid', refundedAmount: 4_000, refunds: [{ amount: 4_000, status: 'succeeded' }] })
    const rest = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total - 4_000, true) })
    expect(rest.data).toMatchObject({ status: 'refunded', refundedAmount: order.totals.total, isRestocked: true })
    expect(await shop.stockOf(product.id)).toBe(5)
    expect(await shop.mailsTo(customer.email)).toHaveLength(3)
  })

  it('never pays back more than was paid, not even at the same moment', async () => {
    const { admin, order } = await paidOrder()
    const { total } = order.totals
    const answers = await Promise.all([1, 2, 3, 4].map(() => admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(total) })))
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1)
    const sum = [...shop.stripe.refunds.values()].filter((entry) => entry.metadata.refundId && answers.some((a) => a.data.refunds?.some((r) => r.id === entry.metadata.refundId))).reduce((all, entry) => all + entry.amount, 0)
    expect(sum).toBe(total)
  })

  it('pays back once when the same refund is sent twice', async () => {
    const { admin, order, intentId } = await paidOrder()
    const body = refund(1_000)
    await Promise.all([1, 2].map(() => admin.call(api.admin.refundOrder, { params: { id: order.id }, body })))
    expect(refundsAtStripe(intentId)).toHaveLength(1)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored).toMatchObject({ refundedAmount: 1_000, refunds: [{ id: body.refundId, amount: 1_000, status: 'succeeded' }] })
    expect(stored.refunds).toHaveLength(1)
  })

  it('does not pay back again when Stripe has the refund but has forgotten its key', async () => {
    const { admin, order, intentId } = await paidOrder()
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    // As if the server had died before it saved the answer of Stripe, and came back days later.
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { 'refunds.0.status': 'pending', 'refunds.0.stripeRefundId': null } })
    shop.stripe.forgetKeys()
    await shop.services.refunds.finishPending()
    const [entry, ...others] = refundsAtStripe(intentId)
    expect(others).toEqual([])
    expect((await shop.services.store.get(new ObjectId(order.id))).refunds).toMatchObject([{ status: 'succeeded', stripeRefundId: entry?.id }])
  })

  it('takes the id of Stripe from its report when the answer to the refund was lost', async () => {
    const { admin, order, intentId } = await paidOrder()
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { 'refunds.0.status': 'pending', 'refunds.0.stripeRefundId': null } })
    const [entry] = refundsAtStripe(intentId)
    if (!entry) throw new Error('The refund is missing')
    await shop.stripe.sendEvent(shop.url, 'refund.updated', entry)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored).toMatchObject({ refundedAmount: 1_000, refunds: [{ status: 'succeeded', stripeRefundId: entry.id }] })
    expect(stored.refunds).toHaveLength(1)
  })

  it('finishes a refund later when Stripe was down', async () => {
    const { admin, order } = await paidOrder()
    shop.stripe.isDown = true
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total) })
    expect(data.refunds).toMatchObject([{ status: 'pending' }])
    // The money is on its way back, so the parcel must stay.
    expect((await admin.call(api.admin.shipOrder, { params: { id: order.id }, body: { carrier: 'Post' } })).error?.code).toBe('order.wrong_status')
    shop.stripe.isDown = false
    await shop.services.refunds.finishPending()
    expect(await statusOf(order.id)).toBe('refunded')
  })

  it('has failed, and is logged once, when Stripe does not know it any more', async () => {
    const { admin, order } = await paidOrder()
    shop.stripe.refundStatus = 'pending'
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    const stored = () => shop.services.store.get(new ObjectId(order.id))
    const stripeRefundId = (await stored()).refunds[0]?.stripeRefundId ?? ''
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const { refunds } = createServices({ ...shop, log })
    const logged = () => lines.filter((line) => line.includes(order.id))

    // Only a clear answer counts, not a wrong key or an outage.
    for (const downStatus of [400, 401, 403, 500]) {
      Object.assign(shop.stripe, { isDown: true, downStatus })
      await refunds.finishPending()
      expect(await stored()).toMatchObject({ refundedAmount: 1_000, owedAmount: 0, refunds: [{ status: 'pending' }] })
    }
    shop.stripe.isDown = false
    lines.length = 0

    shop.stripe.refunds.delete(stripeRefundId)
    await refunds.finishPending()
    await refunds.finishPending()
    expect(await stored()).toMatchObject({ refundedAmount: 0, owedAmount: 1_000, refunds: [{ status: 'failed' }] })
    expect(logged()).toHaveLength(1)
  })

  it('frees the amount again when Stripe refuses', async () => {
    const { admin, order } = await paidOrder()
    shop.stripe.refundRefusal = 'Your balance is too low.'
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    expect(data).toMatchObject({ status: 'paid', refundedAmount: 0, refunds: [{ status: 'failed' }] })
  })

  it('opens the order again when the bank sends the money back', async () => {
    const { admin, order } = await paidOrder()
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total) })
    expect(data.status).toBe('refunded')
    const entry = [...shop.stripe.refunds.values()].find(({ metadata }) => metadata.refundId === data.refunds[0]?.id)
    if (!entry) throw new Error('The refund is missing')
    entry.status = 'failed'
    entry.failure_reason = 'lost_or_stolen_card'
    await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)
    expect((await admin.call(api.admin.order, { params: { id: order.id } })).data).toMatchObject({ status: 'paid', refundedAmount: 0 })
  })

  it('takes over a refund from the Stripe Dashboard once', async () => {
    const { admin, order, intentId } = await paidOrder()
    const entry = refundInDashboard('re_dashboard', 700, intentId)
    await Promise.all(['refund.created', 'refund.updated'].map((type) => shop.stripe.sendEvent(shop.url, type, entry)))
    expect((await admin.call(api.admin.order, { params: { id: order.id } })).data).toMatchObject({ refundedAmount: 700, refunds: [{ amount: 700, status: 'succeeded' }] })
  })

  it('refuses an order that is not paid', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const { error } = await (await shop.admin()).call(api.admin.refundOrder, { params: { id: order.id }, body: refund(100) })
    expect(error?.code).toBe('order.wrong_status')
  })

  it('refuses an order that was not paid at Stripe, such as one of the demo data', async () => {
    const { admin, order } = await paidOrder()
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { paymentIntentId: null } })
    expect((await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(100) })).error?.code).toBe('order.wrong_status')
  })

  it('is owed until it is repeated, and the overview counts it', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const paid = async () => {
      const { order, intentId } = await other.placeOrder(await other.customer(), [{ productId: (await other.product({ price: 10_000 })).id, quantity: 1 }])
      await other.pay(intentId)
      return { id: order.id, intentId, send: (amount: number) => admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(amount) }) }
    }
    const attention = async () => {
      const { openDisputeCount, owedRefundCount } = (await admin.call(api.admin.overview, {})).data
      const { items } = (await admin.call(api.admin.orders, { query: { needsAttention: 'true' } })).data
      return { openDisputeCount, owedRefundCount, ids: items.map(({ id }) => id).sort() }
    }
    const [order, disputed] = [await paid(), await paid()]
    await paid()
    expect(await attention()).toEqual({ openDisputeCount: 0, owedRefundCount: 0, ids: [] })

    // An older refund that arrived does not pay for a later one that failed.
    await order.send(2_000)
    other.stripe.refundRefusal = 'Your balance is too low.'
    await order.send(1_000)
    await order.send(1_000)
    await order.send(400)
    await other.stripe.sendEvent(other.url, 'charge.dispute.created', other.stripe.setDispute('dp_1', disputed.intentId, 'needs_response'))
    expect(await attention()).toEqual({ openDisputeCount: 1, owedRefundCount: 1, ids: [order.id, disputed.id].sort() })

    other.stripe.refundRefusal = null
    await order.send(600)
    expect((await attention()).owedRefundCount).toBe(1)
    await order.send(400)
    await other.stripe.sendEvent(other.url, 'charge.dispute.closed', other.stripe.setDispute('dp_1', disputed.intentId, 'won'))
    expect(await attention()).toEqual({ openDisputeCount: 0, owedRefundCount: 0, ids: [] })
  })

  it('returns the goods when all the money went back before the shop heard of the payment', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 5 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 2 }])
    shop.stripe.setIntent(intentId, 'succeeded')
    await shop.stripe.sendEvent(shop.url, 'refund.created', refundInDashboard('re_first', order.totals.total, intentId))
    expect(await shop.stockOf(product.id)).toBe(5)
    await shop.pay(intentId)
    expect(await shop.services.store.get(new ObjectId(order.id))).toMatchObject({
      status: 'refunded', isRestocked: true, reservedUntil: null, refundedAmount: order.totals.total,
    })
    expect(await shop.stockOf(product.id)).toBe(5)
  })

  it('can be tried again when Stripe refused to return a late payment', async () => {
    const customer = await shop.customer()
    const admin = await shop.admin()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const { total } = order.totals
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    const again = async (amount: number) => (await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(amount) }))
    // Nothing was paid yet.
    expect((await again(total)).error?.code).toBe('order.wrong_status')
    shop.stripe.refundRefusal = 'Your balance is too low.'
    await shop.pay(intentId)
    shop.stripe.refundRefusal = null
    expect((await again(total + 1)).error?.code).toBe('refund.too_high')
    expect((await again(total - 1_000)).data).toMatchObject({ status: 'cancelled', refundedAmount: total - 1_000 })
    expect((await again(total)).error?.code).toBe('refund.too_high')
    expect((await again(1_000)).data).toMatchObject({ status: 'cancelled', refundedAmount: total })
    expect(refundsAtStripe(intentId).map(({ amount }) => amount)).toEqual([total - 1_000, 1_000])
  })

  it('returns a payment that arrives for a cancelled order', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await shop.pay(intentId)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored).toMatchObject({ status: 'cancelled', refunds: [{ amount: order.totals.total, status: 'succeeded' }] })
  })

  it('tells the customer of a late payment what came back, what is on its way and what is owed', async () => {
    const [customer, admin] = [await shop.customer(), await shop.admin()]
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const { total } = order.totals
    const params = { id: order.id }
    const moneyBack = async () => (await customer.call(api.orders.get, { params })).data.moneyBack
    await customer.call(api.orders.cancel, { params })
    const nothing = { paid: 0, paidOutside: 0, pending: 0, owed: 0, reversed: 0, isWaitingForBank: false }
    expect(await moneyBack()).toEqual(nothing)

    shop.stripe.refundStatus = 'pending'
    await shop.pay(intentId)
    expect(await moneyBack()).toEqual({ ...nothing, pending: total })
    const [entry] = refundsAtStripe(intentId)
    if (!entry) throw new Error('The refund is missing')
    entry.status = 'failed'
    await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)
    expect(await moneyBack()).toEqual({ ...nothing, owed: total })

    shop.stripe.refundStatus = 'succeeded'
    await admin.call(api.admin.refundOrder, { params, body: refund(1_000) })
    expect(await moneyBack()).toEqual({ ...nothing, paid: 1_000, owed: total - 1_000 })
    await admin.call(api.admin.refundOrder, { params, body: refund(total - 1_000) })
    expect(await moneyBack()).toEqual({ ...nothing, paid: total })
  })

  it.each([['a part', 700], ['all', 3_490]])('returns only what is left of a late payment when %s went back already', async (_, amount) => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await shop.stripe.sendEvent(shop.url, 'refund.created', refundInDashboard(`re_early_${amount}`, amount, intentId))
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))).toBe(200)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored.refundedAmount).toBe(order.totals.total)
    expect(stored.refunds.map((entry) => entry.amount)).toEqual([amount, order.totals.total - amount].filter(Boolean))
  })

  const stored = (id: string) => shop.services.store.get(new ObjectId(id))
  const refundsSent = () => shop.stripe.requests.filter((request) => request === 'POST /v1/refunds').length
  /** What the bank of the customer does. Stripe tells the shop, unless the test wants the event to be late. */
  const dispute = async (intentId: string, status: string, { isReported = true, ...details }: { isReported?: boolean; amount?: number } = {}) => {
    const entry = shop.stripe.setDispute(`dp_${intentId}`, intentId, status, details)
    if (isReported) expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.updated', entry)).toBe(200)
  }
  /** The bank refuses a refund that was on its way. */
  const failRefund = async (intentId: string) => {
    const entry = refundsAtStripe(intentId).at(-1)
    if (!entry) throw new Error('The refund is missing')
    Object.assign(entry, { status: 'failed', failure_reason: 'charge_for_pending_refund_disputed' })
    expect(await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)).toBe(200)
  }

  describe('after a customer withdrew', () => {
    const withdrawnOrder = async (isPart: boolean) => {
      const [customer, admin] = [await shop.customer(), await shop.admin()]
      const products = [await shop.product({ price: 5_000, stock: 5 }), await shop.product({ price: 3_000, stock: 5 })]
      const { order, intentId } = await shop.placeOrder(customer, products.map(({ id }) => ({ productId: id, quantity: 2 })))
      await shop.pay(intentId)
      const params = { id: order.id }
      const { data } = await customer.call(api.orders.withdraw, { params, body: { productIds: isPart ? [products[0]?.id ?? ''] : null } })
      return {
        params, total: order.totals.total,
        pay: (amount: number, restock: boolean) => admin.call(api.admin.refundOrder, { params, body: refund(amount, restock) }),
        close: () => admin.call(api.admin.closeWithdrawal, { params, body: { statedAt: data.withdrawal?.statedAt ?? '' } }),
        ship: () => admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } }),
        stock: () => Promise.all(products.map(({ id }) => shop.stockOf(id))),
      }
    }

    it('from a part, do not put all items back into the stock, so that the rest can still be shipped', async () => {
      const { params, pay, close, ship, stock } = await withdrawnOrder(true)
      const [before, sent] = [await stored(params.id), refundsSent()]
      expect((await pay(10_000, true)).error).toMatchObject({
        code: 'order.wrong_status', message: 'The customer withdrew from a part of this order, so not all items go back into stock. Add them under Products.',
      })
      expect(await stored(params.id)).toEqual(before)
      expect([await stock(), refundsSent()]).toEqual([[3, 3], sent])

      expect((await pay(10_000, false)).data).toMatchObject({ status: 'paid', refundedAmount: 10_000, isRestocked: false })
      expect((await ship()).error?.code).toBe('order.wrong_status')
      expect((await close()).data.isToBeShipped).toBe(true)
      expect((await ship()).data.status).toBe('shipped')
    })

    it('from the whole order, put everything back, and so they do once the request for a part is closed', async () => {
      const [whole, part] = [await withdrawnOrder(false), await withdrawnOrder(true)]
      await part.close()
      for (const { pay, stock, total } of [whole, part]) {
        expect((await pay(total, true)).data).toMatchObject({ status: 'refunded', isRestocked: true })
        expect(await stock()).toEqual([5, 5])
      }
    })
  })

  describe('while the payment is disputed', () => {
    it('are refused before anything is written or sent when a chargeback is open', async () => {
      const { admin, order, intentId } = await paidOrder()
      await dispute(intentId, 'needs_response')
      const [before, sent] = [await stored(order.id), refundsSent()]
      const { status, error } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000, true) })
      expect([status, error?.code]).toEqual([409, 'refund.disputed'])
      expect(await stored(order.id)).toEqual(before)
      expect(refundsSent()).toBe(sent)
    })

    it('work when the bank only asks', async () => {
      const { admin, order, intentId } = await paidOrder()
      await dispute(intentId, 'warning_needs_response')
      const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total) })
      expect(data).toMatchObject({ status: 'refunded', refundable: 0, isDisputed: true, refunds: [{ status: 'succeeded' }] })
    })

    it.each([['won', undefined, 1_000], ['lost', 'order.wrong_status', 0], ['under_review', 'refund.disputed', 0]])(
      'are decided by what Stripe says now, when the report that it is %s got lost', async (status, code, refundedAmount) => {
        const { admin, order, intentId } = await paidOrder()
        await dispute(intentId, 'needs_response')
        await dispute(intentId, status, { isReported: false })
        const { error } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
        expect(error?.code).toBe(code)
        expect(await stored(order.id)).toMatchObject({ refundedAmount, disputes: [{ status }] })
      })

    it('stay refused when Stripe cannot be asked about the dispute', async () => {
      const { admin, order, intentId } = await paidOrder()
      await dispute(intentId, 'needs_response')
      await dispute(intentId, 'won', { isReported: false })
      shop.stripe.isDown = true
      for (const downStatus of [403, 500]) {
        shop.stripe.downStatus = downStatus
        const { error } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
        expect(error?.code).toBe('refund.disputed')
      }
      expect((await stored(order.id)).refunds).toEqual([])
    })

    it('fail and are owed when Stripe knows the dispute before the shop does, and cannot be recorded as paid another way', async () => {
      const { admin, order, intentId } = await paidOrder()
      const params = { id: order.id }
      await dispute(intentId, 'needs_response', { isReported: false })
      const { data } = await admin.call(api.admin.refundOrder, { params, body: refund(1_000) })
      expect(data).toMatchObject({ refundedAmount: 0, moneyBack: { owed: 1_000 }, refunds: [{ status: 'failed' }], isDisputed: false })
      const { error } = await admin.call(api.admin.settleRefund, { params, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Bank transfer' } })
      expect(error?.code).toBe('refund.disputed')
      expect(await stored(order.id)).toMatchObject({ refundedAmount: 0, refunds: [{ status: 'failed' }], disputes: [{ status: 'needs_response' }] })
    })

    it.each(['lost', 'won'])('that failed because of it are shown as owed only until it is lost, here it is %s', async (end) => {
      const { admin, customer, order, intentId } = await paidOrder()
      const { total } = order.totals
      const params = { id: order.id }
      const moneyBack = async () => (await customer.call(api.orders.get, { params })).data.moneyBack
      shop.stripe.refundStatus = 'pending'
      await admin.call(api.admin.refundOrder, { params, body: refund(total) })
      await dispute(intentId, 'needs_response')
      await failRefund(intentId)
      expect(await moneyBack()).toMatchObject({ pending: 0, owed: total, isWaitingForBank: true })

      await dispute(intentId, end)
      const isLost = end === 'lost'
      expect(await moneyBack()).toMatchObject({ owed: isLost ? 0 : total, reversed: isLost ? total : 0, isWaitingForBank: false })
      shop.stripe.refundStatus = 'succeeded'
      const again = await admin.call(api.admin.refundOrder, { params, body: refund(total) })
      expect(again.error?.code).toBe(isLost ? 'order.wrong_status' : undefined)
      expect(refundsAtStripe(intentId).map(({ status }) => status)).toEqual(isLost ? ['failed'] : ['failed', 'succeeded'])
    })

    it('are owed again when a lost dispute is won after an appeal, and the stored amount never changed (S4)', async () => {
      const { admin, order, intentId } = await paidOrder()
      const { total } = order.totals
      const params = { id: order.id }
      shop.stripe.refundRefusal = 'Your balance is too low.'
      await admin.call(api.admin.refundOrder, { params, body: refund(total) })
      shop.stripe.refundRefusal = null
      const seen = []
      for (const status of ['lost', 'appeal_under_review', 'won']) {
        await dispute(intentId, status)
        const { data } = await admin.call(api.admin.order, { params })
        const isCounted = (await admin.call(api.admin.orders, { query: { needsAttention: 'true', search: order.number } })).data.totalCount
        seen.push([status, data.status, data.moneyBack.owed, (await stored(order.id)).owedAmount, isCounted])
      }
      expect(seen).toEqual([['lost', 'refunded', 0, total, 0], ['appeal_under_review', 'paid', total, total, 1], ['won', 'paid', total, total, 1]])
      expect((await admin.call(api.admin.refundOrder, { params, body: refund(total) })).data).toMatchObject({ status: 'refunded', moneyBack: { paid: total, owed: 0 } })
    })

    it('that were on their way when it was lost leave no revenue, whether they succeed or fail', async () => {
      for (const isFailing of [false, true]) {
        const { admin, order, intentId } = await paidOrder()
        const { total } = order.totals
        shop.stripe.refundStatus = 'pending'
        await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(3_000) })
        await dispute(intentId, 'lost')
        // The rest is lost and the 3,000 can still fail, so the order is not over, but nobody may ship it (S2).
        expect(await stored(order.id)).toMatchObject({ status: 'paid', refundedAmount: 3_000, lostAmount: total - 3_000 })
        if (isFailing) await failRefund(intentId)
        else {
          const [entry] = refundsAtStripe(intentId)
          if (entry) entry.status = 'succeeded'
          await shop.services.refunds.finishPending()
        }
        const refundedAmount = isFailing ? 0 : 3_000
        expect(await stored(order.id)).toMatchObject({ status: 'refunded', refundedAmount, lostAmount: total - refundedAmount })
      }
    })

    it('end in the same order in whatever order Stripe reports the payment, a refund and the loss, each twice (S3)', async () => {
      type Report = 'payment' | 'refund' | 'dispute'
      const results = []
      const orders: Report[][] = [
        ['payment', 'refund', 'dispute'], ['payment', 'dispute', 'refund'], ['refund', 'payment', 'dispute'], ['refund', 'dispute', 'payment'],
        ['dispute', 'payment', 'refund'], ['dispute', 'refund', 'payment'],
      ]
      for (const reports of orders) {
        const [customer, product] = [await shop.customer(), await shop.product({ stock: 5 })]
        const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
        const send = {
          payment: ['payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded')],
          refund: ['refund.created', refundInDashboard(`re_${intentId}`, 3_000, intentId)],
          dispute: ['charge.dispute.closed', shop.stripe.setDispute(`dp_${intentId}`, intentId, 'lost')],
        } as const
        for (const name of reports.flatMap((report) => [report, report])) {
          const [type, object] = send[name]
          expect(await shop.stripe.sendEvent(shop.url, type, object)).toBe(200)
        }
        const { status, refundedAmount, lostAmount, owedAmount, refunds, disputes, isRestocked, reservedUntil, events } = await stored(order.id)
        results.push({
          status, refundedAmount, lostAmount, owedAmount, isRestocked, reservedUntil,
          refunds: refunds.map(({ amount, status }) => [amount, status]), disputes: disputes.map(({ status }) => status),
          events: events.map(({ type }) => type).sort(), mails: (await shop.mailsTo(customer.email)).sort().map((subject) => subject.replace(order.number, '')),
          stock: await shop.stockOf(product.id),
        })
      }
      expect(results[0]).toMatchObject({ status: 'refunded', refundedAmount: 3_000, lostAmount: 490, owedAmount: 0, stock: 4, isRestocked: false, reservedUntil: null })
      for (const result of results) expect(result).toEqual(results[0])
    })

    it.each(['lost', 'won'])('of a payment that came too late are tried, refused and owed, until it is %s (S7)', async (end) => {
      const [customer, admin] = [await shop.customer(), await shop.admin()]
      const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
      const { total } = order.totals
      const params = { id: order.id }
      await customer.call(api.orders.cancel, { params })
      await dispute(intentId, 'needs_response', { isReported: false })
      await shop.pay(intentId)
      expect(await stored(order.id)).toMatchObject({ status: 'cancelled', owedAmount: total, refunds: [{ status: 'failed' }] })
      await dispute(intentId, 'needs_response')
      await dispute(intentId, end)
      const { data } = await customer.call(api.orders.get, { params })
      expect(data).toMatchObject({ status: 'cancelled', moneyBack: end === 'lost' ? { owed: 0, reversed: total } : { owed: total, reversed: 0 } })
      const again = await admin.call(api.admin.refundOrder, { params, body: refund(total) })
      if (end === 'lost') expect(again.error?.code).toBe('refund.too_high')
      else expect(again.data).toMatchObject({ status: 'cancelled', moneyBack: { paid: total, owed: 0 } })
    })

    it('write down again what the bank took, after the version before changed the order without it', async () => {
      const { admin, order, intentId } = await paidOrder()
      await dispute(intentId, 'lost', { amount: 2_000 })
      await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $unset: { lostAmount: 1 } })
      // The page and the limit are right even before that.
      const { data } = await admin.call(api.admin.order, { params: { id: order.id } })
      expect(data).toMatchObject({ refundable: order.totals.total - 2_000, moneyBack: { reversed: 2_000 } })
      // So that the refund stays on its way, and only its request changes the order.
      shop.stripe.isDown = true
      await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
      expect(await stored(order.id)).toMatchObject({ lostAmount: 2_000, refundedAmount: 1_000 })
    })

    it('of a payment that came too late are also tried when the version before has stored the open dispute already (S7)', async () => {
      const customer = await shop.customer()
      const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
      await customer.call(api.orders.cancel, { params: { id: order.id } })
      await dispute(intentId, 'needs_response', { isReported: false })
      await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { disputes: [{ id: `dp_${intentId}`, isOpen: true }] } })
      await shop.pay(intentId)
      expect(await stored(order.id)).toMatchObject({ status: 'cancelled', owedAmount: order.totals.total, refunds: [{ status: 'failed' }] })
    })

    it('are owed for a canceled order after a late win, also when the dispute was reported before the payment', async () => {
      const customer = await shop.customer()
      const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
      const params = { id: order.id }
      await customer.call(api.orders.cancel, { params })
      const intent = shop.stripe.setIntent(intentId, 'succeeded')
      await dispute(intentId, 'lost')
      await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', intent)
      const moneyBack = async () => (await customer.call(api.orders.get, { params })).data.moneyBack
      expect(await moneyBack()).toMatchObject({ owed: 0, reversed: order.totals.total })
      await dispute(intentId, 'won')
      expect(await moneyBack()).toMatchObject({ owed: order.totals.total, reversed: 0 })
      expect((await stored(order.id)).refunds).toHaveLength(1)
    })
  })

  describe('that Stripe reports and the shop cannot count', () => {
    it('are named once in the history and answered with 200 when they do not fit (S10)', async () => {
      const { admin, order, intentId } = await paidOrder()
      const { total } = order.totals
      await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(total - 500) })
      const entry = refundInDashboard(`re_high_${intentId}`, 700, intentId)
      const statuses = await Promise.all([1, 2, 3].map(() => shop.stripe.sendEvent(shop.url, 'refund.updated', entry)))
      expect(statuses).toEqual([200, 200, 200])
      const { refunds, refundedAmount, events } = await stored(order.id)
      expect([refunds.length, refundedAmount]).toEqual([1, total - 500])
      const notes = events.filter(({ type }) => type === 'refundFailed').map(({ note }) => note)
      expect(notes).toHaveLength(1)
      expect(notes[0]).toContain(entry.id)
      expect(notes[0]).toContain('€7.00')
      // It can be counted later, so the line says only what was true then.
      expect(notes[0]).toContain('It was more than what was left of this order then, so it was not counted.')
      // A second refund that does not fit is another line.
      await shop.stripe.sendEvent(shop.url, 'refund.updated', refundInDashboard(`re_higher_${intentId}`, 800, intentId))
      expect((await stored(order.id)).events.filter(({ type }) => type === 'refundFailed')).toHaveLength(2)
    })

    /** A refund of the shop that is counted here and has failed at Stripe, so that the whole payment can go back in the Dashboard. */
    const failedAtStripe = async () => {
      const placed = await paidOrder()
      shop.stripe.refundStatus = 'pending'
      await placed.admin.call(api.admin.refundOrder, { params: { id: placed.order.id }, body: refund(6_000) })
      const [entry] = refundsAtStripe(placed.intentId)
      if (!entry) throw new Error('The refund is missing')
      entry.status = 'failed'
      const { total } = placed.order.totals
      const report = {
        shop: () => shop.stripe.sendEvent(shop.url, 'refund.failed', entry),
        dashboard: () => shop.stripe.sendEvent(shop.url, 'refund.created', refundInDashboard(`re_all_${placed.intentId}`, total, placed.intentId)),
      }
      return { ...placed, total, entry, report }
    }
    const ALL_WENT_BACK = { status: 'refunded', owedAmount: 0, refunds: [{ amount: 6_000, status: 'failed' }, { status: 'succeeded', reason: 'Made in the Stripe Dashboard' }] }

    it.each(['by a report', 'because Stripe does not know it', 'because Stripe refuses it'])(
      'are counted when the refund that was in their way failed %s, as if that had been reported first', async (how) => {
        const results = []
        for (const isFailureFirst of [true, false]) {
          const { admin, customer, product, order, intentId } = await paidOrder()
          shop.stripe.refundStatus = 'pending'
          shop.stripe.isDown = how === 'because Stripe refuses it'
          await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(6_000) })
          shop.stripe.isDown = false
          const [entry] = refundsAtStripe(intentId)
          const fail = async () => {
            if (!entry) shop.stripe.refundRefusal = 'The card is closed.'
            else if (how === 'by a report') entry.status = 'failed'
            else shop.stripe.refunds.delete(entry.id)
            if (entry && how === 'by a report') expect(await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)).toBe(200)
            else await shop.services.refunds.finishPending()
            shop.stripe.refundRefusal = null
          }
          const refundAll = async () => {
            const all = refundInDashboard(`re_all_${intentId}`, order.totals.total, intentId)
            expect(await shop.stripe.sendEvent(shop.url, 'refund.created', all)).toBe(200)
          }
          if (isFailureFirst) await fail()
          await refundAll()
          if (!isFailureFirst) {
            expect((await stored(order.id)).refunds).toMatchObject([{ status: 'pending' }])
            await fail()
          }
          const { _id, number, checkoutId, checkoutHash, paymentIntentId, customer: _, createdAt, updatedAt, paidAt, refunds, events, lines, ...rest } = await stored(order.id)
          results.push({
            ...rest, refunds: refunds.map(({ amount, status, reason }) => [amount, status, reason]), stock: await shop.stockOf(product.id),
            // The line that it did not fit stays in the history.
            events: events.filter(({ note }) => !note.includes('It was more than what was left')).map(({ type, note }) => [type, note]),
            mails: (await shop.mailsTo(customer.email)).map((subject) => subject.replace(number, '')).sort(),
          })
        }
        expect(results[0]).toMatchObject({ status: 'refunded', refundedAmount: 10_990, owedAmount: 0, refunds: [[6_000, 'failed', 'Broken'], [10_990, 'succeeded', 'Made in the Stripe Dashboard']] })
        expect(results[1]).toEqual(results[0])
      })

    it('do not lose the failure when Stripe stops answering between the two', async () => {
      const { order, total, report } = await failedAtStripe()
      await report.dashboard()
      // The answer about the refund still arrives, and the next request finds an outage.
      shop.stripe.beforeAnswer = async () => void (shop.stripe.isDown = true)
      expect(await report.shop()).toBe(502)
      // The money still counts as on its way, so nothing is shipped or paid back again.
      expect(await stored(order.id)).toMatchObject({ refundedAmount: 6_000, owedAmount: 0, refunds: [{ status: 'pending' }] })
      Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
      expect(await report.shop()).toBe(200)
      const after = await stored(order.id)
      expect(after).toMatchObject({ ...ALL_WENT_BACK, refundedAmount: total })
      // Once more. Nothing is new, so the refunds are not listed again.
      shop.stripe.requests.length = 0
      expect(await report.shop()).toBe(200)
      expect(shop.stripe.requests).toHaveLength(1)
      expect(await stored(order.id)).toEqual(after)
    })

    it('are counted when two refunds were in their way, and each of them is reported', async () => {
      const { admin, order, intentId, total, entry } = await failedAtStripe()
      // Stripe lets it start only because the first one has failed there.
      await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(4_000) })
      const second = refundsAtStripe(intentId).at(-1)
      if (!second) throw new Error('The refund is missing')
      second.status = 'failed'
      // Stripe lists the newest one first.
      shop.stripe.refunds.delete(second.id)
      expect(await shop.stripe.sendEvent(shop.url, 'refund.created', refundInDashboard(`re_all_${intentId}`, total, intentId))).toBe(200)
      shop.stripe.refunds.set(second.id, second)
      for (const failed of [entry, second]) expect(await shop.stripe.sendEvent(shop.url, 'refund.failed', failed)).toBe(200)
      expect(await stored(order.id)).toMatchObject({ status: 'refunded', refundedAmount: total, owedAmount: 0, refunds: [{ status: 'failed' }, { status: 'failed' }, { status: 'succeeded' }] })
    })

    it('are sent again by the job when Stripe refused, and then did not answer', async () => {
      const { admin, order } = await paidOrder()
      shop.stripe.refundRefusal = 'The card is closed.'
      shop.stripe.beforeAnswer = async (request) => void (shop.stripe.isDown ||= request.startsWith('POST'))
      const { status, data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(6_000) })
      expect([status, data.refunds?.[0]?.status, data.moneyBack.owed]).toEqual([200, 'pending', 0])
      Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
      await shop.services.refunds.finishPending()
      expect(await stored(order.id)).toMatchObject({ refundedAmount: 0, owedAmount: 6_000, refunds: [{ status: 'failed' }] })
    })

    it('are counted when they are reported after Stripe was asked and before the failure is written', async () => {
      const { order, total, report } = await failedAtStripe()
      shop.stripe.beforeAnswer = async (request) => {
        if (!request.startsWith('GET /v1/refunds?')) return
        shop.stripe.beforeAnswer = null
        expect(await report.dashboard()).toBe(200)
      }
      expect(await report.shop()).toBe(200)
      expect(await stored(order.id)).toMatchObject({ ...ALL_WENT_BACK, refundedAmount: total })
    })

    /** Stripe forgets a refund, as with the keys of another account, and then knows it again. */
    const failedHere = async () => {
      const placed = await paidOrder()
      shop.stripe.refundStatus = 'pending'
      await placed.admin.call(api.admin.refundOrder, { params: { id: placed.order.id }, body: refund(1_000) })
      const [entry] = refundsAtStripe(placed.intentId)
      if (!entry) throw new Error('The refund is missing')
      shop.stripe.refunds.delete(entry.id)
      await shop.services.refunds.finishPending()
      entry.status = 'succeeded'
      shop.stripe.refunds.set(entry.id, entry)
      shop.stripe.refundStatus = 'succeeded'
      return { ...placed, entry }
    }

    it('stay failed and are marked once when they failed here and succeeded at Stripe (S11)', async () => {
      const { admin, order, entry } = await failedHere()
      for (let i = 0; i < 3; i++) expect(await shop.stripe.sendEvent(shop.url, 'refund.updated', entry)).toBe(200)
      const { data } = await admin.call(api.admin.order, { params: { id: order.id } })
      expect(data).toMatchObject({ refundedAmount: 0, moneyBack: { owed: 1_000 }, refunds: [{ status: 'failed', isSucceededAtStripe: true }] })
      const notes = data.events.filter(({ type }) => type === 'refundFailed').map(({ note }) => note)
      expect(notes).toEqual(['Stripe does not know the refund.', `Stripe said that the refund ${entry.id} of €10.00 had succeeded. Look at the payment before you pay anything back.`])

      // The bank sends the money back after all, so it is only a refund that failed.
      entry.status = 'failed'
      await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)
      expect((await stored(order.id)).refunds).toMatchObject([{ status: 'failed', isSucceededAtStripe: false }])
    })

    it('are also marked when they failed here and are still on their way at Stripe, and stop an admin too', async () => {
      const { admin, order, entry } = await failedHere()
      entry.status = 'pending'
      const body = { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Bank transfer' }
      expect((await admin.call(api.admin.settleRefund, { params: { id: order.id }, body })).error?.code).toBe('order.wrong_status')
      const { refunds, refundedAmount, events } = await stored(order.id)
      expect([refunds.length, refundedAmount, refunds[0]?.isSucceededAtStripe]).toEqual([1, 0, true])
      expect(events.at(-1)?.note).toBe(`Stripe said that the refund ${entry.id} of €10.00 was still on its way. Look at the payment before you pay anything back.`)
      entry.status = 'canceled'
      await shop.stripe.sendEvent(shop.url, 'refund.updated', entry)
      expect((await stored(order.id)).refunds).toMatchObject([{ status: 'failed', isSucceededAtStripe: false }])
    })

    it('are not marked because of an old answer from before they failed', async () => {
      const { admin, order, intentId } = await paidOrder()
      await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
      const [entry] = refundsAtStripe(intentId)
      if (!entry) throw new Error('The refund is missing')
      shop.stripe.beforeAnswer = async (request) => {
        if (request !== `GET /v1/refunds/${entry.id}`) return
        shop.stripe.beforeAnswer = null
        await failRefund(intentId)
      }
      await shop.stripe.sendEvent(shop.url, 'refund.updated', entry)
      const { refunds, events } = await stored(order.id)
      expect(refunds).toMatchObject([{ status: 'failed' }])
      expect(refunds[0]?.isSucceededAtStripe).toBeUndefined()
      expect(events.filter(({ type }) => type === 'refundFailed')).toHaveLength(1)
    })

    it('stop an admin who wants to record the money another way and did not know it', async () => {
      const { admin, order } = await failedHere()
      const send = () => admin.call(api.admin.settleRefund, { params: { id: order.id }, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Bank transfer' } })
      expect((await send()).error?.code).toBe('order.wrong_status')
      expect((await stored(order.id)).refunds).toMatchObject([{ isSucceededAtStripe: true }])
      // They have looked at it now.
      expect((await send()).data).toMatchObject({ refundedAmount: 1_000, moneyBack: { owed: 0, paidOutside: 1_000 } })

      // The next refund just fails. What is owed now has nothing to do with the first one.
      shop.stripe.refundRefusal = 'The card is closed.'
      const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(500) })
      expect(data).toMatchObject({ moneyBack: { owed: 500 }, refunds: [{ isSucceededAtStripe: false }, { isOutsideStripe: true }, { status: 'failed', isSucceededAtStripe: false }] })
    })
  })

  describe('that are paid back another way', () => {
    const owing = async (amount = 4_000) => {
      const placed = await paidOrder()
      const params = { id: placed.order.id }
      shop.stripe.refundRefusal = 'The card is closed.'
      await placed.admin.call(api.admin.refundOrder, { params, body: refund(amount) })
      shop.stripe.refundRefusal = null
      const record = (paid: number, refundId: string = crypto.randomUUID()) =>
        placed.admin.call(api.admin.settleRefund, { params, body: { refundId, amount: paid, reason: 'Sent to the account of Anna Kiss' } })
      return { ...placed, params, record }
    }

    it('count as paid back, with one email that does not hold the words of the admin', async () => {
      const { admin, customer, order, intentId, record, params } = await owing()
      const { total } = order.totals
      const sent = refundsSent()
      await shop.database.mails.deleteMany({ to: customer.email })
      const { data } = await record(3_000)
      expect(data).toMatchObject({
        status: 'paid', refundedAmount: 3_000, refundable: total - 3_000,
        moneyBack: { paid: 3_000, paidOutside: 3_000, pending: 0, owed: 1_000 },
        refunds: [{ status: 'failed', isOutsideStripe: false }, { amount: 3_000, status: 'succeeded', isOutsideStripe: true, reason: 'Sent to the account of Anna Kiss' }],
      })
      expect(data.events.at(-1)).toMatchObject({ type: 'refundSucceeded', by: 'Admin', note: 'Sent to the account of Anna Kiss' })
      expect((await stored(order.id)).refunds[1]).toMatchObject({ stripeRefundId: null, isOutsideStripe: true })
      const [mail, ...others] = await shop.database.mails.find({ to: customer.email }).toArray()
      expect(others).toEqual([])
      expect(mail?.text).toContain('€30.00 goes back to you another way, not through your payment.')
      expect(mail?.text).not.toContain('account of')

      // Stripe never gets it, neither now nor from the job, and cannot be asked for it again.
      await shop.services.refunds.finishPending()
      expect(refundsSent()).toBe(sent)
      expect((await admin.call(api.admin.refundOrder, { params, body: refund(total - 3_000 + 1) })).error?.code).toBe('refund.too_high')
      expect((await admin.call(api.admin.refundOrder, { params, body: refund(total - 3_000) })).data).toMatchObject({ status: 'refunded', moneyBack: { paid: total, owed: 0 } })
      expect(refundsAtStripe(intentId).map(({ amount }) => amount)).toEqual([total - 3_000])
    })

    it('are refused above what is owed, and when nothing is', async () => {
      const { order, record, admin } = await owing()
      expect((await record(4_001)).error?.code).toBe('refund.too_high')
      expect((await record(4_000)).status).toBe(200)
      expect((await record(1)).error?.code).toBe('order.wrong_status')
      expect((await stored(order.id)).refunds).toHaveLength(2)
      const other = await paidOrder()
      const body = { refundId: crypto.randomUUID(), amount: 1, reason: 'Nothing failed' }
      expect((await admin.call(api.admin.settleRefund, { params: { id: other.order.id }, body })).error?.code).toBe('order.wrong_status')
      expect((await admin.call(api.admin.settleRefund, { params: { id: '0'.repeat(24) }, body })).error?.code).toBe('order.not_found')
    })

    it('are written once when the same request comes twice at once, and again later', async () => {
      const { customer, order, record } = await owing()
      await shop.database.mails.deleteMany({ to: customer.email })
      const refundId = crypto.randomUUID()
      const answers = await Promise.all([record(1_000, refundId), record(1_000, refundId)])
      expect(answers.map(({ status }) => status)).toEqual([200, 200])
      shop.stripe.isDown = true
      expect((await record(1_000, refundId)).data).toMatchObject({ refundedAmount: 1_000, moneyBack: { owed: 3_000 } })
      expect((await stored(order.id)).refunds).toHaveLength(2)
      expect(await shop.mailsTo(customer.email)).toHaveLength(1)
    })

    it('are recorded by one of two admins on two servers', async () => {
      const { order } = await owing()
      const second = createServices({ ...shop, log: createLog(shop.config) })
      const id = new ObjectId(order.id)
      const input = () => ({ refundId: crypto.randomUUID(), amount: 4_000, reason: 'Bank transfer' })
      const results = await Promise.allSettled([shop.services.refunds.recordOutside(id, input(), 'A'), second.refunds.recordOutside(id, input(), 'B')])
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { code: 'order.wrong_status' } })
      expect(await stored(order.id)).toMatchObject({ refundedAmount: 4_000, owedAmount: 0 })
    })

    it('are not paid by Stripe too when one admin starts a refund while another one records it', async () => {
      const { admin, order, record, params, intentId } = await owing(5_000 * 2 + 990)
      const { total } = order.totals
      const [recorded, refunded] = await Promise.all([record(total), admin.call(api.admin.refundOrder, { params, body: refund(total) })])
      expect([recorded.status, refunded.status].sort()).toEqual([200, 409])
      const { refundedAmount, status } = await stored(order.id)
      expect([refundedAmount, status]).toEqual([total, 'refunded'])
      expect(refundsAtStripe(intentId)).toHaveLength(refunded.status === 200 ? 1 : 0)
    })

    it.each([['no answer', 500], ['a key that may not read disputes', 403]])('are not recorded without Stripe: %s', async (_, status) => {
      const { order, record } = await owing()
      const before = await stored(order.id)
      shop.stripe.failing.set('disputes', status)
      try {
        expect((await record(1_000)).error?.code).toBe('payment.unavailable')
      } finally {
        shop.stripe.failing.clear()
      }
      shop.stripe.isDown = true
      expect((await record(1_000)).error?.code).toBe('payment.unavailable')
      expect(await stored(order.id)).toEqual(before)
    })

    it.each([['a part of it', 3_000, 'refund.too_high', 1_000], ['all of it', 4_000, 'order.wrong_status', 0]])(
      'know a refund from the Dashboard of %s that nobody has reported yet (S6)', async (_, amount, code, owed) => {
        const { customer, order, intentId, record } = await owing()
        refundInDashboard(`re_unreported_${intentId}`, amount, intentId)
        expect((await record(4_000)).error?.code).toBe(code)
        expect((await customer.call(api.orders.get, { params: { id: order.id } })).data.moneyBack).toMatchObject({ paid: amount, paidOutside: 0, owed })
      })

    it('are not recorded for money that the bank took, also when nobody has reported it yet', async () => {
      const { order, intentId, record } = await owing()
      await dispute(intentId, 'lost', { isReported: false })
      expect((await record(4_000)).error?.code).toBe('order.wrong_status')
      expect(await stored(order.id)).toMatchObject({ status: 'refunded', lostAmount: order.totals.total, refundedAmount: 0 })
    })

    describe('and Stripe does not know the payment', () => {
      const UNCHECKED = 'The shop could not check this at Stripe: the account of its keys does not know the payment.'
      const withKey = (secretKey: string) =>
        createServices({ ...shop, config: { ...shop.config, stripe: { ...shop.config.stripe, secretKey } }, log: createLog(shop.config) }).refunds
      const input = (amount = 4_000) => ({ refundId: crypto.randomUUID(), amount, reason: 'Bank transfer' })
      const setMode = (id: string, isLive: boolean | null) => shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: { isLive } })
      /** With real money, as the shop has it from the live keys of the account before. */
      const owingForReal = async () => {
        const placed = await owing()
        await setMode(placed.order.id, true)
        Object.assign(shop.stripe.intents.get(placed.intentId) ?? {}, { livemode: true })
        return placed
      }

      it.each([
        ['a real order with live keys, and its lists answer an error', true, 'sk_live_other', false],
        ['a real order with live keys, and its lists answer an empty list', true, 'sk_live_other', true],
        ['an order of unknown mode with live keys', null, 'sk_live_other', false],
        ['a test order with the test keys of another account', false, 'sk_test_other', false],
      ])('are recorded with a note: %s', async (_, isLive, secretKey, unknownPaymentIsEmpty) => {
        const { order, intentId } = await owing()
        await setMode(order.id, isLive)
        shop.stripe.unknownPaymentIsEmpty = unknownPaymentIsEmpty
        shop.stripe.intents.delete(intentId)
        const { refundedAmount, owedAmount, events } = await withKey(secretKey).recordOutside(new ObjectId(order.id), input(), 'Admin')
        expect([refundedAmount, owedAmount]).toEqual([4_000, 0])
        expect(events.slice(-2).map(({ type, by, note }) => [type, by, note])).toEqual([['refundRequested', null, UNCHECKED], ['refundSucceeded', 'Admin', 'Bank transfer']])
      })

      it('are not recorded with a test key when nobody knows the mode, because the payment can be a live one', async () => {
        const { order, intentId, record } = await owing()
        await setMode(order.id, null)
        const before = await stored(order.id)
        shop.stripe.intents.delete(intentId)
        for (const isEmpty of [false, true]) {
          shop.stripe.unknownPaymentIsEmpty = isEmpty
          expect((await record(4_000)).error?.code).toBe('payment.unavailable')
        }
        expect(await stored(order.id)).toEqual(before)
      })

      it.each([400, 401, 403, 429, 500, 503])('are not recorded when Stripe only answers with %i', async (downStatus) => {
        const { order } = await owingForReal()
        const before = await stored(order.id)
        Object.assign(shop.stripe, { isDown: true, downStatus })
        await expect(withKey('sk_live_other').recordOutside(new ObjectId(order.id), input(), 'Admin')).rejects.toMatchObject({ code: 'payment.unavailable' })
        expect(await stored(order.id)).toEqual(before)
      })

      it('are still refused above what is owed, and while a stored dispute is open', async () => {
        const { order, intentId } = await owing()
        await dispute(intentId, 'needs_response')
        await setMode(order.id, true)
        shop.stripe.intents.delete(intentId)
        const refunds = withKey('sk_live_other')
        await expect(refunds.recordOutside(new ObjectId(order.id), input(), 'Admin')).rejects.toMatchObject({ code: 'refund.disputed' })
        await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { disputes: [] } })
        await expect(refunds.recordOutside(new ObjectId(order.id), input(4_001), 'Admin')).rejects.toMatchObject({ code: 'refund.too_high' })
      })

      it.each([['an error', false], ['an empty list', true]])('fail first when they are on their way, and its lists answer %s', async (_, unknownPaymentIsEmpty) => {
        const { admin, order, intentId } = await paidOrder()
        shop.stripe.refundStatus = 'pending'
        await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
        shop.stripe.unknownPaymentIsEmpty = unknownPaymentIsEmpty
        shop.stripe.intents.delete(intentId)
        for (const { id } of refundsAtStripe(intentId)) shop.stripe.refunds.delete(id)
        await shop.services.refunds.finishPending()
        expect(await stored(order.id)).toMatchObject({ refundedAmount: 0, owedAmount: 1_000, refunds: [{ status: 'failed' }] })
      })

      it('have no note when Stripe knows it', async () => {
        const { order } = await owingForReal()
        const { events } = await withKey('sk_live_other').recordOutside(new ObjectId(order.id), input(), 'Admin')
        expect(events.map(({ note }) => note)).not.toContain(UNCHECKED)
      })
    })

    it('are only for admins', async () => {
      const { customer, params } = await owing()
      const body = { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Mine' }
      expect((await customer.call(api.admin.settleRefund, { params, body })).status).toBe(403)
      expect((await shop.visitor().call(api.admin.settleRefund, { params, body })).status).toBe(401)
    })
  })
})
