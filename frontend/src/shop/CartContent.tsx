import { MAX_AMOUNT, type CartItemDTO, type QuoteDTO } from '@webshop/shared'
import { Truck } from 'lucide-react'
import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { useConfig } from '../api/queries.ts'
import { cart } from '../lib/cart.ts'
import { focusMain } from '../lib/focus.ts'
import { useMoney } from '../lib/format.ts'
import { Button, ButtonLink } from '../ui/controls.tsx'
import { Totals } from '../ui/shopParts.tsx'
import { CARD, HEADING, whenOld } from '../ui/styles.ts'
import { TONES } from '../ui/tones.ts'
import { CartLine } from './CartLine.tsx'

export function CartContent({ items, quote, isOld, onRemoved }: { items: CartItemDTO[]; quote: QuoteDTO; isOld: boolean; onRemoved: (text: string) => void }) {
  const { taxPercent, freeShippingFrom } = useConfig()
  const money = useMoney()
  const list = useRef<HTMLUListElement>(null)
  const quantities = new Map(items.map((item) => [item.productId, item.quantity]))
  // The quote can be older than the cart, and what was removed has to go at once.
  const lines = quote.lines.filter((line) => quantities.has(line.productId))
  const missing = quote.missingProductIds.filter((id) => quantities.has(id))

  const remove = (productId: string, name: string, index: number) => {
    flushSync(() => cart.remove(productId))
    onRemoved(`${name} is removed.`)
    // The next product, or the one before when it was the last.
    const buttons = list.current?.querySelectorAll<HTMLElement>('[data-remove]')
    const next = buttons?.[Math.min(index, buttons.length - 1)]
    if (next) next.focus()
    else focusMain()
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        {missing.length > 0 && (
          <div role="alert" className={`flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm ${TONES.amber}`}>
            <p>{missing.length === 1 ? 'One product in your cart is' : `${missing.length} products in your cart are`} no longer sold.</p>
            <Button
              onClick={() => {
                flushSync(() => cart.remove(...missing))
                onRemoved('Removed.')
                focusMain()
              }}
            >
              Remove from cart
            </Button>
          </div>
        )}
        {lines.length > 0 && (
          <ul ref={list} className={`${CARD} divide-y divide-line`}>
            {lines.map((line, i) => (
              <CartLine key={line.productId} line={line} quantity={quantities.get(line.productId) ?? line.quantity} onRemove={() => remove(line.productId, line.name, i)} />
            ))}
          </ul>
        )}
      </div>
      <section aria-label="Total" className={`${CARD} space-y-4 p-4 sm:p-5`}>
        <h2 className={HEADING}>Summary</h2>
        <div aria-busy={isOld} className={whenOld(isOld)}><Totals totals={quote.totals} taxPercent={taxPercent} /></div>
        {quote.totals.shipping > 0 && freeShippingFrom !== null && (
          <p className="flex items-center gap-2 text-sm text-muted"><Truck size={17} aria-hidden className="shrink-0 text-accent" />Shipping is free from {money(freeShippingFrom)}.</p>
        )}
        {quote.canOrder
          ? <ButtonLink to="/checkout" look="primary" className="w-full">Checkout</ButtonLink>
          : (
            <>
              <Button look="primary" disabled className="w-full">Checkout</Button>
              <p className="text-sm">
                {quote.totals.total > MAX_AMOUNT ? `One order can cost at most ${money(MAX_AMOUNT)}. Please order less at once.` : 'Change the products that are not available first.'}
              </p>
            </>
          )}
      </section>
    </div>
  )
}
