import type { AdminOrderDTO, DisputeDTO } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { answerText, disputedAmount } from '../src/admin/disputeTexts.ts'
import { canRefund, canSettle, remainingOf } from '../src/admin/refundable.ts'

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
  it('can be recorded only when something is owed and no bank decides', () => {
    const owed = { ...order.moneyBack, owed: 500 }
    expect(canSettle(order)).toBe(false)
    expect(canSettle({ ...order, moneyBack: owed })).toBe(true)
    expect(canSettle({ ...order, moneyBack: { ...owed, isWaitingForBank: true } })).toBe(false)
  })
})
