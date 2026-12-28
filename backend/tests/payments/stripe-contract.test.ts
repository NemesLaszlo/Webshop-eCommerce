import { CANCEL_REASONS, CURRENCIES } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import Stripe from 'stripe'
import { describe, expect, it, vi } from 'vitest'
import { readConfig } from '../../src/config.ts'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { HANDLED_EVENTS } from '../../src/services/payments/payment.service.ts'
import { idOf, isMissingRight, paidWithOf, statementSuffixOf, StripeGateway } from '../../src/services/payments/stripe.gateway.ts'
import { ADDRESS } from '../support/shop.ts'

/**
 * Whether the requests of the shop are right for the real API. They run against
 *  - `stripe-mock`, which checks them with Stripe's own API description, when STRIPE_MOCK_URL is set (CI does that)
 *  - a test account, when STRIPE_TEST_SECRET_KEY is set. Live keys are refused
 */
const { STRIPE_MOCK_URL: mockUrl, STRIPE_TEST_SECRET_KEY: testKey } = process.env

const order = (): OrderDocument => ({
  _id: new ObjectId(), number: '100001', shippingAddress: ADDRESS, currency: 'eur', totals: { items: 5_000, shipping: 990, tax: 1_273, total: 5_990 },
}) as OrderDocument

const createGateway = (secretKey: string, apiUrl = '', publishableKey = 'pk_test_1') => new StripeGateway({
  ...readConfig({ STRIPE_SECRET_KEY: secretKey, STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1', STRIPE_API_URL: apiUrl }).stripe, publishableKey,
}, 'Webshop')

describe.skipIf(!mockUrl)('stripe-mock', () => {
  it('accepts every request that the shop sends', async () => {
    const gateway = createGateway('sk_test_123', mockUrl)
    for (const [number, suffix] of [['100001', 'NO 100001'], ['9999999', 'NO 9999999']] as const) {
      expect(statementSuffixOf(number)).toBe(suffix)
      expect((await gateway.createIntent({ ...order(), number })).object).toBe('payment_intent')
    }
    expect((await gateway.getIntent('pi_1'))?.object).toBe('payment_intent')
    expect((await gateway.getIntentToShow('pi_1'))?.object).toBe('payment_intent')
    // A refused cancel reads the payment instead, which would hide that a request is wrong.
    const read = vi.spyOn(gateway, 'getIntent')
    for (const reason of CANCEL_REASONS) expect((await gateway.cancelIntent(`pi_${reason}`, reason))?.object).toBe('payment_intent')
    expect(read).not.toHaveBeenCalled()
    expect((await gateway.createRefund('pi_1', crypto.randomUUID(), 100)).object).toBe('refund')
    expect((await gateway.getRefund('re_1'))?.object).toBe('refund')
    expect((await gateway.getDispute('dp_1'))?.object).toBe('dispute')
    expect((await gateway.getCharge('ch_1')).object).toBe('charge')
    expect((await gateway.getBalanceTransaction('txn_1')).object).toBe('balance_transaction')
    expect(await gateway.findRefund('pi_1', crypto.randomUUID())).toBeNull()
    expect((await gateway.listRefunds('pi_1')).map(({ object }) => object)).toEqual(['refund'])
    const events: Stripe.Event[] = []
    await gateway.forEachEvent(HANDLED_EVENTS, new Date(Date.now() - 60_000), (event) => void events.push(event))
    expect(events).toMatchObject([{ object: 'event', type: expect.any(String) as string, created: expect.any(Number) as number }])
    for (const list of ['paymentIntents', 'charges', 'refunds', 'disputes', 'balanceTransactions', 'events'] as const) await gateway.readOne(list)
    // What `StripeCheck` reads of each.
    const check = await gateway.createCheckIntent(50_000, 'huf')
    expect(check).toMatchObject({ object: 'payment_intent', livemode: false, payment_method_types: expect.any(Array) as string[] })
    // Unlike Stripe, stripe-mock takes no publishable key.
    const customer = createGateway('sk_test_123', mockUrl, 'sk_test_1')
    expect((await customer.getIntentAsCustomer('pi_1', 'pi_1_secret_1')).object).toBe('payment_intent')
    expect((await gateway.listWebhookEndpoints())[0]).toMatchObject({
      url: expect.any(String) as string, status: expect.any(String) as string, enabled_events: expect.any(Array) as string[],
    })
    expect((await gateway.listPaymentMethodDomains('shop.example'))[0]).toMatchObject({ enabled: expect.any(Boolean) as boolean, apple_pay: { status: expect.any(String) as string } })
    expect(await gateway.getAccount()).toMatchObject({ object: 'account', charges_enabled: expect.any(Boolean) as boolean, settings: { payments: {} } })
    const [dispute, ...others] = await gateway.listDisputes('pi_1')
    expect(others).toEqual([])
    // What the shop stores of it.
    expect(dispute).toMatchObject({
      object: 'dispute', status: expect.any(String) as string, amount: expect.any(Number) as number, currency: expect.any(String) as string,
      is_charge_refundable: expect.any(Boolean) as boolean,
    })
    expect(dispute?.evidence_details).toHaveProperty('due_by')
  })
})

describe.skipIf(!testKey)('a Stripe test account', { timeout: 60_000 }, () => {
  if (testKey?.includes('_live_')) throw new Error('These tests are only for a test key.')
  const gateway = createGateway(testKey ?? 'sk_test_1')
  const stripe = new Stripe(testKey ?? 'sk_test_1')
  /** The key of a sandbox that nobody has claimed may read neither disputes nor fees. */
  const isUnclaimed = testKey?.startsWith('rkcs_') ?? false
  const pay = (id: string, card: string) => stripe.paymentIntents.confirm(id, { payment_method: card, return_url: 'https://example.com' })

  it('takes a payment and pays it back, each once', async () => {
    const sample = order()
    const [intent, again] = await Promise.all([gateway.createIntent(sample), gateway.createIntent(sample)])
    expect(again.id).toBe(intent.id)
    expect(intent).toMatchObject({ amount: 5_990, currency: 'eur', status: 'requires_payment_method', metadata: { orderId: sample._id.toHexString() }, livemode: false, statement_descriptor_suffix: 'NO 100001' })
    // The same key for something else. `createIntent` tells it by this kind of error.
    const changed = { ...sample, totals: { ...sample.totals, total: 6_000 } }
    await expect(gateway.createIntent(changed)).rejects.toMatchObject({ cause: { type: 'StripeIdempotencyError' } })

    await pay(intent.id, 'pm_card_visa')
    expect(await gateway.getIntent(intent.id)).toMatchObject({ status: 'succeeded', amount_received: 5_990 })
    // Too late to cancel: the answer is the payment as it is.
    expect((await gateway.cancelIntent(intent.id, 'expired'))?.status).toBe('succeeded')

    const refundId = crypto.randomUUID()
    const first = await gateway.createRefund(intent.id, refundId, 1_000)
    expect((await gateway.createRefund(intent.id, refundId, 1_000)).id).toBe(first.id)
    expect((await gateway.findRefund(intent.id, refundId))?.id).toBe(first.id)
    expect(await gateway.findRefund(intent.id, crypto.randomUUID())).toBeNull()
    expect((await gateway.listRefunds(intent.id)).map(({ id }) => id)).toEqual([first.id])
    expect(await gateway.getRefund(first.id)).toMatchObject({ amount: 1_000, status: 'succeeded', metadata: { refundId } })
    await expect(gateway.createRefund(intent.id, crypto.randomUUID(), 5_000)).rejects.toThrow(/greater than/)
  })

  it('tells how a payment was paid, what was paid back and where the receipt is', async () => {
    const intent = await gateway.createIntent(order())
    expect(intent.latest_charge).toBeNull()
    await pay(intent.id, 'pm_card_visa')
    await gateway.createRefund(intent.id, crypto.randomUUID(), 1_000)
    const chargeId = idOf((await gateway.getIntent(intent.id))?.latest_charge) ?? ''
    const charge = await gateway.getCharge(chargeId)
    expect(charge).toMatchObject({ status: 'succeeded', currency: 'eur', amount_captured: 5_990, amount_refunded: 1_000, disputed: false, outcome: { risk_level: 'normal' } })
    expect(charge.receipt_url).toMatch(/^https:\/\//)
    expect(paidWithOf(charge)).toEqual({ type: 'card', brand: 'visa', last4: '4242' })
    await expect(gateway.getCharge('ch_that_does_not_exist')).rejects.toMatchObject({ code: 'payment.unavailable' })
  })

  it.runIf(isUnclaimed)('tells that the key may not read the fee', async () => {
    const error: unknown = await gateway.getBalanceTransaction('txn_1').catch((problem: unknown) => problem)
    expect(isMissingRight(error)).toBe(true)
  })

  it.skipIf(isUnclaimed)('tells the fee, some time after the payment', async () => {
    const intent = await gateway.createIntent(order())
    const chargeId = idOf((await pay(intent.id, 'pm_card_visa')).latest_charge) ?? ''
    const readTransactionId = async () => idOf((await gateway.getCharge(chargeId)).balance_transaction)
    await expect.poll(readTransactionId, { timeout: 45_000, interval: 1_000 }).not.toBeNull()
    const { fee, net, amount } = await gateway.getBalanceTransaction((await readTransactionId()) ?? '')
    expect(fee).toBeGreaterThan(0)
    expect(net).toBe(amount - fee)
  })

  it('knows the last try of a payment when it was declined', async () => {
    const intent = await gateway.createIntent(order())
    await expect(pay(intent.id, 'pm_card_chargeDeclined')).rejects.toThrow(/declined/)
    const charge = await gateway.getCharge(idOf((await gateway.getIntent(intent.id))?.latest_charge) ?? '')
    expect(charge).toMatchObject({ status: 'failed', balance_transaction: null })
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

  it('opens a payment for a check that nobody can pay, in every currency of the shop', async () => {
    for (const currency of CURRENCIES) {
      const { id, status, client_secret: secret } = await gateway.createCheckIntent(50_000, currency)
      expect([currency, status, typeof secret]).toEqual([currency, 'requires_payment_method', 'string'])
      expect((await gateway.cancelIntent(id, 'shop'))?.status).toBe('canceled')
    }
  })

  it.skipIf(isUnclaimed)('tells the event of a payment, and none of another kind', async () => {
    const intent = await gateway.createIntent(order())
    await gateway.cancelIntent(intent.id, 'shop')
    const read = async () => {
      const events: Stripe.Event[] = []
      await gateway.forEachEvent(HANDLED_EVENTS, new Date(Date.now() - 5 * 60_000), (event) => void events.push(event))
      return events
    }
    await expect.poll(async () => (await read()).filter(({ data }) => 'id' in data.object && data.object.id === intent.id).map(({ type }) => type), { timeout: 45_000, interval: 1_000 })
      .toEqual(['payment_intent.canceled'])
  })

  it.skipIf(isUnclaimed)('knows a dispute that does not exist', async () => {
    expect(await gateway.getDispute('dp_that_does_not_exist')).toBeNull()
  })

  it.skipIf(isUnclaimed)('lists no dispute for a payment without one', async () => {
    const intent = await gateway.createIntent(order())
    await pay(intent.id, 'pm_card_visa')
    expect(await gateway.listDisputes(intent.id)).toEqual([])
  })
})
