import { formatMoney, type OrderDTO } from '@webshop/shared'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { focusMain } from '../lib/focus.ts'
import { formatDate, formatTime } from '../lib/format.ts'
import { ButtonLink } from '../ui/controls.tsx'
import { CARD } from '../ui/styles.ts'
import { PaymentForm } from '../shop/PaymentForm.tsx'
import { CANCEL_REASONS } from './cancelReasons.ts'
import { CancelOrder } from './CancelOrder.tsx'

/** Where the order is now, and what the customer can do about it. */
export function OrderState({ order }: { order: OrderDTO }) {
  // The order itself only says that the shop cancelled it. Why is known here, right after the try to pay.
  const [isTooSmall, setTooSmall] = useState(false)
  const isPayable = order.status === 'pendingPayment' && !order.isPaymentProcessing && !isTooSmall
  const wasPayable = useRef(isPayable)
  useEffect(() => {
    // The form is gone and the focus with it. Somebody who reads another part of the page stays there.
    if (wasPayable.current && !isPayable && document.activeElement === document.body) focusMain()
    wasPayable.current = isPayable
  }, [isPayable])

  return (
    <section aria-labelledby="state" className={`${CARD} min-w-0 space-y-4 p-4 sm:p-5`}>
      <h2 id="state" className="sr-only">Status</h2>
      <div role="status" className="space-y-2 text-sm">{isTooSmall ? TOO_SMALL : describe(order)}</div>
      {isPayable && (
        <>
          <PaymentForm order={order} onTooSmall={() => setTooSmall(true)} />
          <div className="border-t border-line pt-4"><CancelOrder order={order} /></div>
        </>
      )}
      {isTooSmall
        ? <ButtonLink to="/cart" look="primary">To the cart</ButtonLink>
        : (order.status === 'cancelled' || order.status === 'refunded') && <ButtonLink to="/">To the products</ButtonLink>}
    </section>
  )
}

const lead = (text: string) => <p className="text-base font-medium">{text}</p>

const TOO_SMALL = (
  <>
    {lead('This order is too small to be paid online, so we cancelled it.')}
    <p>You were not charged. The products are in your cart again. Add something to them and order once more.</p>
  </>
)

function describe(order: OrderDTO): ReactNode {
  const { shipment, reservedUntil } = order
  switch (order.status) {
    case 'pendingPayment':
      return order.isPaymentProcessing
        ? <>{lead('Your bank is working on the payment.')}<p>This can take a while. You can close this page: we send you an email when the payment is there.</p></>
        : <>{lead('This order is waiting for your payment.')}{reservedUntil && <p className="text-muted">We hold the products until {formatTime(reservedUntil)}.</p>}</>
    case 'paid':
      return <>{lead('Thank you. We received your payment.')}<p>We send you an email when the parcel is on its way.</p></>
    case 'shipped':
      return (
        <>
          {lead('Your parcel is on its way.')}
          {shipment && <p className="[overflow-wrap:anywhere]">Shipped with {shipment.carrier} on {formatDate(shipment.shippedAt)}.{shipment.trackingNumber && ` Tracking number: ${shipment.trackingNumber}`}</p>}
        </>
      )
    case 'delivered':
      return (
        <>
          {lead(order.deliveredAt ? `Delivered on ${formatDate(order.deliveredAt)}.` : 'Delivered.')}
          <p>You can review the products on their pages.</p>
        </>
      )
    case 'cancelled':
      return (
        <>
          {lead('This order was cancelled.')}
          {order.cancelReason && <p>{CANCEL_REASONS[order.cancelReason].text}</p>}
          {/* Money goes back only when a payment arrived after the end. */}
          <p>{order.refundedAmount > 0 ? `Your payment came after that. We paid back ${formatMoney(order.refundedAmount, order.currency)}.` : 'We did not receive any money for it.'}</p>
        </>
      )
    case 'refunded':
      return <>{lead('This order was refunded.')}<p>We paid back {formatMoney(order.refundedAmount, order.currency)}. Your bank may need 5 to 10 days until you see it.</p></>
  }
}
