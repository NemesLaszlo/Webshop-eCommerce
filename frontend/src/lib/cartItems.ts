import { cartItemDTO, MAX_CART_LINES, MAX_QUANTITY, type CartItemDTO } from '@webshop/shared'

/** What was stored, without anything that the server would refuse: another version of the shop or a person may have written it. */
export function parseCart(stored: string | null): CartItemDTO[] {
  let items: unknown
  try {
    items = JSON.parse(stored ?? '[]')
  } catch {
    return []
  }
  const found = new Map<string, CartItemDTO>()
  for (const item of Array.isArray(items) ? items : []) {
    const { success, data } = cartItemDTO.safeParse(item)
    if (success && !found.has(data.productId) && found.size < MAX_CART_LINES) found.set(data.productId, data)
  }
  return [...found.values()]
}

export function withQuantity(items: CartItemDTO[], productId: string, quantity: number): CartItemDTO[] {
  const allowed = Math.min(MAX_QUANTITY, Math.max(1, quantity))
  return items.map((item) => (item.productId === productId ? { productId, quantity: allowed } : item))
}

/** The same array when the cart is full. */
export function withAdded(items: CartItemDTO[], { productId, quantity }: CartItemDTO): CartItemDTO[] {
  const existing = items.find((item) => item.productId === productId)
  if (existing) return withQuantity(items, productId, existing.quantity + quantity)
  return items.length < MAX_CART_LINES ? [...items, { productId, quantity }] : items
}

/** What is in the cart by now stays as it is. */
export const withPutBack = (items: CartItemDTO[], lines: CartItemDTO[]): CartItemDTO[] =>
  lines.filter((line) => !items.some((item) => item.productId === line.productId)).reduce(withAdded, items)
