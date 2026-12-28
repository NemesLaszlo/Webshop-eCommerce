import type { ProductDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { useMoney } from '../../lib/format.ts'
import { PageTitle } from '../../ui/page.tsx'
import { Rating } from '../../ui/shopParts.tsx'
import { TITLE } from '../../ui/styles.ts'
import { CategoryDisc } from '../../ui/toned.tsx'
import { AddToCart } from './AddToCart.tsx'
import { Description } from './Description.tsx'
import { Gallery } from './Gallery.tsx'
import { Reviews } from './Reviews.tsx'

export function ProductDetails({ product }: { product: ProductDTO }) {
  const money = useMoney()
  return (
    <>
      <PageTitle>{product.name}</PageTitle>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        <Gallery imageIds={product.imageIds} name={product.name} category={product.category} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted [overflow-wrap:anywhere]">
            <Link
              to={`/?category=${encodeURIComponent(product.category)}`}
              className="-ml-1.5 inline-flex min-h-10 max-w-full items-center gap-2 rounded-full pr-3 pl-1.5 font-medium text-ink transition-colors hover:bg-ink/8 pointer-coarse:min-h-11"
            >
              <CategoryDisc category={product.category} />
              <span className="min-w-0">{product.category}</span>
            </Link>
            <p className="min-w-0">{product.brand}</p>
          </div>
          <h1 className={`${TITLE} mt-1`}>{product.name}</h1>
          <div className="mt-2"><Rating value={product.rating} count={product.reviewCount} /></div>
          <p className="mt-5 font-heading text-3xl font-bold">{money(product.price)}</p>
          <AddToCart product={product} />
          {product.description && <Description text={product.description} />}
        </div>
      </div>
      <Reviews productId={product.id} />
    </>
  )
}
