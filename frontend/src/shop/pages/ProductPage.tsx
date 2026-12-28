import { api } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { read } from '../../api/queries.ts'
import { Loaded } from '../../ui/page.tsx'
import { ProductDetails } from '../components/ProductDetails.tsx'

export function Component() {
  const { slug = '' } = useParams()
  // Another product is another page: nothing that was chosen for the last one stays.
  return <Loaded query={useQuery(read(api.catalog.product, { params: { slug } }))}>{(product) => <ProductDetails key={product.id} product={product} />}</Loaded>
}
