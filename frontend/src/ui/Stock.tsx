import { LOW_STOCK } from '@webshop/shared'
import { CircleCheck, PackageX, TriangleAlert } from 'lucide-react'
import { formatNumber } from '../lib/format.ts'
import { Badge } from './toned.tsx'
import type { Look } from './tones.ts'

const LOOKS = {
  soldOut: { tone: 'gray', icon: PackageX }, low: { tone: 'amber', icon: TriangleAlert }, enough: { tone: 'green', icon: CircleCheck },
} satisfies Record<string, Look>

export const SoldOutBadge = () => <Badge look={LOOKS.soldOut}>Sold out</Badge>

/** For customers: how many there are matters only when they are few. */
export function StockBadge({ stock }: { stock: number }) {
  if (stock === 0) return <SoldOutBadge />
  return stock <= LOW_STOCK ? <Badge look={LOOKS.low}>Only {formatNumber(stock)} left</Badge> : <Badge look={LOOKS.enough}>In stock</Badge>
}

/** For admins: always the number, and a color when there is something to do. Nothing is more urgent than nothing left. */
export function StockCount({ stock }: { stock: number }) {
  if (stock === 0) return <Badge look={{ ...LOOKS.soldOut, tone: 'red' }}>Sold out</Badge>
  return stock <= LOW_STOCK ? <Badge look={LOOKS.low}>{formatNumber(stock)} left</Badge> : <>{formatNumber(stock)}</>
}
