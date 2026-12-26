import { CANCEL_REASONS } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import Stripe from 'stripe'
import { describe, expect, it, vi } from 'vitest'
import { readConfig } from '../src/config.ts'
import type { OrderDocument } from '../src/database/documents.ts'
import { StripeGateway } from '../src/orders/stripe.gateway.ts'
import { ADDRESS } from './support/shop.ts'

/**
 * Whether the requests of the shop are right for the real API. They run against
 *  - `stripe-mock`, which checks them with Stripe's own API description, when STRIPE_MOCK_URL is set (CI does that)
 *  - a test account, when STRIPE_TEST_SECRET_KEY is set. Live keys are refused
 */
const { STRIPE_MOCK_URL: mockUrl, STRIPE_TEST_SECRET_KEY: testKey } = process.env

const order = (): OrderDocument => ({
  _id: new ObjectId(), number: '100001', shippingAddress: ADDRESS, currency: 'eur', totals: { items: 5_000, shipping: 990, tax: 1_273, total: 5_990 },
}) as OrderDocument

const createGateway = (secretKey: string, apiUrl = '') => new StripeGateway(readConfig({
  STRIPE_SECRET_KEY: secretKey, STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1', STRIPE_API_URL: apiUrl,
}))

describe.skipIf(!mockUrl)('stripe-mock', () => {
  it('accepts every request that the shop sends', async () => {
    const gateway = createGateway('sk_test_123', mockUrl)
    expect((await gateway.createIntent(order())).object).toBe('payment_intent')
    expect((await gateway.getIntent('pi_1'))?.object).toBe('payment_intent')
    // A refused cancel reads the payment instead, which would hide that a request is wrong.
    const read = vi.spyOn(gateway, 'getIntent')
    for (const reason of CANCEL_REASONS) expect((await gateway.cancelIntent(`pi_${reason}`, reason))?.object).toBe('payment_intent')
    expect(read).not.toHaveBeenCalled()
    expect((await gateway.createRefund('pi_1', crypto.randomUUID(), 100)).object).toBe('refund')
    expect((await gateway.getRefund('re_1'))?.object).toBe('refund')
    expect((await gateway.getDispute('dp_1'))?.object).toBe('dispute')
    expect(await gateway.findRefund('pi_1', crypto.randomUUID())).toBeNull()
  })
})

describe.skipIf(!testKey)('a Stripe test account', { timeout: 60_000 }, () => {
  if (testKey?.includes('_live_')) throw new Error('These tests are only for a test key.')
  const gateway = createGateway(testKey ?? 'sk_test_1')
  const stripe = new Stripe(testKey ?? 'sk_test_1')
  const pay = (id: string, card: string) => stripe.paymentIntents.confirm(id, { payment_method: card, return_url: 'https://example.com' })

  it('takes a payment and pays it back, each once', async () => {
    const sample = order()
    const [intent, again] = await Promise.all([gateway.createIntent(sample), gateway.createIntent(sample)])
    expect(again.id).toBe(intent.id)
    expect(intent).toMatchObject({ amount: 5_990, currency: 'eur', status: 'requires_payment_method', metadata: { orderId: sample._id.toHexString() } })

    await pay(intent.id, 'pm_card_visa')
    expect(await gateway.getIntent(intent.id)).toMatchObject({ status: 'succeeded', amount_received: 5_990 })
    // Too late to cancel: the answer is the payment as it is.
    expect((await gateway.cancelIntent(intent.id, 'expired'))?.status).toBe('succeeded')

    const refundId = crypto.randomUUID()
    const first = await gateway.createRefund(intent.id, refundId, 1_000)
    expect((await gateway.createRefund(intent.id, refundId, 1_000)).id).toBe(first.id)
    expect((await gateway.findRefund(intent.id, refundId))?.id).toBe(first.id)
    expect(await gateway.findRefund(intent.id, crypto.randomUUID())).toBeNull()
    expect(await gateway.getRefund(first.id)).toMatchObject({ amount: 1_000, status: 'succeeded', metadata: { refundId } })
    await expect(gateway.createRefund(intent.id, crypto.randomUUID(), 5_000)).rejects.toThrow(/greater than/)
  })

  it('reports a declined card and can be paid with another one', async () => {
    const intent = await gateway.createIntent(order())
    await expect(pay(intent.id, 'pm_card_chargeDeclined')).rejects.toThrow(/declined/)
    expect(await gateway.getIntent(intent.id)).toMatchObject({ status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } })
    expect((await pay(intent.id, 'pm_card_visa')).status).toBe('succeeded')
  })

  it('waits for the approval of the bank', async () => {
    const intent = await gateway.createIntent(order())
    expect((await pay(intent.id, 'pm_card_threeDSecure2Required')).status).toBe('requires_action')
  })

  it.each([
    ['customer', 'requested_by_customer'], ['expired', 'abandoned'], ['newCheckout', 'duplicate'], ['shop', null],
  ] as const)('cancels a payment with the reason %s, and doing it twice is fine', async (reason, atStripe) => {
    const intent = await gateway.createIntent(order())
    expect(await gateway.cancelIntent(intent.id, reason)).toMatchObject({ status: 'canceled', cancellation_reason: atStripe })
    expect((await gateway.cancelIntent(intent.id, reason))?.status).toBe('canceled')
  })

  it('knows a payment that does not exist and one that is too small', async () => {
    expect(await gateway.getIntent('pi_that_does_not_exist')).toBeNull()
    expect(await gateway.getRefund('re_that_does_not_exist')).toBeNull()
    await expect(gateway.createIntent({ ...order(), totals: { items: 1, shipping: 0, tax: 0, total: 1 } })).rejects.toMatchObject({ code: 'payment.amount_too_small' })
  })

  // The key of a sandbox that nobody has claimed must not read disputes.
  it.skipIf(testKey?.startsWith('rkcs_'))('knows a dispute that does not exist', async () => {
    expect(await gateway.getDispute('dp_that_does_not_exist')).toBeNull()
  })
})
