import type { ProductSummaryDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { useMoney } from '../../lib/format.ts'
import { ProductImage, Rating } from '../../ui/shopParts.tsx'
import { SoldOutBadge } from '../../ui/Stock.tsx'
import { CARD } from '../../ui/styles.ts'
import { CategoryDisc } from '../../ui/toned.tsx'

/** The link of the name covers the whole card. */
export function ProductCard({ product, isFirst }: { product: ProductSummaryDTO; isFirst: boolean }) {
  const money = useMoney()
  return (
    <article className={`${CARD} group relative flex min-w-0 flex-1 flex-col overflow-hidden transition hover:border-accent hover:shadow-md motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-accent`}>
      <div className="overflow-hidden">
        <ProductImage
          imageId={product.imageId} category={product.category} isFirst={isFirst}
          className={`transition duration-300 motion-safe:group-hover:scale-103 ${product.isInStock ? '' : 'opacity-60 grayscale'}`}
        />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 sm:p-3.5">
        <div className="mb-0.5 flex items-center gap-2 text-xs text-muted">
          <CategoryDisc category={product.category} />
          <p className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{product.category} · {product.brand}</p>
        </div>
        <h2 className="text-sm font-medium [overflow-wrap:anywhere]">
          <Link to={`/products/${product.slug}`} className="line-clamp-3 outline-none after:absolute after:inset-0">{product.name}</Link>
        </h2>
        {product.rating !== null && <Rating value={product.rating} count={product.reviewCount} />}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1.5">
          <p className="font-heading text-lg font-bold">{money(product.price)}</p>
          {!product.isInStock && <SoldOutBadge />}
        </div>
      </div>
    </article>
  )
}
