import { NOT_CHECKED_AT_STRIPE, type AdminOrderDTO, type DisputeDTO } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { answerText, disputedAmount } from '../../src/admin/orders/lib/disputeTexts.ts'
import { canRefund, canSettle, remainingOf, settledText } from '../../src/admin/orders/lib/refundable.ts'
import { dashboardUrl, isTestAmongReal } from '../../src/admin/orders/lib/testOrder.ts'

const NOW = Date.UTC(2027, 0, 1)
const dispute: DisputeDTO = { id: 'dp_1', state: 'open', amount: 3_490, currency: 'usd', dueBy: '2027-01-15T12:00:00.000Z', isRefundable: false }

describe('an open dispute', () => {
  it('says until when somebody has to answer', () => {
    expect(answerText(dispute, NOW)).toMatch(/^Answer in the Stripe Dashboard by Jan 1[56], 2027, /)
    expect(answerText({ ...dispute, dueBy: null }, NOW)).toBe('There is nothing to answer now.')
    expect(answerText({ ...dispute, dueBy: '2026-12-31T12:00:00.000Z' }, NOW)).toBe('You cannot answer any more.')
  })
  it('sends to the Dashboard when the shop knows nothing but that it is open', () => {
    const old = { ...dispute, amount: null, currency: null, dueBy: null }
    expect(answerText(old, NOW)).toBe('Look in the Stripe Dashboard whether you have to answer.')
    expect(disputedAmount(old)).toBe('the money')
  })
  it('is about an amount in its own currency', () => {
    expect(disputedAmount(dispute)).toBe('$34.90')
  })
})

describe('what an admin can pay back', () => {
  const order = {
    status: 'paid', paymentIntentId: 'pi_1', refunds: [], refundedAmount: 500, refundable: 2_000, totals: { total: 3_490 }, moneyBack: { owed: 0, isWaitingForBank: false },
  } as unknown as AdminOrderDTO

  it('is what the server says, and nothing while a dispute is in the way', () => {
    expect([remainingOf(order), canRefund(order)]).toEqual([2_000, true])
    expect(canRefund({ ...order, refundable: 0 })).toBe(false)
    expect(canRefund({ ...order, status: 'pendingPayment' })).toBe(false)
  })
  it('is the rest of the payment when the version before answers', () => {
    const { refundable: _, ...old } = order
    expect(remainingOf(old)).toBe(2_990)
  })
  it('is sent after it was recorded, but first somebody looks in the old account when the shop could not check it', () => {
    const event = (note: string) => ({ type: 'refundSucceeded', at: '', by: null, note }) as const
    const before = { ...order, personalDataRemovedAt: null, events: [event(NOT_CHECKED_AT_STRIPE)] }
    // An older record that could not be checked says nothing about this one.
    expect(settledText(before, { ...before, events: [...before.events, event('Bank transfer')] }, '€5.00'))
      .toBe('It is recorded. Now send €5.00 to the customer. They get an email that it comes another way.')
    const unchecked = { ...before, events: [...before.events, event(NOT_CHECKED_AT_STRIPE), event('Bank transfer')] }
    expect(settledText(before, unchecked, '€5.00')).toBe(
      'It is recorded, but the shop could not check it: the payment is in another Stripe account. Look there first. If the money did not go back already, send €5.00 to the customer. '
      + 'They get an email that it comes another way.')
    expect(settledText({ ...before, personalDataRemovedAt: '2026-12-01' }, unchecked, '€5.00')).not.toContain('email')
  })
  it('can be recorded only when something is owed and no bank decides', () => {
    const owed = { ...order.moneyBack, owed: 500 }
    expect(canSettle(order)).toBe(false)
    expect(canSettle({ ...order, moneyBack: owed })).toBe(true)
    expect(canSettle({ ...order, moneyBack: { ...owed, isWaitingForBank: true } })).toBe(false)
  })
})

describe('an order without real money', () => {
  const [live, test] = ['pk_live_1', 'pk_test_1']

  it('is one to point out only among real orders', () => {
    expect([isTestAmongReal({ isTest: true }, live), isTestAmongReal({ isTest: false }, live), isTestAmongReal({ isTest: true }, test)]).toEqual([true, false, false])
  })
  it('counts as a real one when the version before answers, which does not say it', () => {
    expect(isTestAmongReal({}, live)).toBe(false)
  })
  it('has its payment among the tests of the Dashboard, whatever the keys are now', () => {
    expect(dashboardUrl('pi_1', { isTest: true }, live)).toBe('https://dashboard.stripe.com/test/payments/pi_1')
    expect(dashboardUrl('pi_1', { isTest: false }, live)).toBe('https://dashboard.stripe.com/payments/pi_1')
    expect(dashboardUrl('pi_1', {}, test)).toBe('https://dashboard.stripe.com/test/payments/pi_1')
  })
})
