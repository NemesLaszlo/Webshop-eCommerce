import { MAX_AMOUNT, parseMoney, toDecimalText } from '@webshop/shared'
import { useId, useState, type FormEvent } from 'react'
import { useConfig } from '../../api/queries.ts'
import { Button } from '../../ui/controls.tsx'
import { FIELD } from '../../ui/styles.ts'

/** The lowest and the highest price. Both may stay empty. */
export function PriceRange({ min, max, onChange }: { min: number | undefined; max: number | undefined; onChange: (min: number | undefined, max: number | undefined) => void }) {
  const { currency } = useConfig()
  const errorId = useId()
  const toText = (amount: number | undefined) => (amount === undefined ? '' : toDecimalText(amount, currency))
  const [from, setFrom] = useState(toText(min))
  const [to, setTo] = useState(toText(max))
  const [error, setError] = useState<string>()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const [low, high] = [from, to].map((text) => (text.trim() ? parseMoney(text, currency) : undefined))
    if (low === null || high === null || Math.max(low ?? 0, high ?? 0) > MAX_AMOUNT) return setError('Write a price like 25 or 25.50.')
    if (low !== undefined && high !== undefined && low > high) return setError('The first price is higher than the second.')
    setError(undefined)
    onChange(low, high)
  }
  const field = (label: string, placeholder: string, value: string, set: (text: string) => void) => (
    <input
      aria-label={label} placeholder={placeholder} inputMode="decimal" autoComplete="off" value={value} aria-invalid={Boolean(error)}
      aria-describedby={error && errorId} onChange={(event) => set(event.target.value)} className={`${FIELD} max-w-24 min-w-0 tabular-nums`}
    />
  )

  return (
    <form noValidate onSubmit={submit}>
      <div className="flex items-center gap-2 text-sm">
        <span aria-hidden className="mr-1">Price ({currency.toUpperCase()})</span>
        {field(`Lowest price in ${currency.toUpperCase()}`, 'From', from, setFrom)}
        <span aria-hidden className="text-muted">–</span>
        {field(`Highest price in ${currency.toUpperCase()}`, 'To', to, setTo)}
        <Button type="submit">Apply</Button>
      </div>
      <p id={errorId} role="alert" className="text-sm text-danger">{error}</p>
    </form>
  )
}
