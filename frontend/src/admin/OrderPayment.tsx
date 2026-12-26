import type { AdminOrderDTO, Currency, RefundDTO, RefundStatus } from '@webshop/shared'
import { CircleAlert, CircleCheck, Clock, CreditCard, ExternalLink } from 'lucide-react'
import { useConfig } from '../api/queries.ts'
import { formatDateTime, REFUND_NAMES, useMoney } from '../lib/format.ts'
import { Section } from '../ui/page.tsx'
import { LINK } from '../ui/styles.ts'
import { Badge } from '../ui/toned.tsx'
import type { Look } from '../ui/tones.ts'

const REFUND_LOOKS: Record<RefundStatus, Look> = {
  pending: { tone: 'amber', icon: Clock }, succeeded: { tone: 'green', icon: CircleCheck }, failed: { tone: 'red', icon: CircleAlert },
}

/** The payment at Stripe and every refund of it. */
export function OrderPayment({ order }: { order: AdminOrderDTO }) {
  const money = useMoney(order.currency)
  return (
    <Section title="Payment" icon={CreditCard}>
      <div className="space-y-2 text-sm">
        {order.paymentIntentId ? <StripeLink paymentIntentId={order.paymentIntentId} /> : <p className="text-muted">There is no payment at Stripe for this order.</p>}
        {order.isPaymentProcessing && <p>The bank is still working on this payment.</p>}
        {order.paymentError && order.status === 'pendingPayment' && <p>The last payment attempt failed: {order.paymentError}</p>}
      </div>
      {order.refunds.length > 0 && (
        <>
          <h3 className="mt-5 mb-2 font-heading font-bold">Refunds</h3>
          {/* Not in the entry that failed: a later refund may have paid it by now. */}
          {order.moneyBack.owed > 0 && <p className="mb-3 text-sm font-medium text-danger">The customer is still owed {money(order.moneyBack.owed)}. Start a new refund.</p>}
          <ul className="space-y-2">
            {order.refunds.toReversed().map((refund) => <Refund key={refund.id} refund={refund} currency={order.currency} />)}
          </ul>
        </>
      )}
    </Section>
  )
}

function StripeLink({ paymentIntentId }: { paymentIntentId: string }) {
  const { stripePublishableKey } = useConfig()
  const mode = stripePublishableKey.startsWith('pk_live_') ? '' : 'test/'
  return (
    <a href={`https://dashboard.stripe.com/${mode}payments/${encodeURIComponent(paymentIntentId)}`} target="_blank" rel="noreferrer" className={`${LINK} [overflow-wrap:anywhere]`}>
      {paymentIntentId}<ExternalLink size={14} aria-hidden className="ml-1 inline align-[-0.125em]" /><span className="sr-only"> in the Stripe Dashboard, opens a new tab</span>
    </a>
  )
}

function Refund({ refund, currency }: { refund: RefundDTO; currency: Currency }) {
  const money = useMoney(currency)
  const isFailed = refund.status === 'failed'
  return (
    <li className={`rounded-md border px-3 py-2.5 text-sm ${isFailed ? 'border-danger' : 'border-line'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="font-medium tabular-nums">{money(refund.amount)}</p>
        <Badge look={REFUND_LOOKS[refund.status]}>{REFUND_NAMES[refund.status]}</Badge>
      </div>
      <p className="mt-0.5 text-muted [overflow-wrap:anywhere]">{formatDateTime(refund.createdAt)}. {refund.reason}</p>
      {isFailed && (
        <p className="mt-1.5">This refund failed. The reason is in the history.</p>
      )}
    </li>
  )
}
