import type { OverviewDTO } from '@webshop/shared'
import { Banknote, ChartColumn, CircleAlert, CreditCard, PackageMinus, Truck } from 'lucide-react'
import type { ReactNode } from 'react'
import { count, formatNumber, useMoney } from '../lib/format.ts'
import { TextLink } from '../ui/controls.tsx'
import { Section } from '../ui/page.tsx'
import { StockCount } from '../ui/Stock.tsx'
import { CARD, HEADING } from '../ui/styles.ts'
import { Disc } from '../ui/toned.tsx'
import { TONES, type Look } from '../ui/tones.ts'
import { RevenueChart } from './RevenueChart.tsx'

/** The server names this many products that are running out, and no more. */
const MAX_LOW_STOCK = 10

/** What needs somebody first, then the money. */
export function Overview({ overview: { openDisputeCount, owedRefundCount, toShipCount, lowStock, revenue, orderCount, days } }: { overview: OverviewDTO }) {
  const money = useMoney()
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {(openDisputeCount > 0 || owedRefundCount > 0) && (
        <section aria-labelledby="attention" className={`flex gap-3 rounded-lg p-4 sm:p-5 lg:col-span-2 ${TONES.red}`}>
          <CircleAlert size={20} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0 text-sm">
            <h2 id="attention" className={`${HEADING} mb-2`}>Needs attention</h2>
            {/* One order can be in both, so there is no sum. */}
            <ul className="space-y-1">
              {openDisputeCount > 0 && <li>{count(openDisputeCount, 'order')} with an open dispute. Answer it in the Stripe Dashboard in time.</li>}
              {owedRefundCount > 0 && <li>{count(owedRefundCount, 'order')} with a failed refund. The customer still waits for the money.</li>}
            </ul>
            <p className="mt-2"><TextLink to="/admin/orders?needsAttention=true" className="text-red!">See what needs attention</TextLink></p>
          </div>
        </section>
      )}
      <div className="grid grid-cols-2 gap-4 max-sm:gap-3 lg:col-span-2 lg:grid-cols-4">
        <Tile look={{ tone: 'violet', icon: Truck }} name="To ship" value={formatNumber(toShipCount)}>
          {toShipCount > 0
            ? <><TextLink to="/admin/orders?toShip=true">{count(toShipCount, 'paid order')}</TextLink> {toShipCount === 1 ? 'waits' : 'wait'} for a parcel.</>
            : 'No order waits to be shipped.'}
        </Tile>
        <Tile look={{ tone: 'amber', icon: PackageMinus }} name="Running out" value={lowStock.length < MAX_LOW_STOCK ? formatNumber(lowStock.length) : `${MAX_LOW_STOCK}+`}>
          {lowStock.length > 0 ? <TextLink to="/admin/products?lowStock=true">All products with low stock</TextLink> : 'There is enough of every product.'}
        </Tile>
        <Tile look={{ tone: 'blue', icon: CreditCard }} name="Paid orders" value={formatNumber(orderCount)}>In the last 30 days.</Tile>
        <Tile look={{ tone: 'green', icon: Banknote }} name="Revenue" value={money(revenue)}>In the last 30 days, after refunds.</Tile>
      </div>
      <Section title="Revenue, last 30 days" icon={ChartColumn} className={lowStock.length > 0 ? '' : 'lg:col-span-2'}>
        {/* Instead of empty axes, the sentence says it. */}
        {revenue > 0
          ? <div className="mt-6"><RevenueChart days={days} /></div>
          : <p className="text-sm text-muted">{orderCount === 0 ? 'No order was paid in the last 30 days.' : 'Everything that was paid went back to the customers.'}</p>}
      </Section>
      {lowStock.length > 0 && (
        <Section title="Products running out" icon={PackageMinus} className="self-start">
          <ul className="divide-y divide-line text-sm">
            {lowStock.map((product) => (
              <li key={product.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-1 last:pb-0">
                <TextLink to={`/admin/products/${product.id}`} className="min-w-0 [overflow-wrap:anywhere]">{product.name}</TextLink>
                <span className="shrink-0"><StockCount stock={product.stock} /></span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

/** One number, with what it means or where it leads below. */
function Tile({ look, name, value, children }: { look: Look; name: string; value: string; children: ReactNode }) {
  return (
    <section aria-label={name} className={`${CARD} min-w-0 p-4 sm:p-5`}>
      <div className="flex items-center gap-2.5">
        <Disc look={look} />
        <h2 className="text-sm font-medium">{name}</h2>
      </div>
      <p className="mt-3 font-heading text-2xl font-bold sm:text-3xl [overflow-wrap:anywhere]">{value}</p>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </section>
  )
}
