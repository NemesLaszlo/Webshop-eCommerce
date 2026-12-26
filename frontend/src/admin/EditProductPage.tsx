import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { useParams } from 'react-router'
import { read } from '../api/queries.ts'
import { Loaded, PageHeading } from '../ui/page.tsx'
import { EditProduct } from './EditProduct.tsx'
import { ProductReviews } from './ProductReviews.tsx'
import { StockForm } from './StockForm.tsx'

export function Component() {
  const { id = '' } = useParams()
  const query = useQuery(read(api.admin.product, { params: { id } }))
  return (
    <Loaded query={query}>
      {(product) => (
        <div key={product.id}>
          <PageHeading title={product.name} />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <EditProduct product={product} />
            <StockForm product={product} />
            <ProductReviews productId={product.id} />
          </div>
        </div>
      )}
    </Loaded>
  )
}
