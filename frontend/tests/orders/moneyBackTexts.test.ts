import type { OrderDTO, OrderStatus } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { moneyBackTexts } from '../../src/orders/lib/moneyBackTexts.ts'

const NOTHING = { paid: 0, paidOutside: 0, pending: 0, owed: 0, reversed: 0, isWaitingForBank: false }
const read = (status: OrderStatus, moneyBack: Partial<OrderDTO['moneyBack']> = {}) =>
  moneyBackTexts({ status, currency: 'eur', totals: { items: 10_000, shipping: 0, tax: 0, total: 10_000 }, moneyBack: { ...NOTHING, ...moneyBack } })

describe('what the customer reads about money that went back', () => {
  it('is nothing for an ordinary order', () => {
    expect(read('paid')).toEqual([])
  })
  it('names what the bank took, all of it or a part', () => {
    expect(read('refunded', { reversed: 10_000 })).toEqual(['Your bank took the payment back.'])
    expect(read('paid', { reversed: 3_000 })).toEqual(['Your bank took back €30.00 of this payment.'])
    expect(read('refunded', { paid: 4_000, reversed: 6_000 })).toEqual([
      'Your bank took back €60.00 of this payment.', 'We paid back €40.00. Your bank may need 5 to 10 business days until you see it.',
    ])
  })
  it('does not send anybody to their payment for money that comes another way', () => {
    expect(read('refunded', { paid: 10_000, paidOutside: 10_000 })).toEqual(['€100.00 goes back to you another way, not through your payment.'])
    expect(read('refunded', { paid: 10_000, paidOutside: 4_000 })).toEqual([
      'We paid back €60.00. Your bank may need 5 to 10 business days until you see it.', '€40.00 goes back to you another way, not through your payment.',
    ])
  })
  it('promises no new refund while the bank decides', () => {
    expect(read('paid', { owed: 2_000 })).toEqual(['A refund did not work, so we still owe you €20.00 and have to send it again. You do not have to do anything.'])
    expect(read('paid', { owed: 2_000, isWaitingForBank: true })).toEqual(['Your bank is looking at this payment. What we owe you waits for its decision.'])
    expect(read('paid', { pending: 3_000 })).toEqual(['A refund of €30.00 is on its way. We send you an email when it is paid back.'])
  })
  it('says of a canceled order whether a payment came after its end', () => {
    expect(read('cancelled')).toEqual(['We did not receive any money for it.'])
    expect(read('cancelled', { reversed: 10_000 })).toEqual(['Your payment came after that. Your bank took it back.'])
    expect(read('cancelled', { owed: 10_000, isWaitingForBank: true })).toEqual([
      'Your payment came after that.', 'Your bank is looking at this payment. What we owe you waits for its decision.',
    ])
    expect(read('cancelled', { reversed: 3_000, paid: 7_000 })[0]).toBe('Your payment came after that.')
  })
  it('works with the answer of the version before', () => {
    const { paid, pending, owed } = NOTHING
    const order = { status: 'paid', currency: 'eur', totals: { items: 10_000, shipping: 0, tax: 0, total: 10_000 }, moneyBack: { paid: 500, pending, owed } as OrderDTO['moneyBack'] } as const
    expect(moneyBackTexts(order)).toEqual(['We paid back €5.00. Your bank may need 5 to 10 business days until you see it.'])
    expect(moneyBackTexts({ ...order, moneyBack: { ...order.moneyBack, paid } })).toEqual([])
  })
})
