import type { CartItemDTO, QuoteDTO } from '@webshop/shared'
import { CircleAlert, ShoppingCart } from 'lucide-react'
import type { ReactNode } from 'react'
import { hasCode } from '../api/client.ts'
import { cart, useCart } from '../lib/cart.ts'
import { focusMain } from '../lib/focus.ts'
import { Button, ButtonLink } from '../ui/controls.tsx'
import { Empty, Loaded } from '../ui/page.tsx'
import { useQuote } from './useQuote.ts'

/** The cart with its prices, or why there is nothing to show. `isOld` while the prices of a changed cart are on their way. */
export function QuotedCart({ children }: { children: (cart: { items: CartItemDTO[]; quote: QuoteDTO; isOld: boolean }) => ReactNode }) {
  const items = useCart()
  const quote = useQuote(items)
  if (items.length === 0) return <Empty icon={ShoppingCart} title="Your cart is empty" text="Look around and add what you like."><ButtonLink to="/" look="primary">Browse products</ButtonLink></Empty>
  // Asking again would not help, so there has to be a way out.
  if (hasCode(quote.error, 'generic.invalid_input') && !quote.data) {
    return (
      <Empty icon={CircleAlert} tone="red" title="This cart cannot be used" text="Something in it is damaged. Please start with an empty one.">
        <Button
          onClick={() => {
            cart.clear()
            focusMain()
          }}
        >
          Empty the cart
        </Button>
      </Empty>
    )
  }
  return <Loaded query={quote}>{(data) => children({ items, quote: data, isOld: quote.isPlaceholderData })}</Loaded>
}
