import { MAX_CART_LINES, MAX_QUANTITY, type CartItemDTO } from '@webshop/shared'
import { useSyncExternalStore } from 'react'

/**
 * The cart is kept in this browser and holds only which products and how many. Names, prices and what is available always come
 * from the server.
 */
const KEY = 'webshop.cart'
const EMPTY: CartItemDTO[] = []

let items = load()
const listeners = new Set<() => void>()

function load(): CartItemDTO[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(stored)) return EMPTY
    return stored.filter((item: Partial<CartItemDTO> | null): item is CartItemDTO =>
      typeof item?.productId === 'string' && Number.isInteger(item.quantity) && Number(item.quantity) > 0 && Number(item.quantity) <= MAX_QUANTITY)
  } catch {
    // Damaged, or the browser does not allow it.
    return EMPTY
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
    const existing = items.find((item) => item.productId === productId)
    if (!existing && items.length >= MAX_CART_LINES) return false
    if (existing) cart.setQuantity(productId, existing.quantity + quantity)
    else save([...items, { productId, quantity }])
    return true
  },
  setQuantity(productId: string, quantity: number): void {
    const allowed = Math.min(MAX_QUANTITY, Math.max(1, quantity))
    save(items.map((item) => (item.productId === productId ? { productId, quantity: allowed } : item)))
  },
  /** For an order that came to nothing. What is in the cart by now stays as it is. */
  putBack(lines: CartItemDTO[]): void {
    for (const { productId, quantity } of lines) if (!items.some((item) => item.productId === productId)) cart.add(productId, quantity)
  },
  remove(...productIds: string[]): void {
    save(items.filter((item) => !productIds.includes(item.productId)))
  },
}
