import type { OrderDTO } from '@webshop/shared'
import { countryName, formatDateTime } from '../lib/format.ts'
import { OrderLines } from '../shop/OrderLines.tsx'
import { PageHeading } from '../ui/page.tsx'
import { StatusBadge, Totals } from '../ui/shopParts.tsx'
import { CARD } from '../ui/styles.ts'
import { CANCEL_REASONS } from './cancelReasons.ts'
import { OrderState } from './OrderState.tsx'

export function OrderDetails({ order }: { order: OrderDTO }) {
  const address = order.shippingAddress
  const history = [
    ['Ordered', order.createdAt], ['Paid', order.paidAt], ['Shipped', order.shipment?.shippedAt], ['Delivered', order.deliveredAt],
    [order.cancelReason ? CANCEL_REASONS[order.cancelReason].short : 'Cancelled', order.cancelledAt],
  ].filter((step): step is [string, string] => Boolean(step[1]))
  return (
    <div className="mt-2">
      <PageHeading title={`Order ${order.number}`}><StatusBadge status={order.status} /></PageHeading>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <OrderState order={order} />
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="products" className={`${CARD} p-4 sm:p-5`}>
            <h2 id="products" className="mb-4 font-semibold">Products</h2>
            <OrderLines lines={order.lines} currency={order.currency} />
            <div className="mt-4 border-t border-line pt-4">
              <Totals totals={order.totals} taxPercent={order.taxPercent} refunded={order.refundedAmount} currency={order.currency} />
            </div>
          </section>
          <section aria-labelledby="address" className={`${CARD} p-4 text-sm sm:p-5`}>
            <h2 id="address" className="mb-2 text-base font-semibold">Shipping address</h2>
            <address className="not-italic [overflow-wrap:anywhere]">
              {[address.name, address.line1, address.line2, `${address.postalCode} ${address.city}`, address.state, countryName(address.country)]
                .filter(Boolean).map((line, i) => <span key={i} className="block">{line}</span>)}
            </address>
          </section>
          <section aria-labelledby="history" className={`${CARD} p-4 text-sm sm:p-5`}>
            <h2 id="history" className="mb-2 text-base font-semibold">History</h2>
            <dl className="space-y-1">
              {history.map(([name, at]) => <div key={name} className="flex flex-wrap justify-between gap-x-4"><dt>{name}</dt><dd className="text-muted">{formatDateTime(at)}</dd></div>)}
            </dl>
          </section>
        </div>
      </div>
    </div>
  )
}
