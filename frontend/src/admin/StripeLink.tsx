import { useConfig } from '../api/queries.ts'
import { OutsideLink } from '../ui/controls.tsx'

/** To the payment of an order in the Stripe Dashboard, where its refunds and disputes are too. */
export function StripeLink({ paymentIntentId, className }: { paymentIntentId: string; className?: string | undefined }) {
  const { stripePublishableKey } = useConfig()
  const mode = stripePublishableKey.startsWith('pk_live_') ? '' : 'test/'
  return (
    <OutsideLink href={`https://dashboard.stripe.com/${mode}payments/${encodeURIComponent(paymentIntentId)}`} className={className}>Open in the Stripe Dashboard</OutsideLink>
  )
}
