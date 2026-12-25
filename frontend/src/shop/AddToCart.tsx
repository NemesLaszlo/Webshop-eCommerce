import { MAX_CART_LINES, MAX_QUANTITY, type ProductDTO } from '@webshop/shared'
import { useState } from 'react'
import { cart, useCart } from '../lib/cart.ts'
import { Button, TextLink } from '../ui/controls.tsx'
import { QuantityField } from '../ui/fields.tsx'

/** From this stock down, the exact number is shown. */
const LOW_STOCK = 5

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
      <p className={`text-sm ${product.stock > 0 && product.stock <= LOW_STOCK ? 'text-warning' : 'text-muted'}`}>
        {product.stock === 0 ? 'Sold out' : product.stock <= LOW_STOCK ? `Only ${product.stock} left` : 'In stock'}
      </p>
      {product.stock > 0 && (
        <div className="mt-4 flex flex-wrap gap-3">
          {left > 0 && <QuantityField label="Quantity" value={Math.min(quantity, left)} onChange={setQuantity} max={left} />}
          {/* It stays when nothing is left to add, so that the focus stays too. */}
          <Button look="primary" aria-disabled={left === 0} className={`flex-1 sm:flex-none sm:px-8 ${left === 0 ? 'opacity-50' : ''}`} onClick={() => left > 0 && add()}>
            Add to cart
          </Button>
        </div>
      )}
      {/* Always there, because a screen reader only reads what changes inside. */}
      <div role="status" className="mt-3 text-sm empty:hidden">
        {(result || inCart > 0) && (
          <p>
            {result === 'full' ? `A cart holds ${MAX_CART_LINES} different products. Remove one first.`
              : left === 0 && product.stock > 0 ? `All ${inCart} that you can buy are in your cart.`
                : result === 'added' ? `Added. You have ${inCart} in your cart.` : `You have ${inCart} in your cart.`}
            {' '}<TextLink to="/cart">Go to the cart</TextLink>
          </p>
        )}
      </div>
    </div>
  )
}
