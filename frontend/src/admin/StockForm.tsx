import { useQueryClient } from '@tanstack/react-query'
import { adjustStockDTO, api, type AdminProductDTO } from '@webshop/shared'
import { useState } from 'react'
import { z } from 'zod'
import { ApiError, call, hasCode } from '../api/client.ts'
import { read } from '../api/queries.ts'
import { placeError } from '../lib/placeError.ts'
import { useForm } from '../lib/useForm.ts'
import { Button, ErrorNote } from '../ui/controls.tsx'
import { TextField } from '../ui/fields.tsx'
import { Select } from '../ui/Select.tsx'
import { Section } from './Section.tsx'
import { wholeNumberText } from './textSchemas.ts'
import { useRefresh } from './useRefresh.ts'
import { useSentIds } from './useSentIds.ts'

const OPTIONS = [{ value: 'add', label: 'Add' }, { value: 'take', label: 'Take away' }] as const
const schema = z.object({
  direction: z.enum(['add', 'take']),
  amount: wholeNumberText.pipe(adjustStockDTO.shape.change),
})

/** The stock changes by a difference, never to a number: an order could have taken something since the page was opened. */
export function StockForm({ product }: { product: AdminProductDTO }) {
  const client = useQueryClient()
  const refresh = useRefresh()
  const sent = useSentIds()
  const [message, setMessage] = useState('')
  const form = useForm(schema, { direction: 'add', amount: '' }, async ({ direction, amount }, set) => {
    setMessage('')
    const params = { id: product.id }
    const change = direction === 'add' ? amount : -amount
    const adjustmentId = sent.idOf(change)
    const changed = await call(api.admin.adjustStock, { params, body: { adjustmentId, change } }).catch((error: unknown) => {
      if (hasCode(error, 'product.insufficient_stock')) void refresh(api.admin.product)
      if (hasCode(error, 'offline')) throw new ApiError('offline', 'The connection was lost. Please try again: the change counts only once.')
      return placeError({ 'product.insufficient_stock': 'amount' })(error)
    })
    // The admin sees the right number from now on, so whatever comes next is a new change.
    sent.forget()
    client.setQueryData(read(api.admin.product, { params }).queryKey, changed)
    void refresh(api.admin.products, api.admin.overview, api.catalog.products, api.catalog.product)
    set({ amount: '' })
    setMessage(`${direction === 'add' ? 'Added' : 'Took away'} ${amount.toLocaleString('en-US')}.`)
  })
  return (
    <Section title="Stock">
      <p className="mb-4 text-2xl font-semibold tabular-nums">{product.stock.toLocaleString('en-US')} <span className="text-sm font-normal text-muted">in stock now</span></p>
      <form noValidate onSubmit={form.submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Select {...form.field('direction')} label="Change" options={[...OPTIONS]} />
          <TextField {...form.field('amount')} label="How many" inputMode="numeric" autoComplete="off" />
        </div>
        <ErrorNote>{form.error}</ErrorNote>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" isBusy={form.isBusy}>Change the stock</Button>
          <p role="status" className="text-sm text-muted">{message}</p>
        </div>
      </form>
    </Section>
  )
}
