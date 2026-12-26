import type { OverviewDTO } from '@webshop/shared'
import { CircleAlert } from 'lucide-react'
import { count, formatNumber, useMoney } from '../lib/format.ts'
import { TextLink } from '../ui/controls.tsx'
import { Section } from '../ui/page.tsx'
import { RevenueChart } from './RevenueChart.tsx'

/** What needs somebody first, then the money. */
export function Overview({ overview: { openDisputeCount, owedRefundCount, toShipCount, lowStock, revenue, orderCount, days } }: { overview: OverviewDTO }) {
  const money = useMoney()
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(openDisputeCount > 0 || owedRefundCount > 0) && (
        <Section className="border-warning! md:col-span-2" title={<><CircleAlert size={18} aria-hidden className="mr-2 inline align-[-0.2em] text-warning" />Needs attention</>}>
          {/* One order can be in both, so there is no sum. */}
          <ul className="space-y-2 text-sm">
            {openDisputeCount > 0 && <li>{count(openDisputeCount, 'order')} with an open dispute. Answer it in the Stripe Dashboard in time.</li>}
            {owedRefundCount > 0 && <li>{count(owedRefundCount, 'order')} with a failed refund. The customer still waits for the money.</li>}
          </ul>
          <p className="mt-3 text-sm"><TextLink to="/admin/orders?needsAttention=true">See what needs attention</TextLink></p>
        </Section>
      )}
      <Section title="To ship">
        {toShipCount > 0
          ? <p className="text-sm"><TextLink to="/admin/orders?toShip=true">{count(toShipCount, 'paid order')}</TextLink> {toShipCount === 1 ? 'waits' : 'wait'} for a parcel.</p>
          : <p className="text-sm text-muted">No order waits to be shipped.</p>}
      </Section>
      <Section title="Running out">
        {lowStock.length > 0
          ? (
            <>
              <ul className="space-y-2 text-sm">
                {lowStock.map((product) => (
                  <li key={product.id} className="flex items-baseline justify-between gap-4">
                    <TextLink to={`/admin/products/${product.id}`} className="min-w-0 [overflow-wrap:anywhere]">{product.name}</TextLink>
                    <span className="shrink-0 tabular-nums">{product.stock === 0 ? 'Sold out' : `${formatNumber(product.stock)} left`}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm"><TextLink to="/admin/products?lowStock=true">All products with low stock</TextLink></p>
            </>
          )
          : <p className="text-sm text-muted">There is enough of every product.</p>}
      </Section>
      <Section title="Revenue, last 30 days" className="md:col-span-2">
        <p className="text-3xl font-semibold tracking-tight">{money(revenue)}</p>
        <p className="mt-1 text-sm text-muted">
          {orderCount === 0 ? 'No order was paid in the last 30 days.'
            : revenue === 0 ? 'Everything that was paid went back to the customers.'
              : `From ${count(orderCount, 'paid order')}, without what was refunded.`}
        </p>
        {/* Instead of empty axes, the sentence says it. */}
        {revenue > 0 && <div className="mt-8"><RevenueChart days={days} /></div>}
      </Section>
    </div>
  )
}
