import type { AdminOrderDTO, DisputeDTO } from '@webshop/shared'
import { CircleAlert, Clock, Gavel, Landmark, PackageMinus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useMoney } from '../lib/format.ts'
import { Notice } from '../ui/controls.tsx'
import type { Look } from '../ui/tones.ts'
import { answerText, disputedAmount } from './disputeTexts.ts'
import { canRefund, remainingOf } from './refundable.ts'
import { StripeLink } from './StripeLink.tsx'

/** The words of Stripe for a dispute that the bank decided for the customer. The history has them as they are. */
const LOST: (string | null)[] = ['lost', 'prevented']

/** What is not as usual with the money of an order: what the bank asks for or took, and what the customer is still owed. */
export function MoneyNotices({ order }: { order: AdminOrderDTO }) {
  // The version before sends no disputes. It can still answer while the shop is being updated.
  const { disputes = [], moneyBack: { owed, reversed } } = order
  // Only the history still knows that a dispute was lost before it was won.
  const isWonLater = disputes.some(({ state }) => state === 'won') && !order.isDisputed && order.events.some(({ type, note }) => type === 'disputeClosed' && LOST.includes(note))
  return (
    <div className="mb-4 space-y-3 empty:hidden">
      {disputes.map((dispute) => (dispute.state === 'open' || dispute.state === 'inquiry') && <OpenDispute key={dispute.id} order={order} dispute={dispute} />)}
      {owed > 0 && <Owed order={order} />}
      {reversed > 0 && <Lost order={order} />}
      {isWonLater && !(reversed > 0) && order.isToBeShipped && (
        <OrderNotice look={{ tone: 'amber', icon: PackageMinus }} title="The bank decided for you after all">
          <p>If you added the goods of this order under Products meanwhile, take them out there again. Otherwise they are counted twice when you ship the order or put them back with a refund.</p>
        </OrderNotice>
      )}
    </div>
  )
}

const OrderNotice = ({ look, title, children }: { look: Look; title: string; children: ReactNode }) => (
  <Notice look={look}>
    <p className="font-semibold">{title}</p>
    <div className="mt-1 space-y-1.5">{children}</div>
  </Notice>
)

const InStripe = ({ order: { paymentIntentId } }: { order: AdminOrderDTO }) => paymentIntentId && <p><StripeLink paymentIntentId={paymentIntentId} className="text-inherit!" /></p>

function OpenDispute({ order, dispute }: { order: AdminOrderDTO; dispute: DisputeDTO }) {
  const isInquiry = dispute.state === 'inquiry'
  return (
    <OrderNotice
      look={isInquiry ? { tone: 'amber', icon: Landmark } : { tone: 'red', icon: Gavel }}
      title={isInquiry ? "The customer's bank asks about this payment" : 'The customer disputes this payment'}
    >
      <p>
        {isInquiry ? `It is about ${disputedAmount(dispute)}.` : `Their bank decides who gets ${disputedAmount(dispute)}.`} <strong className="font-semibold">{answerText(dispute)}</strong>
        {isInquiry && canRefund(order) && ' A full refund can end it too.'}
        {!dispute.isRefundable && ' Nothing can be paid back before the decision.'}
        {order.isToBeShipped && ' Do not ship the order until this is over.'}
      </p>
      <InStripe order={order} />
    </OrderNotice>
  )
}

function Owed({ order }: { order: AdminOrderDTO }) {
  const money = useMoney(order.currency)
  const { owed, isWaitingForBank } = order.moneyBack
  const title = `The customer is still owed ${money(owed)}`
  if (isWaitingForBank) {
    return <OrderNotice look={{ tone: 'amber', icon: Clock }} title={title}><p>A refund failed. The next one has to wait until the bank has decided.</p></OrderNotice>
  }
  // Stripe says that it succeeded, or that it is still on its way.
  const contradicted = order.refunds.find(({ isSucceededAtStripe }) => isSucceededAtStripe)
  if (contradicted) {
    return (
      <OrderNotice look={{ tone: 'red', icon: CircleAlert }} title={`A refund of ${money(contradicted.amount)} failed here, but not at Stripe`}>
        <p>
          So {money(owed)} still counts as owed. Look at the payment in the Dashboard. If the money went back or is on its way, record it with "Paid back another way". Do not start a new refund.
        </p>
        <InStripe order={order} />
      </OrderNotice>
    )
  }
  return (
    <OrderNotice look={{ tone: 'red', icon: CircleAlert }} title={title}>
      <p>A refund failed. Start a new one. If that fails too, pay the money back another way and record it here.</p>
    </OrderNotice>
  )
}

function Lost({ order }: { order: AdminOrderDTO }) {
  const money = useMoney(order.currency)
  const { reversed } = order.moneyBack
  const isAll = reversed === order.totals.total
  // Nobody can say how much of the order this is, so all of it counts as gone.
  const inOtherCurrency = order.disputes.find(({ state, currency }) => state === 'lost' && currency !== null && currency !== order.currency)
  const areGoodsOut = order.status === 'refunded' && !order.shipment && !order.isRestocked
  return (
    <OrderNotice look={{ tone: 'clay', icon: Landmark }} title={isAll ? 'The bank took this payment back' : `The bank took back ${money(reversed)} of this payment`}>
      <p>
        The dispute was lost.
        {inOtherCurrency && ` It was about ${disputedAmount(inOtherCurrency)}.`}
        {isAll && ' Nothing is owed to the customer.'}
        {canRefund(order) && ` You can still refund up to ${money(remainingOf(order))}.`}
      </p>
      {areGoodsOut && (
        <p>
          The goods are still out of the stock. If you add them under Products and the bank decides for you later, do not tick "Put all items of this order back into stock" in
          a refund, or they are counted twice.
        </p>
      )}
    </OrderNotice>
  )
}
