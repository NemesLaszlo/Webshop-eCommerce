import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'
import type { OrderDispute, OrderDocument, OrderRefund } from '../../src/models/orders/order.document.ts'
import {
  contradictedRefundsOf, countFailedRefund, countRefund, disputeStateOf, fitsPayment, isBlocked, keepsMoney, lostAmountOf, owedOf, refundableOf, restOf, settleMoney,
} from '../../src/services/payments/orderMoney.ts'

const NOW = new Date('2026-12-01')
/** Paid with 100, unless something else is said. */
const orderWith = (parts: Partial<OrderDocument> = {}): OrderDocument => ({
  _id: new ObjectId(), status: 'paid', currency: 'eur', totals: { items: 100, shipping: 0, tax: 0, total: 100 }, refunds: [], refundedAmount: 0, owedAmount: 0,
  lostAmount: 0, disputes: [], events: [], isRestocked: false, shipment: null, deliveredAt: null, ...parts,
}) as unknown as OrderDocument

const disputeWith = (status: string, amount = 100, more: Partial<OrderDispute> = {}): OrderDispute =>
  ({ id: 'dp_1', isOpen: !['won', 'lost', 'prevented', 'warning_closed'].includes(status), status, amount, currency: 'eur', dueBy: null, isRefundable: false, ...more })

/** What the services do when they hear of something. */
const request = (id: string, amount: number) => (order: OrderDocument) => {
  order.refunds.push({ id, stripeRefundId: null, amount, status: 'pending', reason: '', createdAt: NOW })
  countRefund(order, amount)
  settleMoney(order)
}
const end = (id: string, status: 'succeeded' | 'failed') => (order: OrderDocument) => {
  const refund = order.refunds.find((entry) => entry.id === id) as OrderRefund
  refund.status = status
  if (status === 'failed') countFailedRefund(order, refund.amount)
  settleMoney(order)
}
const report = (status: string, amount = 100, more: Partial<OrderDispute> = {}) => (order: OrderDocument) => {
  const dispute = disputeWith(status, amount, more)
  order.disputes = [...order.disputes.filter(({ id }) => id !== dispute.id), dispute]
  settleMoney(order)
}
type Step = (order: OrderDocument) => void
const after = (steps: Step[], parts?: Partial<OrderDocument>) => {
  const order = orderWith(parts)
  for (const step of steps) {
    step(order)
    const { refundedAmount, lostAmount = 0 } = order
    // What the database would refuse, after every step.
    expect(refundedAmount).toBeGreaterThanOrEqual(0)
    expect(lostAmount).toBeGreaterThanOrEqual(0)
    expect(refundedAmount + lostAmount).toBeLessThanOrEqual(100)
  }
  return order
}
const moneyOf = (order: OrderDocument) => ({
  status: order.status, refunded: order.refundedAmount, lost: order.lostAmount, owed: owedOf(order), refundable: refundableOf(order), keepsMoney: keepsMoney(order),
})

describe('a refund that failed here but not at Stripe', () => {
  const failed = (id: string, amount: number, isSucceededAtStripe = true): OrderRefund =>
    ({ id, stripeRefundId: id, amount, status: 'failed', reason: '', createdAt: NOW, isSucceededAtStripe })
  const paid = (id: string, amount: number, isOutsideStripe: boolean): OrderRefund => ({ ...failed(id, amount, false), status: 'succeeded', isOutsideStripe })

  it.each<[string, OrderRefund[], string[]]>([
    ['until it is recorded', [failed('a', 40)], ['a']],
    ['no more when it is recorded, also in two parts', [failed('a', 40), paid('b', 10, true), paid('c', 30, true)], []],
    ['while a part is not recorded', [failed('a', 40), paid('b', 30, true)], ['a']],
    ['when only an older one is recorded', [failed('a', 40), failed('b', 20), paid('c', 40, true)], ['b']],
    ['when something was recorded before it', [paid('a', 40, true), failed('b', 40)], ['b']],
    // It can have repeated another refund that failed. A warning too many is better than money that goes back twice.
    ['when only a new refund at Stripe followed', [failed('a', 40), failed('b', 40, false), paid('c', 40, false)], ['a']],
    ['never when Stripe agrees', [failed('a', 40, false)], []],
  ])('has to be looked at %s', (_, refunds, ids) => {
    expect([...contradictedRefundsOf(orderWith({ refunds }))]).toEqual(ids)
  })
})

describe('what a dispute is', () => {
  it.each([
    ['warning_needs_response', 'inquiry'], ['warning_under_review', 'inquiry'], ['warning_closed', 'closed'], ['needs_response', 'open'], ['under_review', 'open'],
    ['appeal_needs_response', 'open'], ['appeal_under_review', 'open'], ['won', 'won'], ['lost', 'lost'], ['prevented', 'lost'], ['a_status_of_next_year', 'open'],
  ])('with the status %s: %s', (status, state) => {
    expect(disputeStateOf(disputeWith(status))).toBe(state)
  })

  it('is only open or closed in an entry of the version before, and closed when that version closed it later', () => {
    expect(disputeStateOf({ id: 'dp_1', isOpen: true })).toBe('open')
    expect(disputeStateOf({ id: 'dp_1', isOpen: false })).toBe('closed')
    expect(disputeStateOf({ ...disputeWith('needs_response'), isOpen: false })).toBe('closed')
  })
})

describe('the money of an order', () => {
  it.each<[string, Step[], ReturnType<typeof moneyOf>]>([
    ['nothing happened', [], { status: 'paid', refunded: 0, lost: 0, owed: 0, refundable: 100, keepsMoney: true }],
    ['an inquiry that Stripe can pay back', [report('warning_needs_response', 100, { isRefundable: true })], { status: 'paid', refunded: 0, lost: 0, owed: 0, refundable: 100, keepsMoney: true }],
    ['a chargeback is open', [report('needs_response')], { status: 'paid', refunded: 0, lost: 0, owed: 0, refundable: 0, keepsMoney: true }],
    ['a dispute is won', [report('needs_response'), report('won')], { status: 'paid', refunded: 0, lost: 0, owed: 0, refundable: 100, keepsMoney: true }],
    ['a dispute about all of it is lost', [report('lost')], { status: 'refunded', refunded: 0, lost: 100, owed: 0, refundable: 0, keepsMoney: false }],
    ['a dispute about a part is lost', [report('lost', 40)], { status: 'paid', refunded: 0, lost: 40, owed: 0, refundable: 60, keepsMoney: true }],
    ['a dispute was prevented (S8)', [report('prevented')], { status: 'refunded', refunded: 0, lost: 100, owed: 0, refundable: 0, keepsMoney: false }],
    ['a dispute about more than the payment is lost', [report('lost', 130)], { status: 'refunded', refunded: 0, lost: 100, owed: 0, refundable: 0, keepsMoney: false }],
    ['a dispute in another currency is lost', [report('lost', 3, { currency: 'huf' })], { status: 'refunded', refunded: 0, lost: 100, owed: 0, refundable: 0, keepsMoney: false }],
    ['a part was paid back, then a dispute about all is lost', [request('a', 30), end('a', 'succeeded'), report('lost')], { status: 'refunded', refunded: 30, lost: 70, owed: 0, refundable: 0, keepsMoney: false }],
    ['30 are on their way, the rest is lost (S2)', [request('a', 30), report('lost')], { status: 'paid', refunded: 30, lost: 70, owed: 0, refundable: 0, keepsMoney: false }],
    ['those 30 arrive too', [request('a', 30), report('lost'), end('a', 'succeeded')], { status: 'refunded', refunded: 30, lost: 70, owed: 0, refundable: 0, keepsMoney: false }],
    ['those 30 fail, so the bank took them as well', [request('a', 30), report('lost'), end('a', 'failed')], { status: 'refunded', refunded: 0, lost: 100, owed: 0, refundable: 0, keepsMoney: false }],
    ['all is on its way, and the dispute is lost', [request('a', 100), report('lost')], { status: 'paid', refunded: 100, lost: 0, owed: 0, refundable: 0, keepsMoney: false }],
    ['a part failed, and the bank took more than the rest', [request('a', 60), end('a', 'failed'), report('lost', 70)], { status: 'paid', refunded: 0, lost: 70, owed: 30, refundable: 30, keepsMoney: false }],
    ['two disputes, one won and one lost', [report('won', 50), report('lost', 50, { id: 'dp_2' })], { status: 'paid', refunded: 0, lost: 50, owed: 0, refundable: 50, keepsMoney: true }],
    ['one lost and one still open', [report('lost', 50), report('under_review', 50, { id: 'dp_2' })], { status: 'paid', refunded: 0, lost: 50, owed: 0, refundable: 0, keepsMoney: true }],
  ])('when %s', (_, steps, expected) => {
    expect(moneyOf(after(steps))).toEqual(expected)
  })

  it('is owed again after a late win, because a dispute never changes what is stored as owed (S4)', () => {
    const steps = [request('a', 100), end('a', 'failed')]
    const seen = ['needs_response', 'lost', 'appeal_under_review', 'lost', 'won'].map((status) => {
      steps.push(report(status))
      const order = after(steps)
      return [status, order.owedAmount, owedOf(order), restOf(order), order.status]
    })
    expect(seen).toEqual([
      ['needs_response', 100, 100, 100, 'paid'], ['lost', 100, 0, 0, 'refunded'], ['appeal_under_review', 100, 100, 100, 'paid'], ['lost', 100, 0, 0, 'refunded'],
      ['won', 100, 100, 100, 'paid'],
    ])
  })

  it.each<[string, Partial<OrderDocument>]>([
    ['paid', {}],
    ['shipped', { shipment: { carrier: 'GLS', trackingNumber: '', shippedAt: NOW } }],
    ['delivered', { shipment: { carrier: 'GLS', trackingNumber: '', shippedAt: NOW }, deliveredAt: NOW }],
  ])('makes an order refunded that was %s, and gives it that status back', (status, parts) => {
    const before = { ...parts, status: status as OrderDocument['status'] }
    expect(after([report('lost')], before).status).toBe('refunded')
    expect(after([report('lost'), report('won')], before).status).toBe(status)
  })

  it('never changes the status of a canceled order, and a dispute never that of one that waits for its payment', () => {
    expect(moneyOf(after([report('lost')], { status: 'cancelled' }))).toMatchObject({ status: 'cancelled', lost: 100, refundable: 0 })
    expect(moneyOf(after([report('lost')], { status: 'pendingPayment' }))).toMatchObject({ status: 'pendingPayment', lost: 100, refundable: 0 })
    // A refund does: the payment must have been there.
    expect(after([request('a', 100), end('a', 'succeeded')], { status: 'pendingPayment' }).status).toBe('refunded')
  })

  it('takes a refund of Stripe that fits the payment, whatever the bank took (S3)', () => {
    const order = after([request('a', 30), report('lost')])
    expect([fitsPayment(order, 70), fitsPayment(order, 71)]).toEqual([true, false])
  })
})

/** Every way to mix the two lists that keeps the order inside each. */
const mixes = <T>(first: T[], second: T[]): T[][] => {
  const [a, ...restOfFirst] = first
  const [b, ...restOfSecond] = second
  if (a === undefined || b === undefined) return [[...first, ...second]]
  return [...mixes(restOfFirst, second).map((mix) => [a, ...mix]), ...mixes(first, restOfSecond).map((mix) => [b, ...mix])]
}

describe('the same reports in every order', () => {
  const [requested, succeeded, failed] = [request('a', 30), end('a', 'succeeded'), end('a', 'failed')]
  it.each<[string, Step[], Step[], number]>([
    ['a refund that succeeds and a dispute that is lost', [requested, succeeded], [report('needs_response'), report('lost')], 6],
    ['a refund that fails and a dispute that is lost', [requested, failed], [report('needs_response'), report('lost')], 6],
    ['a refund that succeeds, fails and is repeated, and a dispute that is lost and won', [requested, succeeded, failed, request('b', 30), end('b', 'succeeded')], [report('lost'), report('appeal_under_review'), report('won')], 56],
    ['a refund that fails and two disputes', [requested, failed], [report('lost', 40), report('lost', 80, { id: 'dp_2' })], 6],
  ])('end in the same order: %s', (_, refunds, disputes, count) => {
    const all = mixes(refunds, disputes)
    expect(all).toHaveLength(count)
    const results = all.map((steps) => {
      const { _id, ...order } = after(steps)
      return order
    })
    for (const result of results) expect(result).toEqual(results[0])
  })

  it('change nothing when they are settled twice', () => {
    const order = after([requested, report('lost'), succeeded])
    const before = structuredClone({ ...order, _id: null })
    settleMoney(order)
    expect({ ...order, _id: null }).toEqual(before)
  })
})

describe('what the version before stored', () => {
  it('is read as nothing lost, and blocks a refund only while the dispute is open', () => {
    const { lostAmount, ...old } = orderWith({ disputes: [{ id: 'dp_1', isOpen: true }] })
    expect(lostAmount).toBe(0)
    expect([lostAmountOf(old), restOf(old), isBlocked(old), refundableOf(old)]).toEqual([0, 100, true, 0])
    const closed = { ...old, disputes: [{ id: 'dp_1', isOpen: false }] }
    expect([lostAmountOf(closed), isBlocked(closed), refundableOf(closed)]).toEqual([0, false, 100])
  })

  it('does not free money that the bank took, when that version changed a refund and left lostAmount as it was', () => {
    const order = after([request('a', 30), report('lost')])
    Object.assign(order, { refundedAmount: 0, owedAmount: 30, lostAmount: 70 })
    expect([refundableOf(order), owedOf(order)]).toEqual([0, 0])
  })
})
