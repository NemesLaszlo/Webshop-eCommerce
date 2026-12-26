import type { Currency, OrderLineDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { useMoney } from '../lib/format.ts'
import { ProductImage } from '../ui/shopParts.tsx'

/** What is ordered, to read only. */
export function OrderLines({ lines, currency }: { lines: OrderLineDTO[]; currency?: Currency }) {
  const money = useMoney(currency)
  return (
    <ul className="divide-y divide-line">
      {lines.map((line) => (
        <li key={line.productId} className="flex items-center gap-3 py-3 text-sm first:pt-0 last:pb-0">
          <ProductImage imageId={line.imageId} className="size-14 shrink-0 rounded-md" />
          <div className="min-w-0">
            <Link to={`/products/${line.slug}`} className="font-medium [overflow-wrap:anywhere] hover:text-accent hover:underline">{line.name}</Link>
            <p className="text-muted tabular-nums">{line.quantity} × {money(line.unitPrice)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
