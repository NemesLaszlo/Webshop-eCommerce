import type { OrderDTO, OrderStatus } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { isDayOver, isReplaced, openWithdrawal, splitLines, withdrawalState, withdrawnLines } from '../../src/lib/withdrawal.ts'

const line = (productId: string) => ({ productId, slug: 'mug', name: 'Mug', imageId: null, unitPrice: 2_500, quantity: 1 })
const order: OrderDTO = {
  id: '0'.repeat(24), number: '100001', status: 'paid', currency: 'eur', itemCount: 2, createdAt: '2026-12-01T10:00:00.000Z', lines: [line('a'), line('b')],
  totals: { items: 5_000, shipping: 0, tax: 1_063, total: 5_000 }, taxPercent: 27, policies: null, reservedUntil: null,
  shippingAddress: { name: 'Anna Kiss', line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' },
  isPaymentProcessing: false, paymentError: null, paidAt: null, paidWith: null, isToBeShipped: true, shipment: null, deliveredAt: null, cancelledAt: null, cancelReason: null, refundedAmount: 0,
  moneyBack: { paid: 0, paidOutside: 0, pending: 0, owed: 0, reversed: 0, isWaitingForBank: false }, withdrawal: null,
}
const open = { statedAt: '2026-12-10T10:00:00.000Z', email: 'anna@example.com', productIds: null, closedAt: null }
const closed = { ...open, closedAt: '2026-12-11T10:00:00.000Z' }
const state = (status: OrderStatus, withdrawal: OrderDTO['withdrawal'] = null, isPaymentProcessing = false) => withdrawalState({ ...order, status, withdrawal, isPaymentProcessing })

describe('withdrawing from an order', () => {
  it.each(['paid', 'shipped', 'delivered'] as const)('is possible when it is %s, again after a request was closed, and not twice', (status) => {
    expect(state(status)).toBe('possible')
    expect(state(status, closed)).toBe('possible')
    expect(state(status, open)).toBe('open')
  })
  it('is possible for the other items while a part is open', () => {
    const part = { ...open, productIds: ['b'] }
    expect(state('paid', part)).toBe('possible')
    expect(state('refunded', part)).toBe('open')
    const [a, b] = order.lines
    expect(splitLines({ ...order, withdrawal: part })).toEqual({ withdrawn: [b], left: [a] })
    expect(splitLines({ ...order, withdrawal: open })).toEqual({ withdrawn: [a, b], left: [] })
    // The shop closed it, so the customer can state all of it again.
    for (const withdrawal of [null, { ...part, closedAt: closed.closedAt }]) expect(splitLines({ ...order, withdrawal })).toEqual({ withdrawn: [], left: [a, b] })
  })
  it('names the reason when it is not possible', () => {
    expect(state('pendingPayment')).toBe('unpaid')
    expect(state('pendingPayment', null, true)).toBe('bankIsWorking')
    expect(state('cancelled')).toBe('cancelled')
    expect(state('refunded')).toBe('refunded')
    expect(state('refunded', closed)).toBe('refunded')
    // The customer reads that the statement arrived, and the order page says that the money went back.
    expect(state('refunded', open)).toBe('open')
  })
  it('is for the whole order, or for the lines that it names', () => {
    expect(withdrawnLines(order.lines, null)).toBeNull()
    expect(withdrawnLines(order.lines, ['b'])).toEqual([order.lines[1]])
  })
})

it('no statement is open without one, or once it is closed', () => {
  expect(openWithdrawal({ withdrawal: open })).toBe(open)
  expect(openWithdrawal({ withdrawal: closed })).toBeNull()
  expect(openWithdrawal({ withdrawal: null })).toBeNull()
})

it('a statement without the name of an admin was replaced, not closed', () => {
  expect(isReplaced({ closedAt: closed.closedAt, closedBy: null })).toBe(true)
  expect(isReplaced({ closedAt: closed.closedAt, closedBy: 'Admin' })).toBe(false)
  expect(isReplaced({ closedAt: null, closedBy: null })).toBe(false)
})

it('the day to pay back by is over at midnight, not at the hour of the statement', () => {
  const due = new Date(2027, 0, 9, 15, 3)
  expect(isDayOver(due.toISOString(), new Date(2027, 0, 9, 23, 59))).toBe(false)
  expect(isDayOver(due.toISOString(), new Date(2027, 0, 10, 0, 0))).toBe(true)
})
