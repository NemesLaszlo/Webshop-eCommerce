import { Loading, PageHeading } from '../../ui/page.tsx'
import { CheckoutForm } from '../components/CheckoutForm.tsx'
import { QuotedCart } from '../components/QuotedCart.tsx'
import { useLastAddress } from '../hooks/useLastAddress.ts'

export function Component() {
  const { isPending, data = null } = useLastAddress()
  return (
    <>
      <PageHeading title="Checkout" />
      <QuotedCart>{(cart) => (isPending ? <Loading /> : <CheckoutForm {...cart} lastAddress={data} />)}</QuotedCart>
    </>
  )
}
