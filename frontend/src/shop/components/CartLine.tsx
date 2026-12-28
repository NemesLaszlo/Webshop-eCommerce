import { MAX_QUANTITY, type QuoteLineDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { cart } from '../../lib/cart.ts'
import { useMoney } from '../../lib/format.ts'
import { QuantityField } from '../../ui/fields.tsx'
import { ProductImage } from '../../ui/shopParts.tsx'

/** `quantity` is what the cart says now. The quote may still be on its way. */
export function CartLine({ line, quantity, onRemove }: { line: QuoteLineDTO; quantity: number; onRemove: () => void }) {
  const money = useMoney()
  const max = Math.min(MAX_QUANTITY, line.available)
  return (
    <li className="flex gap-4 p-4">
      <ProductImage imageId={line.imageId} className="size-20 shrink-0 rounded-md sm:size-24" />
      <div className="min-w-0 flex-1">
        <h2 className="font-medium [overflow-wrap:anywhere]"><Link to={`/products/${line.slug}`} className="hover:text-accent hover:underline">{line.name}</Link></h2>
        <p className="mt-1 text-sm text-muted tabular-nums">{money(line.unitPrice)} each</p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          {line.available > 0 && <QuantityField label={`Quantity of ${line.name}`} value={quantity} max={max} onChange={(next) => cart.setQuantity(line.productId, next)} />}
          <button type="button" data-remove onClick={onRemove} className="min-h-10 rounded-md text-sm text-muted underline underline-offset-3 transition-colors hover:text-danger pointer-coarse:min-h-11">
            Remove<span className="sr-only"> {line.name}</span>
          </button>
        </div>
        <p role="status" className="mt-2 text-sm text-danger empty:hidden">
          {line.available === 0 ? 'Sold out. Remove it to order the rest.' : quantity > line.available && `Only ${line.available} left. Please choose fewer.`}
        </p>
      </div>
    </li>
  )
}
