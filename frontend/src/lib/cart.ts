import type { CartItemDTO } from '@webshop/shared'
import { useSyncExternalStore } from 'react'
import { parseCart, withAdded, withPutBack, withQuantity } from './cartItems.ts'

/**
 * The cart is kept in this browser and holds only which products and how many. Names, prices and what is available always come
 * from the server.
 */
const KEY = 'webshop.cart'

let items: CartItemDTO[] = []
/** The browser does not allow to store it, or has no space. Then the cart lives as long as this page. */
let isOnlyHere = false
load()
const listeners = new Set<() => void>()

function load(): void {
  if (isOnlyHere) return
  try {
    items = parseCart(localStorage.getItem(KEY))
  } catch {
    isOnlyHere = true
  }
}

/** Another tab may have changed the cart a moment ago, and its event is still on its way. So it is read again before each change. */
function change(edit: (current: CartItemDTO[]) => CartItemDTO[]): { isChanged: boolean } {
  load()
  const before = items
  items = edit(before)
  if (items !== before) {
    try {
      localStorage.setItem(KEY, JSON.stringify(items))
      isOnlyHere = false
    } catch {
      isOnlyHere = true
    }
  }
  for (const listener of listeners) listener()
  return { isChanged: items !== before }
}

// Another tab changed it.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return
  load()
  for (const listener of listeners) listener()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useCart = (): CartItemDTO[] => useSyncExternalStore(subscribe, () => items)

export const cart = {
  /** Returns false when the cart is full. */
  add: (productId: string, quantity: number): boolean => change((current) => withAdded(current, { productId, quantity })).isChanged,
  setQuantity: (productId: string, quantity: number): void => void change((current) => withQuantity(current, productId, quantity)),
  /** For an order that came to nothing. */
  putBack: (lines: CartItemDTO[]): void => void change((current) => withPutBack(current, lines)),
  remove: (...productIds: string[]): void => void change((current) => current.filter((item) => !productIds.includes(item.productId))),
  clear: (): void => void change(() => []),
}
