import { MAX_CART_LINES, MAX_QUANTITY, type ProductDTO } from '@webshop/shared'
import { CircleCheck, ShoppingCart } from 'lucide-react'
import { useState } from 'react'
import { cart, useCart } from '../lib/cart.ts'
import { Button, TextLink } from '../ui/controls.tsx'
import { QuantityField } from '../ui/fields.tsx'
import { StockBadge } from '../ui/Stock.tsx'
import { NOTICE } from '../ui/styles.ts'
import { TONES } from '../ui/tones.ts'

export function AddToCart({ product }: { product: ProductDTO }) {
  const inCart = useCart().find((item) => item.productId === product.id)?.quantity ?? 0
  const [quantity, setQuantity] = useState(1)
  const [result, setResult] = useState<'added' | 'full'>()
  // What can still be added. The server has the last word when the order is placed.
  const left = Math.max(0, Math.min(MAX_QUANTITY, product.stock) - inCart)

  const add = () => {
    const isAdded = cart.add(product.id, Math.min(quantity, left))
    setResult(isAdded ? 'added' : 'full')
    if (isAdded) setQuantity(1)
  }

  return (
    <div className="mt-2">
      <StockBadge stock={product.stock} />
      {product.stock > 0 && (
        <div className="mt-4 flex flex-wrap gap-3">
          {left > 0 && <QuantityField label="Quantity" value={Math.min(quantity, left)} onChange={setQuantity} max={left} />}
          {/* It stays when nothing is left to add, so that the focus stays too. */}
          <Button look="primary" aria-disabled={left === 0} className={`flex-1 sm:flex-none sm:px-8 ${left === 0 ? 'opacity-50' : ''}`} onClick={() => left > 0 && add()}>
            <ShoppingCart size={17} aria-hidden />
            Add to cart
          </Button>
        </div>
      )}
      {/* Always there, because a screen reader only reads what changes inside. */}
      <div role="status" className="mt-3 text-sm empty:hidden">
        {(result || inCart > 0) && (
          // With another number of pieces, it is a new message.
          <div key={inCart} className={result === 'added' ? `${NOTICE} ${TONES.green} max-w-md animate-appear` : ''}>
            {result === 'added' && <CircleCheck size={18} aria-hidden className="mt-px shrink-0" />}
            <p>
              {result === 'full' ? `A cart holds ${MAX_CART_LINES} different products. Remove one first.`
                : left === 0 && product.stock > 0 ? `All ${inCart} that you can buy are in your cart.`
                  : result === 'added' ? `Added. You have ${inCart} in your cart.` : `You have ${inCart} in your cart.`}
              {' '}<TextLink to="/cart">Go to cart</TextLink>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
