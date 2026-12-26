import type { CartItemDTO } from '@webshop/shared'
import { useSyncExternalStore } from 'react'
import { parseCart, withAdded, withPutBack, withQuantity } from './cartItems.ts'

/**
 * The cart is kept in this browser and holds only which products and how many. Names, prices and what is available always come
 * from the server.
 */
const KEY = 'webshop.cart'

let items = load()
const listeners = new Set<() => void>()

function load(): CartItemDTO[] {
  try {
    return parseCart(localStorage.getItem(KEY))
  } catch {
    // The browser does not allow it.
    return []
  }
}

function save(next: CartItemDTO[]): void {
  items = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Then the cart lives as long as this page.
  }
  for (const listener of listeners) listener()
}

// Another tab changed it.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return
  items = load()
  for (const listener of listeners) listener()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useCart = (): CartItemDTO[] => useSyncExternalStore(subscribe, () => items)

export const cart = {
  /** Returns false when the cart is full. */
  add(productId: string, quantity: number): boolean {
    const next = withAdded(items, { productId, quantity })
    const isAdded = next !== items
    if (isAdded) save(next)
    return isAdded
  },
  setQuantity: (productId: string, quantity: number): void => save(withQuantity(items, productId, quantity)),
  /** For an order that came to nothing. */
  putBack: (lines: CartItemDTO[]): void => save(withPutBack(items, lines)),
  remove: (...productIds: string[]): void => save(items.filter((item) => !productIds.includes(item.productId))),
  clear: (): void => save([]),
}
