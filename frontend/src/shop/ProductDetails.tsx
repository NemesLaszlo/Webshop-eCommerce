import type { ProductDTO } from '@webshop/shared'
import { Link } from 'react-router'
import { useMoney } from '../lib/format.ts'
import { PageTitle } from '../ui/page.tsx'
import { Rating } from '../ui/shopParts.tsx'
import { TITLE } from '../ui/styles.ts'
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
        <Gallery imageIds={product.imageIds} name={product.name} />
        <div className="min-w-0">
          <p className="text-sm text-muted [overflow-wrap:anywhere]">
            {product.brand} · <Link to={`/?category=${encodeURIComponent(product.category)}`} className="underline underline-offset-3 hover:text-ink">{product.category}</Link>
          </p>
          <h1 className={`${TITLE} mt-1`}>{product.name}</h1>
          <div className="mt-2"><Rating value={product.rating} count={product.reviewCount} /></div>
          <p className="mt-5 text-2xl font-semibold tabular-nums">{money(product.price)}</p>
          <AddToCart product={product} />
          {product.description && <Description text={product.description} />}
        </div>
      </div>
      <Reviews productId={product.id} />
    </>
  )
}
