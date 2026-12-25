import { useCart } from '../lib/cart.ts'
import { ButtonLink } from '../ui/controls.tsx'
import { Empty, Loading, Loaded, PageHeading } from '../ui/page.tsx'
import { CheckoutForm } from './CheckoutForm.tsx'
import { useLastAddress } from './useLastAddress.ts'
import { useQuote } from './useQuote.ts'

export function Component() {
  const items = useCart()
  const quote = useQuote(items)
  const lastAddress = useLastAddress()
  return (
    <>
      <PageHeading title="Checkout" />
      {items.length === 0
        ? <Empty title="Your cart is empty"><ButtonLink to="/" look="primary">To the products</ButtonLink></Empty>
        : lastAddress.isPending
          ? <Loading />
          : <Loaded query={quote}>{(data) => <CheckoutForm items={items} quote={data} isOld={quote.isPlaceholderData} lastAddress={lastAddress.data ?? null} />}</Loaded>}
    </>
  )
}
