import { FlaskConical } from 'lucide-react'
import { useConfig } from '../../../api/queries.ts'
import type { Look } from '../../../ui/tones.ts'

export const TEST_LOOK: Look = { tone: 'blue', icon: FlaskConical }

/** The version before does not send `isTest`. It can still answer while the shop is being updated. */
interface MaybeTest { isTest?: boolean }

/** Whether an order without real money is among real ones. In a shop with test keys, all orders are tests, and nothing has to say so. */
export const isTestAmongReal = ({ isTest = false }: MaybeTest, publishableKey: string): boolean => isTest && publishableKey.startsWith('pk_live_')

export const useIsTestAmongReal = (order: MaybeTest): boolean => isTestAmongReal(order, useConfig().stripePublishableKey)

/** Where Stripe has a payment. The order knows it better than the keys of the shop, which can have changed since. */
export const dashboardUrl = (paymentIntentId: string, { isTest = false }: MaybeTest, publishableKey: string): string =>
  `https://dashboard.stripe.com/${isTest || !publishableKey.startsWith('pk_live_') ? 'test/' : ''}payments/${encodeURIComponent(paymentIntentId)}`
