import type { AdminOrderDTO } from '@webshop/shared'
import { useMoney } from '../../../lib/format.ts'
import { TextLink } from '../../../ui/controls.tsx'
import { ProductImage, Totals } from '../../../ui/shopParts.tsx'

export function AdminOrderLines({ order }: { order: AdminOrderDTO }) {
  const money = useMoney(order.currency)
  return (
    <>
      <ul className="mb-4 divide-y divide-line border-b border-line">
        {order.lines.map((line) => (
          <li key={line.productId} className="flex items-center gap-3 py-3 text-sm first:pt-0">
            <ProductImage imageId={line.imageId} className="size-14 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1">
              <TextLink to={`/admin/products/${line.productId}`} className="[overflow-wrap:anywhere]">{line.name}</TextLink>
              <p className="mt-0.5 text-muted tabular-nums">{line.quantity} × {money(line.unitPrice)}</p>
            </div>
            <p className="tabular-nums">{money(line.quantity * line.unitPrice)}</p>
          </li>
        ))}
      </ul>
      <Totals totals={order.totals} taxPercent={order.taxPercent} moneyBack={order.moneyBack} currency={order.currency} />
      {order.isRestocked && <p className="mt-3 text-sm text-muted">The items are back in stock{order.status === 'paid' && ', so this order cannot be shipped'}.</p>}
    </>
  )
}
