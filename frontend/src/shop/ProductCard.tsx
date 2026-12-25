import type { ProductSummaryDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { useMoney } from '../lib/format.ts'
import { ProductImage, Rating } from '../ui/shopParts.tsx'
import { CARD } from '../ui/styles.ts'

/** The link of the name covers the whole card. */
export function ProductCard({ product, isFirst }: { product: ProductSummaryDTO; isFirst: boolean }) {
  const money = useMoney()
  return (
    <article className={`${CARD} relative flex min-w-0 flex-1 flex-col overflow-hidden hover:border-field has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-accent`}>
      <ProductImage imageId={product.imageId} isFirst={isFirst} className={product.isInStock ? '' : 'opacity-60'} />
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="truncate text-xs text-muted">{product.brand}</p>
        <h2 className="text-sm font-medium [overflow-wrap:anywhere]">
          <Link to={`/products/${product.slug}`} className="line-clamp-3 outline-none after:absolute after:inset-0">{product.name}</Link>
        </h2>
        {product.rating !== null && <Rating value={product.rating} count={product.reviewCount} />}
        <p className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 pt-1">
          <span className="font-semibold tabular-nums">{money(product.price)}</span>
          {!product.isInStock && <span className="text-xs text-muted">Sold out</span>}
        </p>
      </div>
    </article>
  )
}
