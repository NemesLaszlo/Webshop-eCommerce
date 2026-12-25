import { useState } from 'react'
import { useCart } from '../lib/cart.ts'
import { ButtonLink } from '../ui/controls.tsx'
import { Empty, Loaded, PageHeading } from '../ui/page.tsx'
import { CartContent } from './CartContent.tsx'
import { useQuote } from './useQuote.ts'

export function Component() {
  const items = useCart()
  const quote = useQuote(items)
  const [removed, setRemoved] = useState('')
  return (
    <>
      <PageHeading title="Cart" />
      {/* Here and not in the list, so that it is still there after the last product. */}
      <p role="status" className="sr-only">{removed}</p>
      {items.length === 0
        ? <Empty title="Your cart is empty"><ButtonLink to="/" look="primary">To the products</ButtonLink></Empty>
        : <Loaded query={quote}>{(data) => <CartContent items={items} quote={data} isOld={quote.isPlaceholderData} onRemoved={setRemoved} />}</Loaded>}
    </>
  )
}
