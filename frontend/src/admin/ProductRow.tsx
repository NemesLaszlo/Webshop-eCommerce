import type { AdminProductDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { formatNumber, useMoney } from '../lib/format.ts'
import { ProductImage } from '../ui/shopParts.tsx'
import { CELL, ROW, ROW_LINK } from './tableStyles.ts'

export function ProductRow({ product }: { product: AdminProductDTO }) {
  const money = useMoney()
  return (
    <tr role="row" className={ROW}>
      <td role="cell" className={`${CELL} max-md:col-span-2`}>
        <div className="flex items-center gap-3">
          <ProductImage imageId={product.imageId} className="size-12 shrink-0 rounded-md" />
          <div className="min-w-0">
            <Link to={`/admin/products/${product.id}`} className={ROW_LINK}>{product.name}</Link>
            <p className="text-muted [overflow-wrap:anywhere]">{product.brand}, {product.category}</p>
          </div>
        </div>
      </td>
      <td role="cell" className={`${CELL} max-md:col-span-2 ${product.isActive ? 'text-muted max-md:hidden' : 'font-medium'}`}>{product.isActive ? 'Active' : 'Inactive'}</td>
      <td role="cell" className={`${CELL} tabular-nums md:text-right md:whitespace-nowrap`}>
        {product.stock === 0 ? <span className="font-medium text-danger">Sold out</span> : <>{formatNumber(product.stock)}<span className="md:hidden"> in stock</span></>}
      </td>
      <td role="cell" className={`${CELL} text-right tabular-nums max-md:font-medium`}>{money(product.price)}</td>
    </tr>
  )
}
