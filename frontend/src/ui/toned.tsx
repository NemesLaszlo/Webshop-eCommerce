import type { OrderStatus } from '@webshop/shared'
import type { ReactNode } from 'react'
import { STATUS_NAMES } from '../lib/format.ts'
import { categoryLook } from './categoryLook.ts'
import { STATUS_LOOKS, TONES, type Look } from './tones.ts'

const DISC_SIZES = { small: 'size-7', medium: 'size-9', large: 'size-14' }
const ICON_SIZES = { small: 15, medium: 18, large: 26 }

/** An icon on its color. It only repeats what the text next to it says. */
export function Disc({ look: { tone, icon: Icon }, size = 'medium', className = '' }: { look: Look; size?: keyof typeof DISC_SIZES; className?: string }) {
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full ${DISC_SIZES[size]} ${TONES[tone]} ${className}`}>
      <Icon size={ICON_SIZES[size]} strokeWidth={size === 'large' ? 1.75 : 2} />
    </span>
  )
}

export function Badge({ look: { tone, icon: Icon }, children }: { look: Look; children: ReactNode }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-4 font-medium ${TONES[tone]}`}>
      <Icon size={14} aria-hidden className="shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

export const StatusBadge = ({ status }: { status: OrderStatus }) => <Badge look={STATUS_LOOKS[status]}>{STATUS_NAMES[status]}</Badge>

export const CategoryDisc = ({ category }: { category: string }) => <Disc look={categoryLook(category)} size="small" />
