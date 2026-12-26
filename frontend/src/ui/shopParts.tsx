import { imageUrl, IMAGE_SIZES, type AddressDTO, type Currency, type ImageSize, type OrderStatus, type TotalsDTO } from '@webshop/shared'
import { ImageOff, Search, Star } from 'lucide-react'
import { useState } from 'react'
import { countryName, STATUS_NAMES, useMoney } from '../lib/format.ts'
import { FIELD } from './styles.ts'

/** A picture of a product, in a square. Its name stands next to it, so it needs no description of its own. */
export function ProductImage({ imageId, size = 'small', alt = '', isFirst = false, className = '' }: {
  imageId: string | null
  size?: ImageSize
  alt?: string
  /** In view when the page opens, so it is not loaded late. */
  isFirst?: boolean
  className?: string
}) {
  return (
    <div className={`flex aspect-square items-center justify-center overflow-hidden bg-sunken text-muted ${className}`}>
      {imageId
        ? <img src={imageUrl(imageId, size)} alt={alt} width={IMAGE_SIZES[size]} height={IMAGE_SIZES[size]} loading={isFirst ? 'eager' : 'lazy'} className="size-full object-cover" />
        : <ImageOff aria-hidden className="size-1/4 max-w-12" strokeWidth={1.25} />}
    </div>
  )
}

export function Rating({ value, count }: { value: number | null; count?: number }) {
  if (value === null) return <p className="text-sm text-muted">No reviews yet</p>
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted">
      <Star size={15} aria-hidden className="fill-star text-star" />
      <span><span className="sr-only">Rated </span>{value.toFixed(1)}<span className="sr-only"> of 5</span>{count !== undefined && ` (${count})`}</span>
    </p>
  )
}

const BADGES: Record<OrderStatus, string> = {
  pendingPayment: 'border-warning text-warning', paid: 'border-accent bg-accent text-on-accent', shipped: 'border-accent text-accent', delivered: 'border-line text-ink',
  cancelled: 'border-line text-muted', refunded: 'border-line text-muted',
}
export const StatusBadge = ({ status }: { status: OrderStatus }) => (
  <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${BADGES[status]}`}>{STATUS_NAMES[status]}</span>
)

export function Totals({ totals, taxPercent, refunded = 0, currency }: {
  totals: TotalsDTO
  taxPercent: number
  refunded?: number
  /** Of the order. Without one, that of the shop. */
  currency?: Currency
}) {
  const money = useMoney(currency)
  const row = 'flex justify-between gap-4'
  return (
    <dl className="space-y-1.5 text-sm tabular-nums">
      <div className={row}><dt>Items</dt><dd>{money(totals.items)}</dd></div>
      <div className={row}><dt>Shipping</dt><dd>{totals.shipping ? money(totals.shipping) : 'Free'}</dd></div>
      <div className={`${row} border-t border-line pt-2 text-base font-semibold`}><dt>Total</dt><dd>{money(totals.total)}</dd></div>
      <div className={`${row} text-muted`}><dt>Including tax ({taxPercent}%)</dt><dd>{money(totals.tax)}</dd></div>
      {refunded > 0 && <div className={row}><dt>Refunded</dt><dd>−{money(refunded)}</dd></div>}
    </dl>
  )
}

export function Address({ address }: { address: AddressDTO }) {
  const lines = [address.name, address.line1, address.line2, `${address.postalCode} ${address.city}`, address.state, countryName(address.country)]
  return <address className="text-sm not-italic [overflow-wrap:anywhere]">{lines.filter(Boolean).map((line, i) => <span key={i} className="block">{line}</span>)}</address>
}

/** Searches when somebody presses Enter, not with every letter. */
export function SearchForm({ label, value, onSearch, className = '' }: { label: string; value: string; onSearch: (text: string) => void; className?: string }) {
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(value)
  // The address changed, for example with the Back button.
  if (shown !== value) {
    setShown(value)
    setText(value)
  }
  return (
    <form
      role="search" className={`relative ${className}`}
      onSubmit={(event) => {
        event.preventDefault()
        onSearch(text.trim())
      }}
    >
      <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
      <input type="search" enterKeyHint="search" value={text} placeholder={label} aria-label={label} onChange={(event) => setText(event.target.value)} className={`${FIELD} pl-9`} />
    </form>
  )
}
