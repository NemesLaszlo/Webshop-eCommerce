import type { OrderStatus } from '@webshop/shared'
import { Ban, Clock, CreditCard, PackageCheck, ShoppingBag, Truck, Undo2, type LucideIcon } from 'lucide-react'

/** A soft fill with a text that can be read on it. The colors are in src/index.css. */
export const TONES = {
  amber: 'bg-amber-soft text-amber',
  blue: 'bg-blue-soft text-blue',
  violet: 'bg-violet-soft text-violet',
  green: 'bg-green-soft text-green',
  teal: 'bg-teal-soft text-teal',
  clay: 'bg-clay-soft text-clay',
  red: 'bg-red-soft text-red',
  gray: 'bg-gray-soft text-gray',
}
export type Tone = keyof typeof TONES

/** A color never stands alone, because not everybody sees it: an icon says the same. */
export interface Look {
  tone: Tone
  icon: LucideIcon
}

/** The start of every order, before anything is known of the payment. */
export const ORDERED_LOOK: Look = { tone: 'amber', icon: ShoppingBag }

/** Every state of an order looks the same wherever it is shown. */
export const STATUS_LOOKS: Record<OrderStatus, Look> = {
  pendingPayment: { tone: 'amber', icon: Clock },
  paid: { tone: 'blue', icon: CreditCard },
  shipped: { tone: 'violet', icon: Truck },
  delivered: { tone: 'green', icon: PackageCheck },
  cancelled: { tone: 'gray', icon: Ban },
  refunded: { tone: 'clay', icon: Undo2 },
}
