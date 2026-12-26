import {
  api, formatMoney, type AdminOrderDTO, type AdminPaymentDTO, type Currency, type PaymentState, type RefundDTO, type RefundStatus, type RiskLevel,
} from '@webshop/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { CircleAlert, CircleHelp, Clock, CreditCard, ExternalLink, Landmark, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { call } from '../api/client.ts'
import { read, useConfig } from '../api/queries.ts'
import { formatDateTime, REFUND_NAMES, STATUS_NAMES, useMoney } from '../lib/format.ts'
import { paidWithText } from '../lib/paidWith.ts'
import { reword, TOO_MANY_PAYMENT_CALLS } from '../lib/serverErrors.ts'
import { Button, ErrorNote, Notice } from '../ui/controls.tsx'
import { Loading, Section } from '../ui/page.tsx'
import { LINK, whenOld } from '../ui/styles.ts'
import { Badge } from '../ui/toned.tsx'
import { STATUS_LOOKS, type Look } from '../ui/tones.ts'

const REFUND_LOOKS: Record<RefundStatus, Look> = {
  pending: { tone: 'amber', icon: Clock }, succeeded: STATUS_LOOKS.refunded, failed: { tone: 'red', icon: CircleAlert },
}

const STATES: Record<PaymentState, { name: string; look: Look; text?: string }> = {
  none: {
    name: 'No payment', look: { tone: 'gray', icon: CircleHelp },
    text: 'There is no payment at Stripe for this order. The customer has not opened the payment form, or the order is from the demo data.',
  },
  unknown: {
    name: 'Not found', look: { tone: 'red', icon: CircleHelp },
    text: 'Stripe does not know this payment. This happens when the keys of the shop were changed to those of another account.',
  },
  open: { name: STATUS_NAMES.pendingPayment, look: STATUS_LOOKS.pendingPayment },
  processing: { name: 'With the bank', look: { tone: 'amber', icon: Landmark } },
  succeeded: { name: STATUS_NAMES.paid, look: STATUS_LOOKS.paid },
  cancelled: { name: STATUS_NAMES.cancelled, look: STATUS_LOOKS.cancelled },
}
const RISKS: Record<RiskLevel, { name: string; look: Look }> = {
  normal: { name: 'Normal', look: { tone: 'green', icon: ShieldCheck } },
  elevated: { name: 'Elevated', look: { tone: 'amber', icon: ShieldAlert } },
  highest: { name: 'Highest', look: { tone: 'red', icon: ShieldAlert } },
}
type NotRead = NonNullable<AdminPaymentDTO['notRead']>
const NOT_READ: Record<NotRead['part'], Record<NotRead['reason'], string>> = {
  charge: {
    notAllowed: 'The amounts, the fee, the risk and the receipt are missing, because the Stripe key of the shop may not read them. Give the key the right to Charges and Refunds.',
    noAnswer: 'Stripe did not send the amounts, the fee, the risk and the receipt. Please ask again in a minute.',
  },
  fee: {
    notAllowed: 'The fee and what is left are missing, because the Stripe key of the shop may not read them. Give the key the right to read the Balance.',
    noAnswer: 'Stripe did not send the fee, so what is left is missing too. Please ask again in a minute.',
  },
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
  return (
    <Section title="Payment" icon={CreditCard}>
      <div className="space-y-3 text-sm">
        <div aria-busy={payment.isFetching} className={whenOld(payment.isPlaceholderData)}>
          {/* The error first: what was read before it may be wrong by now. */}
          {payment.error ? <ErrorNote>{payment.error.message}</ErrorNote> : payment.data ? <Details order={order} payment={payment.data} /> : <Loading />}
        </div>
        {order.paymentIntentId && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line pt-3">
            <StripeLink paymentIntentId={order.paymentIntentId} />
            <Button isBusy={payment.isFetching} onClick={() => void payment.refetch()}>Ask Stripe again</Button>
          </div>
        )}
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

function Details({ order, payment: { state, charge, fee, left, notRead } }: { order: AdminOrderDTO; payment: AdminPaymentDTO }) {
  const money = useMoney(order.currency)
  const { name, look, text } = STATES[state]
  // Also when Stripe does not tell now: the shop keeps it since the order was paid.
  const paidWith = charge?.paidWith ?? order.paidWith
  const isCharged = charge !== null && charge.charged > 0
  const isRisky = charge?.risk === 'elevated' || charge?.risk === 'highest'
  return (
    <div className="space-y-3">
      <dl className="space-y-1.5">
        <Row name="State"><Badge look={look}>{name}</Badge></Row>
        {(paidWith || charge) && <Row name="Way to pay">{paidWith ? paidWithText(paidWith) : 'Stripe does not say'}</Row>}
        {charge && <Row name="Charged">{money(charge.charged)}</Row>}
        {isCharged && <Row name="Refunded">{money(charge.refunded)}</Row>}
        {fee && <Row name="Fee of Stripe">{formatMoney(fee.amount, fee.currency)}</Row>}
        {isCharged && !fee && !notRead && <Row name="Fee of Stripe">Not known yet. Stripe can take an hour to write it down.</Row>}
        {fee && (
          <Row name="What is left">
            {left !== null ? money(left)
              : fee.currency === order.currency ? 'Not known, because the customer disputed the payment' : `Not known, because the fee is in ${fee.currency.toUpperCase()}`}
          </Row>
        )}
        {charge && <Row name="Risk">{charge.risk ? <Badge look={RISKS[charge.risk].look}>{RISKS[charge.risk].name}</Badge> : 'Not rated by Stripe'}</Row>}
        {charge?.receiptUrl && <Row name="Receipt"><ExternalLinkTo href={charge.receiptUrl}>Open the receipt</ExternalLinkTo></Row>}
      </dl>
      {text ? <p>{text}</p> : !charge && !notRead && <p>Nobody has tried to pay.</p>}
      {notRead && <Notice look={{ tone: 'amber', icon: TriangleAlert }}>{NOT_READ[notRead.part][notRead.reason]}</Notice>}
      {isRisky && order.isToBeShipped && <Notice look={{ tone: 'amber', icon: ShieldAlert }}>Stripe sees a higher risk of fraud here. Look at the order again before you ship it.</Notice>}
    </div>
  )
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4"><dt className="text-muted">{name}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{children}</dd></div>
)

const ExternalLinkTo = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={`${LINK} [overflow-wrap:anywhere]`}>
    {children}<ExternalLink size={14} aria-hidden className="ml-1 inline align-[-0.125em]" /><span className="sr-only">, opens a new tab</span>
  </a>
)

function StripeLink({ paymentIntentId }: { paymentIntentId: string }) {
  const { stripePublishableKey } = useConfig()
  const mode = stripePublishableKey.startsWith('pk_live_') ? '' : 'test/'
  return (
    <ExternalLinkTo href={`https://dashboard.stripe.com/${mode}payments/${encodeURIComponent(paymentIntentId)}`}>Open in the Stripe Dashboard</ExternalLinkTo>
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
