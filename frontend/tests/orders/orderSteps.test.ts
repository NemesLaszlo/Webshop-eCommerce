import type { OrderDTO } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { toSteps } from '../../src/orders/lib/orderSteps.ts'

const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`
const order: OrderDTO = {
  id: '0'.repeat(24), number: '100001', status: 'pendingPayment', currency: 'eur', itemCount: 1, createdAt: at(1), lines: [], totals: { items: 2_500, shipping: 990, tax: 742, total: 3_490 },
  taxPercent: 27, shippingAddress: { name: 'Anna Kiss', line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' }, policies: null, reservedUntil: null,
  isPaymentProcessing: false, paymentError: null, paidAt: null, paidWith: null, isToBeShipped: false, shipment: null, deliveredAt: null, cancelledAt: null, cancelReason: null, refundedAmount: 0,
  moneyBack: { paid: 0, paidOutside: 0, pending: 0, owed: 0, reversed: 0, isWaitingForBank: false }, withdrawal: null,
}
const paid = { ...order, status: 'paid', paidAt: at(2), isToBeShipped: true } satisfies OrderDTO
const shipped = { ...paid, status: 'shipped', isToBeShipped: false, shipment: { carrier: 'GLS', trackingNumber: '', shippedAt: at(3) } } satisfies OrderDTO

/** The names of the steps, those that are still to come in brackets, each with its date or note. */
const read = (value: OrderDTO) => toSteps(value).map(({ name, at: date, note, isDone }) => [isDone ? name : `(${name})`, date ?? note].filter(Boolean).join(' '))

describe('the steps of an order', () => {
  it('show what happened and what is still to come', () => {
    expect(read(order)).toEqual([`Ordered ${at(1)}`, '(Paid)', '(Shipped)', '(Delivered)'])
    expect(read(paid)).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, '(Shipped)', '(Delivered)'])
    expect(read(shipped)).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, `Shipped ${at(3)}`, '(Delivered)'])
    expect(read({ ...shipped, status: 'delivered', deliveredAt: at(4) })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, `Shipped ${at(3)}`, `Delivered ${at(4)}`])
  })
  it('go on for a paid order while the shop looks at a withdrawal, and stop only when it is not shipped after all', () => {
    const withdrawal = { statedAt: at(3), email: 'anna@example.com', productIds: null, closedAt: null }
    const waiting = { ...paid, isToBeShipped: false, withdrawal }
    expect(read(waiting)).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, '(Shipped)', '(Delivered)'])
    expect(read({ ...waiting, withdrawal: { ...withdrawal, closedAt: at(4) } })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, 'Not shipped'])
  })
  it('promise nothing after the end', () => {
    expect(read({ ...order, status: 'cancelled', cancelledAt: at(2), cancelReason: 'expired' })).toEqual([`Ordered ${at(1)}`, `Canceled, not paid in time ${at(2)}`])
    expect(read({ ...paid, isToBeShipped: false })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, 'Not shipped'])
    const moneyBack = { ...order.moneyBack, paid: 3_490 }
    expect(read({ ...paid, status: 'refunded', moneyBack })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, 'Refunded €34.90'])
    expect(read({ ...shipped, status: 'refunded', moneyBack })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, `Shipped ${at(3)}`, 'Refunded €34.90'])
    // The bank took all of it, and the shop paid nothing back itself.
    expect(read({ ...paid, status: 'refunded', moneyBack: { ...order.moneyBack, reversed: 3_490 } })).toEqual([`Ordered ${at(1)}`, `Paid ${at(2)}`, 'Refunded €34.90'])
  })
})
