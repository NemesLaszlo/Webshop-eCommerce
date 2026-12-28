import type { Currency, OrderLineDTO } from '@webshop/shared'
import { useId } from 'react'
import type { FieldProps } from '../../hooks/useForm.ts'
import { useMoney } from '../../lib/format.ts'
import { Checkbox } from '../../ui/fields.tsx'
import { ProductImage } from '../../ui/shopParts.tsx'

/** Which lines of an order the customer withdraws from. A line is taken as a whole. */
export function WithdrawItems({ title, lines, currency, field: { value, onChange, error } }: {
  title: string
  lines: OrderLineDTO[]
  currency: Currency
  field: FieldProps<string[] | null>
}) {
  const money = useMoney(currency)
  const errorId = useId()
  const chosen = value ?? []
  return (
    <fieldset>
      <legend className="text-sm font-medium">{title}</legend>
      <div className="mt-1 divide-y divide-line">
        {lines.map(({ productId, imageId, name, quantity, unitPrice }) => (
          <Checkbox
            key={productId} value={chosen.includes(productId)} errorId={error && errorId} className="w-full py-2.5"
            onChange={(isOn) => onChange(lines.map((line) => line.productId).filter((id) => (id === productId ? isOn : chosen.includes(id))))}
            label={(
              <>
                <ProductImage imageId={imageId} className="size-12 shrink-0 rounded-md" />
                <span className="min-w-0">
                  <span className="block font-medium [overflow-wrap:anywhere]">{name}</span>
                  <span className="block text-muted tabular-nums">{quantity} × {money(unitPrice)}</span>
                </span>
              </>
            )}
          />
        ))}
      </div>
      {error && <p id={errorId} className="mt-1 text-sm text-danger">{error}</p>}
    </fieldset>
  )
}
