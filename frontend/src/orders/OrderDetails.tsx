import type { OrderDTO } from '@webshop/shared'
import { formatDateTime } from '../lib/format.ts'
import { PageHeading, Section } from '../ui/page.tsx'
import { Address, StatusBadge, Totals } from '../ui/shopParts.tsx'
import { CANCEL_TEXTS } from './cancelReasons.ts'
import { OrderLines } from './OrderLines.tsx'
import { OrderState } from './OrderState.tsx'

export function OrderDetails({ order }: { order: OrderDTO }) {
  const history = [
    ['Ordered', order.createdAt], ['Paid', order.paidAt], ['Shipped', order.shipment?.shippedAt], ['Delivered', order.deliveredAt],
    [order.cancelReason ? CANCEL_TEXTS[order.cancelReason].short : 'Canceled', order.cancelledAt],
  ].filter((step): step is [string, string] => Boolean(step[1]))
  return (
    <div className="mt-2">
      <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <OrderState order={order} />
        <div className="min-w-0 space-y-6">
          <Section title="Items">
            <OrderLines lines={order.lines} currency={order.currency} />
            <div className="mt-4 border-t border-line pt-4">
              <Totals totals={order.totals} taxPercent={order.taxPercent} refunded={order.refundedAmount} currency={order.currency} />
            </div>
          </Section>
          <Section title="Shipping address"><Address address={order.shippingAddress} /></Section>
          <Section title="History">
            <dl className="space-y-1 text-sm">
              {history.map(([name, at]) => <div key={name} className="flex flex-wrap justify-between gap-x-4"><dt>{name}</dt><dd className="text-muted">{formatDateTime(at)}</dd></div>)}
            </dl>
          </Section>
        </div>
      </div>
    </div>
  )
}
