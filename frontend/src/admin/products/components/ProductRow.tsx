import type { AdminProductDTO } from '@webshop/shared'
import { CircleCheck, EyeOff } from 'lucide-react'
import { Link } from 'react-router'
import { useMoney } from '../../../lib/format.ts'
import { ProductImage } from '../../../ui/shopParts.tsx'
import { StockCount } from '../../../ui/Stock.tsx'
import { Badge } from '../../../ui/toned.tsx'
import { CELL, ROW, ROW_LINK } from '../../components/tableStyles.ts'

export function ProductRow({ product }: { product: AdminProductDTO }) {
  const money = useMoney()
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={`${CELL} max-md:col-span-2`}>
        <div className="flex items-center gap-3">
          <ProductImage imageId={product.imageId} category={product.category} className="size-12 shrink-0 rounded-md" />
          <div className="min-w-0">
            <Link to={`/admin/products/${product.id}`} className={ROW_LINK}>{product.name}</Link>
            <p className="text-muted [overflow-wrap:anywhere]">{product.brand}, {product.category}</p>
          </div>
        </div>
      </td>
      <td role="cell" className={`${CELL} max-md:col-span-2 ${product.isActive ? 'max-md:hidden' : ''}`}>
        {product.isActive ? <Badge look={{ tone: 'green', icon: CircleCheck }}>Active</Badge> : <Badge look={{ tone: 'gray', icon: EyeOff }}>Inactive</Badge>}
      </td>
      <td role="cell" className={`${CELL} tabular-nums md:text-right md:whitespace-nowrap`}>
        <StockCount stock={product.stock} />{product.stock > 0 && <span className="md:sr-only"> in stock</span>}
      </td>
      <td role="cell" className={`${CELL} text-right font-medium tabular-nums`}>{money(product.price)}</td>
    </tr>
  )
}
