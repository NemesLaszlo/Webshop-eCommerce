import { formatMoney, type AdminOrderDTO, type AdminPaymentDTO, type PaymentState, type RiskLevel } from '@webshop/shared'
import { CircleHelp, Landmark, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react'
import { STATUS_NAMES, useMoney } from '../../../lib/format.ts'
import { paidWithText } from '../../../lib/paidWith.ts'
import { Notice, OutsideLink } from '../../../ui/controls.tsx'
import { Badge } from '../../../ui/toned.tsx'
import { STATUS_LOOKS, type Look } from '../../../ui/tones.ts'
import { useIsTestAmongReal } from '../lib/testOrder.ts'
import { DetailRow } from './DetailRow.tsx'

const STATES: Record<PaymentState, { name: string; look: Look; text?: string }> = {
  none: {
    name: 'No payment', look: { tone: 'gray', icon: CircleHelp },
    text: 'This order has no payment at Stripe. The customer has not opened the payment form, or the order is demo data.',
  },
  unknown: {
    name: 'Not found', look: { tone: 'red', icon: CircleHelp },
    text: "Stripe does not know this payment. This happens when the shop's keys were changed to another account.",
  },
  open: { name: STATUS_NAMES.pendingPayment, look: STATUS_LOOKS.pendingPayment },
  processing: { name: 'With the bank', look: { tone: 'amber', icon: Landmark } },
  succeeded: { name: STATUS_NAMES.paid, look: STATUS_LOOKS.paid },
  cancelled: { name: STATUS_NAMES.cancelled, look: STATUS_LOOKS.cancelled },
}
/** Live keys never find a test payment, so nothing is wrong. */
const TEST_NOT_FOUND = { name: 'Not found', look: { tone: 'gray', icon: CircleHelp }, text: 'This payment was made with test keys, and the live keys of the shop cannot read it.' } as const
const RISKS: Record<RiskLevel, { name: string; look: Look }> = {
  normal: { name: 'Normal', look: { tone: 'green', icon: ShieldCheck } },
  elevated: { name: 'Elevated', look: { tone: 'amber', icon: ShieldAlert } },
  highest: { name: 'Highest', look: { tone: 'red', icon: ShieldAlert } },
}
type NotRead = NonNullable<AdminPaymentDTO['notRead']>
const NOT_READ: Record<NotRead['part'], Record<NotRead['reason'], string>> = {
  charge: {
    notAllowed: "The shop's Stripe key cannot read the amounts, fee, risk and receipt. In the Stripe Dashboard, give the key write access to Charges and Refunds.",
    noAnswer: 'Stripe did not send the amounts, fee, risk and receipt. Refresh in a minute.',
  },
  fee: {
    notAllowed: "The shop's Stripe key cannot read the fee, so the net amount is missing too. In the Stripe Dashboard, give the key read access to Balance.",
    noAnswer: 'Stripe did not send the fee, so the net amount is missing too. Refresh in a minute.',
  },
}

/** What Stripe says about the payment of an order, and what is missing in it. */
export function PaymentDetails({ order, payment: { state, charge, fee, left, notRead } }: { order: AdminOrderDTO; payment: AdminPaymentDTO }) {
  const money = useMoney(order.currency)
  const isTest = useIsTestAmongReal(order)
  const { name, look, text } = state === 'unknown' && isTest ? TEST_NOT_FOUND : STATES[state]
  // Also when Stripe does not tell now: the shop keeps it since the order was paid.
  const paidWith = charge?.paidWith ?? order.paidWith
  const isCharged = charge !== null && charge.charged > 0
  const isRisky = charge?.risk === 'elevated' || charge?.risk === 'highest'
  return (
    <div className="space-y-3">
      <dl className="space-y-1.5">
        <DetailRow name="Status"><Badge look={look}>{name}</Badge></DetailRow>
        {(paidWith || (charge && !order.personalDataRemovedAt)) && <DetailRow name="Payment method">{paidWith ? paidWithText(paidWith) : 'Unknown'}</DetailRow>}
        {charge && <DetailRow name="Charged">{money(charge.charged)}</DetailRow>}
        {isCharged && <DetailRow name="Refunded">{money(charge.refunded)}</DetailRow>}
        {fee && <DetailRow name="Stripe fee">{formatMoney(fee.amount, fee.currency)}</DetailRow>}
        {isCharged && !fee && !notRead && <DetailRow name="Stripe fee">Not available yet. Stripe can take up to an hour to report it.</DetailRow>}
        {fee && (
          <DetailRow name="Net">
            {left !== null ? money(left)
              : fee.currency === order.currency ? 'Unknown, because the customer disputed the payment' : `Unknown, because the fee is in ${fee.currency.toUpperCase()}`}
          </DetailRow>
        )}
        {charge && <DetailRow name="Risk">{charge.risk ? <Badge look={RISKS[charge.risk].look}>{RISKS[charge.risk].name}</Badge> : 'Not rated by Stripe'}</DetailRow>}
        {charge?.receiptUrl && <DetailRow name="Receipt"><OutsideLink href={charge.receiptUrl}>Open the receipt</OutsideLink></DetailRow>}
      </dl>
      {/* An approval that fails at the bank is an attempt too, but Stripe has no charge for it. */}
      {text ? <p>{text}</p> : !charge && !notRead && !order.paymentError && <p>The customer has not tried to pay.</p>}
      {notRead && <Notice look={{ tone: 'amber', icon: TriangleAlert }}>{NOT_READ[notRead.part][notRead.reason]}</Notice>}
      {isRisky && order.isToBeShipped && <Notice look={{ tone: 'amber', icon: ShieldAlert }}>Stripe rates this payment a higher fraud risk. Check the order before you ship it.</Notice>}
    </div>
  )
}
