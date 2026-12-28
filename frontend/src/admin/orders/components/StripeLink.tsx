import type { AdminOrderDTO } from '@webshop/shared'
import { useConfig } from '../../../api/queries.ts'
import { OutsideLink } from '../../../ui/controls.tsx'
import { dashboardUrl } from '../lib/testOrder.ts'

/** To the payment of an order in the Stripe Dashboard, where its refunds and disputes are too. Nothing for an order without a payment. */
export function StripeLink({ order, className }: { order: AdminOrderDTO; className?: string | undefined }) {
  const { stripePublishableKey } = useConfig()
  if (!order.paymentIntentId) return null
  return <OutsideLink href={dashboardUrl(order.paymentIntentId, order, stripePublishableKey)} className={className}>Open in the Stripe Dashboard</OutsideLink>
}
