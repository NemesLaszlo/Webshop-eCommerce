import { MAX_LOW_STOCK_NAMED, POLICY_TITLES, WITHDRAWAL_PAYBACK_DAYS, type OverviewDTO } from '@webshop/shared'
import { Banknote, ChartColumn, CircleAlert, Package, PackageMinus, ShoppingBag } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useConfig } from '../../api/queries.ts'
import { count, formatNumber, useMoney } from '../../lib/format.ts'
import { TextLink } from '../../ui/controls.tsx'
import { Section } from '../../ui/page.tsx'
import { StockCount } from '../../ui/Stock.tsx'
import { CARD, HEADING } from '../../ui/styles.ts'
import { Disc } from '../../ui/toned.tsx'
import { TONES, type Look } from '../../ui/tones.ts'
import { lowStockWords } from '../lib/lowStockWords.ts'
import { RevenueChart } from './RevenueChart.tsx'
import { StripeEvents } from './StripeEvents.tsx'

/** What needs somebody first, then the money. */
export function Overview({ overview }: { overview: OverviewDTO }) {
  // The version before sends no pages and no withdrawals. It can still answer while the shop is being updated.
  const { openDisputeCount, owedRefundCount, emptyPages = [], withdrawalCount = 0, toShipCount, lowStock, revenue, orderCount, days } = overview
  const money = useMoney()
  const hasOrders = openDisputeCount > 0 || owedRefundCount > 0 || withdrawalCount > 0
  const words = lowStockWords(useConfig().lowStock)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {(hasOrders || emptyPages.length > 0) && (
        <section aria-labelledby="attention" className={`flex gap-3 rounded-lg p-4 sm:p-5 lg:col-span-2 ${hasOrders ? TONES.red : TONES.amber}`}>
          <CircleAlert size={20} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0 text-sm">
            <h2 id="attention" className={`${HEADING} mb-2`}>Needs attention</h2>
            {hasOrders && (
              <>
                {/* One order can be in more than one line, so there is no sum. */}
                <ul className="space-y-1.5">
                  {openDisputeCount > 0 && <li>{count(openDisputeCount, 'order')} with an open dispute or a question from a bank. Answer in the Stripe Dashboard in time.</li>}
                  {owedRefundCount > 0 && <li>{count(owedRefundCount, 'order')} with a failed refund. The customer still waits for the money.</li>}
                  {withdrawalCount > 0 && <li>{count(withdrawalCount, 'order')} with a withdrawal. Pay back or close the request within {WITHDRAWAL_PAYBACK_DAYS} days of the statement.</li>}
                </ul>
                <p className="mt-2"><TextLink to="/admin/orders?needsAttention=true" className="text-danger!">See what needs attention</TextLink></p>
              </>
            )}
            {/* After the link, which does not lead to them. */}
            {emptyPages.length > 0 && (
              <p className={hasOrders ? 'mt-4' : ''}>
                Customers cannot read: {emptyPages.map((slug) => POLICY_TITLES[slug]).join(', ')}. <TextLink to="/admin/pages" className="text-inherit!">Write the pages</TextLink>
              </p>
            )}
          </div>
        </section>
      )}
      <StripeEvents webhook={overview.webhook} />
      <div className="grid gap-4 max-sm:gap-3 sm:grid-cols-2 lg:col-span-2 xl:grid-cols-4">
        <Tile look={{ tone: 'blue', icon: Package }} name="To ship" value={formatNumber(toShipCount)}>
          {toShipCount > 0 ? <TextLink to="/admin/orders?toShip=true">Orders to ship</TextLink> : 'No order waits to be shipped.'}
        </Tile>
        <Tile look={{ tone: 'amber', icon: PackageMinus }} name={words.name} value={lowStock.length < MAX_LOW_STOCK_NAMED ? formatNumber(lowStock.length) : `${MAX_LOW_STOCK_NAMED}+`}>
          {lowStock.length > 0 ? words.some : words.none}
        </Tile>
        <Tile look={{ tone: 'teal', icon: ShoppingBag }} name="Orders" value={formatNumber(orderCount)}>Paid in the last 30 days.</Tile>
        <Tile look={{ tone: 'green', icon: Banknote }} name="Revenue" value={money(revenue)}>In the last 30 days, after refunds and lost disputes.</Tile>
      </div>
      <Section title="Revenue, last 30 days" icon={ChartColumn} className={lowStock.length > 0 ? '' : 'lg:col-span-2'}>
        {/* Instead of empty axes, the sentence says it. */}
        {revenue > 0
          ? <div className="mt-6"><RevenueChart days={days} /></div>
          : <p className="text-sm text-muted">{orderCount === 0 ? 'No order was paid in the last 30 days.' : 'Everything that was paid went back to the customers.'}</p>}
      </Section>
      {lowStock.length > 0 && (
        <Section title={words.list} icon={PackageMinus} className="self-start">
          <ul className="divide-y divide-line text-sm">
            {lowStock.map((product) => (
              <li key={product.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-1 last:pb-0">
                <TextLink to={`/admin/products/${product.id}`} className="min-w-0 [overflow-wrap:anywhere]">{product.name}</TextLink>
                <span className="shrink-0"><StockCount stock={product.stock} /></span>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-line pt-3 text-sm"><TextLink to="/admin/products?lowStock=true">{words.all}</TextLink></p>
        </Section>
      )}
    </div>
  )
}

/** One number, with what it means or where it leads below. On a phone it stands next to its name, so that also a long amount fits. */
function Tile({ look, name, value, children }: { look: Look; name: string; value: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} min-w-0 p-4 sm:p-5`}>
      <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-y-3">
        <Disc look={look} />
        <h2 id={id} className="text-sm font-medium">{name}</h2>
        <p className="font-heading text-2xl font-bold whitespace-nowrap max-sm:ml-auto sm:w-full">{value}</p>
      </div>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </section>
  )
}
