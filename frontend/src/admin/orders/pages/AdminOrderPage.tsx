import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { useParams } from 'react-router'
import { read } from '../../../api/queries.ts'
import { Loaded } from '../../../ui/page.tsx'
import { Order } from '../components/Order.tsx'

export function Component() {
  const { id = '' } = useParams()
  const order = useQuery({
    ...read(api.admin.order, { params: { id } }),
    // The answer of the bank arrives at the server, not here.
    refetchInterval: ({ state: { data } }) => (data?.isPaymentProcessing || data?.refunds.some((refund) => refund.status === 'pending') ? 10_000 : false),
  })
  return <Loaded query={order}>{(data) => <Order key={data.id} order={data} />}</Loaded>
}
