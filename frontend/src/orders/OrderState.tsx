import { formatMoney, type OrderDTO } from '@webshop/shared'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { focusMain } from '../lib/focus.ts'
import { formatTime } from '../lib/format.ts'
import { openWithdrawal } from '../lib/withdrawal.ts'
import { ButtonLink } from '../ui/controls.tsx'
import { Section } from '../ui/page.tsx'
import { HEADING } from '../ui/styles.ts'
import { CANCEL_TEXTS } from './cancelReasons.ts'
import { CancelOrder } from './CancelOrder.tsx'
import { PaymentForm } from './PaymentForm.tsx'
import { isPayable } from './useOrder.ts'

/** Where the order is now, and what the customer can do about it. */
export function OrderState({ order }: { order: OrderDTO }) {
  // The order itself only says that the shop cancelled it. Why is known here, right after the try to pay.
  const [isTooSmall, setTooSmall] = useState(false)
  const isOpen = isPayable(order) && !isTooSmall
  const wasOpen = useRef(isOpen)
  useEffect(() => {
    // The form is gone and the focus with it. Somebody who reads another part of the page stays there.
    if (wasOpen.current && !isOpen && document.activeElement === document.body) focusMain()
    wasOpen.current = isOpen
  }, [isOpen])

  return (
    <Section title="Status" isTitleHidden className="space-y-4">
      <div role="status" className="space-y-2 text-sm">{isTooSmall ? TOO_SMALL : <>{describe(order)}<MoneyBack order={order} /></>}</div>
      {isOpen && (
        <>
          <PaymentForm order={order} onTooSmall={() => setTooSmall(true)} />
          <div className="border-t border-line pt-4"><CancelOrder order={order} /></div>
        </>
      )}
      {isTooSmall
        ? <ButtonLink to="/cart" look="primary">Go to cart</ButtonLink>
        : (order.status === 'cancelled' || order.status === 'refunded') && <ButtonLink to="/">Browse products</ButtonLink>}
    </Section>
  )
}

const lead = (text: string) => <p className={HEADING}>{text}</p>

const TOO_SMALL = (
  <>
    {lead('This order is too small to be paid online, so we canceled it.')}
    <p>You were not charged. The products are in your cart again. Add something to them and order once more.</p>
  </>
)

/** What came back of the money, what is on its way, and what did not arrive. */
function MoneyBack({ order: { moneyBack: { paid, pending, owed }, currency } }: { order: OrderDTO }) {
  const money = (amount: number) => formatMoney(amount, currency)
  return (
    <>
      {paid > 0 && <p>We paid back {money(paid)}. Your bank may need 5 to 10 business days until you see it.</p>}
      {pending > 0 && <p>A refund of {money(pending)} is on its way. We send you an email when it is paid back.</p>}
      {owed > 0 && <p>A refund did not work, so we still owe you {money(owed)} and have to send it again. You do not have to do anything.</p>}
    </>
  )
}

function describe(order: OrderDTO): ReactNode {
  const { shipment, reservedUntil, moneyBack: { paid, pending, owed } } = order
  switch (order.status) {
    case 'pendingPayment':
      return order.isPaymentProcessing
        ? <>{lead('Your bank is working on the payment.')}<p>This can take a while. You can close this page: we send you an email when the payment is there.</p></>
        : <>{lead('This order is waiting for your payment.')}{reservedUntil && <p className="text-muted">We hold the products until {formatTime(reservedUntil)}.</p>}</>
    case 'paid':
      if (openWithdrawal(order)) return lead('This order is not sent while the shop looks at your withdrawal.')
      if (!order.isToBeShipped) return lead('This order will not be shipped.')
      return <>{lead('Thank you. We received your payment.')}<p>We send you an email when the parcel is on its way.</p></>
    case 'shipped':
      return (
        <>
          {lead('Your parcel is on its way.')}
          {shipment && <p className="[overflow-wrap:anywhere]">Shipped with {shipment.carrier}.{shipment.trackingNumber && ` Tracking number: ${shipment.trackingNumber}`}</p>}
        </>
      )
    case 'delivered':
      return <>{lead('Your parcel was delivered.')}<p>You can review the products on their pages.</p></>
    case 'cancelled':
      return (
        <>
          {lead('This order was canceled.')}
          {order.cancelReason && <p>{CANCEL_TEXTS[order.cancelReason].text}</p>}
          {/* Money goes back only when a payment arrived after the end. */}
          <p>{paid + pending + owed > 0 ? 'Your payment came after that.' : 'We did not receive any money for it.'}</p>
        </>
      )
    case 'refunded':
      return lead('This order was refunded.')
  }
}
