import { imageUrl, IMAGE_SIZES, type AddressDTO, type Currency, type ImageSize, type OrderDTO, type TotalsDTO } from '@webshop/shared'
import { ImageOff, Search, Star } from 'lucide-react'
import { useState } from 'react'
import { countryName, useMoney } from '../lib/format.ts'
import { categoryLook } from './categoryLook.ts'
import { FIELD } from './styles.ts'
import { TONES, type Look } from './tones.ts'

const NO_PICTURE: Look = { tone: 'gray', icon: ImageOff }

/** A picture of a product, in a square. Its name stands next to it, so it needs no description of its own. */
export function ProductImage({ imageId, size = 'small', alt = '', category, isFirst = false, className = '' }: {
  imageId: string | null
  /** What stands there without a picture: the icon of this category. */
  category?: string
  size?: ImageSize
  alt?: string
  /** In view when the page opens, so it is not loaded late. */
  isFirst?: boolean
  className?: string
}) {
  const { tone, icon: Icon } = category === undefined ? NO_PICTURE : categoryLook(category)
  return (
    <div className={`flex aspect-square items-center justify-center overflow-hidden ${imageId ? 'bg-sunken' : TONES[tone]} ${className}`}>
      {imageId
        ? <img src={imageUrl(imageId, size)} alt={alt} width={IMAGE_SIZES[size]} height={IMAGE_SIZES[size]} loading={isFirst ? 'eager' : 'lazy'} className="size-full object-cover" />
        : <Icon aria-hidden className="size-1/4 max-w-12" strokeWidth={1.25} />}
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

export function Totals({ totals, taxPercent, moneyBack, currency }: {
  totals: TotalsDTO
  taxPercent: number
  /** Of an order that was paid. */
  moneyBack?: OrderDTO['moneyBack']
  /** Of the order. Without one, that of the shop. */
  currency?: Currency
}) {
  const money = useMoney(currency)
  const row = 'flex justify-between gap-4'
  return (
    <dl className="space-y-1.5 text-sm tabular-nums">
      <div className={row}><dt>Items</dt><dd>{money(totals.items)}</dd></div>
      <div className={row}><dt>Shipping</dt><dd>{totals.shipping ? money(totals.shipping) : <span className="font-medium text-green">Free</span>}</dd></div>
      <div className={`${row} border-t border-line pt-2.5 font-heading text-lg font-bold`}><dt>Total</dt><dd>{money(totals.total)}</dd></div>
      {taxPercent > 0 && <div className={`${row} text-muted`}><dt>Including tax ({taxPercent}%)</dt><dd>{money(totals.tax)}</dd></div>}
      {moneyBack && moneyBack.paid > 0 && <div className={row}><dt>Refunded</dt><dd>−{money(moneyBack.paid)}</dd></div>}
      {moneyBack && moneyBack.reversed > 0 && <div className={row}><dt>Taken back by the bank</dt><dd>−{money(moneyBack.reversed)}</dd></div>}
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
