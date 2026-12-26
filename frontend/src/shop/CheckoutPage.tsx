import { Loading, PageHeading } from '../ui/page.tsx'
import { CheckoutForm } from './CheckoutForm.tsx'
import { QuotedCart } from './QuotedCart.tsx'
import { useLastAddress } from './useLastAddress.ts'

export function Component() {
  const { isPending, data = null } = useLastAddress()
  return (
    <>
      <PageHeading title="Checkout" />
      <QuotedCart>{(cart) => (isPending ? <Loading /> : <CheckoutForm {...cart} lastAddress={data} />)}</QuotedCart>
    </>
  )
}
