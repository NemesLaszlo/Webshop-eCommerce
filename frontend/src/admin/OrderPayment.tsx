import { api, type AdminOrderDTO, type Currency, type RefundDTO, type RefundStatus } from '@webshop/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { CircleAlert, Clock, CreditCard } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api/client.ts'
import { read, useConfig } from '../api/queries.ts'
import { formatDateTime, REFUND_NAMES, useMoney } from '../lib/format.ts'
import { paidWithText } from '../lib/paidWith.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/serverErrors.ts'
import { Button, ErrorNote, OutsideLink } from '../ui/controls.tsx'
import { Loading, Section } from '../ui/page.tsx'
import { whenOld } from '../ui/styles.ts'
import { Badge } from '../ui/toned.tsx'
import { STATUS_LOOKS, type Look } from '../ui/tones.ts'
import { DetailRow } from './DetailRow.tsx'
import { PaymentDetails } from './PaymentDetails.tsx'

const REFUND_LOOKS: Record<RefundStatus, Look> = {
  pending: { tone: 'amber', icon: Clock }, succeeded: STATUS_LOOKS.refunded, failed: { tone: 'red', icon: CircleAlert },
}

/** The payment as Stripe has it now, and every refund of it. */
export function OrderPayment({ order }: { order: AdminOrderDTO }) {
  const money = useMoney(order.currency)
  const request = { params: { id: order.id } }
  const payment = useQuery({
    ...read(api.admin.orderPayment, request),
    // Whatever changes the payment, such as a refund, is also an event of the order. Then it is read again.
    queryKey: [api.admin.orderPayment.path, request, order.events.length],
    queryFn: ({ signal }) => call(api.admin.orderPayment, request, signal).catch(reword({ 'generic.too_many_requests': TOO_MANY_PAYMENT_CALLS })),
    placeholderData: keepPreviousData,
    // Read each time the page is opened, but not each time its window gets the focus: that would be up to three requests to Stripe.
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
  /** For somebody who does not see the numbers change. An error is read aloud by itself. */
  const [result, setResult] = useState('')
  const refresh = async () => {
    setResult('')
    const { isSuccess } = await payment.refetch()
    if (isSuccess) setResult('The payment is up to date.')
  }
  return (
    <Section title="Payment" icon={CreditCard}>
      <div className="space-y-3 text-sm">
        <div aria-busy={payment.isFetching} className={whenOld(payment.isPlaceholderData)}>
          {/* The error first: what was read before it may be wrong by now. */}
          {payment.error ? (
            <div className="space-y-3">
              <ErrorNote>{payment.error.message}</ErrorNote>
              {order.paidWith && <dl><DetailRow name="Payment method">{paidWithText(order.paidWith)}</DetailRow></dl>}
            </div>
          ) : payment.data ? <PaymentDetails order={order} payment={payment.data} /> : <Loading />}
        </div>
        {order.isPaymentProcessing && <p>The bank is still working on this payment.</p>}
        {order.paymentError && order.status === 'pendingPayment' && <p>The last payment attempt failed: {order.paymentError}</p>}
        {/* Not `payment.error`: that is gone while it is read again, and the focus would go with the button. */}
        {(order.paymentIntentId || payment.errorUpdateCount > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line pt-3">
            {order.paymentIntentId && <StripeLink paymentIntentId={order.paymentIntentId} />}
            <Button isBusy={payment.isFetching} onClick={() => void refresh()}>Refresh</Button>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">{result}</p>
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
    <OutsideLink href={`https://dashboard.stripe.com/${mode}payments/${encodeURIComponent(paymentIntentId)}`}>Open in the Stripe Dashboard</OutsideLink>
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
