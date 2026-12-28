import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { PAYMENT_PARAM } from '../../lib/nextPage.ts'
import { TextLink } from '../../ui/controls.tsx'
import { Loaded } from '../../ui/page.tsx'
import { OrderDetails } from '../components/OrderDetails.tsx'
import { useOrder } from '../hooks/useOrder.ts'

export function Component() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const isBack = params.has(PAYMENT_PARAM)
  const order = useOrder(id, isBack)
  // The request above is on its way by now. What Stripe adds to the address is secret, and must not be shared or asked twice.
  useEffect(() => {
    if (isBack) setParams({}, { replace: true, preventScrollReset: true })
  }, [isBack, setParams])
  return (
    <>
      <TextLink to="/orders" className="text-sm">All orders</TextLink>
      <Loaded query={order}>{(data) => <OrderDetails key={data.id} order={data} />}</Loaded>
    </>
  )
}
